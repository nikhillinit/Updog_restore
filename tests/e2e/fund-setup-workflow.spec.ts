import { test, expect, type Page } from '@playwright/test';

import { FundSetupPage } from './page-objects/FundSetupPage';

const DRAFT_FUND_ID = 77;
const FINALIZE_CORRELATION_ID = '00000000-0000-4000-8000-000000000077';

type ApiRequests = {
  create: Array<{ body: unknown; idempotencyKey: string | null }>;
  drafts: Array<{ body: unknown; idempotencyKey: string | null; ifMatch: string | null }>;
  finalize: Array<{ body: unknown; idempotencyKey: string | null; ifMatch: string | null }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CREATE_ETAG = '"0000000000000001"';
let draftRevision = 1;
const draftETag = () => `"${String(draftRevision).padStart(16, '0')}"`;

async function installFundSetupApiStubs(page: Page, apiRequests: ApiRequests) {
  let persistedFund: Record<string, unknown> | null = null;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'POST' && url.pathname === '/api/telemetry/wizard') {
      await route.fulfill({ status: 204, body: '' });
      return;
    }

    // Cookie-session CSRF bootstrap precedes every unsafe request (install-auth-fetch.ts).
    if (request.method() === 'GET' && url.pathname === '/api/auth/csrf') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrfToken: 'wizard-smoke-csrf-token' }),
      });
      return;
    }

    // Production builds gate the shell on the session; answer it like the smoke specs do.
    if (request.method() === 'GET' && url.pathname === '/api/auth/session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: '314', email: 'wizard@example.com', role: 'partner', fundIds: [] },
        }),
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/api/funds') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(persistedFund ? [persistedFund] : []),
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/api/funds') {
      apiRequests.create.push({
        body: JSON.parse(request.postData() ?? '{}') as unknown,
        idempotencyKey: request.headers()['idempotency-key'] ?? null,
      });
      draftRevision = 1;
      persistedFund = {
        id: DRAFT_FUND_ID,
        name: 'Persisted Draft Fund',
        size: 75_000_000,
        managementFee: 0.02,
        carryPercentage: 0.2,
        vintageYear: 2026,
        status: 'draft',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        headers: { ETag: CREATE_ETAG, 'Cache-Control': 'no-store' },
        body: JSON.stringify(persistedFund),
      });
      return;
    }

    if (request.method() === 'PUT' && url.pathname === `/api/funds/${DRAFT_FUND_ID}/draft`) {
      const draftPayload = JSON.parse(request.postData() ?? '{}') as unknown;
      apiRequests.drafts.push({
        body: draftPayload,
        idempotencyKey: request.headers()['idempotency-key'] ?? null,
        ifMatch: request.headers()['if-match'] ?? null,
      });
      draftRevision += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { ETag: draftETag(), 'Cache-Control': 'no-store' },
        body: JSON.stringify({ success: true, data: { config: draftPayload } }),
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === `/api/funds/${DRAFT_FUND_ID}/draft`) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { ETag: draftETag(), 'Cache-Control': 'no-store' },
        body: JSON.stringify({ config: apiRequests.drafts.at(-1)?.body ?? {} }),
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/api/funds/finalize') {
      apiRequests.finalize.push({
        body: JSON.parse(request.postData() ?? '{}') as unknown,
        idempotencyKey: request.headers()['idempotency-key'] ?? null,
        ifMatch: request.headers()['if-match'] ?? null,
      });
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            fundId: DRAFT_FUND_ID,
            configVersion: 1,
            correlationId: FINALIZE_CORRELATION_ID,
            published: true,
            dispatchState: 'pending',
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [] }),
    });
  });
}

test.describe('Fund Setup Workflow', () => {
  let fundSetupPage: FundSetupPage;
  let apiRequests: ApiRequests;

  test.beforeEach(async ({ page }) => {
    apiRequests = { create: [], drafts: [], finalize: [] };
    await installFundSetupApiStubs(page, apiRequests);
    fundSetupPage = new FundSetupPage(page);
  });

  test('should complete the current 7-step fund setup flow', async () => {
    await fundSetupPage.gotoFundSetup(1);

    await fundSetupPage.completeFullFundSetup({
      name: 'Test Venture Fund',
      fundSize: '100',
    });

    await expect(fundSetupPage.page).toHaveURL(/\/fund-model-results\/\d+$/);
    expect(apiRequests.finalize).toHaveLength(1);
    expect(apiRequests.finalize[0]?.body).toMatchObject({ draftFundId: DRAFT_FUND_ID });
    expect(apiRequests.finalize[0]?.idempotencyKey).toMatch(UUID_RE);
    // The reviewed revision is frozen into If-Match: the last acknowledged draft ETag.
    expect(apiRequests.finalize[0]?.ifMatch).toBe(draftETag());
  });

  test('should create and persist a server draft from step 1', async () => {
    await fundSetupPage.gotoFundSetup(1);
    await fundSetupPage.verifyWizardLoaded();

    await fundSetupPage.completeStepOneAndWaitForDraft({
      name: 'Persisted Draft Fund',
      fundSize: '75',
    });

    await fundSetupPage.goToStep(1);
    await expect(fundSetupPage.fundNameInput).toHaveValue('Persisted Draft Fund');
    await expect(fundSetupPage.capitalCommittedInput).toHaveValue('75');

    // An edit after the draft was hydrated back autosaves over the acknowledged revision.
    const revisionBeforeEdit = draftETag();
    const editResponsePromise = fundSetupPage.page.waitForResponse(
      (response) =>
        /\/api\/funds\/\d+\/draft$/.test(response.url()) && response.request().method() === 'PUT'
    );
    await fundSetupPage.fundNameInput.fill('Persisted Draft Fund Edited');
    await editResponsePromise;
    await expect(fundSetupPage.page.getByTestId('draft-sync-status')).toContainText(
      'Latest draft saved'
    );
    const editSave = apiRequests.drafts.at(-1);
    expect(editSave?.body).toMatchObject({ fundName: 'Persisted Draft Fund Edited' });
    expect(editSave?.ifMatch).toBe(revisionBeforeEdit);
    expect(editSave?.idempotencyKey).toMatch(UUID_RE);
    expect(editSave?.idempotencyKey).not.toBe(apiRequests.drafts[0]?.idempotencyKey);

    expect(apiRequests.create).toHaveLength(1);
    expect(apiRequests.create[0]?.idempotencyKey).toMatch(UUID_RE);
    expect(apiRequests.drafts.length).toBeGreaterThanOrEqual(1);
    expect(apiRequests.drafts[0]?.idempotencyKey).toMatch(UUID_RE);
    expect(apiRequests.drafts[0]?.ifMatch).toBe(CREATE_ETAG);
    expect(apiRequests.drafts[0]?.body).toMatchObject({
      fundName: 'Persisted Draft Fund',
      fundSize: 75_000_000,
    });
  });

  test('requires a first save and focuses missing inputs before proceeding', async ({ page }) => {
    await fundSetupPage.gotoFundSetup(1);
    await fundSetupPage.verifyWizardLoaded();
    await expect(page.getByRole('button', { name: /^Step 2:/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Step 7:/ })).toBeDisabled();
    await fundSetupPage.nextButton.click();
    await expect(fundSetupPage.fundNameInput).toBeFocused();
    await fundSetupPage.fundNameInput.fill('Test Fund');
    await fundSetupPage.nextButton.click();
    await expect(fundSetupPage.capitalCommittedInput).toBeFocused();
    await fundSetupPage.capitalCommittedInput.fill('75');
    await fundSetupPage.nextButton.click();
    await expect(fundSetupPage.modelInputsAsOfDateInput).toBeFocused();
    expect(apiRequests.create).toHaveLength(0);
  });

  test('opens the requested draft for review and returns to it after checking inputs', async ({
    page,
  }) => {
    await fundSetupPage.gotoFundSetup(1);
    await fundSetupPage.completeStepOneAndWaitForDraft({
      name: 'Persisted Draft Fund',
      fundSize: '75',
    });
    await expect(page.getByRole('button', { name: /^Step 3:/ })).toBeDisabled();
    // The workspace Review and publish link can open a saved draft before step 7 was visited.
    await page.goto(`/fund-setup?step=7&fundId=${DRAFT_FUND_ID}`);
    await expect(page.getByTestId('draft-sync-status')).toContainText('Latest draft saved');
    await fundSetupPage.verifyReviewData({ name: 'Persisted Draft Fund' });
    await page.getByRole('button', { name: /^Step 1:/ }).click();
    await expect(fundSetupPage.fundNameInput).toHaveValue('Persisted Draft Fund');
    await page.getByRole('button', { name: /^Step 7:/ }).click();
    await fundSetupPage.verifyReviewData({ name: 'Persisted Draft Fund' });
    expect(apiRequests.create).toHaveLength(1);
    expect(apiRequests.finalize).toHaveLength(0);
  });

  test('restores edited graduation rates after reloading a saved draft', async ({ page }) => {
    await fundSetupPage.gotoFundSetup(1);
    await fundSetupPage.completeStepOneAndWaitForDraft({ name: 'Rounds Fund', fundSize: '75' });
    const seed = page.getByRole('spinbutton', { name: 'Seed graduation rate', exact: true });
    await seed.fill('47');
    await seed.blur();
    await expect
      .poll(() => apiRequests.drafts.at(-1)?.body)
      .toMatchObject({
        stages: expect.arrayContaining([expect.objectContaining({ name: 'Seed', graduate: 47 })]),
      });
    await expect(page.getByTestId('draft-sync-status')).toContainText('Latest draft saved');
    await page.reload();
    await expect(seed).toHaveValue('47');
  });

  test('moves focus to the next step and keeps the mobile round editor usable', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await fundSetupPage.gotoFundSetup(1);
    await fundSetupPage.completeStepOneAndWaitForDraft({ name: 'Mobile Fund', fundSize: '75' });
    await expect(page.getByRole('navigation', { name: 'Fund setup steps' })).toBeFocused();
    await expect(
      page.getByRole('heading', { name: 'Investment Rounds', exact: true })
    ).toBeInViewport();
    const stage = page.getByRole('group', { name: 'Pre-Seed investment round', exact: true });
    await stage.getByRole('button', { name: /investment stage assumptions/ }).click();
    await expect(
      stage.getByRole('spinbutton', { name: 'Pre-Seed exit rate', exact: true })
    ).toBeVisible();
    for (const width of [320, 390, 1200]) {
      await page.setViewportSize({ width, height: 844 });
      await stage.scrollIntoViewIfNeeded();
      await expect(stage.getByLabel('Pre-Seed valuation', { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await expect(stage.getByLabel('Pre-Seed duration in months')).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await fundSetupPage.nextButton.click();
    await expect(fundSetupPage.stepContainer(3)).toBeVisible();
  });

  test('keeps all seven steps and the form within the viewport', async ({ page }) => {
    await fundSetupPage.gotoFundSetup(1);
    await fundSetupPage.verifyWizardLoaded();
    for (const width of [1200, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const wizard = fundSetupPage.wizardContainer;
      await expect(wizard).toBeVisible();
      await expect(page.getByRole('button', { name: /^Step 7:/ })).toBeInViewport({ ratio: 1 });
      expect(await wizard.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    }
  });
});
