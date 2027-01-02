import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import publicController from '../../controllers/public';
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

  // A multipart step check never reads body text for a file field (submit does
  // not either), so text under the file's name cannot require its dependent.
  const textForFile = await service.validateStep('s', { doc: 'x' }, 0, {}, multipart);
  assert.deepEqual(textForFile.errors, {}, 'multipart step: body text is not a file');
  await service.submit('s', { doc: 'x' }, meta, {}, multipart);
  assert.equal('doc' in stored[stored.length - 1].data, false);

  // A form saved before names had to be unique: a text field and a file field
  // share "doc". The name keeps the text answer everywhere and an upload under
  // it is ignored (this fake has no upload service, so an upload would throw).
  form.fields.push({ id: 'dt', type: 'text', name: 'doc', label: 'Doc text' });
  await service.submit('s', { doc: 'typed answer' }, meta);
  assert.equal(stored[stored.length - 1].data.doc, 'typed answer', 'JSON submit keeps it');
  await service.submit('s', { doc: 'typed answer' }, meta, upload as any, multipart);
  assert.equal(stored[stored.length - 1].data.doc, 'typed answer', 'upload under it ignored');
  const shadowStep = await service.validateStep(
    's',
    { doc: 'typed answer' },
    0,
    upload as any,
    multipart
  );
  assert.deepEqual(shadowStep.errors, {}, 'the step sees the text, not the upload');
  await service.savePartial('s', { doc: 'typed answer' }, meta);
  assert.equal(stored[stored.length - 1].data.doc, 'typed answer', 'draft save keeps it');
  drafts.push({
    id: 2,
    expiresAt: '2999-01-01T00:00:00.000Z',
    data: { doc: 'typed answer' },
    metadata: { resumeToken: 'tok2' },
  });
  assert.equal(
    (await service.getPartial('s', 'tok2'))?.data.doc,
    'typed answer',
    'resume keeps it'
  );
  form.fields.pop();

  // Controller: the media type is read case-insensitively, and step checks and
  // drafts delete the parser's temp files on success and on error.
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let fail = false;
  const controllerStrapi: any = {
    plugin: () => ({
      service: () => ({
        validateStep: async (...args: unknown[]) => {
          calls.push({ method: 'validateStep', args });
          if (fail) throw new Error('boom');
          return { valid: true, errors: {}, step: 'one' };
        },
        savePartial: async (...args: unknown[]) => {
          calls.push({ method: 'savePartial', args });
          if (fail) throw { status: 402, name: 'PaymentRequiredError', message: 'Pro' };
          return { resumeToken: 't', expiresAt: 'x' };
        },
        submit: async (...args: unknown[]) => {
          calls.push({ method: 'submit', args });
          return { successMessage: 'ok' };
        },
      }),
    }),
    log: { error() {}, warn() {} },
  };
  const controller = publicController({ strapi: controllerStrapi });
  const dir = mkdtempSync(join(tmpdir(), 'ff-parity-'));
  const request = (body: Record<string, unknown>) => {
    const filepath = join(dir, `upload-${calls.length}-${Math.random()}`);
    writeFileSync(filepath, 'x');
    const ctx: any = {
      params: { slug: 's' },
      query: {},
      request: {
        body,
        ip: '127.0.0.1',
        headers: { 'content-type': 'Multipart/Form-Data; boundary=x' },
        files: { doc: [{ filepath, originalFilename: 'a.txt', size: 1 }] },
      },
      status: 200,
      notFound: () => undefined,
      throw: (status: number) => {
        throw Object.assign(new Error('thrown'), { status });
      },
    };
    return { ctx, filepath };
  };
  const options = (index: number) => calls[calls.length - 1].args[index] as { multipart: boolean };
  for (const failing of [false, true]) {
    fail = failing;
    const step = request({ _step: 'one' });
    await controller.submitForm(step.ctx).catch(() => undefined);
    assert.equal(options(4).multipart, true, 'Multipart/Form-Data is multipart');
    assert.equal(existsSync(step.filepath), false, `step temp file removed (error: ${failing})`);
    const draft = request({ topics: 'a' });
    await controller.savePartialForm(draft.ctx);
    assert.equal(options(4).multipart, true);
    assert.equal(existsSync(draft.filepath), false, `draft temp file removed (error: ${failing})`);
  }

  console.log('multipart-parity: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
