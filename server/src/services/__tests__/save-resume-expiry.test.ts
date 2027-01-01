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
  expiresAt: string | null;
}

/** Shifts the service's clock (Date.now) to simulate time passing mid-request. */
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;

const at = (daysFromNow: number) => new Date(Date.now() + daysFromNow * DAY_MS).toISOString();
/** A token in the current `<issued ms base36>.<hex>` format. */
const tokenIssued = (daysBack: number) =>
  `${(Date.now() - daysBack * DAY_MS).toString(36)}.${HEX64}`;

const drafts: Draft[] = [];
let nextId = 1;
const addDraft = (resumeToken: string, expiresAt: string | null, updatedAt = at(-1)) => {
  const id = nextId++;
  drafts.push({
    id,
    documentId: `doc-${id}`,
    status: 'draft',
    data: { name: `draft ${id}` },
    metadata: { resumeToken },
    updatedAt,
    expiresAt,
  });
  return id;
};
const draft = (id: number) => drafts.find((d) => d.id === id)!;
const remove = (id: number) =>
  drafts.splice(
    drafts.findIndex((d) => d.id === id),
    1
  );

const created: Array<Record<string, any>> = [];
const warnings: string[] = [];
let configuredDays: number | undefined = EXPIRY_DAYS;
/** Runs inside updateMany, before the row is matched (a wait, a delete, a lock timeout). */
let beforeWrite: (() => unknown) | null = null;

const matches = (d: Draft, where: Record<string, any>) => {
  if (where.id !== undefined && d.id !== where.id) return false;
  if (where.status !== undefined && d.status !== where.status) return false;
  const e = where.expiresAt;
  if (e?.$gt) return d.expiresAt !== null && new Date(d.expiresAt) > e.$gt;
  if (e?.$lt) return d.expiresAt !== null && new Date(d.expiresAt) < e.$lt;
  if (e?.$null) return d.expiresAt === null;
  return true;
};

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
      async findMany({ filters }: { filters: Record<string, any> }) {
        return drafts.filter((d) => d.status === filters.status).map((d) => ({ ...d }));
      },
      async create({ data }: { data: Record<string, any> }) {
        created.push(data);
        return { ...data };
      },
    };
  },
  db: {
    query() {
      return {
        // Emulates one conditional UPDATE … WHERE id [AND status] [AND expiresAt …].
        async updateMany({
          where,
          data,
        }: {
          where: Record<string, any>;
          data: Record<string, any>;
        }) {
          await beforeWrite?.();
          const row = drafts.find((d) => matches(d, where));
          if (!row) return { count: 0 };
          if (data.data) row.data = data.data;
          if (data.metadata) row.metadata = data.metadata;
          if (data.updatedAt) row.updatedAt = new Date(data.updatedAt).toISOString();
          if (data.expiresAt) row.expiresAt = data.expiresAt.toISOString();
          return { count: 1 };
        },
        async findOne({ where }: { where: Record<string, any> }) {
          const row = drafts.find((d) => d.id === where.id);
          return row ? { ...row } : null;
        },
        async findMany({ where, limit }: { where: Record<string, any>; limit: number }) {
          return drafts
            .filter((d) => matches(d, where))
            .slice(0, limit)
            .map((d) => ({ ...d }));
        },
        async deleteMany({ where }: { where: Record<string, any> }) {
          const doomed = drafts.filter((d) => matches(d, where)).map((d) => d.id);
          doomed.forEach(remove);
          return { count: doomed.length };
        },
      };
    },
  },
  config: {
    get(_key: string, defaultValue: unknown) {
      return configuredDays === undefined ? defaultValue : { saveResumeExpiryDays: configuredDays };
    },
  },
  log: { error() {}, warn: (message: string) => warnings.push(message) },
};

const service = submissionService({ strapi });
const metadata = { ipAddress: '127.0.0.1', submittedAt: '2026-01-01T00:00:00.000Z' };
const save = (token?: string, values: Record<string, unknown> = { name: 'x' }) =>
  service.savePartial(form.slug, values, metadata, token);
const load = (token: string) => service.getPartial(form.slug, token);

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
  for (const bad of [0, -1, 1.5, null, NaN, Infinity, 3651, 1e9, Number.MAX_SAFE_INTEGER]) {
    assert.throws(
      () => config.validator({ saveResumeExpiryDays: bad as number }),
      /"saveResumeExpiryDays" must be a whole number of days from 1 to 3650/
    );
  }
  assert.throws(
    () => config.validator({ saveResumeExpiryDays: '30' as unknown as number }),
    /from 1 to 3650 \(got "30"\)/
  );

  // A new draft gets a timestamped token and a fixed expiresAt, stored on the row.
  const fresh = await save();
  assert.match(fresh.resumeToken, /^[0-9a-z]+\.[0-9a-f]{64}$/);
  assert.equal(created[0].expiresAt.toISOString(), fresh.expiresAt);
  assert.equal(created[0].metadata.expiresAt, fresh.expiresAt, 'a copy is kept in metadata');
  assertAbout(fresh.expiresAt, Date.now() + EXPIRY_DAYS * DAY_MS);

  // A live token: the values are written, the token is kept, and the expiry
  // never moves, however often the draft is saved.
  const liveId = addDraft('live-token', at(5));
  const liveExpiry = draft(liveId).expiresAt;
  for (const name of ['one', 'two', 'three']) {
    const r = await save('live-token', { name });
    assert.equal(r.resumeToken, 'live-token');
    assert.equal(r.expiresAt, liveExpiry);
  }
  assert.deepEqual(draft(liveId).data, { name: 'three' });
  assert.equal(draft(liveId).expiresAt, liveExpiry);

  // An expired token is never written: a new draft + token, the old draft untouched.
  const expiredId = addDraft('expired-token', at(-1));
  const before = created.length;
  const replaced = await save('expired-token');
  assert.notEqual(replaced.resumeToken, 'expired-token');
  assert.equal(created.length, before + 1);
  assert.deepEqual(draft(expiredId).data, { name: `draft ${expiredId}` });

  // The write waits (e.g. on a row lock) and lands after expiry. Its time was
  // bound before the wait, so it may still write to the old row; that is left
  // as it is (the expiry never moves, so the token stays 410). The values go
  // into exactly one new draft, whose token is returned: nothing is lost.
  const slowId = addDraft('slow-token', new Date(Date.now() + 30_000).toISOString());
  const slowExpiry = draft(slowId).expiresAt;
  beforeWrite = () => {
    beforeWrite = null;
    clockOffset += 60_000;
  };
  const createdBeforeSlow = created.length;
  const slow = await save('slow-token', { name: 'late' });
  assert.notEqual(slow.resumeToken, 'slow-token');
  assert.equal(created.length, createdBeforeSlow + 1, 'exactly one replacement');
  assert.deepEqual(created[created.length - 1].data, { name: 'late' });
  assert.equal(draft(slowId).expiresAt, slowExpiry, 'a late write never moves the expiry');
  await assertExpired(load('slow-token'));
  clockOffset = 0;

  // Same millisecond: a valid save B and a late save A share one timestamp
  // (frozen clock). B is acknowledged with the token and its values load while
  // valid; A's values go into one replacement. No 410 -> 200, nothing lost.
  const msId = addDraft('same-ms-token', new Date(Date.now() + 30_000).toISOString());
  const frozen = Date.now();
  Date.now = () => frozen + clockOffset;
  const msB = await save('same-ms-token', { name: 'B' });
  assert.equal(msB.resumeToken, 'same-ms-token');
  assert.deepEqual((await load('same-ms-token'))?.data, { name: 'B' }, 'B loads while valid');
  beforeWrite = () => {
    beforeWrite = null;
    clockOffset += 60_000;
  };
  const createdBeforeMs = created.length;
  const msA = await save('same-ms-token', { name: 'A' });
  assert.notEqual(msA.resumeToken, 'same-ms-token');
  assert.equal(created.length, createdBeforeMs + 1, 'exactly one replacement');
  assert.deepEqual(created[created.length - 1].data, { name: 'A' });
  await assertExpired(load('same-ms-token'));
  await assertExpired(load('same-ms-token'));
  assert.equal(draft(msId).expiresAt !== null, true);
  Date.now = () => realNow() + clockOffset;
  clockOffset = 0;

  // A late save under a write lock (SQLite SQLITE_BUSY): the write throws, the
  // old row is untouched, the values go into one replacement, and the old token
  // never answers 200 once expired.
  const busyId = addDraft('busy-token', new Date(Date.now() + 30_000).toISOString());
  const busyData = { ...draft(busyId).data };
  beforeWrite = () => {
    beforeWrite = null;
    clockOffset += 60_000;
    throw new Error('SQLITE_BUSY: database is locked');
  };
  const createdBeforeBusy = created.length;
  const busy = await save('busy-token', { name: 'typed under lock' });
  assert.notEqual(busy.resumeToken, 'busy-token');
  assert.equal(created.length, createdBeforeBusy + 1, 'exactly one replacement');
  assert.deepEqual(created[created.length - 1].data, { name: 'typed under lock' });
  assert.deepEqual(draft(busyId).data, busyData, 'the old row is untouched');
  await assertExpired(load('busy-token'));
  clockOffset = 0;

  // A load whose legacy expiry write waits (a row lock) past the expiry: the
  // clock is read after the wait, so it answers 410, like any later load.
  addDraft(
    'legacy-blocked',
    null,
    new Date(Date.now() - EXPIRY_DAYS * DAY_MS + 30_000).toISOString()
  );
  beforeWrite = () => {
    beforeWrite = null;
    clockOffset += 60_000;
  };
  await assertExpired(load('legacy-blocked'));
  await assertExpired(load('legacy-blocked'));
  clockOffset = 0;

  // The draft is deleted before the write (cleanup, admin): a new draft and token.
  const goneId = addDraft('gone-token', at(1));
  beforeWrite = () => {
    beforeWrite = null;
    remove(goneId);
  };
  assert.notEqual((await save('gone-token')).resumeToken, 'gone-token');

  // The write throws (e.g. a MySQL lock wait timeout): no 500; a new draft and
  // token, and the old draft is untouched.
  const lockedId = addDraft('locked-token', at(1));
  beforeWrite = () => {
    beforeWrite = null;
    throw new Error('Lock wait timeout exceeded; try restarting transaction');
  };
  assert.notEqual((await save('locked-token')).resumeToken, 'locked-token');
  assert.deepEqual(draft(lockedId).data, { name: `draft ${lockedId}` });
  assert.match(warnings.join('\n'), /write failed, starting a new draft: .*Lock wait timeout/);

  // Competing resaves near expiry (the review's scenario): neither can extend
  // the draft, so once it expires it stays expired, and later saves get new tokens.
  const raceId = addDraft('race-token', new Date(Date.now() + 20_000).toISOString());
  const [a, b] = await Promise.all([
    save('race-token', { name: 'A' }),
    save('race-token', { name: 'B' }),
  ]);
  assert.equal(a.resumeToken, 'race-token');
  assert.equal(b.resumeToken, 'race-token');
  assert.equal(a.expiresAt, draft(raceId).expiresAt);
  clockOffset += 30_000;
  await assertExpired(load('race-token'));
  assert.notEqual((await save('race-token')).resumeToken, 'race-token');
  await assertExpired(load('race-token'));
  clockOffset = 0;

  // Loading: live works, unknown is null, expired is a typed 410 every time.
  assert.deepEqual((await load('live-token'))?.data, { name: 'three' });
  assert.equal(await load('nope'), null);
  await assertExpired(load('expired-token'));
  await assertExpired(load('expired-token'));

  // Purged tokens: the 410 depends only on the token's issue time and the fixed
  // 1-day minimum expiry, so changing the config never flips it to 404.
  for (const days of [1, EXPIRY_DAYS, 30, 3650]) {
    configuredDays = days;
    await assertExpired(load(tokenIssued(5)));
    await assertExpired(load(tokenIssued(1.01)));
    assert.equal(await load(tokenIssued(0.5)), null);
    assert.equal(await load(HEX64), null);
  }
  configuredDays = EXPIRY_DAYS;

  // Changing the option only affects new drafts: existing expiry is fixed.
  configuredDays = 30;
  assert.equal((await save('live-token')).expiresAt, liveExpiry);
  assertAbout((await save()).expiresAt, Date.now() + 30 * DAY_MS);
  configuredDays = EXPIRY_DAYS;

  // Legacy drafts (saved by an older version, no expiresAt) get updatedAt + the
  // window once, when first touched, and are then checked like any other.
  const legacyLiveId = addDraft('legacy-live', null, at(-5));
  assert.ok(await load('legacy-live'));
  assert.equal(
    draft(legacyLiveId).metadata.expiresAt,
    draft(legacyLiveId).expiresAt,
    'the backfill writes the metadata copy too'
  );
  assert.equal(
    draft(legacyLiveId).expiresAt,
    new Date(new Date(draft(legacyLiveId).updatedAt).getTime() + EXPIRY_DAYS * DAY_MS).toISOString()
  );
  const legacyOldId = addDraft('legacy-old', null, at(-40));
  await assertExpired(load('legacy-old'));
  assert.ok(draft(legacyOldId).expiresAt);
  // Another request stored the legacy expiry first: that value wins.
  const legacyRaceId = addDraft('legacy-race', null, at(-5));
  const firstValue = at(-1);
  beforeWrite = () => {
    beforeWrite = null;
    draft(legacyRaceId).expiresAt = firstValue;
  };
  await assertExpired(load('legacy-race'));
  assert.equal(draft(legacyRaceId).expiresAt, firstValue);
  // The column is empty (an older version restarted and Strapi dropped it) and
  // an older version just resaved the draft (recent updatedAt): the fixed expiry
  // kept in metadata wins over updatedAt, so the expired token stays expired.
  const droppedId = addDraft('dropped-column', null, at(0));
  draft(droppedId).metadata.expiresAt = at(-2);
  await assertExpired(load('dropped-column'));
  assert.equal(draft(droppedId).expiresAt, draft(droppedId).metadata.expiresAt);
  // The legacy expiry write fails: the request still answers (no 500).
  addDraft('legacy-locked', null, at(-5));
  beforeWrite = () => {
    beforeWrite = null;
    throw new Error('Lock wait timeout exceeded');
  };
  assert.ok(await load('legacy-locked'));

  // Cleanup: legacy drafts get their expiry first, then every draft whose
  // expiresAt has passed is deleted; live drafts and submissions stay.
  addDraft('legacy-cleanup-old', null, at(-40));
  const legacyCleanupLive = addDraft('legacy-cleanup-live', null, at(-2));
  drafts.push({ ...draft(addDraft('submitted', at(-100))), status: 'new', id: 999 });
  const deleted = await service.deleteExpiredDrafts();
  assert.ok(deleted >= 3, `deleted ${deleted}`);
  assert.ok(drafts.every((d) => d.status !== 'draft' || new Date(d.expiresAt!) >= new Date()));
  assert.ok(draft(legacyCleanupLive).expiresAt);
  assert.ok(
    drafts.some((d) => d.id === 999),
    'a non-draft submission is never deleted'
  );
  assert.ok(
    drafts.some((d) => d.id === liveId),
    'live drafts stay'
  );

  // The public API maps both expired cases to HTTP 410 with a clear message.
  const controller = publicController({ strapi }) as any;
  addDraft('controller-expired', at(-1));
  for (const resumeToken of ['controller-expired', tokenIssued(5)]) {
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

  console.log('All assertions passed: save & resume links expire at a fixed time.');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
