# Independent checkout address directory

City suggestions and manual address entry always work. The checkout street/house
suggestion route uses only PostgreSQL; no Yandex or third-party request. Enable
ADDRESS_DIRECTORY_ENABLED=true after importing verified public address data.

Source: https://download.geofabrik.de/asia/kazakhstan.html (OpenStreetMap,
ODbL). Keep the derived address dataset separate from customer and order
records; provide attribution and make the derivative database available under
ODbL as required: https://www.openstreetmap.org/copyright . Do not import
customer addresses, private details, or copy restricted commercial data.

Prepare newline-delimited JSON with city, street and optional house, using
only addresses for which the settlement is known. OSM address coverage is not
complete, especially villages; do not infer a missing house or city.
Use osmium tags-filter/export or a licensed official address registry export.
Validate the entire file without writes first:
npx tsx scripts/import-address-directory.ts addresses.jsonl
Then use a staging database and verify coverage before running against the
intended production database with --apply. Import adds entries without deleting
existing records; repeat imports skip duplicates. It is not a full refresh.
Never enable suggestions until representative city/street lookups are verified.
The UI keeps manual entry available for missing or ambiguous addresses.
