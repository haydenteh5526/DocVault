// Feature: upload and extraction (features/upload-extraction.md).
import { account, api, billLines, deleteDocument, evidence, expect, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

test('a bill uploaded on the Upload page is read and its fields are shown with OCR evidence', async ({ page }) => {
  const proof = evidence(page, 'upload-extraction');
  await skipOnboarding(page);
  const image = await textImage(page, billLines());
  await signIn(page, account(1));

  const fileName = `verify-upload-${test.info().project.name}-${Date.now()}.png`;
  let id: string | undefined;
  try {
    id = await uploadThroughPage(page, image, fileName, proof.shot);
    await waitProcessed(page, id);

    // Extraction shown to the user: the Bill review panel quotes the OCR lines it read.
    const review = page.getByRole('region', { name: 'Bill review' });
    await expect(review).toContainText('€123.47', { timeout: 30_000 });
    await expect(review).toContainText('1 October 2026 – 31 October 2026');
    await expect(review.getByText('23 November 2026', { exact: true })).toBeVisible();
    await expect(review.locator('blockquote')).toHaveCount(3);
    await proof.shot('document-bill-review');

    await page.getByText('Extracted Text').click();
    await expect(page.locator('pre')).toContainText('Total amount due');
    await proof.shot('document-extracted-text');

    // Side effect: the stored document, read back through the API.
    const stored = await api<Record<string, unknown>>(page, `/api/v1/documents/${id}`);
    expect(stored.status).toBe(200);
    expect(stored.body.processing_status).toBe('complete');
    proof.record('stored-document', {
      id, status: stored.status, title: stored.body.title, processing_status: stored.body.processing_status,
      document_type: stored.body.document_type, raw_text_has_amount: String(stored.body.raw_text ?? '').includes('123.47'),
    });
  } finally {
    await deleteDocument(page, id);
  }
});
