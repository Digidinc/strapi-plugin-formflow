---
'@formflowjs/strapi-plugin-formflow': patch
---

An unanswered rating is now stored as empty (`null`) instead of 0, in submissions and in save-and-resume drafts.

A resumed draft with a required rating left blank now asks for an answer instead of passing as a 0 score. Drafts saved before this release may still contain a 0 for an untouched rating.
