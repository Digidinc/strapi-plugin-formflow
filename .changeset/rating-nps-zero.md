---
'@formflowjs/strapi-plugin-formflow': patch
---

Rating / NPS fields can now accept 0. Add a "Minimum Value" rule of 0 to a rating field to make it a 0–10 NPS scale; min/max rules can also narrow the scale (for example 1–5 stars). Fields without a min rule keep the original 1–10 scale, so existing forms and stored submissions are unchanged. Values outside the configured scale and non-whole numbers are still rejected, and `required` treats 0 as an answer, not as missing.
