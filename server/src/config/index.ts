/**
 * Plugin configuration schema.
 *
 * The optional `recaptcha` block lets administrators set instance-wide
 * reCAPTCHA defaults (e.g. a global secret key) without depending on it: spam
 * handling reads per-form settings first. Secrets defined here are server-only
 * and are NEVER returned in public responses.
 *
 * Privacy / data-protection options (both OFF by default, so existing forms are
 * unaffected unless an administrator opts in):
 * - `anonymizeIp`: when true, submitter IP addresses are masked before storage
 *   (IPv4 last octet zeroed, IPv6 truncated to the /64 prefix) in both
 *   `submission.ipAddress` and `submission.metadata.ipAddress`. When false (the
 *   default) raw IPs are stored exactly as today.
 * - `dataRetentionDays`: when greater than 0, a daily cron job deletes
 *   submissions whose `createdAt` is older than `now - dataRetentionDays`. The
 *   default of 0 disables retention entirely (submissions are kept forever and
 *   no cron job is registered).
 *
 * `saveResumeExpiryDays` (default 30) is how long a save & resume token keeps
 * working after the draft was started (saves do not extend it). Expired tokens are rejected and a
 * daily cron deletes expired drafts.
 */
/**
 * Upper bound for `saveResumeExpiryDays` (10 years). Larger values would push
 * expiry dates past what `Date` can represent and only fail on the first save.
 */
export const MAX_SAVE_RESUME_EXPIRY_DAYS = 3650;

/**
 * Lower bound for `saveResumeExpiryDays`. It is also the fixed rule behind the
 * purged-token 410: no draft can be purged before it is this many days old.
 */
export const MIN_SAVE_RESUME_EXPIRY_DAYS = 1;

export interface FormFlowConfig {
  recaptcha: {
    enabled: boolean;
    siteKey: string;
    secretKey: string;
    version: 'v2' | 'v3';
    threshold: number;
  };
  /**
   * Mask submitter IP addresses before storage. Default `false` (store raw IP).
   */
  anonymizeIp: boolean;
  /**
   * Delete submissions older than this many days via a daily cron job.
   * `0` (default) disables auto-deletion; submissions are kept indefinitely.
   */
  dataRetentionDays: number;
  /**
   * Days a save & resume token stays valid after its draft was started.
   * Default `30`. Must be an integer from 1 to 3650 (checked at startup).
   */
  saveResumeExpiryDays: number;
  /**
   * Map of the address field. Tiles and geocoding are only requested after the
   * visitor (or admin) interacts with the map. Geocoding is off while
   * `geocoder.url` is empty; it is proxied by the server (see utils/geocode).
   */
  map: {
    /** Leaflet-style tile URL template (`{z}/{x}/{y}`, optional `{s}`). */
    tileUrl: string;
    /** Attribution HTML shown on the map, required by the tile provider. */
    attribution: string;
    geocoder: {
      /** Nominatim-compatible `/search` endpoint. Empty string = geocoding off. */
      url: string;
      /** User-Agent sent to the geocoder; identify your site (Nominatim policy). */
      userAgent: string;
    };
  };
  license: {
    /**
     * License key obtained from the FormFlow store after purchase.
     * Set via FORMFLOW_LICENSE_KEY env var. Empty string = free tier.
     * SERVER-ONLY: never returned in public API responses or the /license snapshot.
     */
    key: string;
  };
}

export default {
  default: {
    recaptcha: {
      // Optional global defaults; per-form settings take precedence.
      enabled: false,
      siteKey: '',
      secretKey: '',
      version: 'v3' as 'v2' | 'v3',
      threshold: 0.5,
    },
    // Privacy defaults: both OFF so nothing changes for existing forms.
    anonymizeIp: false,
    dataRetentionDays: 0,
    saveResumeExpiryDays: 30,
    map: {
      tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      geocoder: {
        url: '',
        userAgent: 'strapi-plugin-formflow (+https://github.com/Digidinc/strapi-plugin-formflow)',
      },
    },
    license: {
      key: process.env.FORMFLOW_LICENSE_KEY ?? '',
    },
  },
  /**
   * Validate the privacy options if an administrator supplied them. Kept lenient
   * (only rejects clearly-wrong types/values) so existing setups that omit these
   * keys continue to load with the defaults above.
   */
  validator(config: Partial<FormFlowConfig> = {}) {
    if (config.anonymizeIp !== undefined && typeof config.anonymizeIp !== 'boolean') {
      throw new Error('[FormFlow] config "anonymizeIp" must be a boolean.');
    }

    if (config.dataRetentionDays !== undefined) {
      const days = config.dataRetentionDays;
      if (typeof days !== 'number' || !Number.isInteger(days) || days < 0) {
        throw new Error(
          '[FormFlow] config "dataRetentionDays" must be a non-negative integer (0 disables auto-deletion).'
        );
      }
    }

    if (config.saveResumeExpiryDays !== undefined) {
      const days = config.saveResumeExpiryDays;
      if (
        typeof days !== 'number' ||
        !Number.isInteger(days) ||
        days < MIN_SAVE_RESUME_EXPIRY_DAYS ||
        days > MAX_SAVE_RESUME_EXPIRY_DAYS
      ) {
        throw new Error(
          `[FormFlow] config "saveResumeExpiryDays" must be a whole number of days from ${MIN_SAVE_RESUME_EXPIRY_DAYS} to ${MAX_SAVE_RESUME_EXPIRY_DAYS} (got ${typeof days === 'string' ? JSON.stringify(days) : String(days)}).`
        );
      }
    }

    if (config.map !== undefined) {
      const { tileUrl, attribution, geocoder } = config.map;
      for (const [key, value] of Object.entries({
        tileUrl,
        attribution,
        'geocoder.url': geocoder?.url,
        'geocoder.userAgent': geocoder?.userAgent,
      })) {
        if (value !== undefined && typeof value !== 'string') {
          throw new Error(`[FormFlow] config "map.${key}" must be a string.`);
        }
      }
      // The geocoder is the one trusted host the server talks to: an absolute
      // http(s) URL without credentials, checked at startup.
      if (geocoder?.url) {
        let url: URL | null = null;
        try {
          url = new URL(geocoder.url);
        } catch {
          url = null;
        }
        if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
          throw new Error(
            '[FormFlow] config "map.geocoder.url" must be an absolute http(s) URL without credentials.'
          );
        }
      }
    }

    if (config.license !== undefined) {
      if (config.license.key !== undefined && typeof config.license.key !== 'string') {
        throw new Error('[FormFlow] config "license.key" must be a string.');
      }
    }
  },
};
