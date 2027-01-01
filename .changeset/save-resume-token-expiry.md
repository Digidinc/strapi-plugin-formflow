---
'@formflowjs/strapi-plugin-formflow': minor
---

Save-and-resume tokens now expire, 30 days after the draft was last saved by default. Before, the returned `expiresAt` was never enforced, so a token worked forever and its draft (which holds submitter data) was never deleted.

Set the lifetime with the new `saveResumeExpiryDays` plugin option: a whole number from 1 to 3650. Any other value stops Strapi at startup with a clear error. Each save restarts the clock, and `expiresAt` in the save response now matches when the token actually stops working.

Loading an expired token returns HTTP `410` with `ResumeTokenExpiredError` and the message "This saved progress has expired. Please start the form again." It still returns `410` after the draft has been deleted, and once a token has returned `410` it never works again, even under concurrent saves or if you later raise `saveResumeExpiryDays`. Saving with an expired token never revives it: the save succeeds with a new draft and a new token. A daily job deletes expired drafts. It is safe when several instances run it at once, and it keeps running after a license lapses.

Existing drafts need no migration. Drafts not saved for more than 30 days stop working on upgrade, and the first cleanup run deletes them. To keep them longer, raise `saveResumeExpiryDays` before upgrading. Tokens issued before this release return `404` instead of `410` once their draft has been deleted. Treat resume tokens as opaque strings. If you enable the `dataRetentionDays` job, it can delete a draft before its `expiresAt` (see the README).
