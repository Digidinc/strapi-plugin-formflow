---
'@formflowjs/strapi-plugin-formflow': patch
---

Rating fields now accept a score of 0 when their scale includes it, and `required` treats 0 as an answer.

Set a rating field's Minimum Value rule to 0 (as the NPS preset does) to use a 0–10 scale. Values outside the scale, decimals, booleans, arrays and blanks are rejected.
