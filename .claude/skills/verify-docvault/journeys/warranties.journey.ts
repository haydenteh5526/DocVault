// Feature: warranties (features/warranties.md).
import { account, api, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

// The manual text e2e_smoke.py uses: a 2-year warranty from 15 January 2026, so it expires 15 January 2028.
const MANUAL = [
  'ACME WashMaster 3000 User Manual', 'Model: WM-3000  Brand: ACME', 'Wash cotton garments at 40 degrees Celsius.',
  'Warranty: This product is covered by a 2 year warranty', 'from the date of purchase. Purchased 15 January 2026.',
];

type Warranty = { id: string; document_id: string; document_title: string; expiry_date: string | null };

test('a manual with warranty wording appears on Warranties with its expiry date', async ({ page }) => {
  const proof = evidence(page, 'warranties');
  await skipOnboarding(page);
  const image = await textImage(page, MANUAL);
  await signIn(page, account(1));

  let id: string | undefined;
  try {
    id = await uploadThroughPage(page, image, `verify-warranty-${test.info().project.name}-${Date.now()}.png`);
    await waitProcessed(page, id);
    const stored = await api<{ document_type: string | null; title: string }>(page, `/api/v1/documents/${id}`);
    const warranties = await api<Warranty[]>(page, '/api/v1/warranties');
    const mine = warranties.body.find(w => w.document_id === id);
    proof.record('stored', { id, document_type: stored.body.document_type, warranty: mine ?? null });
    expect(mine, `no warranty was created (document_type ${stored.body.document_type})`).toBeTruthy();
    expect(mine!.expiry_date).toBe('2028-01-15');

    await goInApp(page, '/app/warranties');
    const row = page.getByRole('link', { name: mine!.document_title, exact: true });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Expires 15 January 2028').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add warranty expiry to calendar' }).first()).toBeVisible();
    await proof.shot('warranties-list');

    await row.click();
    await expect(page).toHaveURL(new RegExp(`/app/documents/${id}$`));
    await proof.shot('warranty-document');
  } finally {
    await deleteDocument(page, id);
  }
});
