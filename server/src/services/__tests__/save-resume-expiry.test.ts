import assert from 'node:assert/strict';

import config from '../../config';
import publicController from '../../controllers/public';
import submissionService, { type SubmittableForm } from '../submission';

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_DAYS = 10;

const form: SubmittableForm = {
  documentId: 'resume-form-id',
  slug: 'resume-form',
  title: 'Resume form',
  isActive: true,
  updatedAt: '2026-01-01T00:00:00.000Z',
  fields: [{ id: 'name-id', type: 'text', name: 'name', label: 'Name' }],
};

interface Draft {
  documentId: string;
  status: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

const drafts: Draft[] = [
  {
    documentId: 'live',
    status: 'draft',
    data: { name: 'Ada' },
    metadata: { resumeToken: 'live-token' },
    updatedAt: daysAgo(EXPIRY_DAYS - 1),
  },
  {
    documentId: 'expired',
    status: 'draft',
    data: { name: 'Old' },
    metadata: { resumeToken: 'expired-token' },
    updatedAt: daysAgo(EXPIRY_DAYS + 1),
  },
];
const created: Array<Record<string, unknown>> = [];
const updated: string[] = [];
const deleteManyCalls: Array<Record<string, any>> = [];
let configuredDays: number | undefined = EXPIRY_DAYS;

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
        return data;
      },
      async update({ documentId }: { documentId: string }) {
        updated.push(documentId);
      },
    };
  },
  db: {
    query() {
      return {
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

void (async () => {
  // Config: positive integers only; the default is 30 days.
  assert.equal(config.default.saveResumeExpiryDays, 30);
  assert.doesNotThrow(() => config.validator({ saveResumeExpiryDays: 7 }));
  for (const bad of [0, -1, 1.5, '30']) {
    assert.throws(
      () => config.validator({ saveResumeExpiryDays: bad as number }),
      /saveResumeExpiryDays/
    );
  }

  // A new draft's expiry honours the configured lifetime.
  const fresh = await service.savePartial(form.slug, { name: 'New' }, metadata);
  assertAbout(fresh.expiresAt, Date.now() + EXPIRY_DAYS * DAY_MS);
  assert.equal(created.length, 1);

  // Saving with a live token updates that draft and slides the expiry.
  const resumed = await service.savePartial(form.slug, { name: 'Ada L.' }, metadata, 'live-token');
  assert.equal(resumed.resumeToken, 'live-token');
  assert.deepEqual(updated, ['live']);
  assertAbout(resumed.expiresAt, Date.now() + EXPIRY_DAYS * DAY_MS);

  // Saving with an expired token never revives it: a new draft + token is issued.
  const replaced = await service.savePartial(form.slug, { name: 'Old' }, metadata, 'expired-token');
  assert.notEqual(replaced.resumeToken, 'expired-token');
  assert.deepEqual(updated, ['live']);
  assert.equal(created.length, 2);

  // Loading: live works, unknown is null, expired is a typed 410.
  assert.deepEqual((await service.getPartial(form.slug, 'live-token'))?.data, { name: 'Ada' });
  assert.equal(await service.getPartial(form.slug, 'nope'), null);
  await assert.rejects(service.getPartial(form.slug, 'expired-token'), (error: any) => {
    assert.equal(error.status, 410);
    assert.equal(error.name, 'ResumeTokenExpiredError');
    return true;
  });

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

  // The public API maps an expired token to HTTP 410 with a clear message.
  const controller = publicController({ strapi }) as any;
  const ctx: any = {
    params: { slug: form.slug, resumeToken: 'expired-token' },
    status: 200,
    notFound: (message: string) => ({ notFound: message }),
  };
  const body = await controller.getPartialForm(ctx);
  assert.equal(ctx.status, 410);
  assert.equal(body.error.name, 'ResumeTokenExpiredError');
  assert.match(body.error.message, /expired/);

  console.log('All assertions passed: save & resume tokens expire.');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
