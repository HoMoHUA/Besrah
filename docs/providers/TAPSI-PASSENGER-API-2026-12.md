# Tapsi passenger web API (read 2026-12-07)

This was read from Tapsi's passenger web app (`app.tapsi.cab`, `x-agent` `v2.2|passenger|WEBAPP|9.3.0`) and its sign-in app
(`accounts.tapsi.ir`). We then logged in once with the owner's account (with the owner's permission) and called the
read-only endpoints below. **No ride was requested.** The ride request, ride status and cancel shapes are copied from the
app's code and are **not yet verified**. The owner's session, phone and ids are not stored anywhere in this repository.

Hosts:

| Host | Use |
| --- | --- |
| `https://api.tapsi.cab/api/v{2,2.1,2.2,2.3,3,3.1}/…` | Passenger API |
| `https://accounts-api.tapsi.ir/api/v1/sso-user/…` | Sign-in |
| `https://arapi.tapsi.cab/api/v2.1/user/sso/token` | Token |

## Sign-in (OIDC, client `tapsi.cab.passenger`, scope `PASSENGER`)

Discovery is at `GET api.tapsi.cab/api/v2/user/sso/.well-known/openid-configuration`:

- authorization: `accounts.tapsi.ir/login`;
- token: `arapi.tapsi.cab/api/v2.1/user/sso/token`;
- end session: `arapi.tapsi.cab/api/v2.1/user/logout/web`.

The sign-in page is a step machine. Every step is `POST accounts-api.tapsi.ir/api/v1/sso-user/auth` (JSON, cookies included).

| Step key (`selected_step_key`) | Body | Answer |
| --- | --- | --- |
| `START` | `client_id, redirect_uri, scopes, oidc_state, oidc_response_type:"CODE", oidc_response_mode:"QUERY"` | `session_id`, `default_next_step_key: PROMPT_FOR_PHONE_NUMBER` |
| `PROMPT_FOR_PHONE_NUMBER` | `session_id` | `default_next_step_key: PROMPT_FOR_SMS_CODE` (or `…ROBOCALL_CODE`) |
| `PROMPT_FOR_SMS_CODE` | `session_id, phone_number` | a 5-digit SMS code is sent; `sms_code_resend_allowed_after_seconds` (≈120) |
| `VALIDATE_SMS_CODE` | `session_id, sms_code` (+ `captcha_code` when asked) | `redirect_url` back to the app with `?code=…`, or `default_next_step_key: REGISTER` for a new user |

- When `next_step_keys_requiring_captcha` is not empty, the answer carries a `captcha_url` (an image).
- On 2026-12-07 no captcha was asked.
- `error_keys[]` holds the errors.

The app then exchanges the code at the token endpoint (oidc-client, PKCE). The result is two **httpOnly cookies on
`.tapsi.cab`**:

- `accessToken`: a JWT that lives **7 days**;
- `refreshToken`: lives **180 days**.

The app refreshes with `grant_type=refresh_token, refresh_token=__EMPTY__` (the real one travels in the cookie).

Server-side calls work with either of these:

- `Cookie: accessToken=<jwt>`;
- the header `x-authorization: <jwt>`.

`Authorization: Bearer` gives 401. Send `x-agent: v2.2|passenger|WEBAPP|9.3.0||5.0` as the app does.

## Refresh the session ✅ verified 2026-12-07

`POST https://arapi.tapsi.cab/api/v2.1/user/sso/token`, form-encoded, with the two cookies sent in `Cookie:`:

```
grant_type=refresh_token&refresh_token=__EMPTY__&client_id=tapsi.cab.passenger&scope=PASSENGER
&device_info={"platform":"WEBAPP","product":"PASSENGER"}
```

The answer is `200 {result:"OK", data:{}}` with **new** `accessToken` (7 days) and `refreshToken` (180 days) in `Set-Cookie`. Tapsi
rotates both at every refresh, so the new pair must be saved at once and only one refresh may run at a time.

## Price for a trip — `POST v3.1/ride/preview` ✅ verified

**Points are flat `{latitude, longitude}`.** Wrapping them as `{location:{…}}` (the shape of the `origin`/`destinations` in the answer)
reads as an unknown place and gives 400 «در حال حاضر در محدوده درخواستی شما فعال نیستیم». Checked 2026-12-07 with the same session.

```json
{ "origin": {"latitude": 36.2879, "longitude": 59.6157},
  "destinations": [{"latitude": 36.3427, "longitude": 59.4930}],
  "rider": null, "needTrunk": false, "silentMode": false, "waitingTime": 0, "gateway": "CAB",
  "initiatedVia": "WEB", "metadata": {"flowType": "ORIGIN_FIRST", "previewType": null} }
```

The answer is `data{…}`:

- `token`: the preview token a ride request needs;
- `ttl`: 60 s;
- `origin` / `destinations[]`: `{location, address, shortAddress, city, province}`;
- `tabs[]`: `{key: CAR | MOTO_TAXI | DELIVERY, title, items[].service}`. Each `service` has:
  - `key`;
  - `isAvailable`;
  - `subtitle` («پایان سفر: ۰۹:۳۷» or «تا ۱۰ دقیقه صبر کنید»);
  - `disclaimer`;
  - `prices[]{type: CERTAIN, numberOfPassengers, passengerShare, discount}`;
  - `defaultPriceStep`;
  - `pickupSuggestions[]`.

**Prices are in toman.** Tapsi's own screen showed ۲۰۸ هزار for `passengerShare: 208000`.

- Several `prices[]` entries make Tapsi's price slider («پیشنهاد قیمت»). The first entry is the base price.
- Haram → Vakilabad (≈ 36 min) on 2026-12-07 09:00:

| Service key | Shown as | Price (toman) | Note |
| --- | --- | --- | --- |
| `STANDARD` | عادی | 208,000 | slider up to 271,000 |
| `WAIT_AND_SHARE` | باهمسفر | 145,000 | waits up to 15 min |
| `WAIT_AND_SAVE` | عجله ندارم | 197,000 | waits up to 10 min |
| `PLUS` | تپسی پلاس | 249,000 | |
| `TAPSI_MOTO` | motorbike | 354,000 | |
| `DELIVERY` | parcel | 239,000 | |

`GET v3/ride/preview/transparency/{serviceKey}` (the price breakdown) returned 500 outside the app flow.

## Other read-only endpoints ✅ verified

| Endpoint | Answer |
| --- | --- |
| `POST v2/location/drivers {location:{latitude,longitude}}` | `nearDrivers[]{location{latitude,longitude,bearing}, available, serviceCategoryType (NORMAL, BIKE_DELIVERY…), vehicleType (CAR, MOTORCYCLE), id}`. 30 cars near the Haram. **Usable as "Tapsi cars near you" on Besrah's map.** |
| `POST v2.2/search?mode=DESTINATION {iconVersion:"2", query, location, camera, selectedOrigin}` | `results[]{id, type, iconUrl, location, title, subtitle, entrances[], requiresPoiFeedback}`. Local results: 33 for «بیمارستان امام رضا» in Mashhad. |
| `GET v2.2/search/nearby?latitude&longitude&radius&zoomLevel` | places near a point |
| `POST v2/location/origin {location}` (and `/destination`) | reverse geocode: `place{address, shortAddress, location}` |
| `GET v2/smartLocation` | the person's saved places: `smartLocations[]{id, iconId, title, type: FAVORITE, place{address, shortAddress, location}}`. Can be imported like Snapp's. |
| `GET v2.3/ride/history?limit&page&gateway=CAB&statuses=FINISHED,CANCELED` | `rides[]{id, serviceKey, passengerShare, status, createdAt, origin, destinations, carCategory}` |
| `GET v3/smartLocation/suggestOrigin`, `/suggestDestination`, `/suggestRide` | Tapsi's suggestions |
| `GET v3/superApp/user/activeOrders` | the person's active ride, if any |

## Deep link that opens Tapsi with the trip filled in ✅ verified (web)

`https://app.tapsi.cab/preview?origin=[lng,lat]&destinations=[[lng,lat]]`

Note the order is **longitude first**. The values are JSON arrays, URL-encoded. Optional: `waitingTime`,
`preferSilentRide`, `isTrunkRequired`. With a signed-in session the page opens on the price list with «درخواست تپسی».
Without a session it goes to sign-in first. Whether the Android app catches this link is not checked.

## Ride request, status, cancel — from the app's code, NOT verified

| Action | Call |
| --- | --- |
| Request | `POST v3/ride-request/{serviceKey}/request {origin, destinations, previewToken, rider, waitingTime, gateway:"CAB", serviceOptions}`. `previewToken` is `data.token` from the preview and lives 60 s. |
| Status | `GET v2.3/ride/{rideId}` |
| Cancel while finding a driver | `DELETE v2.1/ride/request/{requestId}` |
| Cancel after a driver accepted | `DELETE v2/ride/{rideId} {cancellationReason?}`; reasons from `GET v3/active-ride/{rideId}/cancelReasons` |
| Give-up warning before cancelling | `GET v3/ride-request/{serviceKey}/request/{id}/give-up-details` |

- Change destination or waiting time: `PUT v3/ride/{id}/destination` (price first: `…/destination/pricePreview`).
- The driver's live position comes over **socket.io** on `api.tapsi.cab/socket.io/`. A push carries `params.location{driverLocation, timestamp}`. Also see `POST v2.3/ride/{id}/driverProximity`.
- Checking these needs one real test ride, which needs the owner's explicit permission.

## What Besrah does with it (2026-12-07)

- `POST /app/api/tapsi/price {from, to, session?}` (`packages/core/src/providers/tapsi.ts`). Without `session` the service's own session
  answers (file named by `BESRAH_TAPSI_SERVICE_FILE`, 0600, refreshed and rewritten by the service, cached 45 s per ~110 m cell pair, 30
  calls a minute for everybody); with `session` that one call uses it and a refreshed pair is handed back, nothing is stored.
- The trip page shows «قیمت لحظه‌ای تپسی» under the route options and, when Snapp is linked, who is cheaper right now (اسنپ against
  تپسی عادی) and the cheapest car of either. Intercity services (`INTER_CITY`, `VIP_INTER_CITY`) are listed but not compared.
- Built 2026-12-07 (`packages/core/src/providers/tapsi-ride.ts`, `apps/miniapp/ui/tapsi-ride.js`): a person's own sign-in,
  ride request, status and cancel. See «Ride request» below.

## Fit with Besrah

| Feature | Session | Notes |
| --- | --- | --- |
| Tapsi price next to Snapp's on the trip page | yes | `ride/preview`; prices in toman; same slider idea as Snapp. |
| "Open in Tapsi" button with the trip filled in | no | the deep link above |
| Nearby Tapsi cars on the map | yes | `location/drivers` |
| Import Tapsi saved places | yes | `smartLocation` |
| Place search | yes | adds to own and Snapp results |

The session should stay on the person's phone (the Android bridge), as for Snapp. The core only passes it through.

## Price offer («پیشنهاد قیمت») — checked 2026-12-07 against Tapsi's web bundle

- In `ride/preview`, only STANDARD, PLUS and TAPSI_MOTO return several `prices[]` (the slider). WAIT_AND_SHARE (باهمسفر),
  WAIT_AND_SAVE and DELIVERY return one price. Tapsi's own page shows the slider only when `prices.length > 1`.
- The offer for every service (باهمسفر included) appears only while a request is active: the "multi-request" /
  `GIVE_UP_MITIGATOR` dialog while Tapsi searches for a driver. Endpoints seen in the bundle:
  - `GET v3/ride-request/multi-request-options/{batchId}` (raised steps in `flexData.priceStepDetail`)
  - `POST v3/ride-request/multi-request`, `PUT v3/ride-request/multi-request/update/{batchId}` (body has `serviceKeys`, `priceStep`)
  - `GET` / `DELETE v3/ride-request/request-batch/{batchId}`
- Besrah shows «پیشنهاد قیمت: تا …» where the preview gives a range, and otherwise says the offer comes inside Tapsi once the
  request is active. Using the multi-request endpoints needs a person's own Tapsi session and a live ride (owner's permission
  per ride); not built.

## Opening the apps on a point

- Tapsi: the `app.tapsi.cab/preview?origin=[lng,lat]&destinations=[[lng,lat]]` page above (whole trip).
- Snapp's web app reads no destination from its URL. On Android, Besrah sends a `geo:lat,lon?q=lat,lon(name)` intent to
  `cab.snapp.passenger` (then `cab.snapp.passenger.play`), the same thing Telegram's «باز کردن با اسنپ» sends for a shared
  location: inside the Besrah app through `BesrahNative.openRideApp` (bridge 8), in Telegram / a phone browser as an
  `intent:` link with the web app as fallback.

## Ride request, status, cancel ✅ verified live 2026-12-07 (owner's permission, two test rides, both withdrawn)

Two STANDARD requests in Mashhad (Vakilabad, ~2 km), each withdrawn 2-3 s later while Tapsi was still searching.
Neither appears in the ride history afterwards: no fee.

| Step | Call | Answer |
| --- | --- | --- |
| token | `POST v3.1/ride/preview` (as for prices) | `data.token`, and per service `prices[]` + `defaultPriceStep` |
| request | `POST v3/ride-request/multi-request` `{origin, destinations, serviceKeys:[KEY], previewToken, rider:null, waitingTime:0, gateway:"CAB", serviceOptions:{needTrunk:false, silentMode:false}, priceStep}` | `{rideRequest:{id, batchId, status:"FINDING_DRIVER", passengerShare, code:"TP30-…", statusDetails, requestExpiresAt (+5 min), paymentMethod:"CASH"}}` |
| status | `GET v2.3/ride/{id}` | `{data:{ride:{status, statusInfo.text, driver?, driverArrivalEstimation?, …}}}`; 406 `RIDE_NOT_FOUND` after a withdrawal |
| batch | `GET v3/ride-request/request-batch/{batchId}` | `{services:[{service, passengerShare}], statusDetails}`; 404 `BATCH_NOT_FOUND` after a withdrawal |
| withdraw (searching) | `DELETE v3/ride-request/request-batch/{batchId}` | `200 {}` (older: `DELETE v2.1/ride/request/{id}`) |

- `priceStep` is the index into the service's `prices[]` (0 = base price). It is Tapsi's «پیشنهاد قیمت» before the request.
- Statuses: `FINDING_DRIVER`, `DRIVER_ASSIGNED`, `DRIVER_ARRIVED`, `ON_BOARD`, `FINISHED`, `DRIVER_NOT_FOUND`, `CANCELED`.
- Driver (shape from the sample ride inside Tapsi's web app, not yet seen live): `driver.profile {firstName, lastName,
  phoneNumber "+98…"}`, `driver.location {latitude, longitude, bearing}`, `driver.vehicle {model, color, plateNumber {type,
  payload {firstPart, letter, secondPart, provinceCode}}}`.
- After a driver took the ride (not tried live, it may cost a fee): `GET v3/active-ride/{id}/cancelReasons` →
  `{reasons, cancellationWarning}`, then `DELETE v2/ride/{id}` `{cancellationReason}`.

## Sign-in for a person's own session (built; the last step not yet seen live)

START → PROMPT_FOR_PHONE_NUMBER work from the server (checked 2026-12-07; no cookies are set, only `session_id` is carried).
START sends no PKCE challenge, so the code exchange is sent without a verifier:
`POST arapi…/v2.1/user/sso/token` form `grant_type=authorization_code, code, redirect_uri=https://app.tapsi.cab,
client_id=tapsi.cab.passenger, device_info` → the two tokens as `Set-Cookie`, as at refresh. The first real sign-in in
Besrah will confirm it; if Tapsi refuses the exchange the card says «تپسی الان پاسخ نداد» and nothing is stored.

## Map pin address and nearby cars — in use since 2026-12-08

- `POST /app/api/tapsi/address {at:{lat,lon}, kind?: 'origin'|'destination'}` → `{address}`: Tapsi's `v2/location/origin|destination` read with the shared (owner's) session, `shortAddress` only, at most 140 characters. Cached a day per ~11 m cell (`toFixed(4)`); 60/min per client, 240/min over all; `503 no_shared_session` when the shared session is missing. Answers in about 280 ms nationwide. The trip map shows it under the pin («کجا هستید؟» / «به کجا می‌روید؟») instead of coordinates.
- `POST /app/api/tapsi/nearby {at, session?}` → `{cars:[{lat,lon,bearing,vehicle:'car'|'moto'}], count, nearestM}`: `v2/location/drivers`, free vehicles only, no driver ids, nearest 40. A person's own session when linked (rotated session returned), else the shared one with a 20 s cache per ~110 m cell; 30/min per client. Drawn on the map in Tapsi's orange next to Snapp's green cars.
- A ride's driver now also carries `plateParts {first, letter, second, province, moto}` (drawn as an Iranian plate) and `photo` (`profile.pictureUrl`, only from a `tapsi` host).
- nginx: `location = /api/tapsi/nearby` and `/api/tapsi/address`, POST only, `besrah_api` zone, no logs (deploy/nginx-besrah-snapp.conf).

## Live ride feed (2026-12-08, `packages/core/src/providers/tapsi-live.ts`)

- Tapsi's app shows the driver's arrival from its socket, not from the polled ride: with the socket on, «N دقیقه تا رسیدن راننده»
  is `rideLocationInfo.eta.arrivalTime` (type `PICKUP`) minus now; only without it does the app use `arrivalTime` / `driverArrivalEstimation`.
  The owner saw Besrah say «۲ دقیقه» (the polled field) while the driver was still dropping the previous passenger and Tapsi said «۹ دقیقه».
- Socket: socket.io v4, `https://api.tapsi.cab/socket.io/`, namespace `/` (`/api` answers «Invalid namespace»), query
  `socketVersion=v2&token=<accessToken>`, header `Subscribed-Channels: base64(JSON{channel: version})`. A wrong token gets 401 at the
  handshake. Checked live 2026-12-08 with a real session (no ride): connected, Tapsi sends `v1/ping` with an ack id every few seconds
  and expects `"o"`; every message carrying an `id` is acknowledged with `v1/ack {id}` as the app does.
- Channel `ride/location` (v1): first argument `{id, params: {location: {driverLocation{latitude, longitude, bearing}, eta{arrivalTime, type: PICKUP | IN_RIDE, distance}, timestamp}}}`.
  Seen live on 2026-12-08 (owner-approved STANDARD test ride, Mashhad): the object sits at `payload.params["ride/location"]` as
  `{driverLocation{bearing, latitude, longitude}, eta{arrivalTime, type: "PICKUP"}, id: <rideId>, timestamp}`; no `distance` field.
  One push every ~5 s, `autoAck: true`; Tapsi's clock was within 0.3-1.6 s of ours. The parser read all 10 real pushes.
- The same socket also sends `ride` (the whole ride, `assumedStatus` = the next state, e.g. DRIVER_ARRIVED while the driver is
  still coming) and `v1/chat` (system lines such as «سفیر در حال حرکت به مبدأ شماست.»), both acknowledged with `v1/ack`.
- Polled ride during the same test: `driverArrivalEstimation` 2 then 1 minute, `arrivalTime` absent; the socket said ~1 minute.
- Cancel after a driver accepted, verified live the same day: `GET v3/active-ride/{id}/cancelReasons` gave five reasons
  (DRIVER_WAS_FAR_AWAY, DRIVER_ASKED, DRIVER_DID_NOT_ANSWER, PASSENGER_REFUSED «منصرف شدم», OTHER_REASONS) and no warning;
  `DELETE v2/ride/{id}` 50 s after acceptance worked and the ride went to CANCELED.
- Besrah: the status route starts one follower per ride (Engine.IO long-polling over fetch, no dependency) while the phase is
  accepted / arrived / boarded, gives the live position and `pickupEta {etaAt, etaMin, source}` (socket, else the ride's
  `arrivalTime`, else `driverArrivalEstimation`), and drops the follower 45 s after the last status poll, at the end of the ride, or
  after 3 h. At most 40 at once. The token stays in memory only.
- The Mini App never shows a pickup time below what the driver's straight-line distance allows (×1.3 for streets, 30 km/h);
  the same guard applies to Snapp's arrival.
