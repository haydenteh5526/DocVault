import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { submitSignIn } from './signInSubmit';

async function expectNoWcagViolations(page: Page, include?: string) {
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation-delay: 0s !important;
        animation-duration: 0s !important;
        transition: none !important;
      }
    `,
  });
  await page.waitForTimeout(50);
  const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (include) builder.include(include);
  const results = await builder.analyze();

  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.flatMap((node) => node.target),
  }));
  expect(summary).toEqual([]);
}

test.describe('WCAG regression checks', () => {
  test('landing page has no automated WCAG A/AA violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoWcagViolations(page);
  });

  test('login flow has no automated WCAG A/AA violations', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expectNoWcagViolations(page);

    await page.getByPlaceholder('name@example.com').fill('someone@example.com');
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await expect(page.getByPlaceholder('Password')).toBeVisible();
    await expectNoWcagViolations(page);
  });

  test('authenticated app shell has no automated WCAG A/AA violations', async ({ page }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    await page.goto('/login');
    await page.getByPlaceholder('name@example.com').fill(email!);
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await page.getByPlaceholder('Password').fill(password!);
    await submitSignIn(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({
      timeout: 10_000,
    });
    await expectNoWcagViolations(page);

    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
    await expectNoWcagViolations(page);
  });
});

test.describe('with a dark system theme', () => {
  test.use({ colorScheme: 'dark' });

  test('the landing, account entry and signed-in pages are dark', async ({ page }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');
    await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
    const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await isDark()).toBe(true);
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(10, 10, 11)');
    await expectNoWcagViolations(page);

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(await isDark()).toBe(true);
    await expectNoWcagViolations(page);

    await page.getByPlaceholder('name@example.com').fill(email!);
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await page.getByPlaceholder('Password').fill(password!);
    await submitSignIn(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/app$/);
    expect(await isDark()).toBe(true);
    await page.goto('/app/documents');
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
    expect(await isDark()).toBe(true);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`with a ${scheme} system theme`, () => {
    test.use({ colorScheme: scheme });

    test('the Ask composer shows one soft focus border', async ({ page }) => {
      const email = process.env.E2E_EMAIL;
      const password = process.env.E2E_PASSWORD;
      test.skip(!email || !password, 'CI seed credentials are required for this integration test');
      await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));

      await page.goto('/login');
      await page.getByPlaceholder('name@example.com').fill(email!);
      await page.getByRole('button', { name: /Continue with Email/i }).click();
      await page.getByPlaceholder('Password').fill(password!);
      await submitSignIn(page);
      await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });
      await page.goto('/app/ask');

      const box = page.getByPlaceholder('Message DocBot');
      const wrapper = box.locator('xpath=..');
      await expect(box).toBeVisible();
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
      const unfocusedBorder = await wrapper.evaluate(element => getComputedStyle(element).borderTopColor);

      await box.focus();
      await expect(box).toBeFocused();
      expect(await box.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('none');
      const focused = await wrapper.evaluate(element => {
        const style = getComputedStyle(element);
        return { border: style.borderTopColor, shadow: style.boxShadow };
      });
      expect(focused.border).not.toBe(unfocusedBorder);
      expect(focused.shadow).toBe('none');

      await page.keyboard.type('hello');
      await page.keyboard.press('Tab');
      const send = page.getByRole('button', { name: 'Send message' });
      await expect(send).toBeFocused();
      // The ring is drawn on ::after and fades in, looking like the 2 px outline at a 3 px offset (plan PR 7, Revision 7).
      await page.waitForTimeout(300);
      const ring = await send.evaluate(element => {
        const own = getComputedStyle(element);
        const style = own.outlineStyle === 'none' ? getComputedStyle(element, '::after') : own;
        return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, opacity: style.opacity };
      });
      expect(ring).toEqual({ style: 'solid', width: '2px', offset: '3px', opacity: '1' });
    });

    test('a document title link keeps a visible focus ring, truncated or not (PR 7b code review round 2)', async ({ page, request }) => {
      const email = process.env.E2E_EMAIL;
      const password = process.env.E2E_PASSWORD;
      test.skip(!email || !password, 'CI seed credentials are required for this integration test');
      await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
      await page.goto('/login');
      await page.getByPlaceholder('name@example.com').fill(email!);
      await page.getByRole('button', { name: /Continue with Email/i }).click();
      await page.getByPlaceholder('Password').fill(password!);
      await submitSignIn(page);
      await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });
      // One document of its own, so the list has a title link whatever the other specs left. It uses the page's own
      // session rather than a second sign-in, which the API's 10-a-minute limit would refuse in a full run.
      const headers = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` };
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
      const created = await request.post('/api/v1/documents', { headers, multipart: { file: { name: `focus-ring-${scheme}.png`, mimeType: 'image/png', buffer: png } } });
      expect(created.status()).toBe(201);
      const id = (await created.json()).id;
      try {
        await page.goto('/app/documents');
        const link = page.locator(`a[href="/app/documents/${id}"]`).filter({ visible: true }).first();
        await expect(link).toBeVisible();
        await page.keyboard.press('Tab');
        await link.focus();
        await expect(link).toBeFocused();
        await page.waitForTimeout(300);
        // Either the instant outline, or the faded ring on ::after of a link that does not clip it.
        const ring = await link.evaluate(element => {
          const own = getComputedStyle(element);
          const style = own.outlineStyle === 'none' ? getComputedStyle(element, '::after') : own;
          const clipped = own.outlineStyle === 'none' && own.overflowX !== 'visible';
          return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, clipped };
        });
        expect(ring).toEqual({ style: 'solid', width: '2px', offset: '3px', clipped: false });
      } finally {
        await request.delete(`/api/v1/documents/${id}`, { headers });
      }
    });
  });
}
