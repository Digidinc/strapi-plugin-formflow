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
  status: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
/** A token in the current `<issued ms base36>.<hex>` format. */
const tokenIssued = (daysBack: number) =>
  `${(Date.now() - daysBack * DAY_MS).toString(36)}.${HEX64}`;

const drafts: Draft[] = [
  {
    id: 1,
    status: 'draft',
    data: { name: 'Ada' },
    metadata: { resumeToken: 'live-token' },
    updatedAt: daysAgo(EXPIRY_DAYS - 1),
  },
  {
    id: 2,
    status: 'draft',
    data: { name: 'Old' },
    metadata: { resumeToken: 'expired-token' },
    updatedAt: daysAgo(EXPIRY_DAYS + 1),
  },
];
const created: Array<Record<string, unknown>> = [];
const updated: Array<{ id: number; updatedAt: Date }> = [];
const deleteManyCalls: Array<Record<string, any>> = [];
let configuredDays: number | undefined = EXPIRY_DAYS;
/** Runs between the draft lookup and the conditional update (race injection). */
let beforeUpdate: (() => void) | null = null;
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
      // Emulates the DB filter: status + the optional `updatedAt.$gt` cutoff.
      async findMany({ filters }: { filters: Record<string, any> }) {
        const after = filters.updatedAt?.$gt;
        return drafts.filter((d) => d.status === filters.status && (!after || d.updatedAt > after));
      },
      async create({ data }: { data: Record<string, unknown> }) {
        created.push(data);
        return { ...data, updatedAt: createdUpdatedAt };
      },
    };
  },
  db: {
    query() {
      return {
        // Emulates the conditional UPDATE … WHERE id AND status AND updatedAt > cutoff.
        async updateMany({
          where,
          data,
        }: {
          where: Record<string, any>;
          data: Record<string, any>;
        }) {
          beforeUpdate?.();
          const row = drafts.find(
            (d) =>
              d.id === where.id &&
              d.status === where.status &&
              new Date(d.updatedAt) > where.updatedAt.$gt
          );
          if (!row) return { count: 0 };
          row.updatedAt = data.updatedAt.toISOString();
          updated.push({ id: row.id, updatedAt: data.updatedAt });
          return { count: 1 };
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
  const fresh = await service.savePartial(form.slug, { name: 'New' }, metadata);
  assert.match(fresh.resumeToken, /^[0-9a-z]+\.[0-9a-f]{64}$/);
  assert.equal(fresh.expiresAt, new Date(storedAt + EXPIRY_DAYS * DAY_MS).toISOString());
  assert.equal(created.length, 1);
  createdUpdatedAt = undefined;

  // Saving with a live token updates that draft; expiresAt is derived from the
  // exact updatedAt written to the row, so it never overstates validity.
  const resumed = await service.savePartial(form.slug, { name: 'Ada L.' }, metadata, 'live-token');
  assert.equal(resumed.resumeToken, 'live-token');
  assert.equal(updated.length, 1);
  assert.equal(
    resumed.expiresAt,
    new Date(updated[0].updatedAt.getTime() + EXPIRY_DAYS * DAY_MS).toISOString()
  );
  assert.equal(drafts[0].updatedAt, updated[0].updatedAt.toISOString());

  // Saving with an expired token never revives it: a new draft + token is issued.
  const replaced = await service.savePartial(form.slug, { name: 'Old' }, metadata, 'expired-token');
  assert.notEqual(replaced.resumeToken, 'expired-token');
  assert.equal(updated.length, 1);
  assert.equal(created.length, 2);

  // Race: cleanup deletes the draft between the lookup and the update. The
  // conditional update matches nothing, so the caller gets a NEW live draft
  // instead of the old token pointing at a deleted row.
  drafts.push({
    id: 3,
    status: 'draft',
    data: {},
    metadata: { resumeToken: 'racing-token' },
    updatedAt: daysAgo(EXPIRY_DAYS - 0.5),
  });
  beforeUpdate = () =>
    drafts.splice(
      drafts.findIndex((d) => d.id === 3),
      1
    );
  const raced = await service.savePartial(form.slug, { name: 'Race' }, metadata, 'racing-token');
  beforeUpdate = null;
  assert.notEqual(raced.resumeToken, 'racing-token');
  assert.equal(updated.length, 1);
  assert.equal(created.length, 3);

  // Loading: live works, unknown is null, expired is a typed 410.
  assert.deepEqual((await service.getPartial(form.slug, 'live-token'))?.data, { name: 'Ada' });
  assert.equal(await service.getPartial(form.slug, 'nope'), null);
  await assertExpired(service.getPartial(form.slug, 'expired-token'));

  // After cleanup purged the draft, a token issued before the expiry window
  // still answers 410; a recent or legacy (pre-expiry, plain hex) one is 404.
  await assertExpired(service.getPartial(form.slug, tokenIssued(EXPIRY_DAYS + 1)));
  assert.equal(await service.getPartial(form.slug, tokenIssued(EXPIRY_DAYS - 1)), null);
  assert.equal(await service.getPartial(form.slug, HEX64), null);

  // Without plugin config the 30-day default applies (the 11-day draft is live).
  configuredDays = undefined;
  assert.ok(await service.getPartial(form.slug, 'expired-token'));
  const defaulted = await service.savePartial(form.slug, {}, metadata);
  assertAbout(defaulted.expiresAt, Date.now() + 30 * DAY_MS);
  configuredDays = EXPIRY_DAYS;

  // Cleanup is one idempotent set-based delete of expired drafts only.
  assert.equal(await service.deleteExpiredDrafts(), 3);
  assert.equal(deleteManyCalls.length, 1);
  const { where } = deleteManyCalls[0];
  assert.equal(where.status, 'draft');
  assertAbout(where.updatedAt.$lt.toISOString(), Date.now() - EXPIRY_DAYS * DAY_MS);

  // The public API maps both expired cases to HTTP 410 with a clear message.
  const controller = publicController({ strapi }) as any;
  for (const resumeToken of ['expired-token', tokenIssued(EXPIRY_DAYS + 1)]) {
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
