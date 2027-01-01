import assert from 'node:assert/strict';

import config, { MAX_SAVE_RESUME_EXPIRY_DAYS } from '../../config';
import publicController from '../../controllers/public';
import submissionService, { type SubmittableForm } from '../submission';

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_DAYS = 10;
const HEX64 = 'a'.repeat(64);

const form: SubmittableForm = {
  documentId: 'resume-form-id',
  slug: 'resume-form',
  title: 'Resume form',
  isActive: true,
  updatedAt: '2026-01-01T00:00:00.000Z',
  fields: [{ id: 'name-id', type: 'text', name: 'name', label: 'Name' }],
};

interface Draft {
  id: number;
  documentId: string;
  status: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
/** A token in the current `<issued ms base36>.<hex>` format. */
const tokenIssued = (daysBack: number) =>
  `${(Date.now() - daysBack * DAY_MS).toString(36)}.${HEX64}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const drafts: Draft[] = [];
const addDraft = (id: number, resumeToken: string, updatedAt: string) => {
  drafts.push({
    id,
    documentId: `doc-${id}`,
    status: 'draft',
    data: {},
    metadata: { resumeToken },
    updatedAt,
  });
};
addDraft(1, 'live-token', daysAgo(EXPIRY_DAYS - 1));
addDraft(2, 'expired-token', daysAgo(EXPIRY_DAYS + 1));
drafts[0].data = { name: 'Ada' };

const created: Array<Record<string, unknown>> = [];
/** Document Service updates, in write order, with the stamped updatedAt. */
const updates: Array<{ documentId: string; updatedAt: string }> = [];
const deleteManyCalls: Array<Record<string, any>> = [];
let lockReads = 0;
let configuredDays: number | undefined = EXPIRY_DAYS;
/** Hooks that simulate concurrent activity at precise points. */
let afterLookup: (() => Promise<void> | void) | null = null;
let beforeLock: (() => void) | null = null;
/** What the DB reports as the new row's `updatedAt` on create. */
let createdUpdatedAt: string | undefined;

// Transactions hold the draft row lock until they finish: serialize them.
let lockChain: Promise<unknown> = Promise.resolve();

const strapi: any = {
  plugin() {
    return {
      service(name: string) {
        if (name === 'form') return { findBySlug: async () => form };
        if (name === 'validation') return { sanitize: (_f: unknown, data: unknown) => data };
        if (name === 'license') return { can: () => true };
        if (name === 'submission') return service;
        throw new Error(`Unexpected service: ${name}`);
      },
    };
  },
  documents() {
    return {
      // Emulates the DB filter: status + the optional `updatedAt.$gt` prefilter.
      async findMany({ filters }: { filters: Record<string, any> }) {
        const after = filters.updatedAt?.$gt;
        const rows = drafts
          .filter((d) => d.status === filters.status && (!after || d.updatedAt > after))
          .map((d) => ({ ...d }));
        await afterLookup?.();
        return rows;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        created.push(data);
        return { ...data, updatedAt: createdUpdatedAt };
      },
      // Like Strapi: the timestamps lifecycle stamps updatedAt at write time.
      async update({ documentId, data }: { documentId: string; data: Record<string, any> }) {
        const row = drafts.find((d) => d.documentId === documentId);
        if (!row) return null;
        row.data = data.data;
        row.updatedAt = new Date().toISOString();
        updates.push({ documentId, updatedAt: row.updatedAt });
        return { ...row };
      },
    };
  },
  db: {
    transaction(cb: () => Promise<unknown>) {
      const run = lockChain.then(cb);
      lockChain = run.catch(() => undefined);
      return run;
    },
    queryBuilder() {
      let where: Record<string, any> = {};
      let locked = false;
      const qb: any = {
        select: () => qb,
        where: (w: Record<string, any>) => ((where = w), qb),
        forUpdate: () => ((locked = true), qb),
        first: () => qb,
        async execute() {
          assert.ok(locked, 'the draft row must be read with FOR UPDATE');
          lockReads += 1;
          beforeLock?.();
          const row = drafts.find((d) => d.id === where.id && d.status === where.status);
          return row ? { id: row.id, updatedAt: row.updatedAt } : null;
        },
      };
      return qb;
    },
    query() {
      return {
        updateMany() {
          throw new Error('resaves must go through the Document Service');
        },
        async deleteMany(params: Record<string, any>) {
          deleteManyCalls.push(params);
          return { count: 3 };
        },
      };
    },
  },
  config: {
    get(_key: string, defaultValue: unknown) {
      return configuredDays === undefined ? defaultValue : { saveResumeExpiryDays: configuredDays };
    },
  },
  log: { error() {} },
};

const service = submissionService({ strapi });
const metadata = { ipAddress: '127.0.0.1', submittedAt: '2026-01-01T00:00:00.000Z' };
const save = (token?: string, values: Record<string, unknown> = { name: 'x' }) =>
  service.savePartial(form.slug, values, metadata, token);

const assertAbout = (iso: string, expectedMs: number) => {
  assert.ok(Math.abs(new Date(iso).getTime() - expectedMs) < 60_000, `${iso} not near expected`);
};

const assertExpired = (promise: Promise<unknown>) =>
  assert.rejects(promise, (error: any) => {
    assert.equal(error.status, 410);
    assert.equal(error.name, 'ResumeTokenExpiredError');
    return true;
  });

void (async () => {
  // Config: whole days from 1 to the max, rejected at startup with the range.
  assert.equal(config.default.saveResumeExpiryDays, 30);
  assert.equal(MAX_SAVE_RESUME_EXPIRY_DAYS, 3650);
  assert.doesNotThrow(() => config.validator({ saveResumeExpiryDays: 1 }));
  assert.doesNotThrow(() => config.validator({ saveResumeExpiryDays: 3650 }));
  for (const bad of [0, -1, 1.5, '30', null, NaN, Infinity, 3651, 1e9, Number.MAX_SAFE_INTEGER]) {
    assert.throws(
      () => config.validator({ saveResumeExpiryDays: bad as number }),
      /"saveResumeExpiryDays" must be a whole number of days from 1 to 3650/
    );
  }

  // A new draft gets a timestamped token and an expiry from the stored row time.
  const storedAt = Date.now() - 5_000;
  createdUpdatedAt = new Date(storedAt).toISOString();
  const fresh = await save();
  assert.match(fresh.resumeToken, /^[0-9a-z]+\.[0-9a-f]{64}$/);
  assert.equal(fresh.expiresAt, new Date(storedAt + EXPIRY_DAYS * DAY_MS).toISOString());
  createdUpdatedAt = undefined;

  // A live token is resaved through the Document Service under a row lock, and
  // expiresAt is derived from the updatedAt that write stored.
  const resumed = await save('live-token', { name: 'Ada L.' });
  assert.equal(resumed.resumeToken, 'live-token');
  assert.equal(updates.length, 1);
  assert.equal(lockReads, 1);
  assert.equal(
    resumed.expiresAt,
    new Date(new Date(updates[0].updatedAt).getTime() + EXPIRY_DAYS * DAY_MS).toISOString()
  );

  // An expired token is never extended: a new draft + token is issued.
  const createdBefore = created.length;
  const replaced = await save('expired-token');
  assert.notEqual(replaced.resumeToken, 'expired-token');
  assert.equal(updates.length, 1);
  assert.equal(created.length, createdBefore + 1);

  // (1) Expiry is decided under the lock, right before the write: a draft that
  // was live at lookup but expired by the time the lock is taken is NOT revived.
  addDraft(3, 'crossing-token', daysAgo(EXPIRY_DAYS - 0.5));
  beforeLock = () => {
    drafts.find((d) => d.id === 3)!.updatedAt = daysAgo(EXPIRY_DAYS + 0.01);
  };
  const crossed = await save('crossing-token');
  beforeLock = null;
  assert.notEqual(crossed.resumeToken, 'crossing-token');
  assert.equal(updates.length, 1);
  assert.ok(drafts.find((d) => d.id === 3)!.updatedAt < daysAgo(EXPIRY_DAYS));

  // Race with cleanup: the draft is deleted before the lock. The save gets a
  // NEW live draft instead of the old token pointing at a deleted row.
  addDraft(4, 'racing-token', daysAgo(EXPIRY_DAYS - 0.5));
  beforeLock = () =>
    drafts.splice(
      drafts.findIndex((d) => d.id === 4),
      1
    );
  const raced = await save('racing-token');
  beforeLock = null;
  assert.notEqual(raced.resumeToken, 'racing-token');
  assert.equal(updates.length, 1);

  // (1) Monotonic: a save that started first but writes last must not move the
  // expiry backward. A stalls after its lookup while B saves; A's stamp is still
  // taken at its own write, so the draft's updatedAt only moves forward.
  addDraft(5, 'busy-token', daysAgo(1));
  let releaseA!: () => void;
  const aStalled = new Promise<void>((resolve) => (releaseA = resolve));
  afterLookup = async () => {
    afterLookup = null; // only A stalls
    await aStalled;
  };
  const saveA = save('busy-token', { name: 'A' });
  await sleep(5);
  const resB = await save('busy-token', { name: 'B' });
  const stampB = drafts.find((d) => d.id === 5)!.updatedAt;
  await sleep(5);
  releaseA();
  const resA = await saveA;
  const stampA = drafts.find((d) => d.id === 5)!.updatedAt;
  assert.equal(resA.resumeToken, 'busy-token');
  assert.ok(stampA > stampB, `expiry moved backward: ${stampA} <= ${stampB}`);
  assert.ok(new Date(resA.expiresAt) > new Date(resB.expiresAt));

  // (3) Every resave went through documents().update (db.query().updateMany
  // throws in this mock), each behind a FOR UPDATE read.
  assert.equal(updates.length, 3);
  assert.equal(lockReads, 5);

  // Loading: live works, unknown is null, expired is a typed 410.
  assert.deepEqual((await service.getPartial(form.slug, 'live-token'))?.data, { name: 'Ada L.' });
  assert.equal(await service.getPartial(form.slug, 'nope'), null);
  await assertExpired(service.getPartial(form.slug, 'expired-token'));

  // (2) Purged tokens: the 410 depends only on the token's issue time and the
  // fixed 1-day minimum expiry, so changing the config never flips it to 404.
  for (const days of [1, EXPIRY_DAYS, 30, 3650]) {
    configuredDays = days;
    await assertExpired(service.getPartial(form.slug, tokenIssued(5)));
    await assertExpired(service.getPartial(form.slug, tokenIssued(1.01)));
    assert.equal(await service.getPartial(form.slug, tokenIssued(0.5)), null);
    assert.equal(await service.getPartial(form.slug, HEX64), null);
  }
  configuredDays = EXPIRY_DAYS;

  // Without plugin config the 30-day default applies (the 11-day draft is live).
  configuredDays = undefined;
  assert.ok(await service.getPartial(form.slug, 'expired-token'));
  assertAbout((await save()).expiresAt, Date.now() + 30 * DAY_MS);
  configuredDays = EXPIRY_DAYS;

  // Cleanup is one idempotent set-based delete of expired drafts only.
  assert.equal(await service.deleteExpiredDrafts(), 3);
  assert.equal(deleteManyCalls.length, 1);
  const { where } = deleteManyCalls[0];
  assert.equal(where.status, 'draft');
  assertAbout(where.updatedAt.$lt.toISOString(), Date.now() - EXPIRY_DAYS * DAY_MS);

  // The public API maps both expired cases to HTTP 410 with a clear message.
  const controller = publicController({ strapi }) as any;
  for (const resumeToken of ['expired-token', tokenIssued(5)]) {
    const ctx: any = {
      params: { slug: form.slug, resumeToken },
      status: 200,
      notFound: (message: string) => ({ notFound: message }),
    };
    const body = await controller.getPartialForm(ctx);
    assert.equal(ctx.status, 410);
    assert.equal(body.error.name, 'ResumeTokenExpiredError');
    assert.match(body.error.message, /expired/);
  }

  console.log('All assertions passed: save & resume tokens expire.');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
