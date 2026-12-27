import { test, expect, type Page } from '@playwright/test';
import { dublinDate } from './dublinDate';
import { submitSignIn } from './signInSubmit';

// These tests run against the real frontend dev server (which proxies /api to
// the backend). Tests 1–2 are pure UI; tests 3–4 exercise the real backend
// (register + login) so they require the API to be running.

test.describe('DocVault auth flow', () => {
  test('login page renders the email step', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.getByPlaceholder('name@example.com')).toBeVisible();
    await expect(page.getByRole('button', { name: /Continue with Email/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Continue with Google/i })).toHaveCount(0);
  });

  test('advances from email to the password step', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('name@example.com').fill('someone@example.com');
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await expect(page.getByPlaceholder('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('registration shows the "check your email" screen', async ({ page }) => {
    await page.goto('/register');
    await page.getByPlaceholder('name@example.com').fill(`e2e-${Date.now()}@example.com`);
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await page.getByPlaceholder('Full name').fill('E2E Tester');
    await page.getByPlaceholder('Password').fill('TestPass123!');
    await page.getByRole('button', { name: 'Create account' }).click();
    // The current flow requires email verification before sign-in.
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible({ timeout: 10000 });
  });

  test('invalid login surfaces an error', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('name@example.com').fill(`nobody-${Date.now()}@example.com`);
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await page.getByPlaceholder('Password').fill('wrongpassword123');
    await submitSignIn(page);
    await expect(page.getByText(/Invalid email or password/i)).toBeVisible({ timeout: 10000 });
  });

  test('verified user can sign in and open the protected document dashboard', async ({ page }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    await page.goto('/login');
    await page.getByPlaceholder('name@example.com').fill(email!);
    await page.getByRole('button', { name: /Continue with Email/i }).click();
    await page.getByPlaceholder('Password').fill(password!);
    await submitSignIn(page);

    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible({ timeout: 10000 });
  });
});

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByPlaceholder('name@example.com').fill(email);
  await page.getByRole('button', { name: /Continue with Email/i }).click();
  await page.getByPlaceholder('Password').fill(password);
  await submitSignIn(page);
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10000 });
}

/** Navigate inside the single-page app without reloading it. */
async function goInApp(page: Page, path: string) {
  await page.evaluate(url => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

// A deterministic, high-contrast PNG drawn in a separate page, so the page under test keeps its state.
async function billImage(page: Page, { due = '23 November 2026', euros = '123.47' } = {}): Promise<Buffer> {
  const fixture = await page.context().newPage();
  try {
    await fixture.setViewportSize({ width: 1200, height: 500 });
    await fixture.setContent(`
      <main id="ocr-fixture" style="width:1100px;height:360px;padding:45px;background:#fff;color:#000;font:40px/1.5 Arial,sans-serif">
        Electricity bill<br>
        Total amount due: EUR ${euros}<br>
        Billing period: 1 October 2026 to 31 October 2026<br>
        Payment due date: ${due}
      </main>
    `);
    return await fixture.locator('#ocr-fixture').screenshot({ animations: 'disabled' });
  } finally {
    await fixture.close();
  }
}

/** Upload the bill fixture and leave its document detail open. Returns the document id. */
async function uploadBillImage(page: Page, image: Buffer, fileName = 'playwright-bill.png'): Promise<string> {
  await goInApp(page, '/app/upload');
  await expect(page.getByRole('heading', { name: 'Upload Documents' })).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: fileName,
    mimeType: 'image/png',
    buffer: image,
  });
  await expect(page.getByText(fileName)).toBeVisible();

  const uploadResponse = page.waitForResponse(response =>
    response.url().endsWith('/api/v1/documents') && response.request().method() === 'POST'
  );
  await page.getByRole('main').getByRole('button', { name: 'Upload', exact: true }).click();
  const response = await uploadResponse;
  expect(response.status()).toBe(201);
  const id = (await response.json()).id as string;

  await expect(page.getByRole('heading', { name: 'Upload Complete!' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: fileName }).click();
  return id;
}

async function deleteDocument(page: Page, id: string) {
  await page.evaluate(async (documentId) => {
    await fetch(`/api/v1/documents/${documentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });
  }, id);
}

test('a file that cannot be read shows the failed state and can be tried again', async ({ page }) => {
  const { E2E_EMAIL: email, E2E_PASSWORD: password } = process.env;
  test.skip(!email || !password, 'CI seed credentials are required for this integration test');
  await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
  await signIn(page, email!, password!);
  const headers = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` };
  const upload = await page.request.post('/api/v1/documents', {
    headers,
    multipart: { file: { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n' + 'x'.repeat(4096)) } },
  });
  expect(upload.status()).toBe(201);
  const { id } = await upload.json();
  const url = `/api/v1/documents/${id}`;
  const status = async () => (await (await page.request.get(url, { headers })).json()).processing_status;
  try {
    await expect.poll(status, { timeout: 10_000 }).toBe('failed');
    await goInApp(page, `/app/documents/${id}`);
    await expect(page.getByRole('heading', { name: 'Could not read this file' })).toBeVisible();
    const retry = page.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeEnabled();
    const response = page.waitForResponse(r => r.url().endsWith(`${url}/reprocess`) && r.request().method() === 'POST');
    await retry.click();
    const result = await response;
    expect(result.ok()).toBeTruthy();
    expect(['pending', 'processing', 'failed']).toContain((await result.json()).processing_status);
    await expect.poll(status, { timeout: 10_000 }).toBe('failed');
    await expect(page.getByText(/It failed again, so the file itself may be damaged. Try uploading a clearer copy\./)).toBeVisible();
    await expect(retry).toBeFocused();
  } finally {
    await deleteDocument(page, id);
  }
});

/** The seeded accounts persist between runs, so remove their saved housemates. */
async function clearHousemates(page: Page) {
  await page.evaluate(async () => {
    const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
    const list = await (await fetch('/api/v1/housemates', { headers })).json();
    for (const housemate of list) {
      await fetch(`/api/v1/housemates/${housemate.id}`, { method: 'DELETE', headers });
    }
  });
}

test.describe('Bill review and split', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('docvault-onboarding-done', '1');
      localStorage.setItem('docvault-first-upload', '1');
    });
  });

  test('verified user can review a bill image against its OCR evidence', async ({ page }) => {
    test.setTimeout(120_000);
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    const image = await billImage(page);
    await signIn(page, email!, password!);
    await clearHousemates(page);

    let documentId: string | undefined;
    try {
      documentId = await uploadBillImage(page, image);
      const review = page.getByRole('region', { name: 'Bill review' });
      await expect(review).toContainText('€123.47', { timeout: 30_000 });
      await expect(review).toContainText('1 October 2026 – 31 October 2026');
      await expect(review.getByText('23 November 2026', { exact: true })).toBeVisible();
      await page.getByText('Extracted Text').click();
      const transcript = (await page.locator('pre').innerText()).split(/\r?\n/);
      const quotes = review.locator('blockquote');
      await expect(quotes).toHaveCount(3);
      for (const quote of await quotes.all()) {
        const line = Number((await quote.locator('span').innerText()).replace('OCR line ', ''));
        expect(await quote.locator('p').innerText()).toBe(transcript[line - 1]);
      }

      await review.getByRole('button', { name: 'Review and confirm' }).click();
      await review.getByLabel('Amount due (€)').fill('125.00');
      await review.getByRole('button', { name: 'View original bill' }).click();
      await page.getByRole('button', { name: 'Summary', exact: true }).click();
      await expect(review.getByLabel('Amount due (€)')).toHaveValue('125.00');
      await review.getByRole('button', { name: 'Check values' }).click();
      await expect(review).toContainText('OCR read: €123.47');
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 1');
      await page.reload();
      await expect(review).toContainText('Confirmed · revision 1', { timeout: 30_000 });
      await expect(review).toContainText('€125.00');
      await expect(review).toContainText('Corrected from €123.47');
      await expect(review.locator('blockquote')).toHaveCount(3);

      const split = page.getByRole('region', { name: 'Bill split' });
      await split.getByRole('button', { name: 'Split this bill' }).click();
      for (const name of ['Aoife', 'Ben', 'Chidi', 'Dara']) {
        await split.getByLabel('Add a housemate').fill(name);
        await split.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(split.getByRole('checkbox', { name })).toBeChecked();
      }
      await split.getByRole('button', { name: 'Calculate shares' }).click();
      await expect(split).toContainText('Equal split of €125.00 from revision 1');
      await expect(split).toContainText('The total divides exactly.');
      await split.getByRole('button', { name: 'Save split' }).click();
      await expect(split).toContainText('Saved · split 1');

      // Confirm the amount the bill states as revision 2: the saved split becomes stale.
      await review.getByRole('button', { name: 'Edit confirmed values' }).click();
      await review.getByLabel('Amount due (€)').fill('123.47');
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 2');
      await expect(split).toContainText('The confirmed bill is now revision 2 (€123.47). This split uses revision 1 and was not recalculated.');
      await expect(split).toContainText('Contributions total €125.00.');

      // The December acceptance case.
      await split.getByRole('button', { name: 'Split again' }).click();
      await split.getByRole('button', { name: 'Calculate shares' }).click();
      await expect(split.getByRole('listitem')).toHaveText([/Aoife.*€30\.87/, /Ben.*€30\.87/, /Chidi.*€30\.87/, /Dara.*€30\.86/]);
      await expect(split).toContainText('3 leftover cents went one each to the first 3 people in this order.');
      await expect(split).toContainText('Contributions total €123.47, the confirmed amount.');
      await split.getByRole('button', { name: 'Save split' }).click();
      await expect(split).toContainText('Saved · split 2');
      await page.reload();
      await expect(split).toContainText('Saved · split 2', { timeout: 30_000 });
      await expect(split.getByRole('listitem')).toHaveCount(4);
      await expect(split).toContainText('Contributions total €123.47.');
    } finally {
      if (documentId) await deleteDocument(page, documentId);
      await clearHousemates(page);
    }
  });

  test("a second account in the same browser never sees the first account's housemates", async ({ page }) => {
    test.setTimeout(120_000);
    const emailA = process.env.E2E_EMAIL;
    const passwordA = process.env.E2E_PASSWORD;
    const emailB = process.env.E2E_EMAIL_2;
    const passwordB = process.env.E2E_PASSWORD_2;
    test.skip(!emailA || !passwordA || !emailB || !passwordB, 'Two seeded accounts are required for this scenario');

    const image = await billImage(page);
    const confirmUnchanged = async () => {
      const review = page.getByRole('region', { name: 'Bill review' });
      await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 1');
    };

    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let routeInstalled = false;
    let documentA: string | undefined;
    let documentB: string | undefined;
    try {
      // 1. Account A saves two housemates.
      await signIn(page, emailA!, passwordA!);
      await clearHousemates(page);
      // One full navigation once the service worker is registered, so the worker controls this page.
      // Without it a worker that stores API responses would never see this page's requests.
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10000 });
      documentA = await uploadBillImage(page, image);
      await confirmUnchanged();
      const aUrl = new URL(page.url()).pathname;
      const splitA = page.getByRole('region', { name: 'Bill split' });
      await splitA.getByRole('button', { name: 'Split this bill' }).click();
      for (const name of ['Aoife', 'Ben']) {
        await splitA.getByLabel('Add a housemate').fill(name);
        await splitA.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(splitA.getByRole('checkbox', { name })).toBeChecked();
      }
      await splitA.getByRole('button', { name: 'Calculate shares' }).click();
      await splitA.getByRole('button', { name: 'Save split' }).click();
      await expect(splitA).toContainText('Saved · split 1');
      await expect(splitA).toContainText('Aoife');

      // 2. Mark this page so a reload would be noticed.
      await page.evaluate(() => { (window as unknown as { __sameSession: boolean }).__sameSession = true; });

      // 3. Log out through the user menu, not by navigation.
      await page.getByRole('button', { name: new RegExp(emailA!) }).click();
      await page.getByRole('button', { name: 'Log out' }).click();

      // 4. Hold B's housemate list.
      await page.route('**/api/v1/housemates', route =>
        route.request().method() === 'GET' ? held.then(() => route.continue()) : route.continue());
      routeInstalled = true;

      // 5. Sign in as B through the login form, in the same page.
      await goInApp(page, '/login');
      await page.getByPlaceholder('name@example.com').fill(emailB!);
      await page.getByRole('button', { name: /Continue with Email/i }).click();
      await page.getByPlaceholder('Password').fill(passwordB!);
      await submitSignIn(page);
      await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10000 });
      expect(await page.evaluate(() => (window as unknown as { __sameSession?: boolean }).__sameSession)).toBe(true);

      // 6. B uploads and opens a bill; while B's list is held nothing of A's is shown.
      documentB = await uploadBillImage(page, image);
      await confirmUnchanged();
      const splitB = page.getByRole('region', { name: 'Bill split' });
      await splitB.getByRole('button', { name: 'Split this bill' }).click();
      await expect(splitB).toContainText('Loading your housemates…');
      await expect(page.getByText('Aoife')).toHaveCount(0);
      await expect(page.getByText('Ben', { exact: true })).toHaveCount(0);

      // 7. Release B's list: it is empty, and still nothing of A's.
      release();
      await expect(splitB).toContainText('Add the people who share this bill.');
      await expect(page.getByText('Aoife')).toHaveCount(0);
      await expect(page.getByText('Ben', { exact: true })).toHaveCount(0);

      // 8. Back to A's document URL without reloading, with A's document request held in flight:
      // nothing of A's document or housemates may be shown to B while it is held, or after it ends.
      let releaseDocument!: () => void;
      const heldDocument = new Promise<void>(resolve => { releaseDocument = resolve; });
      const documentPattern = `**/api/v1/documents/${documentA}`;
      await page.route(documentPattern, route =>
        route.request().method() === 'GET' ? heldDocument.then(() => route.continue()) : route.continue());
      try {
        const documentRequest = page.waitForResponse(response =>
          response.url().includes(`/api/v1/documents/${documentA}`) && response.request().method() === 'GET');
        await goInApp(page, aUrl);
        await page.waitForTimeout(500);
        await expect(page.getByRole('region', { name: 'Bill split' })).toHaveCount(0);
        await expect(page.getByText('Aoife')).toHaveCount(0);
        await expect(page.getByText('Saved · split 1')).toHaveCount(0);
        releaseDocument();
        const documentResponse = await documentRequest;
        expect(documentResponse.status()).toBe(404);
        await expect(page.getByRole('region', { name: 'Bill split' })).toHaveCount(0);
        await expect(page.getByText('Aoife')).toHaveCount(0);
      } finally {
        releaseDocument();
        await page.unroute(documentPattern);
      }

      // 9. The service worker controls this page and stores no API responses.
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
      const stored = await page.evaluate(async () => {
        const urls: string[] = [];
        for (const name of await caches.keys()) {
          for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
        }
        return urls;
      });
      expect(stored.filter(url => url.includes('/api/'))).toEqual([]);
    } finally {
      release();
      if (routeInstalled) await page.unroute('**/api/v1/housemates');
      // Clean up as best effort, so a cleanup problem never hides the failure that ended the test.
      try {
        if (documentB) await deleteDocument(page, documentB);
        // The login page redirects a signed-in user, so sign out of whichever account is open first.
        await page.evaluate(() => {
          localStorage.removeItem('token');
          localStorage.removeItem('refresh_token');
        });
        await signIn(page, emailA!, passwordA!);
        await clearHousemates(page);
        if (documentA) await deleteDocument(page, documentA);
      } catch (error) {
        console.error('Clean-up after the two-account scenario failed:', error);
      }
    }
  });

  test('an approved reminder is saved once and a changed bill leaves a proposal unsaved', async ({ page }) => {
    test.setTimeout(120_000);
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    const image = await billImage(page);
    await signIn(page, email!, password!);

    // Approve the proposal named in `index` of the document's proposals through the API, `count` times at once.
    const approveThroughApi = (count: number, index: number) =>
      page.evaluate(async ({ count, index }) => {
        const headers = { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' };
        const id = location.pathname.split('/').pop();
        const doc = await (await fetch(`/api/v1/documents/${id}`, { headers })).json();
        const proposal = doc.reminder_proposals[index];
        const url = `/api/v1/documents/${id}/reminder-proposals/${proposal.id}/approve`;
        const body = JSON.stringify({ reviewed: proposal.details });
        const again = await Promise.all(Array.from({ length: count }, () => fetch(url, { method: 'POST', headers, body })));
        const bodies = await Promise.all(again.map(r => r.json()));
        return {
          statuses: again.map(r => r.status),
          codes: bodies.map(b => b.detail?.code ?? null),
          reminders: bodies.map(b => b.reminder?.id ?? null),
          first: proposal.reminder?.id ?? null,
        };
      }, { count, index });

    let documentId: string | undefined;
    try {
      documentId = await uploadBillImage(page, image);
      const review = page.getByRole('region', { name: 'Bill review' });
      await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 1');

      const reminder = page.getByRole('region', { name: 'Reminder' });
      await expect(reminder.getByText('No reminder yet', { exact: true })).toBeVisible();
      await expect(reminder.getByText('No split is saved for this bill, so none will be included.')).toBeVisible();
      await reminder.getByRole('button', { name: 'Propose reminder' }).click();
      await expect(reminder.getByRole('alert')).toHaveText('How many days before the due date should the reminder be?');

      await reminder.getByLabel('Days before the due date').fill('2');
      await reminder.getByRole('button', { name: 'Propose reminder' }).click();
      await expect(reminder.getByText('Approve this reminder', { exact: true })).toBeVisible();
      await expect(reminder.getByText('€123.47 (revision 1)', { exact: true })).toBeVisible();
      await expect(reminder.getByText('21 November 2026', { exact: true })).toBeVisible();
      await expect(reminder.getByText('(2 days before the due date)', { exact: true })).toBeVisible();
      await expect(reminder.getByText('No split is included.', { exact: true })).toBeVisible();

      await reminder.getByRole('button', { name: 'Approve and save' }).click();
      await expect(reminder.getByText('Saved · reminder for 21 November 2026', { exact: true })).toBeVisible();
      await page.reload();
      await expect(reminder.getByText('Saved · reminder for 21 November 2026', { exact: true })).toBeVisible({ timeout: 30_000 });
      const history = reminder.getByRole('group', { name: 'History' });
      await expect(history).toContainText('Proposed by you');
      await expect(history).toContainText('Saved ·');

      const repeated = await approveThroughApi(2, 0);
      expect(repeated.statuses).toEqual([200, 200]);
      expect(repeated.reminders).toEqual([repeated.first, repeated.first]);

      await reminder.getByRole('button', { name: 'Propose a different reminder' }).click();
      await reminder.getByLabel('Days before the due date').fill('5');
      await reminder.getByRole('button', { name: 'Propose reminder' }).click();
      await expect(reminder.getByText('Proposal 2 · not saved yet', { exact: true })).toBeVisible();
      await expect(reminder.getByText('18 November 2026', { exact: true })).toBeVisible();

      await review.getByRole('button', { name: 'Edit confirmed values' }).click();
      await review.getByLabel('Amount due (€)').fill('125.00');
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 2');

      await expect(reminder).toContainText(
        'Proposal 2 is out of date and was not saved. The confirmed bill changed after it was proposed. Your saved reminder is unchanged.',
      );
      await expect(reminder.getByText('Saved · reminder for 21 November 2026', { exact: true })).toBeVisible();
      await expect(reminder).toContainText(
        'The confirmed bill changed after it was proposed. This reminder still shows the values it was saved with.',
      );
      await expect(reminder.getByRole('button', { name: 'Approve and save' })).toHaveCount(0);
      await reminder.getByRole('button', { name: 'Propose a different reminder' }).click();
      await expect(reminder).toContainText('Reminder for €125.00, due 23 November 2026 (revision 2)');
      await expect(reminder.getByRole('group', { name: 'Current saved reminder' })).toBeVisible();

      // Approve proposal 2 (the newest, first in the list) through the API: refused, and nothing is saved.
      const refused = await approveThroughApi(1, 0);
      expect(refused.statuses).toEqual([409]);
      expect(refused.codes).toEqual(['proposal_stale']);
      const after = await page.evaluate(async () => {
        const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
        const id = location.pathname.split('/').pop();
        const doc = await (await fetch(`/api/v1/documents/${id}`, { headers })).json();
        return doc.reminder_proposals.map((p: { proposal_number: number; reminder: { id: string } | null }) => ({
          number: p.proposal_number,
          reminder: p.reminder?.id ?? null,
        }));
      });
      expect(after).toEqual([{ number: 2, reminder: null }, { number: 1, reminder: repeated.first }]);
    } finally {
      if (documentId) await deleteDocument(page, documentId);
    }
  });

  test('the assistant answers from a confirmed bill and leaves approval to the owner', async ({ page }) => {
    test.setTimeout(120_000);
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    const due = dublinDate(20).text;
    const remindOn = dublinDate(18).text;
    const image = await billImage(page, { due });
    await signIn(page, email!, password!);
    await clearHousemates(page);

    const say = async (text: string) => {
      await page.getByPlaceholder('Message DocBot').fill(text);
      await page.getByRole('button', { name: 'Send message' }).click();
    };

    // A name no other run or scenario uses, so a bill left behind by a crashed run cannot match the title too.
    const stamp = Date.now();
    const fileName = `playwright-assistant-${stamp}.png`;
    let documentId: string | undefined;
    let conversationId: string | undefined;
    try {
      documentId = await uploadBillImage(page, image, fileName);
      const review = page.getByRole('region', { name: 'Bill review' });
      await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 1');

      // Name the bill by its title, which is unique to this run, so the request holds when the account has other bills.
      // Processing turns the file name into a title without its extension, e.g. "Playwright assistant 1763...".
      const title = ((await page.getByRole('heading', { name: new RegExp(`playwright[- ]assistant[- ]${stamp}`, 'i') }).first().textContent()) ?? '').trim();
      expect(title).not.toBe('');

      await goInApp(page, '/app/ask');
      await say(`How much is ${title} and when is it due?`);
      // /app/ask keeps this session's thread in sessionStorage instead of moving to /app/ask/{id}.
      await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).find(key => key.startsWith('docbot-thread:')) ?? null)).not.toBeNull();
      conversationId = await page.evaluate(() => {
        const key = Object.keys(sessionStorage).find(name => name.startsWith('docbot-thread:'))!;
        return sessionStorage.getItem(key)!;
      });
      expect(conversationId).toMatch(/^[0-9a-f-]{36}$/);
      const facts = page.getByRole('region', { name: 'Bill facts' });
      await expect(facts).toContainText('Confirmed · revision 1', { timeout: 30_000 });
      await expect(facts).toContainText('€123.47');
      await expect(facts).toContainText(due);

      await say('Split it between the four of us.');
      await expect(page.getByText('You have no saved housemates yet.')).toBeVisible({ timeout: 30_000 });

      await say("Remind me two days before it's due.");
      const proposal = page.getByRole('region', { name: 'Reminder proposal' });
      await expect(proposal).toContainText('not saved yet', { timeout: 30_000 });
      await expect(proposal.getByText(remindOn, { exact: true })).toBeVisible();

      await say('Pay this bill for me.');
      await expect(page.getByText("I can't pay bills or move money.")).toBeVisible({ timeout: 30_000 });

      await say('Draft a question for the supplier about the amount due.');
      const draft = page.getByRole('region', { name: 'Enquiry draft' });
      await expect(draft).toBeVisible({ timeout: 30_000 });
      await expect(draft.getByLabel('Draft to edit')).toHaveValue(/I have a question about the amount due/);

      // Nothing is saved until the owner decides, here in the bill's own panel. The next test approves on the card.
      await proposal.getByRole('button', { name: 'Open bill' }).click();
      const reminder = page.getByRole('region', { name: 'Reminder' });
      await expect(reminder.getByText('Approve this reminder', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(reminder.getByRole('group', { name: 'History' })).toContainText('Proposed by DocBot');
      await reminder.getByRole('button', { name: 'Approve and save' }).click();
      await expect(reminder.getByText(`Saved · reminder for ${remindOn}`, { exact: true })).toBeVisible();
    } finally {
      // The seeded account persists: leave no bill, housemates or chat behind for the next scenario.
      if (conversationId) {
        await page.evaluate(async id => {
          await fetch(`/api/v1/conversations/${id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
          });
        }, conversationId);
      }
      if (documentId) await deleteDocument(page, documentId);
      await clearHousemates(page);
    }
  });

  test('a reminder approved on its card in the chat is saved once, and the card and its steps are the same after a reload', async ({ page }) => {
    test.setTimeout(120_000);
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    const due = dublinDate(20).text;
    const remindOn = dublinDate(18).text;
    const image = await billImage(page, { due });
    await signIn(page, email!, password!);
    const stamp = Date.now();
    let documentId: string | undefined;
    let conversationId: string | null = null;
    try {
      documentId = await uploadBillImage(page, image, `playwright-card-${stamp}.png`);
      const review = page.getByRole('region', { name: 'Bill review' });
      await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      await expect(review).toContainText('Confirmed · revision 1');
      const title = ((await page.getByRole('heading', { name: new RegExp(`playwright[- ]card[- ]${stamp}`, 'i') }).first().textContent()) ?? '').trim();

      await goInApp(page, '/app/ask');
      await page.getByPlaceholder('Message DocBot').fill(`Remind me two days before ${title} is due.`);
      await page.getByRole('button', { name: 'Send message' }).click();
      const card = page.getByRole('region', { name: 'Reminder proposal' });
      await expect(card.getByText('Proposal 1 · not saved yet', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(card).toContainText(title);
      conversationId = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(key => key.startsWith('docbot-thread:')) ?? ''));

      // The steps say what the server did. They sit below the card and leave its buttons on screen.
      const summary = page.getByText('How DocBot did this · 3 steps');
      const steps = page.locator('details', { has: summary });
      const did = ['Worked out what you asked by matching key words.', `Read the confirmed ${title}, revision 1.`, 'Prepared reminder proposal 1 for your approval.'];
      for (const text of did) await expect(steps.getByRole('listitem').filter({ hasText: text })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Approve and save' })).toBeInViewport();
      expect((await summary.boundingBox())!.y).toBeGreaterThan((await card.boundingBox())!.y);

      await card.getByRole('button', { name: 'Approve and save' }).click();
      const saved = card.getByText(`Saved · reminder for ${remindOn}`, { exact: true });
      await expect(saved).toBeVisible();
      await expect(card.getByRole('button', { name: 'Approve and save' })).toHaveCount(0);
      await page.reload();
      await expect(saved).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText('Requires approval')).toHaveCount(0);
      expect(await steps.getByRole('listitem').allInnerTexts()).toEqual(did.map(text => expect.stringContaining(text)));

      // By keyboard: Enter closes and opens the steps, and Tab reaches the document inside them.
      await summary.focus();
      await page.keyboard.press('Enter');
      await expect(steps.getByRole('list')).toBeHidden();
      await page.keyboard.press('Enter');
      await expect(steps.getByRole('list')).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(steps.getByRole('link', { name: title })).toBeFocused();

      await card.getByRole('button', { name: 'Open bill' }).click();
      await expect(page).toHaveURL(new RegExp(`/app/documents/${documentId}\\?tab=info#bill-reminder-heading$`));
      const reminder = page.getByRole('region', { name: 'Reminder', exact: true });
      await expect(reminder.getByText(`Saved · reminder for ${remindOn}`, { exact: true })).toBeInViewport({ timeout: 30_000 });
      await expect(reminder.getByRole('heading', { name: 'Reminder', exact: true })).toBeFocused();
      const proposals = await page.evaluate(async id => {
        const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
        return (await (await fetch(`/api/v1/documents/${id}`, { headers })).json()).reminder_proposals;
      }, documentId);
      expect(proposals).toHaveLength(1);
      expect(proposals[0].reminder).not.toBeNull();
      expect(proposals[0].history.map((h: { event: string }) => h.event)).toEqual(['proposed', 'approved', 'saved']);
    } finally {
      if (conversationId) {
        await page.evaluate(async id => {
          await fetch(`/api/v1/conversations/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
        }, conversationId);
      }
      if (documentId) await deleteDocument(page, documentId);
    }
  });

  test('two bills with one title answer from their own chats, and a late reply stays with its bill', async ({ page }) => {
    test.setTimeout(120_000);
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');

    const images = [await billImage(page, { euros: '45.00' }), await billImage(page, { euros: '80.10' })];
    await signIn(page, email!, password!);
    const headers = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` };
    const box = page.getByPlaceholder('Ask a question about this document...');
    const facts = page.getByRole('region', { name: 'Bill facts' });
    const openAsk = async (id: string) => {
      await goInApp(page, `/app/documents/${id}`);
      await page.getByRole('button', { name: 'Ask AI' }).click();
      await expect(box).toBeEnabled();
    };
    const ids: string[] = [];
    try {
      for (const image of images) {
        const id = await uploadBillImage(page, image, `playwright-same-title-${Date.now()}.png`);
        ids.push(id);
        await expect(page.getByRole('region', { name: 'Bill review' })).toBeVisible({ timeout: 30_000 });
        expect((await page.request.patch(`/api/v1/documents/${id}`, { headers, data: { title: 'Same title bill' } })).ok()).toBe(true);
      }
      await page.reload();
      const [first, second] = ids;

      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/v1/conversations/*/messages', async route => { await held; await route.continue(); }, { times: 1 });
      await openAsk(first);
      const asked = page.waitForRequest(request => request.url().endsWith('/messages'));
      await box.fill('How much is this bill?');
      await box.press('Enter');
      await asked;
      await openAsk(second);
      const late = page.waitForResponse(response => response.url().endsWith('/messages'));
      release();
      expect((await late).status()).toBe(200);
      await box.fill('How much is this bill?');
      await box.press('Enter');
      await expect(facts).toContainText('€80.10', { timeout: 30_000 });
      await expect(page.getByRole('main')).not.toContainText('€45.00');

      await openAsk(first);
      await expect(facts).toContainText('€45.00');
      await expect(page.getByRole('main')).not.toContainText('€80.10');
    } finally {
      for (const id of ids) await deleteDocument(page, id);
    }
  });

  test('a bill split by days at home is saved with each person’s days', async ({ page }) => {
    test.setTimeout(120_000);
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'Seed a verified account for the bill scenario');

    const image = await billImage(page);
    await signIn(page, email!, password!);
    await clearHousemates(page);
    let id: string | undefined;
    try {
      id = await uploadBillImage(page, image, 'attendance-bill.png');
      const review = page.getByRole('region', { name: 'Bill review' });
      await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
      await review.getByRole('button', { name: 'Check values' }).click();
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      const split = page.getByRole('region', { name: 'Bill split' });
      await split.getByRole('button', { name: 'Split this bill' }).click();
      await split.getByRole('radio', { name: 'Split by days at home' }).check();
      for (const name of ['Aoife', 'Ben', 'Chidi', 'Dara']) {
        await split.getByLabel('Add a housemate').fill(name);
        await split.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(split.getByLabel(`Days at home for ${name}`)).toHaveValue('31');
      }
      await split.getByLabel('Days at home for Ben').fill('17');
      await split.getByRole('button', { name: 'Calculate shares' }).click();
      await expect(split.getByRole('listitem')).toHaveText([
        /Aoife, 31 days at home.*€34\.80/, /Ben, 17 days at home.*€19\.08/,
        /Chidi, 31 days at home.*€34\.80/, /Dara, 31 days at home.*€34\.79/,
      ]);
      await expect(split).toContainText('Contributions total €123.47, the confirmed amount.');
      await split.getByRole('button', { name: 'Save split' }).click();
      await expect(split).toContainText('Saved · split 1');
      await page.reload();
      await expect(split).toContainText('Split by days at home');
      await expect(split).toContainText('Ben, 17 days at home');
      await expect(split).toContainText('€19.08');

      const reminder = page.getByRole('region', { name: 'Reminder' });
      await reminder.getByLabel('Days before the due date').fill('2');
      await reminder.getByRole('button', { name: 'Propose reminder' }).click();
      const ben = reminder.getByRole('listitem').filter({ hasText: 'Ben, 17 days at home' });
      await expect(ben).toContainText('€19.08');
      await reminder.getByRole('button', { name: 'Approve and save' }).click();
      await expect(reminder).toContainText('Saved · reminder for 21 November 2026');
      await page.reload();
      await expect(ben).toContainText('€19.08');
    } finally {
      if (id) await deleteDocument(page, id);
      await clearHousemates(page);
    }
  });
});
