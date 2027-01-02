---
'@formflowjs/strapi-plugin-formflow': minor
---

The address field (Pro) now has a real map. Turn on **Show a map** in the field settings (it is on for new address fields). Visitors can then place or drag a pin, and the submission stores the coordinates with the address as `{ "address": "…", "lat": …, "lng": … }`. Address values without a pin keep their old shape, so existing forms and stored submissions are unchanged. The server checks that a pin is a pair of numbers in range, and a pin alone counts as an answer.

- **Public schema:** a map address field has `attributes: { map: true }`, and its form gets `settings.map` with `tileUrl`, `attribution` and `geocoding`. Forms without a map keep their response shape.
- **Map tiles:** OpenStreetMap by default, with no API key. You can change the tile server with the plugin config `map.tileUrl` and its credit with `map.attribution`.
- **Find on map:** new endpoint `GET /api/formflow/forms/:slug/geocode?q=`, off by default. Set `map.geocoder.url` to a Nominatim-compatible `/search` endpoint, and set `map.geocoder.userAgent` to identify your site. The server sends the search itself, so the visitor's IP never reaches the geocoder. It sends at most one request per second per instance and caches results, following the Nominatim usage policy.
- **Submission view:** shows the coordinates and a link to openstreetmap.org, and a small map after you click **Show map**. To let that map load in the admin, add your tile host to `img-src` in `strapi::security`.
- **Multipart submissions:** these (forms with file uploads) can now send the address object as JSON text, so a pin is kept on those forms too.

Nothing is requested from a tile server or geocoder until someone uses the map. See "Address map" in the README for the privacy details.
