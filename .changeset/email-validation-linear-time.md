---
'@formflowjs/strapi-plugin-formflow': patch
---

Email validation now runs in linear time, so a long crafted value in an email field, reply-to address or autoresponder recipient can no longer stall the server (CodeQL `js/polynomial-redos`).

It accepts and rejects exactly the same addresses as before.
