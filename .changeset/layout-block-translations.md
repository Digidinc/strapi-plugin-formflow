---
'@formflowjs/strapi-plugin-formflow': minor
---

Headings and paragraphs can now be translated and shown conditionally from the admin.

- **Translations tab:** a heading offers **Heading text** and a paragraph offers **Paragraph text**, per language. The placeholder and description inputs, which layout blocks never show, are gone for them. Dividers stay out because they have no text.
- **Public schema:** with `?locale=<code>`, a heading's translated text comes back in `label` (as before) and a paragraph's in `attributes.content`, the same slots the SDK already reads. Any SDK version therefore shows the translation with no update. The stored override is `locales.<code>.fields.<fieldId>.content`; requests without a locale, or for a language with no paragraph text, return the same response as before.
- **Conditional logic (Pro):** the field editor for a heading or paragraph now has the same **Conditional Logic** section as input fields. Rules set through the API already worked; this adds the UI for them.

Layout blocks still carry no value, so they never enter validation, stored submissions or exports.
