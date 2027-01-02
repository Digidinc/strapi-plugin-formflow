import type { Core } from '@strapi/strapi';

import type { FormFlowConfig } from '../config';

/**
 * Map of the address field: which fields have it, the public map settings,
 * and server-side geocoding ("Find on map").
 *
 * Requests go from this server, never the visitor's browser, so the geocoder
 * sees neither the visitor's IP nor their browser. Built for the public
 * Nominatim usage policy (https://operations.osmfoundation.org/policies/nominatim/):
 * an identifying User-Agent, at most one request per second for the whole
 * instance, cached results, and one explicit search per click (the SDK never
 * autocompletes).
 */

/**
 * Field names starting with this are reserved for request control keys, so
 * they can never collide with a real field (new fields cannot use them).
 */
export const RESERVED_FIELD_PREFIX = '__formflow';

/**
 * Multipart control key naming the address fields the SDK sent as JSON (a map
 * pin makes the value an object). It is a control key only when no field of
 * the form has this exact name (possible only on forms saved before it was
 * reserved); then it is an ordinary field.
 */
export const ADDRESS_PINS_FIELD = '__formflow.pins';

/**
 * Error for fields that newly use the reserved `__formflow` prefix, or null.
 * A name the stored form already has keeps working.
 */
export const reservedFieldNameError = (
  fields: Array<{ name?: unknown }>,
  oldFields: Array<{ name?: unknown }> = []
): string | null => {
  const kept = new Set(oldFields.map((field) => field.name));
  const reserved = fields.find(
    (field) =>
      typeof field.name === 'string' &&
      field.name.startsWith(RESERVED_FIELD_PREFIX) &&
      !kept.has(field.name)
  );
  return reserved
    ? `Field name "${reserved.name}" is reserved: names starting with "${RESERVED_FIELD_PREFIX}" cannot be used.`
    : null;
};

/**
 * Whether `__formflow.pins` is a control key for this form: no field has that
 * exact name and it is not the configured honeypot name (both possible only on
 * forms saved before the prefix was reserved). Otherwise it is read as before.
 */
export const pinsKeyIsControl = (form: {
  fields?: Array<{ name?: unknown }> | null;
  settings?: { spam?: { honeypotFieldName?: unknown } | null } | null;
}): boolean =>
  !(form.fields ?? []).some((field) => field.name === ADDRESS_PINS_FIELD) &&
  form.settings?.spam?.honeypotFieldName !== ADDRESS_PINS_FIELD;

/**
 * Error when the honeypot name newly uses the reserved `__formflow` prefix, or
 * null. A name the stored form already has keeps working.
 */
export const reservedHoneypotNameError = (
  settings: unknown,
  oldSettings: unknown = undefined
): string | null => {
  const honeypotName = (value: unknown) =>
    (value as { spam?: { honeypotFieldName?: unknown } } | null | undefined)?.spam
      ?.honeypotFieldName;
  const name = honeypotName(settings);
  return typeof name === 'string' &&
    name.startsWith(RESERVED_FIELD_PREFIX) &&
    name !== honeypotName(oldSettings)
    ? `Honeypot field name "${name}" is reserved: names starting with "${RESERVED_FIELD_PREFIX}" cannot be used.`
    : null;
};

/** An address field whose builder setting "Show a map" is on. */
export const isMapAddressField = (field: { type?: string; attributes?: unknown }): boolean =>
  field.type === 'address' && (field.attributes as { map?: unknown } | undefined)?.map === true;

/** Public map settings (tiles, attribution, whether "Find on map" works). */
export const publicMapSettings = (strapi: Core.Strapi) => {
  const map = strapi.config.get('plugin::formflow.map', {}) as Partial<FormFlowConfig['map']>;
  return {
    tileUrl: map.tileUrl ?? '',
    attribution: map.attribution ?? '',
    geocoding: Boolean(map.geocoder?.url),
  };
};

export interface GeocoderConfig {
  /** Nominatim-compatible `/search` endpoint. */
  url: string;
  userAgent: string;
}

export interface GeocodeResult {
  label: string;
  lat: number;
  lng: number;
}

export const GEOCODE_MIN_INTERVAL_MS = 1000;
/** One visitor (IP) may start at most one upstream search per this many ms. */
export const GEOCODE_CLIENT_INTERVAL_MS = 5000;
const CACHE_LIMIT = 500;
const CLIENT_LIMIT = 10_000;
const TIMEOUT_MS = 10_000;

/**
 * Returns the seconds to wait (a number) when the instance already searched in
 * the last second, or this client in the last {@link GEOCODE_CLIENT_INTERVAL_MS}.
 * Cache hits are free.
 */
export const createGeocoder = (
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  now: () => number = Date.now
) => {
  let lastRequestAt = -Infinity;
  // shortcut: in-process cache and throttles, so N instances can send N req/s; use a shared store when running several.
  const cache = new Map<string, GeocodeResult[]>();
  const lastByClient = new Map<string, number>();

  return async (
    config: GeocoderConfig,
    query: string,
    client: string
  ): Promise<GeocodeResult[] | number> => {
    const key = `${config.url}\n${query.toLowerCase()}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const at = now();
    const wait = Math.max(
      lastRequestAt + GEOCODE_MIN_INTERVAL_MS - at,
      (lastByClient.get(client) ?? -Infinity) + GEOCODE_CLIENT_INTERVAL_MS - at
    );
    if (wait > 0) return Math.ceil(wait / 1000);
    lastRequestAt = at;
    lastByClient.delete(client);
    if (lastByClient.size >= CLIENT_LIMIT)
      lastByClient.delete(lastByClient.keys().next().value as string);
    lastByClient.set(client, at);

    const url = new URL(config.url);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '5');
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      // Only the configured host is trusted: never follow a redirect elsewhere.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw Object.assign(new Error('Geocoder request failed'), { status: response.status });
    }
    const body: unknown = await response.json();

    const results = (Array.isArray(body) ? body : [])
      .map((item: Record<string, unknown>) => ({
        label: typeof item.display_name === 'string' ? item.display_name : '',
        lat: Number(item.lat),
        lng: Number(item.lon),
      }))
      .filter((result) => Number.isFinite(result.lat) && Number.isFinite(result.lng));

    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    cache.set(key, results);
    return results;
  };
};

export const geocode = createGeocoder();
