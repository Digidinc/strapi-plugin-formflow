---
'@formflowjs/strapi-plugin-formflow': patch
---

Step checks, drafts and the final submit now read a request the same way, for JSON and multipart alike.

- **Step checks (`_step`):** a multipart step check is read like a multipart submit (the `multipart/form-data` media type is matched in any letter case), and its temp upload files are deleted, as they are for drafts. A checkbox sent as one value is a one-item list (so `contains` means exact membership), a pinned map address listed in `__formflow.pins` is decoded, and an uploaded file counts for conditions. JSON step checks, including SDK 1.5.0's `{ name, size, type }` placeholder for a chosen file, work as before.
- **Drafts (save and resume):** a multipart draft stores the same values as a JSON one. Drafts never store files: a file field is dropped (the other values are kept), so the visitor chooses the file again after resuming and a required file is required again on submit. Drafts saved by an older version that hold a file field as `{}` no longer hand it back on resume.
- **Submit:** a file field's value only comes from an uploaded file, so a value sent for it in the body is no longer stored. On a form saved before field names had to be unique, a name shared by a file field and another field keeps the other field's answer, and an upload under that name is ignored. A checkbox sent as one empty multipart value is stored as an empty list instead of `[""]`.
