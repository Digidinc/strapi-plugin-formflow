import assert from 'node:assert/strict';

import formService from '../form';
import formController from '../../controllers/form';
import { LOCALE_TEXT_LIMITS, localeOverridesError } from '../../utils/locale-overrides';

const serviceFor = (fields: unknown[], locales: unknown = {}) =>
  formService({
    strapi: {
      plugin: () => ({ service: () => ({ recordEvent: () => undefined }) }),
      documents: () => ({
        findMany: async () => [
          { documentId: 'd', slug: 's', title: 'T', isActive: true, settings: {}, fields, locales },
        ],
      }),
    } as any,
  });

const run = async () => {
  const schema: any = await serviceFor([
    { id: 'h', type: 'heading', name: 'h', label: 'About you', attributes: { level: 'h3' } },
    {
      id: 'p',
      type: 'paragraph',
      name: 'p',
      label: 'Paragraph',
      attributes: { content: 'Line one\n<b>not html</b>', secret: 'x' },
    },
    { id: 'e', type: 'email', name: 'email', label: 'Email', attributes: { secret: 'x' } },
    // Legacy or hand-edited data: no/invalid level, missing or non-string content.
    { id: 'h2', type: 'heading', name: 'h2', label: 'No level' },
    { id: 'h3', type: 'heading', name: 'h3', label: 'Bad', attributes: { level: 'script' } },
    { id: 'p2', type: 'paragraph', name: 'p2', label: 'Empty', attributes: null },
    { id: 'p3', type: 'paragraph', name: 'p3', label: 'Obj', attributes: { content: { x: 1 } } },
    { id: 'd', type: 'divider', name: 'd', label: 'Divider', attributes: { level: 'h1' } },
  ]).getPublicSchema('s');

  const byId = Object.fromEntries(schema.fields.map((f: any) => [f.id, f]));

  assert.deepEqual(byId.h.attributes, { level: 'h3' });
  assert.equal(byId.h.label, 'About you');
  // Content is passed through as plain text (renderers must not treat it as HTML);
  // unknown keys are dropped.
  assert.deepEqual(byId.p.attributes, { content: 'Line one\n<b>not html</b>' });
  assert.ok(!('attributes' in byId.e), 'input fields expose no attributes');
  assert.deepEqual(byId.h2.attributes, { level: 'h2' });
  assert.deepEqual(byId.h3.attributes, { level: 'h2' });
  assert.ok(!('attributes' in byId.p2));
  assert.ok(!('attributes' in byId.p3));
  assert.ok(!('attributes' in byId.d));
  // Order is preserved.
  assert.deepEqual(
    schema.fields.map((f: any) => f.id),
    ['h', 'p', 'e', 'h2', 'h3', 'p2', 'p3', 'd']
  );

  // Translated heading text (label) and paragraph text (content) per locale.
  const localized = [
    { id: 'h', type: 'heading', name: 'h', label: 'About you', attributes: { level: 'h3' } },
    { id: 'p', type: 'paragraph', name: 'p', label: 'P', attributes: { content: 'Hello' } },
    // A paragraph with no stored content still gets its translated text.
    { id: 'p2', type: 'paragraph', name: 'p2', label: 'P2' },
    { id: 'e', type: 'email', name: 'email', label: 'Email' },
  ];
  const locales = {
    fr: {
      fields: {
        h: { label: 'À propos de vous' },
        p: { content: 'Bonjour' },
        p2: { content: 'Texte' },
        // content only applies to paragraphs; non-string content is ignored.
        e: { content: 'x' },
      },
    },
    de: { fields: { p: { content: { bad: true } } } },
  };
  const fr: any = await serviceFor(localized, locales).getPublicSchema('s', { locale: 'fr' });
  const frById = Object.fromEntries(fr.fields.map((f: any) => [f.id, f]));
  assert.equal(frById.h.label, 'À propos de vous');
  assert.deepEqual(frById.h.attributes, { level: 'h3' });
  assert.deepEqual(frById.p.attributes, { content: 'Bonjour' });
  assert.deepEqual(frById.p2.attributes, { content: 'Texte' });
  assert.ok(!('attributes' in frById.e));
  assert.ok(!('content' in frById.e));

  const base: any = await serviceFor(localized, locales).getPublicSchema('s');
  assert.deepEqual(base.fields[1].attributes, { content: 'Hello' });
  assert.ok(!('attributes' in base.fields[2]));
  const de: any = await serviceFor(localized, locales).getPublicSchema('s', { locale: 'de' });
  assert.deepEqual(de.fields[1].attributes, { content: 'Hello' });

  // Invalid stored translations (from before the save check) fall back to the base text.
  const huge = 'x'.repeat(100_000);
  const badStored = {
    fr: {
      successMessage: { html: true },
      fields: {
        h: { label: 42 },
        p: { content: huge },
        p2: { content: ['x'] },
        e: { label: 'Courriel', placeholder: 'y'.repeat(256), description: 7 },
      },
    },
  };
  const bad: any = await serviceFor(localized, badStored).getPublicSchema('s', { locale: 'fr' });
  const badById = Object.fromEntries(bad.fields.map((f: any) => [f.id, f]));
  assert.equal(badById.h.label, 'About you');
  assert.deepEqual(badById.p.attributes, { content: 'Hello' });
  assert.ok(!('attributes' in badById.p2));
  assert.equal(badById.e.label, 'Courriel');
  assert.equal(badById.e.placeholder, undefined);
  assert.equal(badById.e.description, undefined);
  assert.ok(!('successMessage' in bad));
  // Text at the limit is served.
  const atLimit = 'z'.repeat(LOCALE_TEXT_LIMITS.content);
  const edge: any = await serviceFor(localized, {
    fr: { fields: { p: { content: atLimit } } },
  }).getPublicSchema('s', { locale: 'fr' });
  assert.equal(edge.fields[1].attributes.content, atLimit);

  // Save check: strings only, within the limits; unchanged stored values pass.
  assert.equal(localeOverridesError({ fr: { fields: { p: { content: 'Bonjour' } } } }), null);
  assert.match(
    localeOverridesError({ fr: { fields: { p: { content: { x: 1 } } } } }) ?? '',
    /^locales\.fr\.fields\.p\.content must be a string\.$/
  );
  assert.match(
    localeOverridesError({ fr: { fields: { p: { content: huge } } } }) ?? '',
    /^locales\.fr\.fields\.p\.content must be at most 5000 characters\.$/
  );
  assert.match(
    localeOverridesError({ fr: { fields: { h: { label: 'l'.repeat(1001) } } } }) ?? '',
    /label must be at most 1000 characters/
  );
  assert.match(
    localeOverridesError({ fr: { successMessage: 5 } }) ?? '',
    /successMessage must be a string/
  );
  assert.match(localeOverridesError({ fr: 'x' }) ?? '', /locales\.fr must be an object/);
  assert.match(localeOverridesError({ fr: { fields: [] } }) ?? '', /fields must be an object/);
  assert.equal(localeOverridesError(badStored, badStored), null, 'unchanged stored values pass');
  assert.match(
    localeOverridesError(
      { fr: { ...badStored.fr, fields: { ...badStored.fr.fields, h: { label: 43 } } } },
      badStored
    ) ?? '',
    /fields\.h\.label must be a string/,
    'a changed value is checked'
  );
  assert.equal(
    localeOverridesError(
      { fr: { ...badStored.fr, fields: { ...badStored.fr.fields, h: { label: 'Titre' } } } },
      badStored
    ),
    null,
    'fixing one value keeps the other stored ones'
  );

  // Controller: create and update answer 400 and save nothing.
  let writes = 0;
  const controllerStrapi: any = {
    plugin: () => ({
      service: () => ({
        findOne: async () => ({ documentId: 'f1', fields: localized, locales: badStored }),
        create: async () => {
          writes += 1;
          return { documentId: 'new' };
        },
        update: async () => {
          writes += 1;
          return { documentId: 'f1' };
        },
        can: () => true,
      }),
    }),
    log: { error() {} },
  };
  const controller = formController({ strapi: controllerStrapi });
  const ctx = (body: unknown, params: Record<string, string> = {}) => ({
    request: { body },
    params,
    status: 200,
    throw(status: number, error: unknown): never {
      throw Object.assign(error as object, { status });
    },
    notFound() {
      this.status = 404;
    },
  });
  const tooLong = { fr: { fields: { p: { content: huge } } } };
  const createCtx = ctx({ title: 'F', fields: localized, locales: tooLong });
  const createResult: any = await controller.create(createCtx as any);
  assert.equal(createCtx.status, 400);
  assert.equal(createResult.error.name, 'ValidationError');
  assert.match(createResult.error.message, /content must be at most 5000 characters/);
  const updateCtx = ctx({ locales: { fr: { fields: { p: { content: 5 } } } } }, { id: 'f1' });
  const updateResult: any = await controller.update(updateCtx as any);
  assert.equal(updateCtx.status, 400);
  assert.match(updateResult.error.message, /content must be a string/);
  assert.equal(writes, 0);
  // Re-saving a form whose stored translations predate the check still works.
  const resaveCtx = ctx({ fields: localized, locales: badStored }, { id: 'f1' });
  await controller.update(resaveCtx as any);
  assert.equal(resaveCtx.status, 200);
  assert.equal(writes, 1);

  console.log('public-schema-layout: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
