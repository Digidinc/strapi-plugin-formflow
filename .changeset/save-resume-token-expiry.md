---
'@formflowjs/strapi-plugin-formflow': minor
---

Save-and-resume links now expire: a link is valid for 30 days from when the draft was started, by default. Before, the returned `expiresAt` was never enforced, so a token worked forever and its draft (which holds submitter data) was never deleted.

Set the lifetime with the new `saveResumeExpiryDays` plugin option: a whole number from 1 to 3650. Any other value stops Strapi at startup with a clear error. The expiry is stored on the draft when it is created (a new `expiresAt` column on submissions) and never moves: saves do not extend it, changing the option affects new drafts only, and `expiresAt` in the save response is exactly when the link stops working.

Loading an expired token returns HTTP `410` with `ResumeTokenExpiredError` and the message "This saved progress has expired. Please start the form again." It still returns `410` after the draft has been deleted, and once a token is expired it stays expired. A save only writes while the draft is still valid. If it cannot write for any reason (the draft expired or was deleted, or the database times out on a lock), the save still succeeds, with a new draft and a new token, instead of failing. A daily job deletes expired drafts. It is safe when several instances run it at once, and it keeps running after a license lapses.

Upgrading: drafts saved by older versions have no `expiresAt`. They get one (their last save plus the window) the first time they are loaded, saved or cleaned up, so drafts not saved for more than 30 days stop working and are deleted by the first cleanup run. In a multi-instance deployment, expiry is enforced only once every instance runs this version, because older versions ignore `expiresAt`. Starting an older version against the upgraded database makes Strapi drop the new column; the expiry is also kept in the draft's metadata, so it survives that. Tokens issued before this release return `404` instead of `410` once their draft has been deleted. Treat resume tokens as opaque strings. If you enable the `dataRetentionDays` job, it can delete a draft before its `expiresAt` (see the README).
