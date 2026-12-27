import { test, expect, type Page } from '@playwright/test';

// Needs only the web app: every page here is public. It works on the development server and on a production build.

const MESSAGE = "This page didn't load";

/** Opens the sign-in page and waits until the service worker handles its requests. */
async function openSignIn(page: Page) {
  await page.goto('/login');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await expect(page.getByPlaceholder('name@example.com')).toBeVisible();
}

/** Navigates inside the single-page app without reloading it. */
async function goInApp(page: Page, path: string) {
  await page.evaluate(url => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** Fails the first `times` requests for a file, and counts them all. */
async function drop(page: Page, file: RegExp, times: number) {
  const seen = { requests: 0 };
  await page.context().route(file, route => {
    // The page's own request and the service worker's for the same file both pass here. Only the second one leaves the browser.
    if (!route.request().serviceWorker()) return route.fallback();
    seen.requests += 1;
    return seen.requests <= times ? route.abort('connectionfailed') : route.fallback();
  });
  return seen;
}

test('a page opens when its own file fails once', async ({ page }) => {
  await openSignIn(page);
  const file = await drop(page, /ForgotPassword/, 1);
  await goInApp(page, '/forgot-password');
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  expect(file.requests).toBe(2);
});

test('a page opens when a file it imports fails once', async ({ page }) => {
  await openSignIn(page);
  const dev = await page.locator('script[src="/@vite/client"]').count() > 0;
  // The build puts a page's own components in the page's file, so there it is a file that pages share.
  const file = await drop(page, dev ? /landing\/FloatingTiles/ : /assets\/arrow-left-/, 1);
  await goInApp(page, dev ? '/' : '/forgot-password');
  await expect(page.getByRole('heading', { name: dev ? /Ask your documents/ : 'Forgot your password?' })).toBeVisible();
  expect(file.requests).toBe(2);
});

test('a page that fails twice says so, and Reload opens it', async ({ page }) => {
  await openSignIn(page);
  const file = await drop(page, /ForgotPassword/, 2);
  await goInApp(page, '/forgot-password');
  await expect(page.getByRole('heading', { name: MESSAGE })).toBeVisible();
  expect(file.requests).toBe(2);
  await goInApp(page, '/login');
  await expect(page.getByPlaceholder('name@example.com')).toBeVisible();
  await goInApp(page, '/forgot-password');
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await expect(page).toHaveURL(/\/forgot-password$/);
});
