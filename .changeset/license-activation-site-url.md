---
'@formflowjs/strapi-plugin-formflow': patch
---

Send the site URL when activating a license, so local and staging installs no longer use up paid activations.

License activation now sends Strapi's `server.absoluteUrl` to Freemius as the site URL. Freemius uses this domain for its localhost, staging and development rules (`localhost`, `*.local`, `*.test`, `staging.*`, and so on), so those installs no longer count against a key's activation quota. Set `server.url` to each environment's public URL; see "Site URL and license activations" in the README. If Strapi only knows a bind address such as `http://0.0.0.0:1337`, no URL is sent, which matches the old behaviour. Installs that are already activated keep their existing activation and are not re-sent.
