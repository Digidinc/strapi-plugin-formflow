import assert from 'node:assert/strict';

import formService from '../form';

const serviceFor = (fields: unknown[]) =>
  formService({
    strapi: {
      plugin: () => ({ service: () => ({ recordEvent: () => undefined }) }),
      documents: () => ({
        findMany: async () => [
          { documentId: 'd', slug: 's', title: 'T', isActive: true, settings: {}, fields },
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

  console.log('public-schema-layout: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
