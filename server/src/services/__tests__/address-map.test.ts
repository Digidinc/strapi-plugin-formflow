import assert from 'node:assert/strict';

import config from '../../config';
import publicController from '../../controllers/public';
import { createGeocoder } from '../../utils/address-map';
import { parseAddressValue } from '../../utils/validation-rules';
import formService from '../form';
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

  // Geocoder: User-Agent, Nominatim params, 1 request/second, cache.
  let clock = 0;
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), headers: init.headers as Record<string, string> });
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
  assert.deepEqual(await geocode(cfg, 'Montreal'), [{ label: 'Montreal', lat: 45.5, lng: -73.6 }]);
  assert.equal(calls[0].headers['User-Agent'], 'test-site');
  const sent = new URL(calls[0].url);
  assert.equal(sent.origin + sent.pathname, 'https://geo.example/search');
  assert.equal(sent.searchParams.get('q'), 'Montreal');
  assert.equal(sent.searchParams.get('format'), 'jsonv2');
  assert.deepEqual(await geocode(cfg, 'montreal'), [{ label: 'Montreal', lat: 45.5, lng: -73.6 }]);
  assert.equal(calls.length, 1, 'cached (case-insensitive)');
  clock = 999;
  assert.equal(await geocode(cfg, 'Paris'), 'busy');
  clock = 1000;
  assert.notEqual(await geocode(cfg, 'Paris'), 'busy');
  assert.equal(calls.length, 2);

  // Controller: 404 unless configured and the form has a map address field.
  const callGeocode = async (fields: unknown[], q: string, map: unknown = MAP_CONFIG) => {
    const ctx: any = { params: { slug: 's' }, query: { q }, status: 200 };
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

  // Config validator.
  assert.doesNotThrow(() => config.validator({ map: MAP_CONFIG } as any));
  assert.throws(() => config.validator({ map: { tileUrl: 1 } } as any), /map\.tileUrl/);
  assert.throws(
    () => config.validator({ map: { geocoder: { url: true } } } as any),
    /geocoder\.url/
  );
  assert.equal(config.default.map.geocoder.url, '', 'geocoding is off by default');

  console.log('address-map: ok');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
