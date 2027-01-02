---
'@formflowjs/strapi-plugin-formflow': minor
---

Calculated fields now have real formulas. Before, a calculated field had no formula and the server stored whatever value the client sent, although the builder said "value computed on submit".

- **Builder:** a calculated field has a **Formula** input, for example `qty * price` or `if(total > 100, round(total * 0.9, 2), total)`. It supports numbers, field names, `+ - * /`, parentheses, comparisons (`== != < <= > >=`), `min()`, `max()`, `round(x, digits)` and `if(condition, then, else)`. A formula can read number, rating, select, radio, hidden and other calculated fields. The editor shows problems as you type, and saving is refused (HTTP 400) for a syntax error, an unknown or non-numeric field, a formula that uses its own field or a cycle between formulas. Renaming a field updates the formulas that use it.
- **Submissions:** the server computes the value on submit, on step validation and for save-and-resume drafts, and stores its own result; the client value is ignored. Empty inputs and fields hidden by their conditional rule count as 0. A non-numeric input, a division by zero or an overflow stores no value (and fails the required check if the field is required). Results are rounded to 15 significant digits so `0.1 + 0.2` is `0.3`.
- **Safety:** formulas are parsed and evaluated by a small built-in evaluator, never `eval` or `new Function`, with a 1000-character and 32-level nesting limit.
- **Public schema:** a calculated field with a formula carries `attributes.formula`, so `@formflowjs/core`, `@formflowjs/react` and `@formflowjs/vue` 1.4.0 and later show the result live. Older SDKs ignore it; the server still computes the stored value.

Existing calculated fields are unchanged: without a formula, the submitted value is stored as before. Calculated fields stay a Pro field type, gated as before.
