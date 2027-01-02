import assert from 'node:assert/strict';

import formService from '../form';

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

  console.log('public-schema-layout: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
