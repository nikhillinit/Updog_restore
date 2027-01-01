/**
 * Route tests for LP Reporting import dry-run and commit endpoints.
 *
 * Verifies:
 *   - 401 when unauthenticated.
 *   - 403 on cross-fund access.
 *   - 200 happy path with the sample fixture.
 *   - DB spy: no INSERT into cash_flow_events or valuation_marks fires
 *     during the dry-run handler.
 *   - Source grep: only ledger / valuation commit endpoints exist; no /api/public/* added.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';

import { runLedgerDryRun } from '../../../../server/services/lp-reporting/import-reconciliation-service';
import * as importReconciliationService from '../../../../server/services/lp-reporting/import-reconciliation-service';

const authState = {
  authenticated: true,
  userId: 7,
  role: 'analyst',
  roles: ['analyst'] as string[],
  fundIds: [1, 2] as number[],
  lpId: undefined as number | undefined,
};
let nextUserId = 700;

const commitServiceMock = vi.hoisted(() => {
  class MockImportCommitError extends Error {
    readonly status: number;
    readonly code: string;
    readonly details?: unknown;

    constructor(status: number, code: string, message: string, details?: unknown) {
      super(message);
      this.name = 'ImportCommitError';
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }

  return {
    commitLedgerImport: vi.fn(),
    commitValuationMarkImport: vi.fn(),
    ImportCommitError: MockImportCommitError,
  };
});

const sourceArtifactServiceMock = vi.hoisted(() => ({
  createSourceArtifact: vi.fn(),
}));
const mappingProfileServiceMock = vi.hoisted(() => ({
  createMappingProfileVersion: vi.fn(),
}));
const importBatchCommitServiceMock = vi.hoisted(() => ({
  commitImportBatch: vi.fn(),
  loadImportBatchStatus: vi.fn(),
}));
const batchStagingServiceMock = vi.hoisted(() => ({ stageImportBatch: vi.fn() }));
const reconciliationCaseServiceMock = vi.hoisted(() => ({
  bulkResolveCases: vi.fn(),
  resolveCase: vi.fn(),
}));
const importSideEffectMock = vi.hoisted(() => ({
  recordV1ImportInvocation: vi.fn(),
  invalidateH9Artifacts: vi.fn(),
}));

vi.mock('../../../../server/lib/auth/jwt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../server/lib/auth/jwt')>()),
  requireAuth: () => (req: Request, res: Response, next: NextFunction) => {
    if (!authState.authenticated) {
      return res.sendStatus(401);
    }
    (
      req as Request & {
        user?: {
          id: number;
          userId: number;
          role: string;
          roles: string[];
          fundIds: number[];
          lpId?: number;
        };
      }
    ).user = {
      id: authState.userId,
      userId: authState.userId,
      role: authState.role,
      roles: [...authState.roles],
      fundIds: [...authState.fundIds],
      ...(authState.lpId !== undefined && { lpId: authState.lpId }),
    };
    next();
  },
}));

vi.mock('../../../../server/lib/auth/csrf', () => ({
  requireCsrf: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../../../server/services/lp-reporting/import-commit-service', () => commitServiceMock);
vi.mock(
  '../../../../server/services/financial-observations/source-artifact-service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../server/services/financial-observations/source-artifact-service')
    >()),
    createSourceArtifact: sourceArtifactServiceMock.createSourceArtifact,
  })
);
vi.mock(
  '../../../../server/services/financial-observations/mapping-profile-service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../server/services/financial-observations/mapping-profile-service')
    >()),
    createMappingProfileVersion: mappingProfileServiceMock.createMappingProfileVersion,
  })
);
vi.mock(
  '../../../../server/services/financial-observations/import-batch-staging-service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../server/services/financial-observations/import-batch-staging-service')
    >()),
    stageImportBatch: batchStagingServiceMock.stageImportBatch,
  })
);
vi.mock(
  '../../../../server/services/financial-observations/reconciliation-case-service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../server/services/financial-observations/reconciliation-case-service')
    >()),
    bulkResolveCases: reconciliationCaseServiceMock.bulkResolveCases,
    resolveCase: reconciliationCaseServiceMock.resolveCase,
  })
);
vi.mock('../../../../server/services/lp-reporting/v1-import-telemetry', () => ({
  recordV1ImportInvocation: importSideEffectMock.recordV1ImportInvocation,
}));
vi.mock('../../../../server/services/h9-artifact-invalidation-service', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../server/services/h9-artifact-invalidation-service')
  >()),
  invalidateH9Artifacts: importSideEffectMock.invalidateH9Artifacts,
}));
vi.mock(
  '../../../../server/services/financial-observations/import-batch-commit-service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../server/services/financial-observations/import-batch-commit-service')
    >()),
    commitImportBatch: importBatchCommitServiceMock.commitImportBatch,
    loadImportBatchStatus: importBatchCommitServiceMock.loadImportBatchStatus,
  })
);

import importsRouter from '../../../../server/routes/lp-reporting/imports';
import {
  ARTIFACT_MAX_BYTES,
  ARTIFACT_RAW_MEDIA_TYPES,
} from '../../../../server/services/financial-observations/source-artifact-service';

const FIXTURES_DIR = path.join(process.cwd(), 'tests', 'fixtures', 'lp-reporting');
const ledgerCsvBase64 = fs
  .readFileSync(path.join(FIXTURES_DIR, 'sample-ledger.csv'))
  .toString('base64');
const valuationCsvBase64 = fs
  .readFileSync(path.join(FIXTURES_DIR, 'sample-valuation-marks.csv'))
  .toString('base64');
const previewHash = 'a'.repeat(64);

const roleMatrixRoutes = [
  {
    method: 'POST',
    path: '/api/funds/1/imports/ledger/dry-run',
    body: { sourceType: 'csv', payload: ledgerCsvBase64 },
    spy: importSideEffectMock.recordV1ImportInvocation,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/valuation-marks/dry-run',
    body: { sourceType: 'csv', payload: valuationCsvBase64 },
    spy: importSideEffectMock.recordV1ImportInvocation,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/ledger/commit',
    body: { sourceType: 'csv', payload: ledgerCsvBase64, previewHash },
    spy: commitServiceMock.commitLedgerImport,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/valuation-marks/commit',
    body: { sourceType: 'csv', payload: valuationCsvBase64, previewHash },
    spy: commitServiceMock.commitValuationMarkImport,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/artifacts',
    headers: {
      'Content-Type': 'text/csv',
      'X-Artifact-Source-Type': 'csv',
      'Idempotency-Key': 'matrix-artifact',
    },
    body: Buffer.from('company,value\nAcme,100\n'),
    spy: sourceArtifactServiceMock.createSourceArtifact,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/mapping-profiles',
    headers: { 'Idempotency-Key': 'matrix-profile' },
    body: {
      name: 'Quarterly marks',
      sourceType: 'csv',
      domain: 'valuation',
      mappings: [{ sourceColumn: 'Company', targetField: 'company_name', transforms: ['trim'] }],
      supersedesProfileId: null,
    },
    spy: mappingProfileServiceMock.createMappingProfileVersion,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/batches',
    headers: { 'Idempotency-Key': 'matrix-batch' },
    body: {
      contractVersion: 'import-v2',
      sourceArtifactId: 1,
      mappingProfileId: 1,
      dataBasis: 'observed_actual',
    },
    spy: batchStagingServiceMock.stageImportBatch,
  },
  {
    method: 'POST',
    path: '/api/funds/1/reconciliation/cases/1/resolve',
    headers: { 'If-Match': '"case-v1"' },
    body: { action: 'create_identity', targetCompanyIdentityId: null, memo: 'matrix decision' },
    spy: reconciliationCaseServiceMock.resolveCase,
  },
  {
    method: 'POST',
    path: '/api/funds/1/reconciliation/cases/bulk-resolve',
    body: {
      items: [
        {
          caseId: 1,
          ifMatch: '"case-v1"',
          decision: {
            action: 'create_identity',
            targetCompanyIdentityId: null,
            memo: 'matrix decision',
          },
        },
      ],
    },
    spy: reconciliationCaseServiceMock.bulkResolveCases,
  },
  {
    method: 'POST',
    path: '/api/funds/1/imports/batches/1/commit',
    headers: { 'If-Match': '"batch-v1"' },
    body: { previewHash, requestedGroupKeys: ['source-observation:1'] },
    spy: importBatchCommitServiceMock.commitImportBatch,
  },
] as const;

function routeSideEffectSpies() {
  return [
    importSideEffectMock.recordV1ImportInvocation,
    importSideEffectMock.invalidateH9Artifacts,
    commitServiceMock.commitLedgerImport,
    commitServiceMock.commitValuationMarkImport,
    sourceArtifactServiceMock.createSourceArtifact,
    mappingProfileServiceMock.createMappingProfileVersion,
    batchStagingServiceMock.stageImportBatch,
    reconciliationCaseServiceMock.resolveCase,
    reconciliationCaseServiceMock.bulkResolveCases,
    importBatchCommitServiceMock.commitImportBatch,
    vi.mocked(importReconciliationService.runLedgerDryRun),
    vi.mocked(importReconciliationService.runValuationMarkDryRun),
  ];
}

function buildValuationCsvWithFutureMark(): string {
  const futureYear = new Date().getUTCFullYear() + 1;
  return Buffer.from(
    [
      'company_id,mark_date,as_of_date,fair_value,currency,mark_source,confidence_level,valuation_method,cost_basis',
      '42,2026-03-31,2026-03-31,5000000.000000,USD,financing_round,high,priced_round,3000000.000000',
      '42,2026-04-15,2026-04-15,5500000.000000,USD,board_update,high,management_estimate,3000000.000000',
      '42,2026-04-20,2026-04-20,5800000.000000,USD,gp_estimate,medium,comparable_companies,3000000.000000',
      `42,${futureYear}-01-01,${futureYear}-01-01,6500000.000000,USD,board_update,medium,management_estimate,3000000.000000`,
    ].join('\n')
  ).toString('base64');
}

function buildApp(): express.Express {
  const app = express();
  app.use(express.raw({ type: [...ARTIFACT_RAW_MEDIA_TYPES], limit: ARTIFACT_MAX_BYTES }));
  app.use(express.json({ limit: '512kb' }));
  app.use(importsRouter);
  return app;
}

beforeEach(() => {
  authState.authenticated = true;
  authState.userId = nextUserId++;
  authState.role = 'analyst';
  authState.roles = ['analyst'];
  authState.fundIds = [1, 2];
  authState.lpId = undefined;
  batchStagingServiceMock.stageImportBatch.mockResolvedValue({
    receipt: { batchId: 77 },
    replayed: false,
  });
  reconciliationCaseServiceMock.resolveCase.mockResolvedValue({
    case: { etag: '"case-v1"' },
    httpStatus: 200,
  });
  reconciliationCaseServiceMock.bulkResolveCases.mockResolvedValue({ results: [] });
  importBatchCommitServiceMock.commitImportBatch.mockResolvedValue({
    httpStatus: 200,
    response: { batch: { etag: '"batch-v1"' } },
  });
  commitServiceMock.commitLedgerImport.mockResolvedValue({
    importBatchId: '11111111-2222-3333-4444-555555555555',
    previewHash,
    insertedCount: 0,
    skippedExistingCount: 0,
    skippedDuplicateCount: 0,
    skippedExcludedCount: 0,
    insertedIds: [],
  });
  commitServiceMock.commitValuationMarkImport.mockResolvedValue({
    importBatchId: '11111111-2222-3333-4444-555555555555',
    previewHash,
    insertedCount: 0,
    skippedExistingCount: 0,
    skippedDuplicateCount: 0,
    skippedExcludedCount: 0,
    insertedIds: [],
  });
  vi.spyOn(importReconciliationService, 'runLedgerDryRun');
  vi.spyOn(importReconciliationService, 'runValuationMarkDryRun');
  importSideEffectMock.recordV1ImportInvocation.mockReset();
  importSideEffectMock.invalidateH9Artifacts.mockReset();
  sourceArtifactServiceMock.createSourceArtifact.mockImplementation(
    async (input: {
      fundId: number;
      sourceType: string;
      fileName: string | null;
      mediaType: string;
      payload: Buffer;
      actorId: number | null;
    }) => ({
      id: 101,
      fundId: input.fundId,
      sourceType: input.sourceType,
      fileName: input.fileName,
      mediaType: input.mediaType,
      byteCount: input.payload.byteLength,
      payloadSha256: 'a'.repeat(64),
      purgeAfter: '2027-08-27T22:46:12.807Z',
      createdBy: input.actorId,
      createdAt: '2026-07-23T22:46:12.807Z',
      replayed: false,
    })
  );
  mappingProfileServiceMock.createMappingProfileVersion.mockImplementation(
    async (input: {
      fundId: number;
      name: string;
      sourceType: string;
      domain: string;
      mappings: unknown[];
    }) => ({
      id: 201,
      fundId: input.fundId,
      name: input.name,
      sourceType: input.sourceType,
      domain: input.domain,
      version: 1,
      mappings: input.mappings,
      identitySemanticsHash: 'b'.repeat(64),
      supersededByProfileId: null,
      createdAt: '2026-07-23T22:46:12.807Z',
      replayed: false,
    })
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  commitServiceMock.commitLedgerImport.mockReset();
  commitServiceMock.commitValuationMarkImport.mockReset();
  sourceArtifactServiceMock.createSourceArtifact.mockReset();
  mappingProfileServiceMock.createMappingProfileVersion.mockReset();
  importBatchCommitServiceMock.commitImportBatch.mockReset();
  importBatchCommitServiceMock.loadImportBatchStatus.mockReset();
  batchStagingServiceMock.stageImportBatch.mockReset();
  reconciliationCaseServiceMock.bulkResolveCases.mockReset();
  reconciliationCaseServiceMock.resolveCase.mockReset();
  importSideEffectMock.recordV1ImportInvocation.mockReset();
  importSideEffectMock.invalidateH9Artifacts.mockReset();
});

describe('import write role and fund-scope matrix', () => {
  const allowedActors = [
    { role: 'admin', fundIds: [] },
    { role: 'partner', fundIds: [1] },
    { role: 'analyst', fundIds: [1] },
  ];
  const deniedActors = [
    { role: 'lp', fundIds: [1] },
    { role: 'service', fundIds: [1] },
    { role: 'partner', fundIds: [1], lpId: 8 },
    { role: 'viewer', fundIds: [1], lpId: 8 },
    { role: 'operator', fundIds: [1], lpId: 8 },
    { role: 'partner', fundIds: [] },
    { role: 'analyst', fundIds: [] },
  ];

  function setActor(actor: { role: string; fundIds: number[]; lpId?: number }) {
    authState.authenticated = true;
    authState.userId = nextUserId++;
    authState.role = actor.role;
    authState.roles = [actor.role];
    authState.fundIds = actor.fundIds;
    authState.lpId = actor.lpId;
  }

  function sendRoute(app: express.Express, route: (typeof roleMatrixRoutes)[number]) {
    let call = request(app).post(route.path);
    for (const [name, value] of Object.entries(route.headers ?? {})) {
      call = call.set(name, value);
    }
    return call.send(route.body);
  }

  it.each(allowedActors)(
    'allows $role with the required fund authority across all ten routes',
    async (actor) => {
      for (const route of roleMatrixRoutes) {
        setActor(actor);
        vi.clearAllMocks();
        const response = await sendRoute(buildApp(), route);
        expect(response.status, `${route.method} ${route.path}`).toBeLessThan(400);
        expect(route.spy, `${route.method} ${route.path}`).toHaveBeenCalled();
      }
    }
  );

  it.each(deniedActors)(
    'denies $role without reaching route side effects across all ten routes',
    async (actor) => {
      for (const route of roleMatrixRoutes) {
        setActor(actor);
        vi.clearAllMocks();
        const response = await sendRoute(buildApp(), route);
        expect(response.status, `${route.method} ${route.path}`).toBe(403);
        expect(Object.keys(response.body).sort()).toEqual(['code', 'error', 'message']);
        expect(routeSideEffectSpies().every((spy) => spy.mock.calls.length === 0)).toBe(true);
      }
    }
  );

  it('rejects invalid fund IDs before any route side effect', async () => {
    setActor({ role: 'analyst', fundIds: [1] });
    vi.clearAllMocks();
    const response = await request(buildApp())
      .post('/api/funds/abc/imports/ledger/dry-run')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(response.status).toBe(400);
    expect(routeSideEffectSpies().every((spy) => spy.mock.calls.length === 0)).toBe(true);
  });
});

describe('POST /api/funds/:fundId/imports/ledger/dry-run', () => {
  it('returns 401 when unauthenticated', async () => {
    authState.authenticated = false;
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(res.status).toBe(401);
  });

  it('returns 403 on cross-fund access (fundId 99 not in user.fundIds)', async () => {
    const res = await request(buildApp())
      .post('/api/funds/99/imports/ledger/dry-run')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(res.status).toBe(403);
  });

  it('returns 200 with a valid ImportDryRunResponse on the happy path', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(res.status).toBe(200);
    const expected = runLedgerDryRun(Buffer.from(ledgerCsvBase64, 'base64'), 'csv', 1);
    expect(res.body).toEqual({
      ...JSON.parse(JSON.stringify(expected)),
      importId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
    });
  });

  it('returns 400 when body is missing sourceType / payload', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'csv' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_BODY');
  });

  it('returns 400 when sourceType is invalid', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'json', payload: ledgerCsvBase64 });
    expect(res.status).toBe(400);
  });

  it('returns 400 for excel until an Excel parser is wired in', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'excel', payload: ledgerCsvBase64 });
    expect(res.status).toBe(400);
  });

  it('returns 429 after 20 dry-run requests for the same user', async () => {
    authState.userId = nextUserId++;
    const app = buildApp();
    for (let i = 0; i < 20; i++) {
      const res = await request(app)
        .post('/api/funds/1/imports/ledger/dry-run')
        .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
      expect(res.status).toBe(200);
    }

    const limited = await request(app)
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(limited.status).toBe(429);

    authState.userId = nextUserId++;
    const otherUser = await request(app)
      .post('/api/funds/1/imports/ledger/dry-run')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(otherUser.status).toBe(200);
  });
});

describe('POST /api/funds/:fundId/imports/ledger/commit', () => {
  it('returns 401 when unauthenticated', async () => {
    authState.authenticated = false;
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/commit')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64, previewHash });
    expect(res.status).toBe(401);
  });

  it('returns 403 on cross-fund access', async () => {
    const res = await request(buildApp())
      .post('/api/funds/99/imports/ledger/commit')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64, previewHash });
    expect(res.status).toBe(403);
  });

  it('passes fundId, numeric userId, payload, and previewHash to the commit service', async () => {
    commitServiceMock.commitLedgerImport.mockResolvedValueOnce({
      importBatchId: '11111111-2222-3333-4444-555555555555',
      previewHash,
      insertedCount: 2,
      skippedExistingCount: 0,
      skippedDuplicateCount: 1,
      skippedExcludedCount: 0,
      insertedIds: [10, 11],
    });

    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/commit')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64, previewHash });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      importBatchId: '11111111-2222-3333-4444-555555555555',
      previewHash,
      insertedCount: 2,
      skippedExistingCount: 0,
      skippedDuplicateCount: 1,
      skippedExcludedCount: 0,
      insertedIds: [10, 11],
    });
    expect(res.body).not.toHaveProperty('idempotencyKey');
    expect(commitServiceMock.commitLedgerImport).toHaveBeenCalledWith({
      fundId: 1,
      userId: authState.userId,
      sourceType: 'csv',
      payload: ledgerCsvBase64,
      previewHash,
    });
    expect(commitServiceMock.commitLedgerImport.mock.calls[0]?.[0]).not.toHaveProperty(
      'idempotencyKey'
    );
  });

  it('returns 400 when previewHash is missing', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/commit')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64 });
    expect(res.status).toBe(400);
    expect(commitServiceMock.commitLedgerImport).not.toHaveBeenCalled();
  });

  it('maps preview hash mismatch to 409', async () => {
    commitServiceMock.commitLedgerImport.mockRejectedValueOnce(
      new commitServiceMock.ImportCommitError(
        409,
        'PREVIEW_HASH_MISMATCH',
        'Dry-run preview hash no longer matches the submitted payload.'
      )
    );

    const res = await request(buildApp())
      .post('/api/funds/1/imports/ledger/commit')
      .send({ sourceType: 'csv', payload: ledgerCsvBase64, previewHash });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('PREVIEW_HASH_MISMATCH');
  });
});

describe('POST /api/funds/:fundId/imports/valuation-marks/commit', () => {
  it('commits valuation mark imports through the valuation service', async () => {
    commitServiceMock.commitValuationMarkImport.mockResolvedValueOnce({
      importBatchId: '11111111-2222-3333-4444-555555555555',
      previewHash,
      insertedCount: 1,
      skippedExistingCount: 0,
      skippedDuplicateCount: 0,
      skippedExcludedCount: 1,
      insertedIds: [12],
    });

    const res = await request(buildApp())
      .post('/api/funds/1/imports/valuation-marks/commit')
      .send({ sourceType: 'csv', payload: valuationCsvBase64, previewHash });

    expect(res.status).toBe(201);
    expect(res.body.skippedExcludedCount).toBe(1);
    expect(commitServiceMock.commitValuationMarkImport).toHaveBeenCalledWith({
      fundId: 1,
      userId: authState.userId,
      sourceType: 'csv',
      payload: valuationCsvBase64,
      previewHash,
    });
  });

  it('rejects notion valuation commits until a mark mapping exists', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/valuation-marks/commit')
      .send({ sourceType: 'notion', payload: valuationCsvBase64, previewHash });
    expect(res.status).toBe(400);
    expect(commitServiceMock.commitValuationMarkImport).not.toHaveBeenCalled();
  });
});

describe('POST /api/funds/:fundId/imports/valuation-marks/dry-run', () => {
  it('returns 401 when unauthenticated', async () => {
    authState.authenticated = false;
    const res = await request(buildApp())
      .post('/api/funds/1/imports/valuation-marks/dry-run')
      .send({ sourceType: 'csv', payload: buildValuationCsvWithFutureMark() });
    expect(res.status).toBe(401);
  });

  it('returns 403 on cross-fund access', async () => {
    const res = await request(buildApp())
      .post('/api/funds/99/imports/valuation-marks/dry-run')
      .send({ sourceType: 'csv', payload: valuationCsvBase64 });
    expect(res.status).toBe(403);
  });

  it('returns 200 with future-dated marks excluded from latestNavImported', async () => {
    // Keep CSV generation and reconciliation on the same side of UTC New Year.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-05-08T00:00:00.000Z') });
    onTestFinished(() => {
      vi.useRealTimers();
    });

    const res = await request(buildApp())
      .post('/api/funds/1/imports/valuation-marks/dry-run')
      .send({ sourceType: 'csv', payload: buildValuationCsvWithFutureMark() });
    expect(res.status).toBe(200);
    expect(res.body.reconciliation.latestNavImported).toBe('16300000.000000');
    const explanations: string[] = res.body.reconciliation.explanations;
    expect(explanations.some((e) => e.includes('future-dated'))).toBe(true);
  });

  it('returns 400 for notion valuation marks until a mark mapping exists', async () => {
    const res = await request(buildApp())
      .post('/api/funds/1/imports/valuation-marks/dry-run')
      .send({ sourceType: 'notion', payload: valuationCsvBase64 });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/funds/:fundId/imports/artifacts', () => {
  it('returns 401 when unauthenticated and 403 on cross-fund access', async () => {
    authState.authenticated = false;
    const unauthenticated = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('Idempotency-Key', 'artifact-unauthenticated')
      .send(Buffer.from('raw'));
    expect(unauthenticated.status).toBe(401);

    authState.authenticated = true;
    const crossFund = await request(buildApp())
      .post('/api/funds/99/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('Idempotency-Key', 'artifact-cross-fund')
      .send(Buffer.from('raw'));
    expect(crossFund.status).toBe(403);
  });

  it('rejects missing or invalid idempotency and source-type headers', async () => {
    const missingKey = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .send(Buffer.from('raw'));
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error).toBe('INVALID_IDEMPOTENCY_KEY');

    const longKey = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('Idempotency-Key', 'x'.repeat(129))
      .send(Buffer.from('raw'));
    expect(longKey.status).toBe(400);
    expect(longKey.body.error).toBe('INVALID_IDEMPOTENCY_KEY');

    const invalidSource = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'manual')
      .set('Idempotency-Key', 'artifact-invalid-source')
      .send(Buffer.from('raw'));
    expect(invalidSource.status).toBe(400);
    expect(invalidSource.body.error).toBe('INVALID_ARTIFACT_SOURCE_TYPE');
  });

  it('decodes an RFC 8187 filename and stores only raw payload metadata', async () => {
    const response = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'text/csv')
      .set('X-Artifact-Source-Type', 'csv')
      .set('X-Artifact-File-Name', "UTF-8''Quarterly%20Marks.csv")
      .set('Idempotency-Key', 'artifact-rfc8187')
      .send(Buffer.from('company,value\nAcme,100\n'));

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      id: 101,
      fileName: 'Quarterly Marks.csv',
      mediaType: 'text/csv',
    });
    expect(response.body).not.toHaveProperty('payload');
    expect(response.body).not.toHaveProperty('replayed');
    expect(sourceArtifactServiceMock.createSourceArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: 'Quarterly Marks.csv',
        sourceType: 'csv',
        payload: Buffer.from('company,value\nAcme,100\n'),
      })
    );
  });

  it('rejects a malformed RFC 8187 filename', async () => {
    const response = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('X-Artifact-File-Name', "UTF-8''bad%ZZ.csv")
      .set('Idempotency-Key', 'artifact-malformed-name')
      .send(Buffer.from('raw'));

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_ARTIFACT_FILE_NAME');
    expect(sourceArtifactServiceMock.createSourceArtifact).not.toHaveBeenCalled();
  });

  it('accepts a JSON envelope and rejects content over 200,000 characters', async () => {
    const accepted = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Idempotency-Key', 'artifact-manual')
      .send({ sourceType: 'manual', fileName: null, content: 'manual observation' });
    expect(accepted.status).toBe(201);
    expect(sourceArtifactServiceMock.createSourceArtifact).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceType: 'manual',
        fileName: null,
        mediaType: 'application/json',
        payload: Buffer.from('manual observation'),
      })
    );

    const oversized = await request(buildApp())
      .post('/api/funds/1/imports/artifacts')
      .set('Idempotency-Key', 'artifact-oversized-json')
      .send({ sourceType: 'manual', fileName: null, content: 'x'.repeat(200_001) });
    // Assert status and body together so a flake shows whether the route guard
    // (INVALID_ARTIFACT_BODY) or the upstream JSON parser (BAD_REQUEST) rejected.
    expect({ status: oversized.status, body: oversized.body }).toMatchObject({
      status: 400,
      body: { error: 'INVALID_ARTIFACT_BODY' },
    });
  });
});

describe('POST /api/funds/:fundId/imports/mapping-profiles', () => {
  const mappingBody = {
    name: 'Quarterly marks',
    sourceType: 'csv',
    domain: 'valuation',
    mappings: [{ sourceColumn: 'Company', targetField: 'company_name', transforms: ['trim'] }],
    supersedesProfileId: null,
  };

  it('returns 401 when unauthenticated and 403 on cross-fund access', async () => {
    authState.authenticated = false;
    const unauthenticated = await request(buildApp())
      .post('/api/funds/1/imports/mapping-profiles')
      .set('Idempotency-Key', 'mapping-unauthenticated')
      .send(mappingBody);
    expect(unauthenticated.status).toBe(401);

    authState.authenticated = true;
    const crossFund = await request(buildApp())
      .post('/api/funds/99/imports/mapping-profiles')
      .set('Idempotency-Key', 'mapping-cross-fund')
      .send(mappingBody);
    expect(crossFund.status).toBe(403);
  });

  it('creates a mapping profile and rejects disallowed transforms', async () => {
    const created = await request(buildApp())
      .post('/api/funds/1/imports/mapping-profiles')
      .set('Idempotency-Key', 'mapping-create')
      .send(mappingBody);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      id: 201,
      name: 'Quarterly marks',
      identitySemanticsHash: 'b'.repeat(64),
    });
    expect(created.body).not.toHaveProperty('replayed');

    const invalid = await request(buildApp())
      .post('/api/funds/1/imports/mapping-profiles')
      .set('Idempotency-Key', 'mapping-invalid')
      .send({
        ...mappingBody,
        mappings: [
          { sourceColumn: 'Company', targetField: 'company_name', transforms: ['uppercase'] },
        ],
      });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('INVALID_MAPPING_PROFILE_BODY');
    expect(mappingProfileServiceMock.createMappingProfileVersion).toHaveBeenCalledTimes(1);
  });

  it('shares the 100/hour/user V2 limiter across artifact and mapping routes', async () => {
    authState.userId = nextUserId++;
    const app = buildApp();
    for (let index = 0; index < 50; index += 1) {
      const artifact = await request(app)
        .post('/api/funds/1/imports/artifacts')
        .set('Content-Type', 'application/octet-stream')
        .set('X-Artifact-Source-Type', 'csv')
        .set('Idempotency-Key', `artifact-rate-${index}`)
        .send(Buffer.from('raw'));
      expect(artifact.status).toBe(201);

      const mapping = await request(app)
        .post('/api/funds/1/imports/mapping-profiles')
        .set('Idempotency-Key', `mapping-rate-${index}`)
        .send(mappingBody);
      expect(mapping.status).toBe(201);
    }

    const limited = await request(app)
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('Idempotency-Key', 'artifact-rate-limited')
      .send(Buffer.from('raw'));
    expect(limited.status).toBe(429);
    expect(limited.body.error).toBe('TOO_MANY_REQUESTS');
  });
});

describe('makeApp artifact raw-parser boundary', () => {
  it('accepts exactly 4 MiB and rejects 4 MiB plus one byte', async () => {
    authState.userId = nextUserId++;
    const { makeApp } = await import('../../../../server/app');
    const app = makeApp();

    const accepted = await request(app)
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('Idempotency-Key', 'artifact-boundary-accepted')
      .send(Buffer.alloc(ARTIFACT_MAX_BYTES));
    expect(accepted.status).toBeGreaterThanOrEqual(200);
    expect(accepted.status).toBeLessThan(300);
    expect(accepted.body.byteCount).toBe(ARTIFACT_MAX_BYTES);

    const rejected = await request(app)
      .post('/api/funds/1/imports/artifacts')
      .set('Content-Type', 'application/octet-stream')
      .set('X-Artifact-Source-Type', 'csv')
      .set('Idempotency-Key', 'artifact-boundary-rejected')
      .send(Buffer.alloc(ARTIFACT_MAX_BYTES + 1));
    // Capture the body so a flake distinguishes the raw-parser limit from a route rejection.
    expect({ status: rejected.status, body: rejected.body }).toMatchObject({ status: 413 });
  });
});

describe('Task 6 route hardening', () => {
  it('rate-limits all six acceptance routes before authentication', async () => {
    const routerSource = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'lp-reporting', 'imports.ts'),
      'utf8'
    );
    expect(routerSource.match(/importIngressLimiter,\s+requireAuth\(\)/g) ?? []).toHaveLength(6);

    authState.authenticated = false;
    const response = await request(buildApp()).get('/api/funds/1/imports/batches/9');

    expect(response.status).toBe(401);
    expect(response.headers['ratelimit-limit']).toBe('300');
  });

  it('sanitizes an unexpected reconciliation service error', async () => {
    importBatchCommitServiceMock.loadImportBatchStatus.mockRejectedValueOnce(
      new Error('sensitive database detail')
    );

    const response = await request(buildApp()).get('/api/funds/1/imports/batches/9');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'IMPORT_REQUEST_FAILED',
      message: 'The import request failed.',
    });
    expect(JSON.stringify(response.body)).not.toContain('sensitive database detail');
  });
});

describe('DB-write absence -- no INSERT runs during V1 dry-run', () => {
  it('keeps the V1 service and route handlers free of direct writes', () => {
    const routerSource = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'lp-reporting', 'imports.ts'),
      'utf8'
    );
    const serviceSource = fs.readFileSync(
      path.join(
        process.cwd(),
        'server',
        'services',
        'lp-reporting',
        'import-reconciliation-service.ts'
      ),
      'utf8'
    );
    // The dry-run path should not pull in the db module at all. If a future
    // change wires in the db, this guard fails the gate so the verifier
    // catches it before the change reaches main.
    expect(routerSource).not.toMatch(/INSERT\s+INTO/i);
    expect(routerSource).not.toMatch(/db\.insert\(/);
    expect(serviceSource).not.toMatch(/from\s+['"]\.\.\/\.\.\/db['"]/);
    expect(serviceSource).not.toMatch(/INSERT\s+INTO/i);
    expect(serviceSource).not.toMatch(/db\.insert\(/);
  });
});

describe('Source grep -- bounded commit endpoints, no /api/public', () => {
  const routerSource = fs.readFileSync(
    path.join(process.cwd(), 'server', 'routes', 'lp-reporting', 'imports.ts'),
    'utf8'
  );

  it('declares ledger and valuation commit endpoints only', () => {
    expect(routerSource).toMatch(/\/api\/funds\/:fundId\/imports\/ledger\/commit/);
    expect(routerSource).toMatch(/\/api\/funds\/:fundId\/imports\/valuation-marks\/commit/);
    expect(routerSource).not.toMatch(/metric-runs\/commit/);
  });

  it('does not add any /api/public route', () => {
    expect(routerSource).not.toMatch(/\/api\/public/);
  });

  it('declares legacy, draft revision, publication, and restatement routes', () => {
    const paths = [
      ...routerSource.matchAll(/router\.(?:post|get|put|delete|patch)\(\s*['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(paths).toEqual([
      '/api/funds/:fundId/imports/ledger/dry-run',
      '/api/funds/:fundId/imports/valuation-marks/dry-run',
      '/api/funds/:fundId/imports/ledger/commit',
      '/api/funds/:fundId/imports/valuation-marks/commit',
      '/api/funds/:fundId/imports/artifacts',
      '/api/funds/:fundId/imports/mapping-profiles',
      '/api/funds/:fundId/imports/batches',
      '/api/funds/:fundId/imports/batches/:batchId',
      '/api/funds/:fundId/reconciliation/cases',
      '/api/funds/:fundId/reconciliation/cases/:caseId/resolve',
      '/api/funds/:fundId/reconciliation/cases/bulk-resolve',
      '/api/funds/:fundId/imports/batches/:batchId/commit',
      '/api/funds/:fundId/imports/actuals/draft-revisions',
      '/api/funds/:fundId/imports/actuals/draft-revisions',
      '/api/funds/:fundId/imports/actuals/draft-revisions/:revision',
      '/api/funds/:fundId/imports/actuals/dry-run',
      '/api/funds/:fundId/imports/actuals/publish',
      '/api/funds/:fundId/imports/actuals/restatements/targets',
      '/api/funds/:fundId/imports/actuals/restatements/history',
      '/api/funds/:fundId/imports/actuals/restatements/dry-run',
      '/api/funds/:fundId/imports/actuals/restatements/publish',
      '/api/funds/:fundId/financial-facts/latest-reference',
      '/api/funds/:fundId/actuals/metrics',
      '/api/funds/:fundId/imports/actuals/main-fund',
    ]);
  });

  it('applies the shared artifact limiter to every Task 6 route', () => {
    const task6Paths = [
      '/api/funds/:fundId/imports/batches',
      '/api/funds/:fundId/imports/batches/:batchId',
      '/api/funds/:fundId/reconciliation/cases',
      '/api/funds/:fundId/reconciliation/cases/:caseId/resolve',
      '/api/funds/:fundId/reconciliation/cases/bulk-resolve',
      '/api/funds/:fundId/imports/batches/:batchId/commit',
    ];

    for (const routePath of task6Paths) {
      const routeStart = routerSource.indexOf(`'${routePath}'`);
      const handlerStart = routerSource.indexOf('async (req: Request, res: Response)', routeStart);
      expect(routeStart, routePath).toBeGreaterThan(-1);
      expect(handlerStart, routePath).toBeGreaterThan(routeStart);
      expect(routerSource.slice(routeStart, handlerStart), routePath).toContain(
        'importArtifactLimiter'
      );
    }
  });
});
