---
'@formflowjs/strapi-plugin-formflow': patch
---

Required fields shown by conditional logic are now always validated, and hidden ones never are.

Validation decides which fields are hidden with the same logic as the submission, so a rule on a rating of 0 matches `0`, `'0'` and `'00'` alike, and `contains` treats a number the same whether the form was sent as JSON or multipart.
