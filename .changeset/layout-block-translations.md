---
'@formflowjs/strapi-plugin-formflow': minor
---

Headings and paragraphs can now be translated and shown conditionally from the admin.

- **Translations tab:** a heading offers **Heading text** and a paragraph offers **Paragraph text**, per language. The placeholder and description inputs, which layout blocks never show, are gone for them. Dividers stay out because they have no text.
- **Public schema:** with `?locale=<code>`, a heading's translated text comes back in `label` (as before) and a paragraph's in `attributes.content`, the same slots the SDK already reads. Rendering layout blocks needs `@formflowjs/core` / `@formflowjs/react` / `@formflowjs/vue` **1.3.0 or later** (the first release that renders them); those versions show the translation with no update. The stored override is `locales.<code>.fields.<fieldId>.content`; requests without a locale, or for a language with no paragraph text, return the same response as before.
- **Translation limits:** saving a form now rejects translated text that is not a string or is too long, with a 400 `ValidationError` naming the value (for example `locales.fr.fields.<fieldId>.content must be at most 5000 characters.`). Limits: label 1,000 characters, placeholder 255, description, paragraph text and success message 5,000. Only new or changed values are checked, so a form saved earlier stays saveable. If stored text is invalid, the public schema serves the default text instead.
- **Conditional logic (Pro):** the field editor for a heading or paragraph now has the same **Conditional Logic** section as input fields. Rules set through the API already worked; this adds the UI for them. A rule that reads an address field with a map pin needs SDK **1.5.0 or later**: SDK 1.3.0 and 1.4.0 compare the whole pinned value instead of its address text, so a paragraph shown on "address contains Main" stays hidden there, while the server and SDK 1.5.0 show it.

Layout blocks still carry no value, so they never enter validation, stored submissions or exports.
