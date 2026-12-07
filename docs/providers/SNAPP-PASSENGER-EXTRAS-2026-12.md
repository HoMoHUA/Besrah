# Snapp passenger app: what it knows beyond the ride request (2026-12-07)

Source: Snapp's passenger web app (`passenger-pwa@v18.50.1`) read statically, plus calls made with the owner's own session.
**Verified** means a real answer was seen from the server with that session. Everything else is read from the app's code only.

## Base paths (from the app's build settings)

| Client | Base |
|---|---|
| base | `https://app.snapp.taxi/api/api-base/` |
| api | `https://app.snapp.taxi/api/` |
| locations, murche | `https://locations.snapp.site/` |
| superapp | `https://app.snapp.taxi/api/superapp/` |
| loyalty | `https://app.snapp.taxi/api/api-loyalty/` |
| subscription (Snapp Pro) | `https://app.snapp.taxi/api/subscription/pro/` |
| guardian (safety) | `https://app.snapp.taxi/api/guardian/` |
| baradur (trusted contacts) | `https://app.snapp.taxi/api/baradur/` |
| gabriel (ride chat) | `https://app.snapp.taxi/api/api-gabriel/` |
| heliograph (in-app call) | `https://app.snapp.taxi/api/api-heliograph/call/` |
| bifrost (routing) | `https://app.snapp.taxi/api/routing/api/v1/route/` (needs `X-Smapp-Key`) |
| status | `https://status.snapp.site/` |
| findora (place suggestions) | `https://api.snappmaps.ir/recommendation/v1` |
| map tiles | `tile.snappmaps.ir`, live traffic `traffic-tile.snappmaps.ir` |

## Already used by Besrah (verified)

- `POST v3/price`: prices, slider steps, `properties` (a surged service carries `surged`), `price.final_lower` (shared ride with a co-rider), `estimation.time_to_arrive` (clock time).
- `POST locations/v1/passenger/pin/service`: cars around a point per service type, gated areas (`area_gate_ways`) with their boarding gates, `snap_to_road`.
- `GET murche/v4/passenger/ride/{id}/driver-location` (`X-Fallback: false`): driver position, bearing, `eta.formatted` and `eta.value` (seconds).

## Candidates (code only, not yet called)

| What the person gains | Endpoint |
|---|---|
| Their own trip history: monthly spend, usual price per route, «this route usually costs X» | `GET base/v2/passenger/ride/history?page=N`, `GET api/v1/passenger/rides`, `GET base/v2/passenger/ride/{id}/receipt` |
| Payments and wallet ledger | `GET base/api/v1/passengers/payments`, `GET base/api/v1/passengers/records`, `POST base/v2/passenger/balance` |
| Debt (cancellation fees owed) before the next ride | `GET base/api/v1/passenger/totaldebt`, `GET base/api/v1/passenger/debts` |
| Their own passenger rating (hidden in Snapp's menu) | `GET base/v1/passenger/rating` |
| Unseen discount codes and campaigns | `GET base/v2/passenger/user/voucher/unseen`, `GET api/v1/promotion-center/unseen`, `GET api/v1/passenger/campaigns/{id}` |
| Snapp Club points | `GET loyalty/v1/user/point` |
| Offer to turn the ride into a cheaper shared ride | `GET api/v1/passenger/carpooling/convert-offer` |
| Waiting at pickup: free minutes, then the charge | `GET base/v1/passenger/ride/{id}/arrived-waiting-info` (204 when there is nothing) |
| Price of a second destination or a round trip before asking | `POST base/v2/passenger/ride/{id}/price/service`, `POST base/v1/ride-options`, `POST base/v1/service-options` |
| Price of changing the destination during the ride | `POST base/v2/passenger/ride/{id}/change-destination/price/{n}` |
| Traffic-aware drive time | `GET bifrost/mapbox/driving-traffic/{lng},{lat};{lng},{lat}?geometries=polyline` |
| Snapp is down or degraded right now | `GET status/v1/state/passenger` (no credentials) |
| Intercity with driver choice: drivers bid, the passenger picks (trust badges gold/silver/bronze, rating, best bid) | `GET base/v1/passenger/intercity/config`, `GET base/v1/passenger/intercity/bid`, `PUT/DELETE base/v1/passenger/intercity/bid/{id}`, `GET base/v1/passenger/intercity/search/destination` |
| Block a driver after a ride | `POST base/v1/passenger/ride/{id}/block-driver` |

## Other Snapp services through the same login (super-app)

| What | Endpoint |
|---|---|
| One search across all Snapp services (food, market, pharmacy…) by keyword and location | `POST superapp/homepage/v1/search/ventures {location{lat,long}, keyword, query_id}` → `ventures[{venture_slug, venture_name, venture_icon_url, search_items[]}]` |
| Search suggestions | `POST superapp/homepage/v1/search/suggest {keyword}` |
| A token for another Snapp service (single sign-on) | `GET superapp/homepage/v1/tokens?ventures={slug}` → `{slug: token}` |
| All orders across Snapp services | `POST superapp/ordercenter/user/v1/orders?category={id}&page={n} {card_types}` |
| What is around a point (super-app home cards) | `POST superapp/hodhod/v1/whatsup {lat, long, supported_templates}` |

## Driver choice

- Snapp city rides: no way to choose a driver or a car. After a ride the passenger can block the driver.
- Snapp intercity: drivers bid and the passenger chooses («ببینید و راننده و قیمت دلخواه را انتخاب کنید»).
- Tapsi: bidding and choosing a driver only for intercity (`proposal-basket/proposals/bids/{id}/accept`, socket topic `rideRequest/bidding`).
- Both: the service (standard, plus, bike, shared) can be chosen, not the car.

## Rules kept

The person's session stays on their device (Android bridge) or in their own request; nothing is stored on the server. Requests that cost money (ride, bid accept, purchase) are never sent without the person's own tap.
