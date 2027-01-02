import assert from 'node:assert/strict';

import config from '../../config';
import publicController from '../../controllers/public';
import { tilesAround } from '../../../../admin/src/utils/map-tiles';
import {
  createGeocoder,
  pinsKeyIsControl,
  reservedFieldNameError,
  reservedHoneypotNameError,
} from '../../utils/address-map';
import { findFormEntitlementBlock } from '../../utils/form-entitlements';
import { evaluateConditional, parseAddressValue } from '../../utils/validation-rules';
import formService from '../form';
import submissionService from '../submission';
import validationService from '../validation';

const validation = validationService({ strapi: {} as any });
const check = (value: unknown) => validation.validateFieldType('address', value, []);

const MAP_CONFIG = {
  tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
  attribution: '&copy; OSM',
  geocoder: { url: 'https://geo.example/search', userAgent: 'test-site' },
};

const fakeStrapi = (fields: unknown[], map: unknown = MAP_CONFIG) =>
  ({
    plugin: () => ({
      service: () => ({
        recordEvent: () => undefined,
        findBySlug: async () => ({ isActive: true, fields }),
      }),
    }),
    documents: () => ({
      findMany: async () => [
        { documentId: 'd', slug: 's', title: 'T', isActive: true, settings: {}, fields },
      ],
    }),
    config: { get: () => map },
    log: { warn: () => undefined },
  }) as any;

const run = async () => {
  // Validation: existing shapes keep working; a pin is optional but must be valid.
  assert.equal(check('1 Main St'), null);
  assert.equal(check({ street: '1 Main St' }), null);
  assert.equal(check({ address: '1 Main St', lat: 45.5, lng: -73.6 }), null);
  assert.equal(check({ address: '', lat: 45.5, lng: -73.6 }), null, 'a pin alone is an address');
  assert.equal(check({ address: '' }), 'Address must be a non-empty value');
  assert.equal(check({}), 'Address must be a non-empty value');
  const bad = 'Address location must be a valid latitude and longitude';
  assert.equal(check({ address: 'x', lat: 91, lng: 0 }), bad);
  assert.equal(check({ address: 'x', lat: 0, lng: 181 }), bad);
  assert.equal(check({ address: 'x', lat: '45', lng: '-73' }), bad);
  assert.equal(check({ address: 'x', lat: 45 }), bad, 'lat without lng');
  assert.equal(check({ address: 'x', lat: null, lng: null }), null);
  assert.deepEqual(validation.sanitizeValue('address', { address: ' a\u0000 ', lat: 1, lng: 2 }), {
    address: 'a',
    lat: 1,
    lng: 2,
  });

  // Multipart carries the address object as JSON text.
  assert.deepEqual(parseAddressValue('{"address":"a","lat":1,"lng":2}'), {
    address: 'a',
    lat: 1,
    lng: 2,
  });
  assert.equal(parseAddressValue('{not json'), '{not json');
  assert.equal(parseAddressValue('[1,2]'), '[1,2]');
  assert.equal(parseAddressValue('1 Main St'), '1 Main St');

  // Public schema: only map address fields get attributes, and only then settings.map.
  const mapForm: any = await formService({
    strapi: fakeStrapi([
      { id: 'a', type: 'address', name: 'where', label: 'Where', attributes: { map: true, x: 1 } },
      { id: 'b', type: 'address', name: 'plain', label: 'Plain' },
      { id: 'c', type: 'address', name: 'off', label: 'Off', attributes: { map: 'yes' } },
    ]),
  }).getPublicSchema('s');
  assert.deepEqual(mapForm.fields[0].attributes, { map: true });
  assert.ok(!('attributes' in mapForm.fields[1]));
  assert.ok(!('attributes' in mapForm.fields[2]));
  assert.deepEqual(mapForm.settings.map, {
    tileUrl: MAP_CONFIG.tileUrl,
    attribution: MAP_CONFIG.attribution,
    geocoding: true,
  });
  const plainForm: any = await formService({
    strapi: fakeStrapi([{ id: 'b', type: 'address', name: 'plain', label: 'Plain' }]),
  }).getPublicSchema('s');
  assert.ok(!('map' in plainForm.settings), 'forms without a map keep their settings shape');

  // Geocoder: User-Agent, no redirects, Nominatim params, 1 request/second, per-client limit, cache.
  let clock = 0;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      json: async () => [
        { display_name: 'Montreal', lat: '45.5', lon: '-73.6' },
        { display_name: 'Broken', lat: 'x', lon: '1' },
      ],
    } as Response;
  }) as unknown as typeof fetch;
  const geocode = createGeocoder(fakeFetch, () => clock);
  const cfg = MAP_CONFIG.geocoder;
  const montreal = [{ label: 'Montreal', lat: 45.5, lng: -73.6 }];
  assert.deepEqual(await geocode(cfg, 'Montreal', 'ip-a'), montreal);
  assert.equal((calls[0].init.headers as Record<string, string>)['User-Agent'], 'test-site');
  assert.equal(calls[0].init.redirect, 'error', 'never follows a redirect off the trusted host');
  const sent = new URL(calls[0].url);
  assert.equal(sent.origin + sent.pathname, 'https://geo.example/search');
  assert.equal(sent.searchParams.get('q'), 'Montreal');
  assert.equal(sent.searchParams.get('format'), 'jsonv2');
  assert.deepEqual(await geocode(cfg, 'montreal', 'ip-b'), montreal);
  assert.equal(calls.length, 1, 'cached (case-insensitive), free for any client');
  clock = 999;
  assert.equal(await geocode(cfg, 'Paris', 'ip-b'), 1, 'instance-wide: wait 1 s');
  clock = 1000;
  assert.equal(await geocode(cfg, 'Paris', 'ip-a'), 4, 'same client within 5 s: wait');
  assert.notEqual(typeof (await geocode(cfg, 'Paris', 'ip-b')), 'number', 'another client may go');
  assert.equal(calls.length, 2);
  clock = 5000;
  assert.notEqual(
    typeof (await geocode(cfg, 'Lyon', 'ip-a')),
    'number',
    'client free again after 5 s'
  );

  // Controller: the query comes from the POST body; 404 unless configured and the form has a map field.
  const callGeocode = async (fields: unknown[], query: unknown, map: unknown = MAP_CONFIG) => {
    const ctx: any = {
      params: { slug: 's' },
      query: {},
      request: { body: { query }, ip: '1.2.3.4' },
      status: 200,
    };
    ctx.notFound = () => {
      ctx.status = 404;
    };
    await publicController({ strapi: fakeStrapi(fields, map) }).geocode(ctx);
    return ctx.status;
  };
  const mapFields = [{ type: 'address', name: 'a', attributes: { map: true } }];
  const off = { ...MAP_CONFIG, geocoder: { url: '', userAgent: '' } };
  assert.equal(await callGeocode(mapFields, 'Montreal', off), 404, 'geocoding off');
  assert.equal(await callGeocode([{ type: 'address', name: 'a' }], 'Montreal'), 404, 'no map');
  assert.equal(await callGeocode(mapFields, 'ab'), 400);
  assert.equal(await callGeocode(mapFields, undefined), 400, 'no query in the body');

  // Conditions on an address keep working once a pin makes the value an object.
  const pinned = { where: { address: '1 Main St', lat: 1, lng: 2 } };
  assert.equal(
    evaluateConditional({ field: 'where', operator: 'contains', value: 'Main' }, pinned, 'address'),
    true
  );
  assert.equal(
    evaluateConditional(
      { field: 'where', operator: 'equals', value: '1 Main St' },
      pinned,
      'address'
    ),
    true
  );
  assert.equal(
    evaluateConditional(
      { field: 'where', operator: 'not_equals', value: '1 Main St' },
      pinned,
      'address'
    ),
    false
  );
  const pinOnly = { where: { address: '', lat: 1, lng: 2 } };
  assert.equal(
    evaluateConditional({ field: 'where', operator: 'is_not_empty' }, pinOnly, 'address'),
    true,
    'a pin is an answer'
  );
  // Unpinned structured values keep the legacy (1.8.0 / SDK 1.4.0) semantics exactly.
  const legacy = { where: { street: '2 Main St', city: 'Springfield' } };
  const rule = (operator: string, value?: string) =>
    ({ field: 'where', operator, value }) as Parameters<typeof evaluateConditional>[0];
  assert.equal(evaluateConditional(rule('contains', 'Springfield'), legacy, 'address'), false);
  assert.equal(evaluateConditional(rule('equals', '[object Object]'), legacy, 'address'), true);
  assert.equal(
    evaluateConditional(rule('not_equals', '2 Main St, Springfield'), legacy, 'address'),
    true
  );
  assert.equal(
    evaluateConditional(
      rule('equals', '[object Object]'),
      { where: { address: '1 Main St' } },
      'address'
    ),
    true,
    'unpinned { address } object: legacy too'
  );
  assert.equal(
    evaluateConditional(
      rule('contains', 'Springfield'),
      { where: { ...legacy.where, lat: 1, lng: 2 } },
      'address'
    ),
    true,
    'pinned structured value: its string parts'
  );
  assert.equal(
    evaluateConditional(
      { field: 'where', operator: 'contains', value: 'Main' },
      { where: '1 Main St' },
      'address'
    ),
    true
  );

  // Submission service: pinned address keeps its dependent field; JSON text is decoded on multipart only.
  const stored: Array<Record<string, unknown>> = [];
  const form = {
    documentId: 'f',
    slug: 's',
    title: 'T',
    isActive: true,
    fields: [
      {
        id: 'w',
        type: 'address',
        name: 'where',
        label: 'Where',
        required: true,
        attributes: { map: true },
      },
      {
        id: 'n',
        type: 'text',
        name: 'note',
        label: 'Note',
        conditional: { field: 'where', operator: 'contains', value: 'Main' },
      },
    ],
  };
  const subStrapi: any = {
    plugin: () => ({
      service: (name: string) =>
        name === 'validation'
          ? validationService({ strapi: subStrapi })
          : name === 'license'
            ? { can: () => false }
            : {
                findBySlug: async () => form,
                incrementSubmissionCount: async () => {},
                recordEvent() {},
              },
    }),
    documents: () => ({
      create: async (args: any) => {
        stored.push(args.data.data);
        return { documentId: 'x', ...args.data };
      },
    }),
    config: { get: (_k: string, d: unknown) => d ?? {} },
    log: { error() {}, warn() {}, info() {} },
  };
  const submissions = submissionService({ strapi: subStrapi });
  const meta = { ipAddress: '127.0.0.1', submittedAt: '2027-01-01T00:00:00.000Z' } as any;
  await submissions.submit(
    's',
    { where: { address: '1 Main St', lat: 1, lng: 2 }, note: 'ring twice' },
    meta
  );
  assert.deepEqual(stored[0], {
    where: { address: '1 Main St', lat: 1, lng: 2 },
    note: 'ring twice',
  });
  const jsonText = '{"address":"1 Main St","lat":1,"lng":2}';
  await submissions.submit('s', { where: jsonText }, meta);
  assert.equal(stored[1].where, jsonText, 'JSON bodies are never decoded');
  await submissions.submit(
    's',
    { where: jsonText, '__formflow.pins': 'where' },
    meta,
    {},
    { multipart: true }
  );
  assert.deepEqual(
    stored[2],
    { where: { address: '1 Main St', lat: 1, lng: 2 } },
    'multipart field marked in __formflow.pins is decoded; the marker is not stored'
  );
  // Unmarked JSON-shaped multipart text (e.g. from a custom input, sent by SDK 1.4.0 or
  // this SDK) is read as text exactly like 1.8.0, so its dependent note is kept.
  const typed = '{"street":"1 Main St"}';
  await submissions.submit(
    's',
    { where: typed, note: 'ring twice' },
    meta,
    {},
    { multipart: true }
  );
  assert.deepEqual(stored[3], { where: typed, note: 'ring twice' }, 'unmarked text is not decoded');
  await submissions.submit(
    's',
    { where: typed, note: 'ring twice', '__formflow.pins': ['other'] },
    meta,
    {},
    { multipart: true }
  );
  assert.deepEqual(stored[4], { where: typed, note: 'ring twice' }, 'marker for another field');
  await submissions.submit('s', { where: jsonText, '__formflow.pins': 'where' }, meta);
  assert.equal(stored[5].where, jsonText, 'JSON bodies are never decoded, even when marked');

  // Collision-safe marker.
  const fields = form.fields as any[];
  const original = [...fields];
  // (a) A map-disabled address listed in the marker is not decoded; its dependent note is kept.
  fields[0] = { ...original[0], attributes: { map: false } };
  await submissions.submit(
    's',
    { where: typed, note: 'ring twice', '__formflow.pins': 'where' },
    meta,
    {},
    { multipart: true }
  );
  assert.deepEqual(stored[6], { where: typed, note: 'ring twice' }, 'map off: never decoded');
  // (b) A real field named like the old marker is an ordinary answer (JSON and multipart).
  fields.splice(0, fields.length, ...original, {
    id: 'o',
    type: 'text',
    name: '_addressPins',
    label: 'Old',
    required: true,
  });
  await submissions.submit('s', { where: 'x', _addressPins: 'kept' }, meta);
  assert.equal(stored[7]._addressPins, 'kept', 'JSON: a field named _addressPins is kept');
  await submissions.submit(
    's',
    { where: 'x', _addressPins: 'kept' },
    meta,
    {},
    { multipart: true }
  );
  assert.equal(stored[8]._addressPins, 'kept', 'multipart: a field named _addressPins is kept');
  // (c) A form saved before the name was reserved may have a real "__formflow.pins" field:
  //     it is an ordinary answer, never a marker, and nothing is decoded.
  fields.splice(0, fields.length, ...original, {
    id: 'r',
    type: 'text',
    name: '__formflow.pins',
    label: 'Legacy',
    required: true,
  });
  await submissions.submit(
    's',
    { where: jsonText, '__formflow.pins': 'where' },
    meta,
    {},
    { multipart: true }
  );
  assert.deepEqual(
    stored[9],
    { where: jsonText, '__formflow.pins': 'where' },
    'legacy real field: kept as its answer, no decoding'
  );
  await submissions.submit('s', { where: 'y', '__formflow.pins': 'answer' }, meta);
  assert.equal(stored[10]['__formflow.pins'], 'answer', 'legacy real field kept in JSON too');
  fields.splice(0, fields.length, ...original);
  // (d) An older form whose honeypot name is exactly "__formflow.pins": the key keeps
  //     its honeypot meaning and is never read as the marker, so nothing is decoded.
  (form as any).settings = { spam: { honeypot: false, honeypotFieldName: '__formflow.pins' } };
  await submissions.submit(
    's',
    { where: jsonText, '__formflow.pins': 'where' },
    meta,
    {},
    { multipart: true }
  );
  assert.equal(stored[11].where, jsonText, 'honeypot-named key: never honoured as the marker');
  delete (form as any).settings;
  assert.equal(
    pinsKeyIsControl({ fields: [], settings: { spam: { honeypotFieldName: '_gotcha' } } }),
    true
  );
  assert.equal(
    pinsKeyIsControl({ fields: [], settings: { spam: { honeypotFieldName: '__formflow.pins' } } }),
    false
  );
  assert.equal(pinsKeyIsControl({ fields: [{ name: '__formflow.pins' }] }), false);

  // Builder: a new honeypot name in the reserved namespace is rejected; an existing one keeps working.
  const spamWith = (honeypotFieldName: string) => ({ spam: { honeypot: true, honeypotFieldName } });
  assert.match(String(reservedHoneypotNameError(spamWith('__formflow.pins'))), /reserved/);
  assert.match(
    String(reservedHoneypotNameError(spamWith('__formflowTrap'), spamWith('_gotcha'))),
    /reserved/
  );
  assert.equal(reservedHoneypotNameError(spamWith('_gotcha')), null);
  assert.equal(
    reservedHoneypotNameError(undefined, spamWith('__formflow.pins')),
    null,
    'settings not sent'
  );
  assert.equal(
    reservedHoneypotNameError(spamWith('__formflow.pins'), spamWith('__formflow.pins')),
    null,
    'an existing reserved honeypot name keeps working'
  );

  // Builder: new field names in the reserved namespace are rejected; retained ones keep working.
  assert.match(
    String(reservedFieldNameError([{ name: '__formflow.pins' }])),
    /reserved/,
    'reserved name rejected'
  );
  assert.match(String(reservedFieldNameError([{ name: '__formflowX' }])), /reserved/);
  assert.equal(reservedFieldNameError([{ name: '_addressPins' }, { name: 'where' }]), null);
  assert.equal(
    reservedFieldNameError([{ name: '__formflow.pins' }], [{ name: '__formflow.pins' }]),
    null,
    'a name the stored form already has keeps working'
  );
  assert.match(
    String(reservedFieldNameError([{ name: '__formflow.other' }], [{ name: '__formflow.pins' }])),
    /reserved/
  );

  // Admin static map: the poles are clamped instead of looping forever.
  for (const lat of [-90, 90, -89.9, 0]) {
    const tiles = tilesAround(lat, 10, 'https://t/{z}/{x}/{y}.png');
    assert.ok(tiles.length > 0 && tiles.length <= 9, `finite tiles at lat ${lat}`);
  }

  // A provider error must never put the searched address in the logs, only an HTTP status.
  const warnings: string[] = [];
  const logStrapi = (fetchImpl: typeof fetch) => {
    (globalThis as any).fetch = fetchImpl;
    const base = fakeStrapi(mapFields);
    base.log = { warn: (message: string) => warnings.push(message) };
    return base;
  };
  const secret = 'Evergreen Terrace 742';
  const realFetch = globalThis.fetch;
  for (const [i, fake] of [
    // Body that is not JSON and quotes the query: JSON.parse's message would echo it.
    async () => new Response(`${secret} was not found`, { status: 200 }),
    async () => new Response(`bad gateway for ${secret}`, { status: 503 }),
    async () => {
      throw new TypeError(`fetch failed for ${secret}`);
    },
  ].entries()) {
    const ctx: any = {
      params: { slug: 's' },
      query: {},
      request: { body: { query: `${secret} ${i}` }, ip: `10.0.0.${i}` },
      status: 200,
      notFound() {},
    };
    await new Promise((r) => setTimeout(r, 1000)); // instance-wide 1 request/second
    await publicController({ strapi: logStrapi(fake as typeof fetch) }).geocode(ctx);
    assert.equal(ctx.status, 502);
  }
  (globalThis as any).fetch = realFetch;
  assert.equal(warnings.length, 3);
  assert.ok(
    warnings.every((w) => !w.includes('Evergreen')),
    `no address in logs: ${warnings}`
  );
  assert.equal(warnings[1], '[FormFlow] Geocoding failed (HTTP 503)');

  // Save gate: turning the map on needs Pro, even on a retained address field.
  const denyAll = () => false;
  const addr = (map?: boolean) => ({
    id: 'a',
    type: 'address',
    name: 'where',
    ...(map === undefined ? {} : { attributes: { map } }),
  });
  const mapBlock = { entitled: false, feature: 'fields.address', requiredTier: 'pro' };
  assert.deepEqual(
    findFormEntitlementBlock({ fields: [addr()] }, { fields: [addr(true)] }, denyAll),
    mapBlock,
    'enabling the map on a retained field'
  );
  assert.deepEqual(
    findFormEntitlementBlock({ fields: [addr(false)] }, { fields: [addr(true)] }, denyAll),
    mapBlock
  );
  assert.equal(
    findFormEntitlementBlock({ fields: [addr(true)] }, { fields: [addr(true)] }, denyAll),
    null,
    'keeping it on'
  );
  assert.equal(
    findFormEntitlementBlock({ fields: [addr(true)] }, { fields: [addr(false)] }, denyAll),
    null,
    'turning it off'
  );
  assert.equal(findFormEntitlementBlock({ fields: [addr()] }, { fields: [addr()] }, denyAll), null);
  assert.equal(
    findFormEntitlementBlock(
      { fields: [addr()] },
      { fields: [addr(true)] },
      (f) => f === 'fields.address'
    ),
    null,
    'entitled'
  );

  // Config validator.
  assert.doesNotThrow(() => config.validator({ map: MAP_CONFIG } as any));
  assert.throws(() => config.validator({ map: { tileUrl: 1 } } as any), /map\.tileUrl/);
  assert.throws(
    () => config.validator({ map: { geocoder: { url: true } } } as any),
    /geocoder\.url/
  );
  assert.equal(config.default.map.geocoder.url, '', 'geocoding is off by default');

  assert.throws(
    () => config.validator({ map: { geocoder: { url: 'nominatim.local' } } } as any),
    /absolute http/
  );
  assert.throws(
    () => config.validator({ map: { geocoder: { url: 'ftp://g.example/search' } } } as any),
    /absolute http/
  );
  assert.throws(
    () => config.validator({ map: { geocoder: { url: 'https://u:p@g.example/search' } } } as any),
    /without credentials/
  );
  assert.doesNotThrow(
    () => config.validator({ map: { geocoder: { url: '' } } } as any),
    'empty = off'
  );

  console.log('address-map: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
