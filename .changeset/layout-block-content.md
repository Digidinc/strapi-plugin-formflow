---
'@formflowjs/strapi-plugin-formflow': patch
---

The public form schema now includes the content of heading and paragraph blocks. Before, the heading level and the paragraph text set in the form builder never reached the frontend: heading and paragraph fields arrived with only their label.

Heading fields now carry `attributes.level` (`h1` to `h4`; `h2` when unset or invalid, as in the builder) and paragraph fields carry `attributes.content` when it is set. The content is plain text: render it as text, never as HTML. No other attribute keys are exposed, and other field types are unchanged. Layout blocks are still not inputs: they are not validated and never appear in submissions, emails or exports.

Render them with `@formflowjs/core`, `@formflowjs/react` or `@formflowjs/vue` 1.3.0 or later, or read `attributes` yourself. Older SDK versions ignore the new data.
