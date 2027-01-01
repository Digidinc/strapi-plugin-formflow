---
'@formflowjs/strapi-plugin-formflow': patch
---

Every min and max rule on a rating field now applies, the strictest one wins, and each rule's custom error message is shown.

Bounds saved by older versions (for example `5.5` or `'5e0'`) are still enforced and never widened. Saving a form with a new or changed rating bound that is not a whole number, or with an empty scale (minimum above maximum), is rejected with a clear message, and duplicating a form with an empty rating scale is refused.
