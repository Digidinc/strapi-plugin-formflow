---
'@formflowjs/strapi-plugin-formflow': minor
---

Save-and-resume tokens now expire. The `expiresAt` returned by `POST /forms/:slug/partial` used to be advisory only, so a token kept working forever and its draft (which holds submitter data) was never deleted.

A token now stops working `saveResumeExpiryDays` after its draft was last saved (new plugin option, default `30`; each save restarts the clock and `expiresAt` reflects it). Loading an expired token returns HTTP `410` with `ResumeTokenExpiredError` and a clear message instead of the saved values; saving with an expired token starts a new draft with a new token rather than reviving the old one. A daily cron deletes expired drafts. It is a single idempotent delete, so it is safe when several instances run it at once, and it keeps running after a license lapses.

Existing drafts need no migration: their expiry is measured from when they were last saved, so drafts untouched for more than 30 days become unresumable and are deleted by the first cleanup run. Set `saveResumeExpiryDays` higher before upgrading to keep them longer.
