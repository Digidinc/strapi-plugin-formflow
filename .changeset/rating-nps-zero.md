---
'@formflowjs/strapi-plugin-formflow': patch
---

Rating / NPS fields:

- New **NPS (0–10)** preset in the field picker: it creates a rating field on a 0–10 scale. The generic Rating field, and every existing rating field, keep the 1–10 scale. Any rating field can use 0–10 by setting its Minimum Value rule to 0, and min/max rules can narrow the scale (for example 1–5 stars).
- 0 is accepted wherever the field's scale includes it, and `required` treats 0 as an answer. Values outside the scale, decimals, booleans, arrays and blanks are rejected.
- An unanswered rating is stored as `null`, not `0`, in submissions and in save-and-resume drafts, so a resumed required rating still asks for an answer.
- Conditional follow-ups on a rating match 0 whether it arrives as `0`, `'0'` or `'00'`.
- Saving a form with an empty rating scale (minimum above maximum) or a non-whole-number bound is rejected with a clear message.
- Forms whose fields have `validation: null` or null rule entries no longer break validation or the public schema.
