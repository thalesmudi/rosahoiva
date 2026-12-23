# Digitransit shift address lookup

RosaHoiva uses only the Digitransit Geocoding API for reverse geocoding. The backend requests `https://api.digitransit.fi/geocoding/v1/reverse` with `point.lat`, `point.lon`, `size=1`, `lang=fi` and `layers=address`. It authenticates with the `digitransit-subscription-key` request header. The API key is backend-only.

Reverse lookups happen once for a newly created shift's start coordinate and once for an available final coordinate at normal shift end. Repeated start requests that return an already-active shift do not repeat the lookup. GPS updates are not geocoded. Administrator force-end does not collect coordinates or call the provider. The service has a five-second timeout and fails closed to a missing address; shift operations and coordinate storage continue. The interface displays “Osoitetta ei saatavilla” if no usable label was returned.

The returned `properties.label` is stored with its endpoint coordinates, `properties.source` when present, and the retrieval timestamp. Each address display credits Digitransit and shows the retrieval date/time. The official address-lookup documentation lists `source` values including `oa`, `osm`, and `nlsfi` (plus feed/network-specific values). Only an explicit `osm` or `openstreetmap` source triggers the OpenStreetMap contributors link. Other nonempty values are displayed as the source string; a missing source is displayed as “Lähdetieto ei saatavilla”. No OSM source or licence is inferred from a missing/other value. The provider documentation does not establish what attribution or licence applies when source data is missing or changes, so confirm that with Digitransit before making licensing claims or redistributing those records. Real provider responses were not queried in this review because no production key was requested or used.

## Production configuration

1. Register and create a Geocoding API subscription in the [Digitransit API portal](https://portal-api.digitransit.fi/).
2. Set `DIGITRANSIT_API_KEY` in the backend hosting environment. Do not set it as a Vite variable or expose it to browsers.
3. Use Node.js 18 or later for the backend runtime (`fetch` is provided by Node).
4. Deploy the application and apply the new local Prisma migration using the normal approved production migration procedure. This migration adds nullable address, source and retrieval timestamp columns to `WorkShift`; existing rows remain unchanged.
5. Restart the backend so it reads the environment variable.

The current Digitransit terms state that Digitransit data is made available under CC BY 4.0, requires attribution and the date/time of receipt, and that some OSM-based geocoding data is subject to ODbL. The stored source supports source-specific attribution. Before redistributing these stored address results outside RosaHoiva, review the [Digitransit terms](https://www.digitransit.fi/en/developers/apis/7-terms-of-use/) and [OpenStreetMap copyright and licence](https://www.openstreetmap.org/copyright), including whether ODbL share-alike/database obligations apply to the intended redistribution.
