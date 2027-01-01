---
'@formflowjs/strapi-plugin-formflow': patch
---

Send the site's origin when activating a license, so Freemius can recognize local and staging installs.

License activation now sends Freemius the origin (scheme, host and port) of the install's public URL. It never sends a path, query string, fragment or credentials. The URL is taken from an absolute `server.url`, or from the `http://localhost:<port>` URL Strapi reports in development. It is never derived from a bind address or container hostname; in that case no URL is sent, as before. Freemius's own rules decide which domains count against the activation quota.

When Freemius refuses an activation (slots used up, or a site the license does not allow), the log now reports the refusal and its code instead of "validation unreachable". Installs that are already activated keep their existing activation. See "Site URL and license activations" in the README.
