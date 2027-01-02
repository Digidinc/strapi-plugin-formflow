# @formflowjs/strapi-plugin-formflow

## 1.10.0

### Minor Changes

- 825eebf: Headings and paragraphs can now be translated and shown conditionally from the admin.
  - **Translations tab:** a heading offers **Heading text** and a paragraph offers **Paragraph text**, per language. The placeholder and description inputs, which layout blocks never show, are gone for them. Dividers stay out because they have no text.
  - **Public schema:** with `?locale=<code>`, a heading's translated text comes back in `label` (as before) and a paragraph's in `attributes.content`, the same slots the SDK already reads. Rendering layout blocks needs `@formflowjs/core` / `@formflowjs/react` / `@formflowjs/vue` **1.3.0 or later** (the first release that renders them); those versions show the translation with no update. The stored override is `locales.<code>.fields.<fieldId>.content`; requests without a locale, or for a language with no paragraph text, return the same response as before.
  - **Translation limits:** saving a form now rejects translated text that is not a string or is too long, with a 400 `ValidationError` naming the value (for example `locales.fr.fields.<fieldId>.content must be at most 5000 characters.`). Limits: label 1,000 characters, placeholder 255, description, paragraph text and success message 5,000. Only new or changed values are checked, so a form saved earlier stays saveable. If stored text is invalid, the public schema serves the default text instead.
  - **Conditional logic (Pro):** the field editor for a heading or paragraph now has the same **Conditional Logic** section as input fields. Rules set through the API already worked; this adds the UI for them. A rule that reads an address field with a map pin needs SDK **1.5.0 or later**: SDK 1.3.0 and 1.4.0 compare the whole pinned value instead of its address text, so a paragraph shown on "address contains Main" stays hidden there, while the server and SDK 1.5.0 show it.

  Layout blocks still carry no value, so they never enter validation, stored submissions or exports.

### Patch Changes

- 193df5e: Step checks, drafts and the final submit now read a request the same way, for JSON and multipart alike.
  - **Step checks (`_step`):** a multipart step check is read like a multipart submit (the `multipart/form-data` media type is matched in any letter case), and its temp upload files are deleted, as they are for drafts. A checkbox sent as one value is a one-item list (so `contains` means exact membership), a pinned map address listed in `__formflow.pins` is decoded, and an uploaded file counts for conditions. JSON step checks, including SDK 1.5.0's `{ name, size, type }` placeholder for a chosen file, work as before.
  - **Drafts (save and resume):** a multipart draft stores the same values as a JSON one. Drafts never store files: a file field is dropped (the other values are kept), so the visitor chooses the file again after resuming and a required file is required again on submit. Drafts saved by an older version that hold a file field as `{}` no longer hand it back on resume.
  - **Submit:** a file field's value only comes from an uploaded file, so a value sent for it in the body is no longer stored. On a form saved before field names had to be unique, a name shared by a file field and another field keeps the other field's answer, and an upload under that name is ignored. A checkbox sent as one empty multipart value is stored as an empty list instead of `[""]`.

## 1.9.0

### Minor Changes

- 7fcaf0d: The address field (Pro) now has a real map. Turn on **Show a map** in the field settings (it is on for new address fields). Visitors can then place or drag a pin, and the submission stores the coordinates with the address as `{ "address": "…", "lat": …, "lng": … }`. Address values without a pin keep their old shape, so existing forms and stored submissions are unchanged. The server checks that a pin is a pair of numbers in range, and a pin alone counts as an answer.
  - **Public schema:** a map address field has `attributes: { map: true }`, and its form gets `settings.map` with `tileUrl`, `attribution` and `geocoding`. Forms without a map keep their response shape.
  - **Map tiles:** OpenStreetMap by default, with no API key. You can change the tile server with the plugin config `map.tileUrl` and its credit with `map.attribution`.
  - **Find on map:** new endpoint `POST /api/formflow/forms/:slug/geocode` with `{ "query": "…" }`, off by default. The address travels in the body so it stays out of URLs and access logs. Set `map.geocoder.url` to your own Nominatim or a commercial Nominatim-compatible geocoder (the public Nominatim is not for production use), and set `map.geocoder.userAgent` to identify your site. The server sends the search itself, so the visitor's IP never reaches the geocoder. It calls only the configured host (an absolute http(s) URL, checked at startup), follows no redirects, sends at most one request per second per instance and one per five seconds per visitor, and caches results. Failures are logged with the provider's HTTP status only, never the searched address.
  - **Submission view:** shows the coordinates and a link to openstreetmap.org, and a small map after you click **Show map**. To let that map load in the admin, add your tile host to `img-src` in `strapi::security`.
  - **Multipart submissions:** on multipart requests (forms with file uploads), the SDK sends a pinned address as JSON and names it in the `__formflow.pins` control key. Only a map address field listed there is parsed back, so a pin is kept on those forms too. Any other text, and every JSON request, is read exactly as before.
  - **Reserved names:** new fields and new honeypot names can no longer use the `__formflow` prefix, which is kept for control keys. A form that already uses such a name keeps it, and the plugin then never reads `__formflow.pins` as the marker.
  - **Conditions:** rules on an address field compare its text once a pin turns the value into an object; `is empty` still counts a pin as an answer. Values without a pin compare exactly as before.
  - **Plan gating:** the address field stays Pro, and turning its map on (including on an address field kept from an earlier plan) needs Pro too. Keeping it on or turning it off does not.

  Nothing is requested from a tile server or geocoder until someone uses the map. See "Address map" in the README for the privacy details.

## 1.8.0

### Minor Changes

- 79098da: FormFlow Settings now has a Help and support section that lists the support options from section 9 of the Terms, each labelled with who it is for:
  - **Priority email support: Business and Agency plans.** Email info@digid.ca, with a target of a first reply within 2 business days of receiving the message. Business days are Monday to Friday, 9 a.m. to 5 p.m. Eastern Time (Toronto), excluding Ontario public holidays, and a message received after 5 p.m. or on a weekend or holiday counts as received on the next business day. This is a first-reply target, not a guarantee of resolution.
  - **Community help: all plans.** Best-effort help through GitHub issues, plus email for licensing, billing and account questions.

  Both options are always shown. Once the license check has settled, a "Your plan" line names your current plan. The section also links to the GitHub issues page, the documentation and the support terms. It uses the license state the admin already loads; it makes no extra requests and sends no tracking.

- 6d65571: Calculated fields now have real formulas. Before, a calculated field had no formula and the server stored whatever value the client sent, although the builder said "value computed on submit".
  - **Builder:** a calculated field has a **Formula** input, for example `qty * price` or `if(total > 100, round(total * 0.9, 2), total)`. It supports numbers, field names, `+ - * /`, parentheses, comparisons (`== != < <= > >=`), `min()`, `max()`, `round(x, digits)` and `if(condition, then, else)`. A formula can read number, rating, select, radio, hidden and other calculated fields. The editor shows problems as you type, and saving is refused (HTTP 400) for a syntax error, an unknown or non-numeric field, a field whose name reads as a number (such as `2027`), a formula that uses its own field, or a cycle through formulas and conditional rules (for example a total that reads a fee which is shown only when the total is 0). Renaming a field updates the formulas that use it; only field references are rewritten, never number literals, and a new name that reads as a number is not written into formulas (the formula then reports the old name as an unknown field).
  - **Submissions:** the server computes the value on submit, on step validation and for save-and-resume drafts (from the sanitized values the draft stores), and stores its own result; the client value is ignored. Fields are resolved once, in dependency order over formulas and conditional rules, so a formula always sees the final value and visibility of what it reads. Empty inputs and fields hidden by their conditional rule count as 0, and a hidden calculated field stores no value. Fields caught in a conditional loop saved by an older version are hidden and formulas downstream of them still compute; a formula caught in a loop, and anything that reads it, has no value. A non-numeric input, a division by zero, or a number too large to store stores no value (and fails the required check if the field is required). Results are rounded to 15 significant digits so `0.1 + 0.2` is `0.3`.
  - **Safety:** formulas are parsed and evaluated by a small built-in evaluator, never `eval` or `new Function`, with a 1000-character and 32-level nesting limit.
  - **Public schema:** a calculated field with a formula carries `attributes.formula`, so `@formflowjs/core`, `@formflowjs/react` and `@formflowjs/vue` 1.4.0 and later show the result live. Older SDKs ignore it; the server still computes the stored value. One exception: a conditional rule that reads a calculated field needs SDK 1.4.0 or later (or your own client logic) to show the right fields, because older SDKs do not compute the value the rule reads. The server always decides visibility from its own computed values.

  Existing calculated fields are unchanged: without a formula, the submitted value is stored as before. Calculated fields stay a Pro field type, gated as before. Adding or changing a formula also needs Pro, including on a calculated field the form already has (renaming a field a formula reads is not a change). Evaluation on submit is not gated, so existing forms keep working if a licence lapses.

## 1.7.1

### Patch Changes

- 5995fff: Email validation now runs in linear time, so a long crafted value in an email field, reply-to address or autoresponder recipient can no longer stall the server (CodeQL `js/polynomial-redos`).

  It accepts and rejects exactly the same addresses as before.

- 2e6c4b6: The public form schema now includes the content of heading and paragraph blocks. Before, the heading level and the paragraph text set in the form builder never reached the frontend: heading and paragraph fields arrived with only their label.

  Heading fields now carry `attributes.level` (`h1` to `h4`; `h2` when unset or invalid, as in the builder) and paragraph fields carry `attributes.content` when it is set. The content is plain text: render it as text, never as HTML. No other attribute keys are exposed, and other field types are unchanged. Layout blocks are still not inputs: they are not validated and never appear in submissions, emails or exports.

  Render them with `@formflowjs/core`, `@formflowjs/react` or `@formflowjs/vue` 1.3.0 or later, or read `attributes` yourself. Older SDK versions ignore the new data.

## 1.7.0

### Minor Changes

- c6bb779: Save-and-resume links now expire: a link is valid for 30 days from when the draft was started, by default. Before, the returned `expiresAt` was never enforced, so a token worked forever and its draft (which holds submitter data) was never deleted.

  Set the lifetime with the new `saveResumeExpiryDays` plugin option: a whole number from 1 to 3650. Any other value stops Strapi at startup with a clear error. The expiry is stored on the draft when it is created (a new `expiresAt` column on submissions) and never moves: saves do not extend it, changing the option affects new drafts only, and `expiresAt` in the save response is exactly when the link stops working.

  Loading an expired token returns HTTP `410` with `ResumeTokenExpiredError` and the message "This saved progress has expired. Please start the form again." It still returns `410` after the draft has been deleted, and once a token is expired it stays expired. A save only writes while the draft is still valid. If it cannot write for any reason (the draft expired or was deleted, or the database times out on a lock), or the write only finishes after the draft expired, the save still succeeds: the values go into exactly one new draft with a new token, so nothing typed is lost. The expired draft is left as it is; it keeps answering `410` and the cleanup deletes it. A daily job deletes expired drafts. It is safe when several instances run it at once, and it keeps running after a license lapses. Resaves write through one conditional bulk update, so Document Service middleware and `entry.update` webhooks do not fire for a resave (creating a draft still goes through the Document Service).

  Upgrading: drafts saved by older versions have no `expiresAt`. They get one (their last save plus the window) the first time they are loaded or saved, and the daily cleanup fills in up to 1,000 of them per run, so drafts not saved for more than 30 days stop working and are deleted over the following daily runs. Stop every instance running an older version before starting this one (its first start adds the `expiresAt` column), because older versions ignore `expiresAt`. To roll back, stop every upgraded instance first: starting an older version makes Strapi drop the new column. The expiry is also kept in the draft's metadata, so a rollback and re-upgrade cannot revive an expired token. Tokens issued before this release return `404` instead of `410` once their draft has been deleted. Treat resume tokens as opaque strings. If you enable the `dataRetentionDays` job, it can delete a draft before its `expiresAt` (see the README).

## 1.6.0

### Minor Changes

- 430cc34: Add an NPS (0–10) preset to the form builder's field picker.

  It creates a rating field on a 0–10 scale, and the builder preview shows each score. The generic Rating field, and every existing rating field, keep the 1–10 scale.

### Patch Changes

- 430cc34: Required fields shown by conditional logic are now always validated, and hidden ones never are.

  Validation decides which fields are hidden with the same logic as the submission, so a rule on a rating of 0 matches `0`, `'0'` and `'00'` alike.

- c53b874: Send the site's origin when activating a license, so Freemius can recognize local and staging installs.

  License activation now sends Freemius the origin (scheme, host and port) of the install's public URL. It never sends a path, query string, fragment or credentials. The URL is taken from an absolute `server.url`, or from the `http://localhost:<port>` URL Strapi reports in development. It is never derived from a bind address or container hostname; in that case no URL is sent, as before. Freemius's own rules decide which domains count against the activation quota.

  When Freemius refuses an activation (slots used up, or a site the license does not allow), the log now reports the refusal and its code instead of "validation unreachable". Installs that are already activated keep their existing activation. See "Site URL and license activations" in the README.

- 430cc34: Forms whose fields store `validation: null` or empty rule entries no longer break submission validation or the public form schema.
- 430cc34: Every min and max rule on a rating field now applies, the strictest one wins, and each rule's custom error message is shown.

  Bounds saved by older versions (for example `5.5` or `'5e0'`) are still enforced and never widened. Saving a form with a new or changed rating bound that is not a whole number, or with an empty scale (minimum above maximum), is rejected with a clear message, and duplicating a form with an empty rating scale is refused.

- 430cc34: An unanswered rating is now stored as empty (`null`) instead of 0, in submissions and in save-and-resume drafts.

  A resumed draft with a required rating left blank now asks for an answer instead of passing as a 0 score. Drafts saved before this release may still contain a 0 for an untouched rating.

- 430cc34: Rating fields now accept a score of 0 when their scale includes it, and `required` treats 0 as an answer.

  Set a rating field's Minimum Value rule to 0 (as the NPS preset does) to use a 0–10 scale. Values outside the scale, decimals, booleans, arrays and blanks are rejected.

## 1.5.0

### Minor Changes

- 5e1b296: Extend anonymous telemetry with privacy-safe usage insight, shipped in one batched daily request.

  The daily heartbeat now also reports `license_state`, active vs. total form counts, the largest form's field count, a bucketed submission total, the field types in use, the features configured, the database client, the OS platform, and whether the install runs in production or development. Every reported value is drawn from FormFlow's own fixed catalogs (field types, feature keys, enums) — operator- and user-authored text such as form titles, field labels, URLs, email addresses and submitted values is never read, and an unrecognised value is dropped rather than passed through.

  Activity is now recorded too: `feature_gate_hit` (which paid feature was blocked, and how often), `plugin_upgraded`, `license_changed`, `form_published` and `export_performed`. None of it is sent as it happens — events accumulate in a local outbox, aggregate by kind with a count, and ship alongside the next daily heartbeat in a single request, so a busy install still costs about one request a day and telemetry never adds latency to a user request.

  Payload changes are versioned via `telemetry_schema_version`, and the plugin falls back to the previous single-event shape if the ingestion endpoint does not yet accept batches, so delivery does not depend on deploy order.

## 1.4.3

### Patch Changes

- 9b9eb43: Stop announcing the license check in the admin panel. "Checking FormFlow license…" no longer appears on any surface — the check is not something an administrator starts, it blocks nothing, and it settles on its own. Places that would otherwise be left empty while it runs, such as the compliance panels and the approval workflow, show a neutral loader instead of a licensing message.

  Moving between FormFlow pages no longer replays license state. Its menu links are separate route mounts, so each navigation previously re-ran the check from scratch: premium controls flickered back to disabled, and a dismissed notice reappeared. Resolved access and the dismissal now both hold for the browser session, while the check still runs in the background and the server continues to gate every premium action.

  A "Pro" badge no longer appears beside multi-step and conditional-logic controls while access is still unresolved, where it told paying customers they did not own what they had bought. Retrying an unverifiable license now keeps the warning and its Retry button on screen for the attempt, rather than hiding them the moment it is clicked.

## 1.4.2

### Patch Changes

- af58671: Fix the FormFlow main menu link crashing in production admin builds with `Cannot destructure property 'App' of '(intermediate value)' as it is undefined`. The loader now returns `import('./pages/App').then(({ App }) => ({ default: App }))`, matching the Settings and Compliance links, so Rollup no longer rewrites the call site into a shim that drops the chunk namespace.

## 1.4.1

### Patch Changes

- cf43a76: Point website, pricing, and in-product upgrade links to `https://formflow.digid.ca`.

## 1.4.0

### Minor Changes

- 732086e: Recognize the new **Agency** plan, and record the updated price points.

  Agency sells the Business feature set with a larger activation quota. It is a **volume SKU, not a new entitlement tier**: quota is enforced server-side on the licence, so the plugin maps an Agency licence to the existing `business` tier and `Tier` stays `'free' | 'pro' | 'business'`. Introducing an `'agency'` tier would have threaded a fourth column through the limit, feature and rank maps to express an entitlement identical to Business.

  Both licence paths handle it: `validate()` maps the Agency plan id, and `activate()` matches the plan _name_ — checked ahead of `pro`, so a compound name like "Agency Pro" cannot be downgraded. Unknown plan ids and unknown plan names still fail closed to `free`, and a null or empty plan id still resolves to `free` rather than inheriting a plan slot.

  Paid plans are now Pro US$149/yr (1 project), Business US$449/yr (3 projects), and Agency US$999/yr (unlimited projects) — all annual, with no lifetime SKU. The free MIT tier is unchanged; the open-core line has not moved. Existing subscriptions renew at the price they were bought at.

## 1.3.1

### Patch Changes

- 61045f1: Never revoke premium features because of a response that says nothing about the licence.

  Two paths could switch off a paying install over something that was not a verdict on its key:
  - An unrecognized rejection code from the licence API defaulted to a hard expiry. The API returns HTTP 402 for argument and seller-account errors, and can add new codes at any time, so a single upstream change could have disabled every install on its next daily check. Only the documented rejection codes revoke now; anything else counts as indeterminate and serves the cached entitlement inside the existing 14-day grace window.
  - A paid plan returned without an expiration date was hard-expired. It now withholds premium entitlement through the same grace path, so an absent or empty date cannot disable every install at once. Lifetime-shaped licences still never grant premium.

  Also fixes two logs that used to mislead. Running out of activation slots now reports `license_utilized` and how to free one, instead of reporting a network failure; and a corrupted instance identity is named rather than reported as unreachable.

  The README now leads with what FormFlow does and why to install it, with the plan breakdown moved further down. Every premium feature is still listed, in a single table.

## 1.3.0

### Minor Changes

- a64e0fc: Migrate commercial licensing to Freemius, keep annual-only plans, and align the published ownership and Digid Inc. contact details.

## 1.2.1

### Patch Changes

- 8953772: Point upgrade/upsell links and repository metadata to the new Digidinc org after the GitHub org migration. The runtime 402 upgrade URLs, the admin upsell `PURCHASE_URL`, the README, and `package.json` now use `github.com/Digidinc/…` and `formflow.digid.ca`; the retired GitHub Pages URL previously left these upgrade links dead.

## 1.2.0

### Minor Changes

- b0775c7: Add Telegram notifications on every tier, with one connection on Free, two on Pro, and four on Business. Configure a customer-owned bot connection in FormFlow Settings, then enable a per-form rich-message template that posts to a Telegram chat, group, or channel after each final submission. Delivery is outbound-only and fire-and-forget: FormFlow never installs a webhook, reads updates, or delays the public submission response.

## 1.1.1

### Patch Changes

- 848a808: Allow additional time for the initial Lemon Squeezy activation request while retaining the shorter validation timeout.
- 25c173e: Add a public, license-independent endpoint for headless renderers to record a form start without affecting form interaction.

## 1.1.0

### Minor Changes

- 40e0a2e: Clarify Pro-gated Conditional Logic, recover license access without a page reload, make premium form authoring server-authoritative, preserve conditional relationships, and omit hidden fields and files from final submissions. Nested conditional visibility now follows the complete source graph and must ship with the matching graph-aware `@formflowjs/core` patch.

  Ambiguous legacy saves that both delete an id-less email notification and edit another id-less premium-bearing notification are now rejected; save those operations separately so notification identity cannot be inferred from premium values.

## 1.0.8

### Patch Changes

- 6b8134e: Harden the license engine: grant the validated entitlement in memory before persisting the cache, so a transient store failure can no longer leave a validly-licensed install on the free tier until the next daily refresh; unref the daily refresh timer so one-off CLI runs that skip the destroy hook don't keep the process alive; document that `expires_at` is deliberately not enforced client-side (Lemon Squeezy's `status` is the single source of truth, avoiding false expiry during subscription dunning windows).

## 1.0.7

### Patch Changes

- 95e6844: Add anonymous, opt-out usage telemetry so we can gauge active installs and prioritize work. A one-time install event plus a daily heartbeat report non-identifying data only (plugin/Strapi/Node versions, license tier, form count, an approximate country, and a hashed install id) — never form content, submissions, or secrets. Telemetry honors Strapi's own opt-out (`STRAPI_TELEMETRY_DISABLED`, removed project `uuid`) and a dedicated `FORMFLOW_TELEMETRY_DISABLED` env var, and never blocks startup.

## 1.0.6

### Patch Changes

- c5f3c1b: Align open-core licensing metadata with Strapi's convention. Declare `"license": "SEE LICENSE IN LICENSE"` in `package.json` (instead of `"MIT"`, which understated the dual-licensed `ee/` code), matching how `@strapi/*` packages do it, and replace the README's auto MIT badge with an honest "Open Core (MIT + EE)" badge. No change to the actual terms — the free core stays MIT and `ee/` stays under `LICENSE-EE` per the root `LICENSE` carve-out.

## 1.0.5

### Patch Changes

- c7ceb8e: Correct the website and pricing links to the current FormFlow site (`https://formflow.digid.ca/#pricing`). Updates the server 402 upgrade responses, the admin upsell UI (the shared `PURCHASE_URL`), and the README links.

## 1.0.4

### Patch Changes

- 37d8d68: Point all upgrade/upsell links to the public website pricing page (`https://formflow.digid.ca/#pricing`) instead of the placeholder `formflow.dev`. This updates the server 402 upgrade responses (form create/update, advanced export and other gated submission endpoints) and the admin upsell UI (the shared `PURCHASE_URL` used by `UpsellCard`, gated buttons, and the Pro field-type prompt). Also adds Website and Pricing links to the README.

## 1.0.3

### Patch Changes

- 408e073: Set the copyright holder and licensing contact in LICENSE, LICENSE-EE, and the package.json author field. The current commercial contact is Digid Inc. <info@digid.ca>.

## 1.0.2

### Patch Changes

- af8dc32: Widen peerDependencies so the plugin installs on any Strapi v5 (`>=5.0.0`) instead of only `5.33+`. Loosen `@strapi/design-system`, `@strapi/icons`, `react`, `react-dom`, `react-router-dom`, and `styled-components` ranges to accept what any Strapi v5 host ships, and drop the build-only `@strapi/sdk-plugin` from peers (it is never imported at runtime). Fixes `npm install` ERESOLVE errors on Strapi 5.0–5.32.

## 1.0.1

### Patch Changes

- 8f71e10: Harden licensing
