import assert from 'node:assert/strict';

import submissionService from '../submission';
import validationService from '../validation';

// Step validation, drafts and the final submit read a body the same way, for
// JSON and multipart alike.
const form: any = {
  documentId: 'f',
  slug: 's',
  title: 'T',
  isActive: true,
  updatedAt: '2027-01-01T00:00:00.000Z',
  settings: {
    layout: 'multi-step',
    steps: [{ id: 'one', fields: ['t', 'd', 'f', 'fn', 'w', 'n'] }],
  },
  fields: [
    {
      id: 't',
      type: 'checkbox',
      name: 'topics',
      label: 'Topics',
      options: [
        { label: 'Product', value: 'product' },
        { label: 'Updates', value: 'product-updates' },
      ],
    },
    {
      id: 'd',
      type: 'text',
      name: 'details',
      label: 'Details',
      required: true,
      conditional: { field: 'topics', operator: 'contains', value: 'product' },
    },
    { id: 'f', type: 'file', name: 'doc', label: 'Doc' },
    {
      id: 'fn',
      type: 'text',
      name: 'doc_note',
      label: 'Doc note',
      required: true,
      conditional: { field: 'doc', operator: 'is_not_empty' },
    },
    { id: 'w', type: 'address', name: 'where', label: 'Where', attributes: { map: true } },
    {
      id: 'n',
      type: 'text',
      name: 'note',
      label: 'Note',
      required: true,
      conditional: { field: 'where', operator: 'equals', value: '1 Main St' },
    },
  ],
};

const stored: Array<Record<string, any>> = [];
const drafts: any[] = [];
const fakeStrapi: any = {
  plugin: () => ({
    service: (name: string) =>
      name === 'validation'
        ? validationService({ strapi: fakeStrapi })
        : name === 'license'
          ? { can: (feature: string) => feature === 'saveResume' }
          : {
              findBySlug: async () => form,
              incrementSubmissionCount: async () => {},
              recordEvent() {},
            },
  }),
  documents: () => ({
    create: async (args: any) => {
      stored.push(args.data);
      return { documentId: 'x', ...args.data };
    },
    findMany: async () => drafts,
  }),
  config: { get: (_k: string, d: unknown) => d ?? {} },
  log: { error() {}, warn() {}, info() {} },
};

const run = async () => {
  const service = submissionService({ strapi: fakeStrapi });
  const meta = { ipAddress: '127.0.0.1', submittedAt: '2027-01-01T00:00:00.000Z' } as any;
  const multipart = { multipart: true };
  const upload = { doc: { originalFilename: 'a.pdf', mimetype: 'application/pdf', size: 10 } };
  const pinned = '{"address":"1 Main St","lat":1,"lng":2}';

  // A one-value multipart checkbox arrives as a scalar: the step reads it as an
  // array, like submit, so `contains` is exact membership and details stay hidden.
  const scalar = await service.validateStep('s', { topics: 'product-updates' }, 0, {}, multipart);
  assert.deepEqual(scalar.errors, {}, 'scalar checkbox: step agrees with submit');
  assert.equal(scalar.valid, true);
  const both = await service.validateStep('s', { topics: ['product'] }, 0);
  assert.deepEqual(Object.keys(both.errors), ['details'], 'exact membership still shows details');

  // A multipart step that carries the file counts it as present, like submit.
  const withFile = await service.validateStep('s', {}, 0, upload as any, multipart);
  assert.deepEqual(Object.keys(withFile.errors), ['doc_note'], 'uploaded file counts on a step');
  const noFile = await service.validateStep('s', {}, 0, {}, multipart);
  assert.deepEqual(noFile.errors, {}, 'no file: its dependent stays hidden');
  // SDK 1.5.0 sends a chosen file as `{ name, size, type }` in a JSON step check.
  const sdk150 = await service.validateStep(
    's',
    { doc: { name: 'a.pdf', size: 10, type: 'application/pdf' } },
    0
  );
  assert.deepEqual(Object.keys(sdk150.errors), ['doc_note'], 'SDK 1.5.0 file placeholder');

  // A pinned multipart address listed in the marker is decoded on a step, like submit.
  const pin = await service.validateStep(
    's',
    { where: pinned, '__formflow.pins': 'where' },
    0,
    {},
    multipart
  );
  assert.deepEqual(Object.keys(pin.errors), ['note'], 'pinned address decoded on a step');
  await assert.rejects(
    service.submit('s', { where: pinned, '__formflow.pins': 'where' }, meta, {}, multipart),
    (error: any) => {
      assert.deepEqual(Object.keys(error.details), ['note'], 'submit reads it the same way');
      return true;
    }
  );

  // Drafts: the same values are stored for JSON and multipart, files never are.
  await service.savePartial(
    's',
    { topics: 'product-updates', where: pinned, '__formflow.pins': 'where', _step: '0' },
    meta,
    undefined,
    multipart
  );
  await service.savePartial(
    's',
    { topics: ['product-updates'], where: JSON.parse(pinned), doc: {} },
    meta
  );
  const [multipartDraft, jsonDraft] = stored.slice(-2).map((row) => row.data);
  assert.deepEqual(multipartDraft, {
    topics: ['product-updates'],
    where: { address: '1 Main St', lat: 1, lng: 2 },
  });
  assert.deepEqual(jsonDraft, multipartDraft, 'JSON and multipart drafts store the same values');

  // A draft an older version saved with `doc: {}` never resumes as a chosen file.
  drafts.push({
    id: 1,
    expiresAt: '2999-01-01T00:00:00.000Z',
    data: { topics: ['product'], doc: {} },
    metadata: { resumeToken: 'tok' },
  });
  const resumed = await service.getPartial('s', 'tok');
  assert.deepEqual(resumed?.data, { topics: ['product'] });

  // A file field's value comes only from uploads: body text is never stored as a file.
  await service.submit('s', { doc: { id: 1, url: 'https://evil.example/x' } }, meta);
  assert.equal('doc' in stored[stored.length - 1].data, false, 'no forged file reference');

  console.log('multipart-parity: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
