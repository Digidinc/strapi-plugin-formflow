---
'@formflowjs/strapi-plugin-formflow': minor
---

The address field (Pro) now has a real map. Turn on **Show a map** in the field settings (it is on for new address fields). Visitors can then place or drag a pin, and the submission stores the coordinates with the address as `{ "address": "…", "lat": …, "lng": … }`. Address values without a pin keep their old shape, so existing forms and stored submissions are unchanged. The server checks that a pin is a pair of numbers in range, and a pin alone counts as an answer.

- **Public schema:** a map address field has `attributes: { map: true }`, and its form gets `settings.map` with `tileUrl`, `attribution` and `geocoding`. Forms without a map keep their response shape.
- **Map tiles:** OpenStreetMap by default, with no API key. You can change the tile server with the plugin config `map.tileUrl` and its credit with `map.attribution`.
- **Find on map:** new endpoint `POST /api/formflow/forms/:slug/geocode` with `{ "query": "…" }`, off by default. The address travels in the body so it stays out of URLs and access logs. Set `map.geocoder.url` to your own Nominatim or a commercial Nominatim-compatible geocoder (the public Nominatim is not for production use), and set `map.geocoder.userAgent` to identify your site. The server sends the search itself, so the visitor's IP never reaches the geocoder. It calls only the configured host (an absolute http(s) URL, checked at startup), follows no redirects, sends at most one request per second per instance and one per five seconds per visitor, and caches results. Failures are logged with the provider's HTTP status only, never the searched address.
- **Submission view:** shows the coordinates and a link to openstreetmap.org, and a small map after you click **Show map**. To let that map load in the admin, add your tile host to `img-src` in `strapi::security`.
- **Multipart submissions:** on multipart requests (forms with file uploads), the SDK sends a pinned address as JSON and names it in the `__formflow.pins` control key. Only a map address field listed there is parsed back, so a pin is kept on those forms too. Any other text, and every JSON request, is read exactly as before.
- **Reserved names:** new fields and new honeypot names can no longer use the `__formflow` prefix, which is kept for control keys. A form that already uses such a name keeps it, and the plugin then never reads `__formflow.pins` as the marker.
- **Conditions:** rules on an address field compare its text once a pin turns the value into an object; `is empty` still counts a pin as an answer. Values without a pin compare exactly as before.
- **Plan gating:** the address field stays Pro, and turning its map on (including on an address field kept from an earlier plan) needs Pro too. Keeping it on or turning it off does not.

Nothing is requested from a tile server or geocoder until someone uses the map. See "Address map" in the README for the privacy details.
