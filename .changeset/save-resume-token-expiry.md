---
'@formflowjs/strapi-plugin-formflow': minor
---

Save-and-resume tokens now expire. The `expiresAt` returned by `POST /forms/:slug/partial` used to be advisory only, so a token kept working forever and its draft (which holds submitter data) was never deleted.

A token now stops working `saveResumeExpiryDays` after its draft was last saved (new plugin option, default `30`; each save restarts the clock and `expiresAt` reflects it). Loading an expired token returns HTTP `410` with `ResumeTokenExpiredError` and a clear message instead of the saved values; saving with an expired token starts a new draft with a new token rather than reviving the old one. A daily cron deletes expired drafts. It is a single idempotent delete, so it is safe when several instances run it at once, and it keeps running after a license lapses. A save that races the cleanup either keeps the draft alive or gets a new draft and token; it never returns a token whose draft was just deleted.

New tokens have the form `<issue time>.<random hex>`, so a token whose draft the cleanup already deleted still answers `410` instead of `404`. Treat tokens as opaque strings. `saveResumeExpiryDays` must be a whole number from 1 to 3650; any other value stops Strapi at startup with a clear error.

Existing drafts need no migration: their expiry is measured from when they were last saved, so drafts untouched for more than 30 days become unresumable and are deleted by the first cleanup run. Set `saveResumeExpiryDays` higher before upgrading to keep them longer. Tokens issued before this release are plain hex: they are rejected with `410` while their expired draft still exists, and answer `404` once the cleanup has deleted it.
