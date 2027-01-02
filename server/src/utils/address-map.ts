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
const CACHE_LIMIT = 500;
const TIMEOUT_MS = 10_000;

/** Returns `'busy'` when a request was already made in the last second. */
export const createGeocoder = (fetchImpl: typeof fetch = fetch, now: () => number = Date.now) => {
  let lastRequestAt = -Infinity;
  // shortcut: in-process cache and throttle, so N instances can send N req/s; use a shared store when running several.
  const cache = new Map<string, GeocodeResult[]>();

  return async (config: GeocoderConfig, query: string): Promise<GeocodeResult[] | 'busy'> => {
    const key = `${config.url}\n${query.toLowerCase()}`;
    const cached = cache.get(key);
    if (cached) return cached;
    if (now() - lastRequestAt < GEOCODE_MIN_INTERVAL_MS) return 'busy';
    lastRequestAt = now();

    const url = new URL(config.url);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '5');
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Geocoder responded with HTTP ${response.status}`);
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
