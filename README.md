<p align="center">
  <img src="assets/logo.jpg" alt="FormFlow" width="120" height="120" />
</p>

# FormFlow

**A headless form builder for Strapi v5.**

[![npm version](https://img.shields.io/npm/v/@formflowjs/strapi-plugin-formflow.svg)](https://www.npmjs.com/package/@formflowjs/strapi-plugin-formflow)
[![npm downloads](https://img.shields.io/npm/dm/@formflowjs/strapi-plugin-formflow.svg)](https://www.npmjs.com/package/@formflowjs/strapi-plugin-formflow)
[![License: Open Core](<https://img.shields.io/badge/license-Open%20Core%20(MIT%20%2B%20EE)-4945FF.svg>)](./LICENSE)
[![Strapi v5](https://img.shields.io/badge/Strapi-v5-4945FF.svg)](https://strapi.io)

FormFlow lets editors build and manage forms in the Strapi admin while your frontend owns the rendering and styling. It exposes sanitized form schemas and submission endpoints through a REST API, so you can use it with React, Vue, Next.js, Nuxt, Astro, SvelteKit, or plain `fetch`.

## Features

Build forms with a visual drag-and-drop editor, live preview, duplicate forms, field-level validation, custom error messages, and standard text, choice, date/time, file, hidden, layout, and advanced fields such as signature, rating/NPS, address, rich text, calculated, payment, and consent. Configure conditional visibility, multi-step layouts, localized form content, success messages, redirects, custom CSS, and role-based admin permissions.

Manage submissions in Strapi with statuses, detail views, bulk actions, counts, and CSV/JSON export. FormFlow also supports Excel/PDF and scheduled exports, email and Telegram notifications, outgoing webhooks, and integrations with Slack, Google Sheets, Mailchimp, HubSpot, Notion, Zapier, and Make. Protection and operations features include honeypots, rate limiting, reCAPTCHA v2/v3, Cloudflare Turnstile, hCaptcha, IP blocklists, analytics, save-and-resume tokens, approval workflows, consent and data-retention controls, IP anonymization, audit logs, and a public API for headless clients.

## Installation

```bash
npm install @formflowjs/strapi-plugin-formflow

# or
yarn add @formflowjs/strapi-plugin-formflow
```

Enable the plugin in `config/plugins.ts` (or `config/plugins.js`):

```ts
export default {
  formflow: {
    enabled: true,
  },
};
```

FormFlow requires Strapi v5 and creates its content types automatically. Rebuild the admin panel after installation:

```bash
npm run build
npm run develop
```

## Quick start

1. Open **FormFlow** in the Strapi admin, create a form, add fields, configure its settings, and activate it.
2. Fetch the public schema using the form slug:

   ```bash
   curl https://your-strapi.example.com/api/formflow/forms/contact
   ```

3. Submit a flat JSON object whose keys match the form field names:

   ```bash
   curl -X POST https://your-strapi.example.com/api/formflow/forms/contact/submit \
     -H "Content-Type: application/json" \
     -d '{
       "name": "Ada Lovelace",
       "email": "ada@example.com",
       "message": "Hello from FormFlow!"
     }'
   ```

The response includes the configured success message and optional redirect URL. Validation errors return HTTP `400` with a per-field error map. Use `multipart/form-data` when submitting file fields. The submit, step check (`_step`) and draft (`/partial`) endpoints read JSON and multipart bodies the same way: a checkbox sent as one multipart value is read as a one-item list, and a file field's value only ever comes from an uploaded file.

## Frontend SDKs

The official headless SDKs can fetch schemas, render fields, validate values, and submit forms without imposing CSS or a visual design system:

```bash
npm install @formflowjs/react
npm install @formflowjs/vue
```

See the [SDK repository](https://github.com/Digidinc/formflow-sdk) for usage and package documentation.

## Public API

All public endpoints are under `/api/formflow` and are unauthenticated by default; configure Strapi route policies when authentication is required.

- `GET /api/formflow/forms/:slug` — fetch a sanitized public schema, optionally with a `locale`.
- `POST /api/formflow/forms/:slug/submit` — submit JSON or multipart form data.
- `POST /api/formflow/forms/:slug/partial` and `GET /api/formflow/forms/:slug/partial/:resumeToken` — save and resume a partial submission. A resume link is valid for `saveResumeExpiryDays` (default 30) from when the draft was started; saves do not extend it. Loading an expired token returns HTTP `410` with `ResumeTokenExpiredError`, and saving with one starts a new draft with a new token. Drafts never store files: a file field is dropped from the saved values (the other values are kept), so the visitor chooses the file again after resuming, and a required file field is required again on the final submit.
- `POST /api/formflow/forms/:slug/analytics/start` — record a form-start event for the headless SDKs.
- `POST /api/formflow/forms/:slug/geocode` with `{ "query": "…" }` — look up an address for an address field's map. Off unless `map.geocoder.url` is set (see [Address map](#address-map)).

Server-only values, including CAPTCHA secret keys, are not exposed in the public schema.

## Configuration

FormFlow works without plugin configuration. Optional instance-wide settings live under the `formflow` key:

```js
// config/plugins.js
module.exports = () => ({
  formflow: {
    enabled: true,
    config: {
      recaptcha: {
        enabled: false,
        siteKey: '',
        secretKey: '',
        version: 'v3', // 'v2' or 'v3'
        threshold: 0.5,
      },
      anonymizeIp: false,
      dataRetentionDays: 0,
      saveResumeExpiryDays: 30,
      map: {
        tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        geocoder: {
          url: '', // your own Nominatim or a commercial geocoder; empty = off
          userAgent: 'strapi-plugin-formflow (+https://github.com/Digidinc/strapi-plugin-formflow)',
        },
      },
    },
  },
});
```

Instance-wide reCAPTCHA values provide defaults; per-form spam settings take precedence. CAPTCHA secrets remain server-only. `anonymizeIp` masks stored submitter IP addresses when enabled, while `dataRetentionDays` enables a daily cleanup job when greater than `0`. Both privacy options are disabled by default.

`saveResumeExpiryDays` (a whole number from 1 to 3650, checked at startup) sets how many days a save-and-resume link stays valid from when the draft was started. The draft's `expiresAt` is fixed at creation and saves never extend it: a token works while the current time is before `expiresAt` and, once expired, it stays expired. A save that cannot write to its draft (expired, deleted, a lock timeout), or whose write only finishes after the draft expired, goes into exactly one new draft with a new token, so nothing typed is lost; the expired draft is left as it is and the cleanup deletes it. Changing the option affects new drafts only. A daily job deletes expired drafts, including after a license lapses. Tokens carry their issue time, so a token whose draft was already deleted still answers `410` rather than `404`. Drafts saved by an older plugin version have no `expiresAt`; they get one (their last save plus the window) the first time they are loaded, saved or cleaned up.

**Upgrading and rolling back.** Stop every instance running an older version before the first instance of this version starts: that start migrates the schema (it adds the `expiresAt` column), and older versions ignore `expiresAt`, so while they serve requests they keep loading and saving expired drafts. To roll back, stop every upgraded instance before starting the older version: Strapi syncs the schema on boot and drops the `expiresAt` column. The expiry survives a rollback and re-upgrade because it is also kept in the draft's metadata, and the column is recreated when this version starts again. Drafts saved by an older version get their expiry when first loaded or saved; the daily cleanup also fills in up to 1,000 of them per run, so a large backlog is worked through over several daily runs. Keep server clocks in sync (NTP), since each instance compares `expiresAt` with its own clock.

Resaves write through one conditional database update (`updateMany`), so that a save can only land while the draft is still valid. That runs Strapi's bulk `beforeUpdateMany`/`afterUpdateMany` lifecycles, but not Document Service middleware, and no `entry.update` event or webhook fires for a resave. Creating a draft still goes through the Document Service.

The `dataRetentionDays` job deletes every submission older than the retention window by creation date, drafts included. So when the window is shorter than `saveResumeExpiryDays` it can delete a draft before its `expiresAt`. That token then answers `410`, or `404` if it was issued by an older plugin version, and the visitor has to start the form again.

### Address map

The address field (Pro) has a **Show a map** option, on by default for new address fields. With it on, visitors can place or drag a pin, and the submission stores the coordinates with the address as `{ "address": "…", "lat": 45.5017, "lng": -73.5673 }`. Address values without a pin keep their old shape (a string, or an object of string parts), so existing forms and stored submissions are unchanged. The submission view shows the coordinates, a link to openstreetmap.org and, on request, a small map. The [SDKs](#frontend-sdks) render the map with Leaflet, loaded only for forms that use it.

No API key is needed. By default, tiles come from the OpenStreetMap Foundation's tile server, which is free for light use under its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/). For heavy traffic, set `map.tileUrl` to another provider or your own tile server (any `{z}/{x}/{y}` template, with `{s}` allowed) and set `map.attribution` to the credit that provider requires; the map always shows it.

**Finding an address on the map** is off by default, and the proxy stays off until you set `map.geocoder.url`. Point it at a Nominatim-compatible `/search` endpoint that you are allowed to use for your traffic: **for production, run your own [Nominatim](https://nominatim.org/) or use a commercial geocoder** with a Nominatim-compatible API. The public `nominatim.openstreetmap.org` is not meant for this: its [usage policy](https://operations.osmfoundation.org/policies/nominatim/) asks for an absolute maximum of one request per second for your whole application, forbids heavy and bulk use, and may withdraw access at any time. Use it at most for a small test. Set `map.geocoder.userAgent` to something that identifies your site. The URL must be an absolute `http(s)` URL without credentials (checked at startup); the server calls only that host and does not follow redirects.

Searches go from your Strapi server, not the visitor's browser, one per click on "Find on map"; there is no autocomplete. The address travels in the request body, so it does not appear in URLs or access logs. The server sends at most one upstream request per second across the instance and one per five seconds per visitor IP (a further request gets HTTP `429` with `Retry-After`), and caches results in memory. The limits and cache are per process: behind several instances, the total can reach N requests per second, so use your own geocoder there.

**Privacy.** Nothing is loaded from a third party until someone uses the map. The SDK shows a button, and only a click on it loads Leaflet and requests map tiles from `map.tileUrl`. At that point the visitor's browser contacts the tile server, which sees their IP address and the map area they view. The admin submission view works the same way: tiles load only after **Show map** is clicked. Geocoding never reaches a third party from the visitor's browser: your server forwards only the typed address, under your User-Agent. If that is still too much for your privacy policy, point both URLs at servers you run.

**Admin Content Security Policy.** Strapi's default CSP blocks images from other hosts, so the map in the submission view stays blank until you allow your tile host in `config/middlewares.js`:

```js
{
  name: 'strapi::security',
  config: {
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'blob:', 'market-assets.strapi.io', 'tile.openstreetmap.org'],
      },
    },
  },
},
```

### Site URL and license activations

When a paid license key activates, FormFlow sends the licensing service (Freemius) the origin of this install's public URL: scheme, host and port only. It never sends a path, query string, fragment or credentials. Freemius can use that domain to recognize local, staging and development sites. Its own rules decide what counts, and they can differ per license. Under Freemius's defaults, domains such as `localhost`, `*.local`, `*.test`, `dev.*` and `staging.*` are not counted against the activation quota.

Set `url` in `config/server.js` to an absolute public URL in every environment you deploy, for example through an environment variable that differs per environment:

```js
// config/server.js
module.exports = ({ env }) => ({
  url: env('PUBLIC_URL', ''), // e.g. https://cms.example.com in production, https://staging.example.com on staging
});
```

FormFlow reports a site URL in only two cases:

- `server.url` is set to an absolute `http(s)` URL. Its origin is sent as-is.
- `server.url` is not absolute, Strapi runs with `NODE_ENV=development`, and Strapi itself derives `http://localhost:<port>`, which it does when it binds to `0.0.0.0`, `127.0.0.1`, `::` or `localhost`. This is the only localhost exception. A production process bound to `127.0.0.1` behind a reverse proxy is never reported as localhost.

In every other case it sends no site URL, and Freemius counts the activation as a regular site. This includes a `server.url` that is empty or relative, and a host-derived address such as `0.0.0.0`, `127.0.0.1` or a container hostname. Default Strapi Cloud domains (`*.strapiapp.com`) are not on Freemius's documented list of development patterns, so a Strapi Cloud project counts as a regular site even if you use it for staging.

The URL is sent only when a key activates, which happens once per install; routine license checks do not send it. Installs that were activated before this change keep their existing activation. To free a slot that a development or staging install is using, deactivate that installation from your account dashboard.

If Freemius refuses an activation, for example because every slot is in use or the license does not allow this site, the server log says so with Freemius's error code. It does not report the refusal as a connectivity failure.

## Telemetry

FormFlow sends opt-out, anonymous usage telemetry to help prioritize maintenance. It reports version and environment details plus coarse installation and feature-use facts; it does not send form content, field labels, URLs, email addresses, submissions, or secrets. Disable it with:

```bash
FORMFLOW_TELEMETRY_DISABLED=true
```

Telemetry also follows Strapi's `STRAPI_TELEMETRY_DISABLED` setting.

## Links

- [Website](https://formflow.digid.ca)
- [Repository and issues](https://github.com/Digidinc/strapi-plugin-formflow)
- [Frontend SDKs](https://github.com/Digidinc/formflow-sdk)
- [Contact](mailto:info@digid.ca)

## License

FormFlow is distributed as open-core software. The core code is licensed under the [MIT License](./LICENSE). Code under `server/src/ee/` and `admin/src/ee/` is source-available under the [FormFlow EE License](./LICENSE-EE). See both license files for the exact terms.
