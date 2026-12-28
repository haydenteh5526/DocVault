import { chromium, expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { submitSignIn } from './signInSubmit';

// The browser's own text size at 200%, on small screens. It has to be a launch setting: CSS on the page doesn't change
// what rem means in a media query. Needs a disposable stack and a verified synthetic account (E2E_EMAIL, E2E_PASSWORD).
const textSize = (px: number) => `--blink-settings=defaultFontSize=${px}`;
test.use({ launchOptions: { args: [textSize(32)] } });

const screens = [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 1366, height: 768 }];
let token = '';
let bill = '';
let chat = '';
// The bill's own chat, in its Ask AI tab.
let own = '';

const headers = () => ({ Authorization: `Bearer ${token}` });

async function signInOnce(request: APIRequestContext) {
  const signIn = () => request.post('/api/v1/auth/login', { data: { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD } });
  let response = await signIn();
  // The API allows 10 sign-ins a minute, so wait it out once.
  if (response.status() === 429) {
    test.setTimeout(150_000);
    await new Promise(r => setTimeout(r, (Number(response.headers()['retry-after']) || 61) * 1000));
    response = await signIn();
  }
  expect(response.status(), 'sign-in').toBe(200);
  token = (await response.json()).access_token;
}

async function open(page: Page, path: string) {
  await page.addInitScript(value => {
    localStorage.setItem('token', value);
    localStorage.setItem('docvault-onboarding-done', '1');
    localStorage.setItem('docvault-first-upload', '1');
  }, token);
  await page.goto(path);
  await page.locator('main').waitFor({ state: 'attached' });
}

/** Scrolls a control into view as focus would, then checks that a press in its middle reaches it, not a bar over it. */
async function expectUsable(control: Locator) {
  await control.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  await expect.poll(() => control.evaluate(el => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const sideways = el.closest('[data-tabs]');
    return { inside: (box.left >= 0 && box.right <= innerWidth) || !!sideways, hit: !!hit && (el.contains(hit) || hit.contains(el)) };
  }), { message: String(control) }).toEqual({ inside: true, hit: true });
}

/** Controls and scrolling areas that run past the right or left edge. Tables, code and the tab row may scroll in their own box. */
async function tooWide(page: Page) {
  return page.evaluate(() => {
    const found: string[] = [];
    const name = (el: Element) => (el.getAttribute('aria-label') || el.textContent || el.className.toString()).trim().slice(0, 40);
    const root = document.documentElement;
    if (root.scrollWidth > innerWidth) found.push(`page +${root.scrollWidth - innerWidth}`);
    for (const el of document.querySelectorAll('*')) {
      if (el.closest('[data-tabs], table, pre') || !el.clientWidth) continue;
      if (/auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1) found.push(`${el.tagName}.${el.className} +${el.scrollWidth - el.clientWidth}`);
    }
    for (const el of document.querySelectorAll('button, a[href], input, select, textarea, summary')) {
      const box = el.getBoundingClientRect();
      if (!box.width || getComputedStyle(el).visibility === 'hidden' || el.closest('[data-tabs], .skip-link, .sr-only, [aria-hidden="true"]')) continue;
      if (box.left < -1 || box.right > innerWidth + 1) found.push(`${name(el)} ${Math.round(box.left)} to ${Math.round(box.right)}`);
      if (el.matches('button') && el.scrollWidth > el.clientWidth + 1) found.push(`label of ${name(el)} +${el.scrollWidth - el.clientWidth}`);
    }
    return found;
  });
}

test.beforeAll(async ({ request, browser }) => {
  await signInOnce(request);
  const page = await browser.newPage();
  await page.setContent('<main style="width:1100px;padding:45px;background:#fff;color:#000;font:40px/1.5 Arial,sans-serif">Electricity bill<br>Total amount due: EUR 123.47<br>Billing period: 1 October 2026 to 31 October 2026<br>Payment due date: 23 November 2026</main>');
  const buffer = await page.locator('main').screenshot();
  await page.close();
  const uploaded = await request.post('/api/v1/documents', { headers: headers(), multipart: { file: { name: 'Large text report.png', mimeType: 'image/png', buffer } } });
  expect(uploaded.status()).toBe(201);
  bill = (await uploaded.json()).id;
  await expect.poll(async () => (await (await request.get(`/api/v1/documents/${bill}`, { headers: headers() })).json()).processing_status, { timeout: 25_000 }).toBe('complete');
  chat = (await (await request.post('/api/v1/conversations', { headers: headers(), data: { title: 'Large text' } })).json()).id;
  for (const question of ['How much is this bill?', 'Draft an enquiry about this bill']) {
    expect((await request.post(`/api/v1/conversations/${chat}/messages`, { headers: headers(), data: { question, document_id: bill } })).ok()).toBe(true);
  }
  own = (await (await request.post('/api/v1/conversations', { headers: headers(), data: { title: 'Its own chat', document_id: bill } })).json()).id;
  expect((await request.post(`/api/v1/conversations/${own}/messages`, { headers: headers(), data: { question: 'How much is this bill?', document_id: bill } })).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  for (const id of [chat, own]) if (id) await request.delete(`/api/v1/conversations/${id}`, { headers: headers() });
  if (bill) await request.delete(`/api/v1/documents/${bill}`, { headers: headers() });
});

for (const viewport of screens) {
  test.describe(`text at 200%, ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test('every tab of a bill opens, and its last control can be reached and used', async ({ page }) => {
      await open(page, `/app/documents/${bill}`);
      await page.getByRole('heading', { name: 'Bill review' }).waitFor();
      const tabs = page.locator('[data-tabs] button');
      await expect(tabs).toHaveCount(3);
      const labels = await tabs.evaluateAll(all => all.map(el => el.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
      for (let i = 1; i < labels.length; i++) expect(labels[i].left, 'tabs overlap').toBeGreaterThanOrEqual(labels[i - 1].right - 1);

      const addTag = page.getByRole('button', { name: 'Add tag' });
      await expectUsable(addTag);
      await addTag.click();
      const tag = page.getByPlaceholder('Tag name…');
      await expect(tag).toBeFocused();
      expect(await tag.evaluate(el => el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right + 1), 'the tag field stays in its card').toBe(true);
      // The tabs stay at the top once reached, so another tab is one press away from anywhere in the page.
      for (const name of ['Preview', 'Ask AI', 'Summary']) {
        const tab = tabs.filter({ hasText: name });
        await expectUsable(tab);
        await tab.click();
        await expect(tab).toHaveAttribute('aria-pressed', 'true');
        // The chosen tab is in view in its own row.
        const box = (await tab.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(await tooWide(page), name).toEqual([]);
        if (name === 'Preview') await expectUsable(page.getByRole('main').locator('img').last());
        if (name === 'Ask AI') await expectUsable(page.getByPlaceholder('Ask a question about this document...'));
      }
      const review = page.getByRole('button', { name: 'Review and confirm' });
      await expectUsable(review);
      await review.click();
      const check = page.getByRole('button', { name: 'Check values' });
      await expectUsable(check);
      expect(await tooWide(page), 'correcting the values').toEqual([]);
      await check.click();
      await expectUsable(page.getByRole('button', { name: 'Confirm and save' }));
      expect(await tooWide(page), 'comparing the values').toEqual([]);
    });

    test('a question about a bill can be asked and its answer read', async ({ page }) => {
      await open(page, `/app/documents/${bill}?tab=ask`);
      const box = page.getByPlaceholder('Ask a question about this document...');
      const replies = page.locator('[data-message]');
      await expectUsable(box);
      await expect(replies.nth(1)).toBeVisible();
      const before = await replies.count();
      await box.fill('How much is this bill?');
      await box.press('Enter');
      await expect(replies).toHaveCount(before + 2, { timeout: 20_000 });
      await expect(box).toBeEnabled();
      const last = replies.last();
      // The end of the answer clears the message box, and the box clears the bottom menu.
      await expect.poll(() => last.evaluate(el => {
        const end = el.getBoundingClientRect().bottom;
        const form = document.querySelector('main form:has([type="submit"])')!.getBoundingClientRect();
        const menu = document.querySelector('.phone-tabbar')!.getBoundingClientRect();
        el.lastElementChild!.scrollIntoView({ block: 'end' });
        return { answer: end <= form.top + 1, box: form.bottom <= menu.top + 1 };
      })).toEqual({ answer: true, box: true });
      // There is room to read it in.
      const room = await page.evaluate(() => document.querySelector('main form:has([type="submit"])')!.getBoundingClientRect().top - document.querySelector('[data-tabs]')!.getBoundingClientRect().bottom);
      expect(room).toBeGreaterThan(3 * 32);
    });

    test("DocBot's message box keeps room for its text, and its last reply can be read", async ({ page }) => {
      await open(page, `/app/ask/${chat}`);
      const box = page.getByLabel('Message DocBot');
      await expect(page.locator('[data-message]')).toHaveCount(4);
      await expectUsable(box);
      expect((await box.boundingBox())!.width).toBeGreaterThanOrEqual(viewport.width < 640 ? 200 : 320);
      expect((await box.boundingBox())!.height).toBeLessThan(5 * 32);
      await expectUsable(page.getByRole('button', { name: 'Copy draft' }));
      await expectUsable(page.getByRole('link', { name: 'Upload a document' }));
      expect(await tooWide(page)).toEqual([]);
      const list = await page.evaluate(() => document.querySelector('.docbot-composer')!.getBoundingClientRect().top - document.querySelector('.phone-navbar')!.getBoundingClientRect().bottom);
      expect(list, 'room for the messages').toBeGreaterThan(viewport.height > 600 ? 5 * 32 : 0);
    });

    test('sign-in works', async ({ page }) => {
      test.setTimeout(120_000);
      await page.goto('/login');
      const email = page.getByPlaceholder('name@example.com');
      await expectUsable(email);
      expect(await tooWide(page), 'email').toEqual([]);
      await email.fill(process.env.E2E_EMAIL!);
      await expectUsable(page.getByRole('button', { name: /Continue with Email/i }));
      await page.getByRole('button', { name: /Continue with Email/i }).click();
      await page.getByPlaceholder('Password').fill(process.env.E2E_PASSWORD!);
      expect(await tooWide(page), 'password').toEqual([]);
      await expectUsable(page.getByRole('button', { name: 'Sign in', exact: true }));
      await submitSignIn(page);
      await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });
    });

    test('no page is wider than the screen', async ({ page }) => {
      test.setTimeout(90_000);
      const paths = ['/app', '/app/documents', '/app/upload', '/app/search', '/app/warranties', '/app/ask', '/app/chats', '/app/profile', '/app/settings', `/app/documents/${bill}`, '/app/documents/00000000-0000-4000-8000-000000000000'];
      for (const path of paths) {
        await open(page, path);
        await page.waitForLoadState('networkidle');
        expect(await tooWide(page), path).toEqual([]);
      }
      await page.evaluate(() => localStorage.clear());
      const visitor = await page.context().browser()!.newPage({ viewport, baseURL: test.info().project.use.baseURL });
      for (const path of ['/register', '/forgot-password', '/reset-password?token=none', '/verify?token=none', '/auth/callback']) {
        await visitor.goto(path);
        await visitor.locator('h1').first().waitFor();
        await visitor.waitForLoadState('networkidle');
        expect(await tooWide(visitor), path).toEqual([]);
      }
      await visitor.close();
    });
  });
}

for (const percent of [100, 200]) {
  for (const viewport of [{ width: 320, height: 700 }, { width: 390, height: 844 }]) {
    test(`the two-factor code fits and takes typing, pasting and Backspace, ${viewport.width}×${viewport.height} at ${percent}%`, async ({ baseURL }) => {
      const browser = await chromium.launch({ args: [textSize(16 * percent / 100)] });
      try {
        const page = await (await browser.newContext({ baseURL, viewport })).newPage();
        await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { requires_2fa: true } }));
        await page.goto('/login');
        await page.getByPlaceholder('name@example.com').fill('someone@example.com');
        await page.getByRole('button', { name: /Continue with Email/i }).click();
        await page.getByPlaceholder('Password').fill('Synthetic1!');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await page.getByRole('heading', { name: 'Two-factor authentication' }).waitFor();
        const digits = page.locator('input[inputmode="numeric"]');
        await expect(digits).toHaveCount(6);
        const boxes = await digits.evaluateAll(all => all.map(el => el.getBoundingClientRect()).map(({ left, right, top, width, height }) => ({ left, right, top: Math.round(top), width, height })));
        for (const box of boxes) {
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(viewport.width);
        }
        // One row of six at the normal size where it fits, or two rows of three.
        const one = percent === 100 && viewport.width === 390;
        expect(boxes.map(box => boxes.filter(({ top }) => top === box.top).length)).toEqual(Array(6).fill(one ? 6 : 3));
        expect(await tooWide(page)).toEqual([]);

        const values = () => digits.evaluateAll(all => all.map(el => (el as HTMLInputElement).value).join(''));
        await digits.first().focus();
        await page.keyboard.type('123456');
        expect(await values()).toBe('123456');
        await expect(digits.nth(5)).toBeFocused();
        for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
        expect(await values()).toBe('');
        await expect(digits.first()).toBeFocused();
        await digits.first().evaluate(el => {
          const data = new DataTransfer();
          data.setData('text', '654 321');
          el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        });
        expect(await values()).toBe('654321');
      } finally {
        await browser.close();
      }
    });
  }
}

for (const percent of [100, 150, 200]) {
  test(`the two-factor boxes stay inside their frame, centred, at every width at ${percent}%`, async ({ baseURL }) => {
    const browser = await chromium.launch({ args: [textSize(16 * percent / 100)] });
    try {
      const page = await (await browser.newContext({ baseURL, viewport: { width: 1366, height: 1180 }, reducedMotion: 'reduce' })).newPage();
      await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { requires_2fa: true } }));
      await page.goto('/login');
      await page.getByPlaceholder('name@example.com').fill('someone@example.com');
      await page.getByRole('button', { name: /Continue with Email/i }).click();
      await page.getByPlaceholder('Password').fill('Synthetic1!');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByRole('heading', { name: 'Two-factor authentication' }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const seen: Record<number, unknown> = {};
      const wanted: Record<number, unknown> = {};
      for (const width of [320, 360, 375, 390, 640, 756, 795, 820, 1366]) {
        await page.setViewportSize({ width, height: 1180 });
        await page.waitForTimeout(100);
        seen[width] = await page.evaluate(() => {
          const digits = [...document.querySelectorAll('input[inputmode="numeric"]')].map(el => el.getBoundingClientRect());
          const frame = document.querySelector('.safe-console')!;
          const edge = frame.getBoundingClientRect();
          const { paddingLeft, paddingRight } = getComputedStyle(frame);
          const [left, right] = [edge.left + parseFloat(paddingLeft), edge.right - parseFloat(paddingRight)];
          const door = document.querySelector('.safe-door')!.getBoundingClientRect();
          const tops = [...new Set(digits.map(box => Math.round(box.top)))];
          const rows = tops.map(top => digits.filter(box => Math.round(box.top) === top));
          return {
            wide: digits.every(box => box.width >= 43.9),
            inside: digits.every(box => box.left >= left - 1 && box.right <= right + 1),
            centred: rows.every(row => Math.abs((row[0].left - left) - (right - row[row.length - 1].right)) <= 1.5),
            frameInDoor: edge.left >= door.left && edge.right <= door.right && Math.abs((edge.left - door.left) - (door.right - edge.right)) <= 1.5,
            evenRows: rows.length === 1 || (rows.length === 2 && rows.every(row => row.length === 3)),
          };
        });
        wanted[width] = { wide: true, inside: true, centred: true, frameInDoor: true, evenRows: true };
      }
      expect(seen).toEqual(wanted);
    } finally {
      await browser.close();
    }
  });
}

/** What must not change when a phone's keyboard opens and closes. */
async function layout(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLInputElement;
    return {
      // What scrolls and what stays put, read from the page itself.
      scrolls: [...document.querySelectorAll('.short-page, .short-flow')].map(el => getComputedStyle(el).overflowY).join(' '),
      sticks: [...document.querySelectorAll('.short-top, .short-bottom')].map(el => getComputedStyle(el).position).join(' '),
      focus: active.getAttribute('aria-label') || active.placeholder,
      text: active.value,
      scrolled: [...document.querySelectorAll('main, main *')].filter(el => el.scrollTop > 0 && el.tagName !== 'TEXTAREA').map(el => [el.className.toString().slice(0, 40), el.scrollTop] as const),
      ideas: [...document.querySelectorAll('[aria-label="Suggestions"] button')].map(el => `${el.textContent} ${Math.round(el.getBoundingClientRect().top)}`),
    };
  });
}

for (const percent of [100, 200]) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 700 }]) {
    test(`the keyboard changes nothing while the owner types, ${viewport.width}×${viewport.height} at ${percent}%`, async ({ baseURL }) => {
      test.setTimeout(90_000);
      const browser = await chromium.launch({ args: [textSize(16 * percent / 100)] });
      try {
        const context = await browser.newContext({ baseURL, viewport, reducedMotion: 'reduce', hasTouch: true });
        // DocBot suggests questions about confirmed bills only, so they are given here.
        await context.route('**/api/v1/overview', async route => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...await response.json(), suggestions: [{ label: 'When is the bill due?', question: 'When is the bill due?' }, { label: 'How much is it?', question: 'How much is it?' }] } });
        });
        const fields: [string, string, (page: Page) => Promise<Locator>][] = [
          ['DocBot, a chat', `/app/ask/${chat}`, async page => {
            await expect(page.locator('[data-message]')).toHaveCount(4);
            await page.waitForTimeout(500);
            // In the middle of the conversation, where it could move either way.
            await page.evaluate(() => { for (const el of document.querySelectorAll('main *')) if (el.tagName !== 'TEXTAREA' && el.scrollTop > 0) el.scrollTop /= 2; });
            return page.getByLabel('Message DocBot');
          }],
          ['DocBot, empty', '/app/ask', async page => {
            await page.getByRole('group', { name: 'Suggestions' }).waitFor();
            return page.getByLabel('Message DocBot');
          }],
          ['Ask AI', `/app/documents/${bill}?tab=ask`, async page => {
            await page.locator('[data-message]').nth(1).waitFor();
            await page.waitForTimeout(500);
            return page.getByPlaceholder('Ask a question about this document...');
          }],
          ['a tag', `/app/documents/${bill}`, async page => {
            await page.getByRole('button', { name: 'Add tag' }).click();
            const tag = page.getByPlaceholder('Tag name…');
            // High enough that the keyboard doesn't cover it. Otherwise the browser scrolls to show it, as it should.
            await tag.evaluate(el => el.scrollIntoView({ block: 'start' }));
            return tag;
          }],
        ];
        for (const [name, path, find] of fields) {
          const page = await context.newPage();
          await open(page, path);
          const field = await find(page);
          await page.waitForLoadState('networkidle');
          // In view first, as for a finger.
          await field.evaluate(el => { el.scrollIntoView({ block: 'nearest' }); (el as HTMLElement).focus({ preventScroll: true }); });
          await page.waitForTimeout(700);
          const before = await layout(page);
          expect(before.sticks.includes('sticky'), name).toBe(percent === 200);
          const ideas = await page.getByRole('group', { name: 'Suggestions' }).elementHandle({ timeout: 1 }).catch(() => null);

          await page.setViewportSize({ width: viewport.width, height: viewport.height - 336 });
          await page.waitForTimeout(700);
          const same = ({ scrolls, sticks, focus }: typeof before) => ({ scrolls, sticks, focus });
          expect(same(await layout(page)), `${name}, keyboard open`).toEqual(same(before));
          await page.keyboard.type('water');
          await page.waitForTimeout(700);
          const typing = await layout(page);
          expect({ ...same(typing), text: typing.text }, `${name}, typing`).toEqual({ ...same(before), text: 'water' });
          // What is typed can be read. At the normal size a document's fixed top part can take all the height, as it always has.
          if (percent === 200) expect(await field.evaluate(el => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.x + 40, box.y + Math.min(box.height, 60) / 2);
            return hit === el;
          }), `${name}, the text shows`).toBe(true);
          // The same buttons in the same place in the page, so a finger on its way to one still lands on it.
          if (ideas) expect(await ideas.evaluate(el => el.isConnected), `${name}, suggestions`).toBe(true);

          await page.setViewportSize(viewport);
          await page.waitForTimeout(700);
          const { scrolled, ...after } = await layout(page);
          expect(after, `${name}, keyboard closed`).toEqual({ ...same(before), ideas: before.ideas, text: 'water' });
          // Within the rounding of one scroll step.
          expect(scrolled.map(([area]) => area), name).toEqual(before.scrolled.map(([area]) => area));
          scrolled.forEach(([area, top], i) => expect(Math.abs(Number(top) - Number(before.scrolled[i][1])), `${name}, ${area}`).toBeLessThanOrEqual(2));
          await page.close();
        }
      } finally {
        await browser.close();
      }
    });
  }
}

test("a reopened chat ends at its last card, above the message box, even when the card's font arrives late", async ({ baseURL }) => {
  // The card quotes the bill in a font only it uses. At this width, a line that names
  // the document takes one row in the font shown first and two in the late one.
  const browser = await chromium.launch({ args: [textSize(24)] });
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await page.route(/fonts\.gstatic\.com\/s\/geistmono/, async route => { await new Promise(r => setTimeout(r, 800)); await route.continue(); });
    await open(page, `/app/documents/${bill}?tab=ask`);
    const card = page.getByRole('region', { name: 'Bill facts' }).last();
    await card.waitFor();
    await expect.poll(() => page.evaluate(() => [...document.fonts].some(font => font.family.includes('Geist Mono') && font.status === 'loaded'))).toBe(true);
    await page.waitForTimeout(300);
    const box = page.locator('main form:has([type="submit"])');
    await expect.poll(async () => {
      const end = (await card.boundingBox())!;
      return end.y + end.height <= (await box.boundingBox())!.y + 1;
    }).toBe(true);
  } finally {
    await browser.close();
  }
});

test('a document scrolls as one page only on a short screen, which follows the text size', async ({ baseURL }) => {
  const scrolls = async (px: number, width: number, height: number) => {
    const browser = await chromium.launch({ args: [textSize(px)] });
    try {
      const page = await browser.newPage({ baseURL, viewport: { width, height } });
      await open(page, `/app/documents/${bill}`);
      await page.getByRole('heading', { name: 'Bill review' }).waitFor();
      return await page.locator('.short-page').evaluate(el => getComputedStyle(el).overflowY === 'auto');
    } finally {
      await browser.close();
    }
  };
  const seen: Record<string, boolean> = {};
  for (const [px, width, height] of [[16, 320, 700], [16, 390, 844], [16, 844, 390], [16, 1366, 768], [24, 320, 700], [24, 390, 844]]) {
    seen[`${width}×${height} at ${px / 16 * 100}%`] = await scrolls(px, width, height);
  }
  expect(seen).toEqual({
    '320×700 at 100%': false, '390×844 at 100%': false, '844×390 at 100%': true, '1366×768 at 100%': false,
    '320×700 at 150%': true, '390×844 at 150%': true,
  });
});
