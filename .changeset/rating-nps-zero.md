---
'@formflowjs/strapi-plugin-formflow': patch
---

Rating / NPS fields:

- New **NPS (0–10)** preset in the field picker: it creates a rating field on a 0–10 scale, and its builder preview shows the scores 0–10. The generic Rating field, and every existing rating field, keep the 1–10 scale. Any rating field can use 0–10 by setting its Minimum Value rule to 0.
- Every min/max rule on a rating applies and the strictest wins (for example 1–5 stars). A decimal bound kept by an older form is rounded inwards (max 5.5 allows up to 5), never widened. A broken rule's custom message is shown; otherwise "Rating must be a whole number between {min} and {max}".
- 0 is accepted wherever the field's scale includes it, and `required` treats 0 as an answer. Values outside the scale, decimals, booleans, arrays and blanks are rejected.
- An unanswered rating is stored as `null`, not `0`, in submissions and in save-and-resume drafts, so a resumed required rating still asks for an answer.
- Conditional follow-ups on a rating match 0 whether it arrives as `0`, `'0'` or `'00'`. Validation decides hidden fields with the same logic as the submission, so a visible required follow-up is always enforced and a hidden one never is.
- Saving a form with a new or changed rating bound that is not a whole number, or an empty scale (minimum above maximum), is rejected with a clear message. Unchanged rules on older forms stay saveable.
- Forms whose fields have `validation: null` or null rule entries no longer break validation or the public schema.
