# Giv'er Local Alerts: first edition

This is a member-initiated supplemental view, not an emergency alerting service,
Alert Ready distributor, or dispatch monitor. No posting to Home, DMs or the Local
News Cabin; no alerts sent by push. No collection of location or GPS, no new
persistence or member preference storage, and no analytics for this route.
Members can manually choose a Canadian province and an official forecast region;
narrow filters are indicative name/region matches, not precise geofences.

## Providers and permission
- Environment and Climate Change Canada (MSC GeoMet) weather alert collection:
  https://open.canada.ca/data/dataset/79550951-6b17-49a6-9028-8ae1c21274cf
  and https://eccc-msc.github.io/open-data/en/msc-data/alerts/readme_alerts-geomet/
  (Open Government Licence – Canada). Only verified public alert type, severity
  colour, official region label, issued/expiry timestamps and an issuer item link.
  Official zone catalogue is sourced from
  https://api.weather.gc.ca/collections/public-standard-forecast-zones/items
  (only name, province and feature ID; downloaded Dec 28 2026). No geometry or
  coordinates retained. Use the whole province for alerts outside a named zone.
- City of Toronto Road Restrictions v3: https://open.toronto.ca/dataset/road-restrictions/
  (Open Government Licence – Toronto). Only planned construction closure
  windows, public road name and district. No incident descriptions, accident,
  hazardous situation or responder data, no private addresses or coordinates.
  The time window does not mean a road is closed continuously; use the official
  schedule for hours and current travel conditions.
- Alert Ready, Ottawa Alert, Calgary, EmergencyInfoBC, and Ontario 511: links only
  while appropriate data reuse and operational terms are investigated. Pelmorex
  says its public GeoRSS is not designed for 24/7 automated systems. Do not use
  it as such. No unverified scanner feeds or social scraping.

Both active data sources are free anonymous open datasets. Fetches occur only
when this page is open, on demand; fixed endpoints, timeouts, no redirects,
bounded bodies, in-process shared caches, durable global budgets, no user data
in upstream queries, independent error states, no stale all-clear. There is no
new paid API, machine, storage volume, subscription or recurring worker.
Existing hosting usage still needs monitoring before and after an authorized
release; "free open data" does not guarantee zero incremental hosting usage.

## Deployment gate
`GIVER_LOCAL_ALERTS_ENABLED=1` is the only activation switch, default off.
Before deployment: review source terms, tests, fresh encrypted backup and
explicit deployment/activation approval. After deployment verify authenticated
and unauthenticated entry points, API source availability and no private caching.
Check resource use and disable if operational quality or budget is unsatisfactory.
Do not make this a substitute for official emergency alerts; display failure
and partial-feed state prominently, and link to authoritative sources.

## Regression checks
`npm run typecheck`
`npm run build`
`PLAYWRIGHT_DRIVER_PATH=/path/to/isolated/playwright node scripts/verify-local-alerts.mjs`
Run again with `ALERT_FIXTURE_DISABLED=1` and `ALERT_FIXTURE_FAILURE=1`. Tests use
synthetic providers, local isolated account data, and no production writes.
