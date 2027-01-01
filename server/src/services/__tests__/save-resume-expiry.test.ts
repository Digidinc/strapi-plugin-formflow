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
const draft = (id: number) => drafts.find((d) => d.id === id);
const remove = (id: number) =>
  drafts.splice(
    drafts.findIndex((d) => d.id === id),
    1
  );

addDraft(1, 'live-token', daysAgo(EXPIRY_DAYS - 1));
addDraft(2, 'expired-token', daysAgo(EXPIRY_DAYS + 1));
drafts[0].data = { name: 'Ada' };

const created: Array<Record<string, unknown>> = [];
const claims: number[] = [];
const updates: string[] = [];
const deleteManyCalls: Array<Record<string, any>> = [];
let configuredDays: number | undefined = EXPIRY_DAYS;
/** Hooks that simulate a concurrent cleanup or admin action at precise points. */
let beforeClaim: (() => unknown) | null = null;
let beforeMark: (() => unknown) | null = null;
let beforeReRead: (() => unknown) | null = null;
const marks: number[] = [];
const warnings: string[] = [];
/** Shifts the service's clock (Date.now) to simulate time passing mid-request. */
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;
let beforeDocumentUpdate: (() => void) | null = null;
/** What the DB reports as the new row's `updatedAt` on create. */
let createdUpdatedAt: string | undefined;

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
        return drafts
          .filter((d) => d.status === filters.status && (!after || d.updatedAt > after))
          .map((d) => ({ ...d }));
      },
      async create({ data }: { data: Record<string, unknown> }) {
        created.push(data);
        return { ...data, updatedAt: createdUpdatedAt };
      },
      // Like Strapi: returns null for a missing document, and the timestamps
      // lifecycle stamps updatedAt at write time.
      async update({ documentId, data }: { documentId: string; data: Record<string, any> }) {
        beforeDocumentUpdate?.();
        const row = drafts.find((d) => d.documentId === documentId);
        if (!row) return null;
        row.data = data.data;
        row.updatedAt = new Date().toISOString();
        updates.push(documentId);
        return { ...row };
      },
    };
  },
  db: {
    query() {
      return {
        // Emulates a single conditional UPDATE: WHERE id [AND status] AND updatedAt
        // > cutoff (claim) | <= cutoff (expired mark) | = exact (re-expire).
        async updateMany({
          where,
          data,
        }: {
          where: Record<string, any>;
          data: Record<string, any>;
        }) {
          const isClaim = Boolean(where.updatedAt?.$gt);
          await (isClaim ? beforeClaim?.() : beforeMark?.());
          const row = drafts.find((d) => {
            if (d.id !== where.id || (where.status && d.status !== where.status)) return false;
            const at = new Date(d.updatedAt).getTime();
            const w = where.updatedAt;
            if (w.$gt) return at > w.$gt.getTime();
            if (w.$lte) return at <= w.$lte.getTime();
            return at === w.getTime();
          });
          if (!row) return { count: 0 };
          row.updatedAt = data.updatedAt.toISOString();
          if (isClaim) claims.push(row.id);
          else marks.push(row.id);
          return { count: 1 };
        },
        async findOne({ where }: { where: Record<string, any> }) {
          await beforeReRead?.();
          const row = drafts.find((d) => d.id === where.id && d.status === where.status);
          return row ? { ...row } : null;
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
  log: { error() {}, warn: (message: string) => warnings.push(message) },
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
  for (const bad of [0, -1, 1.5, null, NaN, Infinity, 3651, 1e9, Number.MAX_SAFE_INTEGER]) {
    assert.throws(
      () => config.validator({ saveResumeExpiryDays: bad as number }),
      /"saveResumeExpiryDays" must be a whole number of days from 1 to 3650/
    );
  }
  // A string (e.g. from an env var) is named as a string so the error is clear.
  assert.throws(
    () => config.validator({ saveResumeExpiryDays: '30' as unknown as number }),
    /from 1 to 3650 \(got "30"\)/
  );

  // A new draft gets a timestamped token and an expiry from the stored row time.
  const storedAt = Date.now() - 5_000;
  createdUpdatedAt = new Date(storedAt).toISOString();
  const fresh = await save();
  assert.match(fresh.resumeToken, /^[0-9a-z]+\.[0-9a-f]{64}$/);
  assert.equal(fresh.expiresAt, new Date(storedAt + EXPIRY_DAYS * DAY_MS).toISOString());
  createdUpdatedAt = undefined;

  // A live token: the conditional claim matches, then the values are written
  // through the Document Service; expiresAt comes from the stored updatedAt.
  const resumed = await save('live-token', { name: 'Ada L.' });
  assert.equal(resumed.resumeToken, 'live-token');
  assert.deepEqual(claims, [1]);
  assert.deepEqual(updates, ['doc-1']);
  assert.equal(
    resumed.expiresAt,
    new Date(new Date(draft(1)!.updatedAt).getTime() + EXPIRY_DAYS * DAY_MS).toISOString()
  );

  // An expired token is never extended: a new draft + token is issued.
  let createdBefore = created.length;
  const replaced = await save('expired-token');
  assert.notEqual(replaced.resumeToken, 'expired-token');
  assert.equal(created.length, createdBefore + 1);
  assert.ok(draft(2)!.updatedAt < daysAgo(EXPIRY_DAYS), 'expired draft must not be extended');

  // Race: the draft expires between the lookup and the claim. The claim matches
  // nothing, nothing is extended, and the save gets a new draft (no error).
  addDraft(3, 'crossing-token', daysAgo(EXPIRY_DAYS - 0.5));
  beforeClaim = () => {
    draft(3)!.updatedAt = daysAgo(EXPIRY_DAYS + 0.01);
  };
  createdBefore = created.length;
  const crossed = await save('crossing-token');
  beforeClaim = null;
  assert.notEqual(crossed.resumeToken, 'crossing-token');
  assert.equal(created.length, createdBefore + 1);
  assert.ok(draft(3)!.updatedAt < daysAgo(EXPIRY_DAYS), 'expired draft must not be extended');

  // Race: the cleanup deletes the draft between the lookup and the claim.
  addDraft(4, 'racing-token', daysAgo(EXPIRY_DAYS - 0.5));
  beforeClaim = () => remove(4);
  const raced = await save('racing-token');
  beforeClaim = null;
  assert.notEqual(raced.resumeToken, 'racing-token');

  // Race: the draft vanishes after the claim (e.g. an admin deletes it) and the
  // Document Service update returns null. The save still succeeds with a new draft.
  addDraft(5, 'vanishing-token', daysAgo(1));
  beforeDocumentUpdate = () => remove(5);
  createdBefore = created.length;
  const vanished = await save('vanishing-token');
  beforeDocumentUpdate = null;
  assert.notEqual(vanished.resumeToken, 'vanishing-token');
  assert.equal(created.length, createdBefore + 1);

  // Contention: the claim was decided while the draft had life left, then waited
  // (row lock) past its expiry. A GET in that window answers 410 and marks the
  // draft, so the claim matches nothing and the token never answers 200 again.
  const MARGIN = 60_000;
  const nearExpiry = () =>
    new Date(Date.now() - EXPIRY_DAYS * DAY_MS + MARGIN + 5_000).toISOString();
  addDraft(6, 'contended-token', nearExpiry());
  beforeClaim = async () => {
    beforeClaim = null;
    clockOffset += 2 * MARGIN;
    await assertExpired(service.getPartial(form.slug, 'contended-token'));
  };
  const contended = await save('contended-token');
  assert.notEqual(contended.resumeToken, 'contended-token');
  await assertExpired(service.getPartial(form.slug, 'contended-token'));
  assert.equal(draft(6)!.updatedAt, new Date(0).toISOString());
  clockOffset = 0;

  // Contention with no GET in the window: the claim lands after expiry, the
  // re-check sees it took >= the margin, re-expires the draft and issues a new
  // token. The old token answers 410, never 200.
  addDraft(7, 'stalled-token', nearExpiry());
  beforeClaim = () => {
    beforeClaim = null;
    clockOffset += 2 * MARGIN;
  };
  const stalled = await save('stalled-token');
  assert.notEqual(stalled.resumeToken, 'stalled-token');
  assert.equal(draft(7)!.updatedAt, new Date(0).toISOString());
  await assertExpired(service.getPartial(form.slug, 'stalled-token'));
  clockOffset = 0;

  // The GET's expired mark loses to a concurrent save that just extended the
  // draft: no 410 is given; the GET answers from the extended row (200).
  addDraft(8, 'revived-by-save-token', daysAgo(EXPIRY_DAYS + 0.1));
  draft(8)!.data = { name: 'Still here' };
  beforeMark = () => {
    beforeMark = null;
    draft(8)!.updatedAt = new Date(Date.now()).toISOString();
  };
  assert.deepEqual((await service.getPartial(form.slug, 'revived-by-save-token'))?.data, {
    name: 'Still here',
  });

  // The claim itself fails (e.g. a MySQL lock wait timeout): the save does not
  // fail (no 500); it saves into a new draft and the old one is untouched.
  addDraft(11, 'lock-timeout-token', daysAgo(1));
  const beforeTimeout = draft(11)!.updatedAt;
  beforeClaim = () => {
    beforeClaim = null;
    throw new Error('Lock wait timeout exceeded; try restarting transaction');
  };
  const timedOut = await save('lock-timeout-token');
  assert.notEqual(timedOut.resumeToken, 'lock-timeout-token');
  assert.equal(draft(11)!.updatedAt, beforeTimeout);
  assert.match(warnings.join('\n'), /claim failed, starting a new draft: .*Lock wait timeout/);

  // The mark loses to a stalled claim that then re-expires the draft before the
  // GET re-reads it: the GET answers 410 (the row is marked), not 200.
  addDraft(10, 'reexpired-token', daysAgo(EXPIRY_DAYS + 0.1));
  beforeMark = () => {
    beforeMark = null;
    draft(10)!.updatedAt = new Date(Date.now()).toISOString();
  };
  beforeReRead = () => {
    beforeReRead = null;
    draft(10)!.updatedAt = new Date(0).toISOString();
  };
  await assertExpired(service.getPartial(form.slug, 'reexpired-token'));

  // Only the live draft was ever written through the Document Service.
  assert.deepEqual(updates, ['doc-1']);

  // Loading: live works, unknown is null, expired is a typed 410.
  assert.deepEqual((await service.getPartial(form.slug, 'live-token'))?.data, { name: 'Ada L.' });
  assert.equal(await service.getPartial(form.slug, 'nope'), null);
  await assertExpired(service.getPartial(form.slug, 'expired-token'));

  // Purged tokens: the 410 depends only on the token's issue time and the fixed
  // 1-day minimum expiry, so changing the config never flips it to 404.
  for (const days of [1, EXPIRY_DAYS, 30, 3650]) {
    configuredDays = days;
    await assertExpired(service.getPartial(form.slug, tokenIssued(5)));
    await assertExpired(service.getPartial(form.slug, tokenIssued(1.01)));
    assert.equal(await service.getPartial(form.slug, tokenIssued(0.5)), null);
    assert.equal(await service.getPartial(form.slug, HEX64), null);
  }
  configuredDays = EXPIRY_DAYS;

  // Without plugin config the 30-day default applies: an 11-day-old draft is
  // live. A token that already answered 410 stays 410 even with a longer expiry.
  configuredDays = undefined;
  addDraft(9, 'eleven-days-token', daysAgo(EXPIRY_DAYS + 1));
  assert.ok(await service.getPartial(form.slug, 'eleven-days-token'));
  await assertExpired(service.getPartial(form.slug, 'expired-token'));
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
