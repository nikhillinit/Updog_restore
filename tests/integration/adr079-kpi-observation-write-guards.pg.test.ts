import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { KPI_CSV_TEMPLATE_HEADER } from '../../shared/contracts/kpi/kpi-observation-v1.contract';
import { createValuationHttpFixture } from '../helpers/valuation-mark-http-fixture';

type Harness = Awaited<ReturnType<typeof createValuationHttpFixture>>;
type HttpMethod = 'post' | 'patch';

const CREATE_BODY = {
  portfolioCompanyId: 0,
  metric: 'revenue_arr',
  periodStart: '2026-04-01',
  periodEnd: '2026-06-30',
  basis: 'actual',
  value: { valueKind: 'money', amountUsd: '2100000.000000' },
  submittedAt: '2026-07-05T09:00:00.000Z',
};

let harness: Harness;
let fundId: number;
let userId: number;
let companyId: number;

async function observationProjection() {
  return (
    await harness.observer.query(
      `SELECT to_jsonb(observation) AS value
         FROM kpi_observations AS observation
        WHERE fund_id = $1
        ORDER BY id`,
      [fundId]
    )
  ).rows.map((row) => row.value);
}

async function sendWrite(method: HttpMethod, path: string, credential: string, body: object = {}) {
  const agent = request(harness.app);
  const pending = method === 'post' ? agent.post(path) : agent.patch(path);
  return pending.set('Authorization', `Bearer ${credential}`).send(body);
}

function csvBase64(): string {
  return Buffer.from(
    [
      KPI_CSV_TEMPLATE_HEADER.join(','),
      `${companyId},revenue_arr,2026-07-01,2026-09-30,actual,2300000,,,,2026-10-05`,
    ].join('\n'),
    'utf8'
  ).toString('base64');
}

type SeededObservation = { observationId: number; etag: string };

let reviewTarget: SeededObservation;

async function seedObservation(periodStart: string, periodEnd: string): Promise<SeededObservation> {
  const admin = harness.token(userId, [fundId], 'admin');
  const created = await request(harness.app)
    .post(`/api/funds/${fundId}/kpi-observations`)
    .set('Authorization', `Bearer ${admin}`)
    .set('Idempotency-Key', `adr079-kpi-seed-${fundId}-${periodStart}`)
    .send({ ...CREATE_BODY, periodStart, periodEnd });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const observationId = Number(created.body.observationId);

  const read = await request(harness.app)
    .get(`/api/funds/${fundId}/kpi-observations/${observationId}`)
    .set('Authorization', `Bearer ${admin}`);
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  return { observationId, etag: read.headers.etag as string };
}

/**
 * Complete, otherwise-valid requests for all three write rows: idempotency key,
 * valid body, and the live ETag of a seeded observation. Without the guards each
 * would mutate, so a denial with zero mutation proves the guard, not validation.
 */
function sendCompleteWrites(credential: string | null, keyPrefix: string) {
  const withAuth = (call: request.Test) =>
    credential === null ? call : call.set('Authorization', `Bearer ${credential}`);
  return Promise.all([
    withAuth(request(harness.app).post(`/api/funds/${fundId}/kpi-observations`))
      .set('Idempotency-Key', `${keyPrefix}-create`)
      .send(CREATE_BODY),
    withAuth(request(harness.app).post(`/api/funds/${fundId}/kpi-observations/imports`))
      .set('Idempotency-Key', `${keyPrefix}-import`)
      .send({ csvBase64: csvBase64() }),
    withAuth(
      request(harness.app).patch(
        `/api/funds/${fundId}/kpi-observations/${reviewTarget.observationId}/review`
      )
    )
      .set('If-Match', reviewTarget.etag)
      .send({ reviewStatus: 'accepted', reviewComment: 'Must not persist' }),
  ]);
}

describe('ADR-079 KPI observation write guards with real PostgreSQL', () => {
  beforeAll(async () => {
    harness = await createValuationHttpFixture();
    const seed = await harness.seed();
    fundId = seed.fundId;
    userId = seed.userId;
    companyId = seed.companyId;
    CREATE_BODY.portfolioCompanyId = companyId;
    reviewTarget = await seedObservation('2025-04-01', '2025-06-30');
  }, 180_000);

  afterAll(async () => {
    await harness?.cleanup();
  }, 30_000);

  it.each(['admin', 'partner', 'analyst'])(
    'allows signed %s through all three role guards before request validation',
    async (role) => {
      const credential = harness.token(userId, [fundId], role);
      const before = await observationProjection();
      const responses = await Promise.all([
        sendWrite('post', `/api/funds/${fundId}/kpi-observations`, credential),
        sendWrite('post', `/api/funds/${fundId}/kpi-observations/imports`, credential),
        sendWrite('patch', `/api/funds/${fundId}/kpi-observations/999999/review`, credential),
      ]);

      expect(responses.map((response) => response.status)).toEqual([428, 428, 428]);
      expect(responses.every((response) => response.body.code !== 'TEAM_WRITE_REQUIRED')).toBe(
        true
      );
      expect(await observationProjection()).toEqual(before);
    }
  );

  it.each([
    [
      'signed service role',
      () => harness.token(userId, [fundId], 'service'),
      'WRITE_ROLE_REQUIRED',
    ],
    [
      'LP-linked analyst',
      () => harness.token(userId, [fundId], 'analyst', 77),
      'TEAM_WRITE_REQUIRED',
    ],
  ] as const)('denies %s on all three rows with zero mutation', async (_label, token, code) => {
    const credential = token();
    const before = await observationProjection();
    const responses = await Promise.all([
      sendWrite('post', `/api/funds/${fundId}/kpi-observations`, credential, CREATE_BODY),
      sendWrite('post', `/api/funds/${fundId}/kpi-observations/imports`, credential, {
        csvBase64: csvBase64(),
      }),
      sendWrite('patch', `/api/funds/${fundId}/kpi-observations/999999/review`, credential, {
        reviewStatus: 'accepted',
      }),
    ]);

    expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
    for (const response of responses) {
      expect(response.body).toMatchObject({ error: 'Forbidden', code });
    }
    expect(await observationProjection()).toEqual(before);
  });

  it.each([
    [
      'signed service role',
      () => harness.token(userId, [fundId], 'service'),
      'WRITE_ROLE_REQUIRED',
    ],
    [
      'LP-linked partner',
      () => harness.token(userId, [fundId], 'partner', 99),
      'TEAM_WRITE_REQUIRED',
    ],
    [
      'wrong-fund partner',
      () => harness.token(userId, [fundId + 10_000], 'partner'),
      'FUND_ACCESS_DENIED',
    ],
  ] as const)(
    'denies %s on complete valid writes against a seeded observation with zero mutation',
    async (label, token, code) => {
      const before = await observationProjection();
      const responses = await sendCompleteWrites(
        token(),
        `adr079-kpi-denied-${label.replaceAll(' ', '-')}`
      );

      expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
      for (const response of responses) {
        expect(response.body).toMatchObject({ error: 'Forbidden', code });
      }
      expect(await observationProjection()).toEqual(before);
    }
  );

  it('rejects unauthenticated complete valid writes with 401 and zero mutation', async () => {
    const before = await observationProjection();
    const responses = await sendCompleteWrites(null, 'adr079-kpi-unauthenticated');

    expect(
      responses.map((response) => response.status),
      JSON.stringify(responses.map((response) => response.body))
    ).toEqual([401, 401, 401]);
    expect(await observationProjection()).toEqual(before);
  });

  it('lets a fund-scoped analyst accept a seeded observation', async () => {
    const analyst = harness.token(userId, [fundId], 'analyst');
    const target = await seedObservation('2025-01-01', '2025-03-31');

    const reviewed = await request(harness.app)
      .patch(`/api/funds/${fundId}/kpi-observations/${target.observationId}/review`)
      .set('Authorization', `Bearer ${analyst}`)
      .set('If-Match', target.etag)
      .send({ reviewStatus: 'accepted', reviewComment: 'Validated against the source file' });

    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
    expect(reviewed.body).toMatchObject({
      observationId: target.observationId,
      reviewStatus: 'accepted',
      version: 2,
    });
    expect(
      (
        await harness.observer.query(
          `SELECT review_status, reviewed_by, version
             FROM kpi_observations
            WHERE id = $1 AND fund_id = $2`,
          [target.observationId, fundId]
        )
      ).rows
    ).toEqual([{ review_status: 'accepted', reviewed_by: userId, version: 2 }]);
  });

  it('persists an analyst create and partner review through the guarded HTTP routes', async () => {
    const analyst = harness.token(userId, [fundId], 'analyst');
    const partner = harness.token(userId, [fundId], 'partner');
    const created = await request(harness.app)
      .post(`/api/funds/${fundId}/kpi-observations`)
      .set('Authorization', `Bearer ${analyst}`)
      .set('Idempotency-Key', `adr079-kpi-create-${fundId}`)
      .send(CREATE_BODY);

    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const observationId = Number(created.body.observationId);

    const read = await request(harness.app)
      .get(`/api/funds/${fundId}/kpi-observations/${observationId}`)
      .set('Authorization', `Bearer ${partner}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);

    const reviewed = await request(harness.app)
      .patch(`/api/funds/${fundId}/kpi-observations/${observationId}/review`)
      .set('Authorization', `Bearer ${partner}`)
      .set('If-Match', read.headers.etag as string)
      .send({ reviewStatus: 'accepted', reviewComment: 'Matches the board deck' });

    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
    expect(reviewed.body).toMatchObject({
      observationId,
      reviewStatus: 'accepted',
      reviewComment: 'Matches the board deck',
      version: 2,
    });
    expect(
      (
        await harness.observer.query(
          `SELECT review_status, review_comment, version
             FROM kpi_observations
            WHERE id = $1 AND fund_id = $2`,
          [observationId, fundId]
        )
      ).rows
    ).toEqual([
      {
        review_status: 'accepted',
        review_comment: 'Matches the board deck',
        version: 2,
      },
    ]);
  });

  it('persists an admin CSV import through the guarded HTTP route', async () => {
    const admin = harness.token(userId, [fundId], 'admin');
    const response = await request(harness.app)
      .post(`/api/funds/${fundId}/kpi-observations/imports`)
      .set('Authorization', `Bearer ${admin}`)
      .set('Idempotency-Key', `adr079-kpi-import-${fundId}`)
      .send({ csvBase64: csvBase64(), sourceLabel: 'Q3 collection' });

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.imported).toHaveLength(1);
    expect(
      (
        await harness.observer.query(
          `SELECT source, source_label
             FROM kpi_observations
            WHERE fund_id = $1 AND idempotency_key = $2`,
          [fundId, `adr079-kpi-import-${fundId}:row:1`]
        )
      ).rows
    ).toEqual([{ source: 'csv_import', source_label: 'Q3 collection' }]);
  });
});
