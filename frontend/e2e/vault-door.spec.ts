import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { submitSignIn } from './signInSubmit';

// The vault door on the account pages (redesign PR 2).
//
// Accessibility and behaviour checks run in the normal suite. The screenshots are recorded only with
//
//   E2E_SCREENSHOTS=1 npx playwright test vault-door
//
// into evaluation/docbot-redesign/vault/. A recording run stretches the 400 ms and 700 ms waits so the
// error and open states stay on screen long enough to photograph; nothing else about the page changes.

const OUT_DIR = path.resolve(process.cwd(), '..', 'evaluation', 'docbot-redesign', 'vault');
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1366, height: 850 };

async function expectNoWcagViolations(page: Page) {
  await page.addStyleTag({ content: '*, *::before, *::after { animation-duration: 0s !important; transition: none !important; }' });
  await page.waitForTimeout(50);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map(v => ({ id: v.id, impact: v.impact, targets: v.nodes.flatMap(n => n.target) }))).toEqual([]);
}

async function toPasswordStep(page: Page, email: string) {
  await page.getByPlaceholder('name@example.com').fill(email);
  await page.getByRole('button', { name: /Continue with Email/i }).click();
  await expect(page.getByPlaceholder('Password')).toBeVisible();
}

test.describe('the vault door at 1366 x 768', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('a dead verification link, the longest door page, fits without a vertical scroll', async ({ page }) => {
    await page.goto('/verify?token=not-a-real-token');
    await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('the registration confirmation behind the open door fits without a vertical scroll', async ({ page }) => {
    // The confirmation only needs a 201; nothing is created and no email is sent.
    await page.route('**/api/v1/auth/register', route => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ message: 'sent', requires_verification: true }) }));
    await page.goto('/register');
    await toPasswordStep(page, 'someone@example.com');
    await page.getByPlaceholder('Password').fill('Password123!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await expect(page.locator('.safe-stage')).toHaveClass(/safe-settled/);
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('the vault door on a very short screen', () => {
  // About what is left of a laptop at 200% zoom, or a phone on its side, after the browser's own bars.
  test.use({ viewport: { width: 683, height: 280 } });

  test('every part of the registration confirmation can be reached', async ({ page }) => {
    await page.route('**/api/v1/auth/register', route => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ message: 'sent', requires_verification: true }) }));
    await page.goto('/register');
    await toPasswordStep(page, 'someone@example.com');
    await page.getByPlaceholder('Password').fill('Password123!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.locator('.safe-stage')).toHaveClass(/safe-settled/);
    // The card starts inside the screen rather than being centred off the top...
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeInViewport();
    // ...and the rest can be reached with the mouse wheel, as a person would. (Scrolling from code
    // would pass even inside an overflow: hidden box that no one can scroll.)
    const resend = page.getByRole('button', { name: /Resend email/ });
    await page.mouse.move(341, 140);
    for (let i = 0; i < 10 && !(await resend.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight)); i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(100);
    }
    await expect(resend).toBeInViewport();
    await expect(page.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
  });
});

test.describe('the vault door at 390 px', () => {
  test.use({ viewport: MOBILE });

  test('sign-in, register and forgot password have no automated WCAG A/AA violations', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(await page.locator('.vault-door').count()).toBe(1);
    await expect(page.locator('.vault-door')).toHaveAttribute('aria-hidden', 'true');
    await expectNoWcagViolations(page);
    await toPasswordStep(page, 'someone@example.com');
    await page.getByPlaceholder('Password').fill('abcdefgh');
    await expect(page.locator('.vault-door')).toHaveClass(/vault-entering/);
    await expectNoWcagViolations(page);

    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
    await expectNoWcagViolations(page);

    await page.goto('/forgot-password');
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
    await expect(page.locator('.vault-door [data-part="badge-key"]')).toHaveCount(1);
    await expectNoWcagViolations(page);
  });

  test('reset password, email verification and the Google callback sit in the door with no WCAG A/AA violations', async ({ page }) => {
    await page.goto('/reset-password?token=not-a-real-token');
    await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible();
    await page.getByPlaceholder('New password').fill('abcdefgh');
    await expect(page.locator('.vault-door')).toHaveClass(/vault-entering/);
    await expectNoWcagViolations(page);

    // A made-up token is refused, so the page offers a new link.
    await page.getByPlaceholder('New password').fill('NewPass789!');
    await page.getByRole('button', { name: 'Reset password', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'This reset link no longer works' })).toBeVisible();
    await expect(page.locator('[data-part="status-label"]')).toHaveText('INVALID');
    await expectNoWcagViolations(page);

    await page.goto('/verify?token=not-a-real-token');
    await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send a new link' })).toBeVisible();
    await expectNoWcagViolations(page);

    await page.goto('/auth/callback#error=oauth_denied');
    await expect(page.getByRole('heading', { name: 'Sign-in failed' })).toBeVisible();
    await expectNoWcagViolations(page);
  });

  test('every door page fits the screen without a sideways scroll', async ({ page }) => {
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const route of ['/login', '/register', '/forgot-password', '/reset-password?token=x', '/verify', '/auth/callback#error=oauth_denied']) {
      await page.goto(route);
      await expect(page.locator('.safe-stage')).toBeVisible();
      expect(await overflow(), route).toBeLessThanOrEqual(0);
    }
    await page.goto('/register');
    await toPasswordStep(page, 'someone@example.com');
    await page.getByPlaceholder('Password').fill('Password123!');
    expect(await overflow(), 'register, password step').toBeLessThanOrEqual(0);
    await expect(page.locator('aside')).toHaveCount(0);
  });

  test('the whole console can be reached and used from the keyboard', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('name@example.com').focus();
    await page.keyboard.type('someone@example.com');
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder('Password')).toBeFocused();
    await page.keyboard.type('abcdefgh');
    await expect(page.locator('.vault-door')).toHaveClass(/vault-entering/);
    const reached: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      reached.push(await page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName || ''));
    }
    expect(reached.join('|')).toContain('Sign in');
    expect(reached.join('|')).toContain('Forgot password?');
  });
});

test.describe('signing in with the vault door', () => {
  test('a wrong password shakes the door, shows the message and lets you try again', async ({ page }) => {
    await page.goto('/login');
    await toPasswordStep(page, 'nobody-here@example.com');
    await page.getByPlaceholder('Password').fill('WrongPassword1!');
    const response = await submitSignIn(page);
    expect(response.status()).not.toBe(200);
    await expect(page.locator('.vault-door')).toHaveClass(/vault-(error|closed)/);
    await expect(page.locator('.text-destructive')).toBeVisible();
    await expect(page.locator('.vault-door')).toHaveClass(/vault-closed/);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  });

  test('a correct password opens the door and lands on DocBot', async ({ page }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');
    await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
    await page.goto('/login');
    await toPasswordStep(page, email!);
    await page.getByPlaceholder('Password').fill(password!);
    const response = await submitSignIn(page);
    expect(response.status()).toBe(200);
    // Mid-swing, with the room scaled forward, nothing scrolls sideways.
    await expect(page.locator('.safe-stage')).toHaveClass(/safe-open/);
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/app$/);
    // The workspace rises out of the chamber, and the flag is gone from history so a reload does not replay it.
    await expect(page.locator('.vault-entrance')).toHaveCount(1);
    expect(await page.evaluate(() => (history.state as { usr?: unknown } | null)?.usr ?? null)).toBeNull();
  });

  test('under reduced motion, signing in neither moves nor waits, and the app has no entrance', async ({ page }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
    await page.goto('/login');
    await expect(page.locator('.safe-stage')).toHaveClass(/safe-still/);
    await toPasswordStep(page, email!);
    await page.getByPlaceholder('Password').fill(password!);
    const response = await submitSignIn(page);
    expect(response.status()).toBe(200);
    await expect(page).toHaveURL(/\/app$/, { timeout: 2_000 });
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.vault-entrance')).toHaveCount(0);
  });
});

test.describe('recording the vault door', () => {
  test.skip(process.env.E2E_SCREENSHOTS !== '1', 'set E2E_SCREENSHOTS=1 to record screenshots');
  test.describe.configure({ mode: 'serial' });

  for (const size of [{ name: '1366', ...DESKTOP }, { name: '390', ...MOBILE }]) {
    test(`states at ${size.name} px`, async ({ page }) => {
      const email = process.env.E2E_EMAIL;
      const password = process.env.E2E_PASSWORD;
      mkdirSync(OUT_DIR, { recursive: true });
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.addInitScript(() => {
        const original = window.setTimeout.bind(window);
        window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
          original(fn, ms === 700 || ms === 400 ? 30_000 : ms, ...args)) as typeof window.setTimeout;
      });
      const shot = (state: string) => page.screenshot({ path: path.join(OUT_DIR, `vault-${state}-${size.name}.png`), animations: 'disabled' });

      await page.goto('/login');
      await toPasswordStep(page, 'nobody-here@example.com');
      await shot('closed');

      await page.getByPlaceholder('Password').fill('abcdefghij');
      await expect(page.locator('.vault-door')).toHaveClass(/vault-entering/);
      await page.waitForTimeout(200);
      await shot('entering');

      await page.getByPlaceholder('Password').fill('WrongPassword1!');
      await submitSignIn(page);
      await expect(page.locator('.vault-door')).toHaveClass(/vault-error/);
      await shot('error');

      test.skip(!email || !password, 'a seeded account is needed for the open state');
      await page.goto('/login');
      await toPasswordStep(page, email!);
      await page.getByPlaceholder('Password').fill(password!);
      await submitSignIn(page);
      await expect(page.locator('.vault-door')).toHaveClass(/vault-open/);
      // About 300 ms in: the bolts are in and the door is part-way round its left hinge.
      await page.waitForTimeout(420);
      await page.screenshot({ path: path.join(OUT_DIR, `vault-swing-${size.name}.png`), animations: 'allow' });
      await page.waitForTimeout(500);
      await shot('open');

      await page.goto('/register');
      await toPasswordStep(page, 'someone@example.com');
      await page.getByPlaceholder('Password').fill('Password123!');
      await shot('register');
      await page.goto('/forgot-password');
      await expect(page.locator('.safe-stage')).toBeVisible();
      await shot('forgot');
    });
  }
});
