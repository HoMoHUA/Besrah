# Snapp passenger API: what we read, what Besrah uses (2026-12-07)

Read from Snapp's passenger web app (app.snapp.taxi, bundle v18.50.1) and checked live on the owner's own account, with
the owner's approval. A test ride was requested and cancelled in the same session. This file records shapes only. No names,
phone numbers, addresses, coordinates or tokens from the account are kept here or anywhere in the repository. The raw
answers were held in temporary 0600 files during the session and deleted.

## Hosts

| Base | Used for |
|---|---|
| `https://app.snapp.taxi/api/api-base/` | rides, places, receipts, debts, balance |
| `https://app.snapp.taxi/api/` | `v3/price`, `v1/passenger/…` (extra-info, rides), loyalty |
| `https://app.snapp.taxi/api/api-events/` | event stream (waiting messages, driver accepted) |
| `https://api.snappmaps.ir/client-search/v1` | map place search. Needs `X-Smapp-Key` (public in the bundle as `VITE_API_SMAPP_KEY`) **and** the person's Bearer token; without the token it returns 401 |
| `https://locations.snapp.site` (murche) | `v4/passenger/ride/{id}/driver-location` (live driver position). Not tested: it needs an accepted ride |
| `https://oauth-passenger.snapp.site` | SMS login, refresh |

Every call carries `Authorization: Bearer <access>`. Ride calls also carry `App-Version: pwa`, `x-app-name: passenger-pwa`,
`x-app-version: v18.50.1` and `x-app-version-code: 0`.

## Ride lifecycle (verified with the test ride)

| Step | Call | Seen live |
|---|---|---|
| request | `POST api-base/v2/passenger/ride` | ride `SNP-YYMMDD-…`, state 1 |
| follow | `GET api-base/v2/passenger/ride` | the ride is under `data.started_ride` (not `data.ride`), with `ride_info{ride_id,current_state,final_price,price_info}`, `waitings[]` (waiting-time price options, not messages), `stops[]` |
| drivers notified | `GET api-events/v2/passenger/event` | `passenger_waiting_message` events, `data.messages[]`: «درخواست سفر را به یک رانندهٔ نزدیکتان ارسال کرده‌ایم...», then «…به ۴ رانندهٔ…» |
| accepted | same stream | `driver_accepted_ride` after about 20 s, then state 2 |
| before cancelling | `GET api-base/v3/passenger/ride/{id}/cancellation-headsup` | `data.progress_display{title,content,progress}`, e.g. «راننده ۷ دقیقهٔ پیش به سمت مبدأ آمده است» / «تقریباً ۸ دقیقهٔ دیگر…»; `actions[]`: CHANGE_DESTINATION, EDIT_RIDE_OPTIONS |
| cancel reasons | `GET api-base/v2/passenger/ride/{id}/cancellation-reasons` | `data.before_accept[]` (101…199) and `data.accepted[]` (201…; with the action FIND_ANOTHER_DRIVER) |
| cancel | `PATCH api-base/v2/passenger/ride/{id}/cancel/waiting` before acceptance, `…/cancel/inride` after | 200 «سفر با موفقیت لغو شد» with an empty body `{}`. The names `before_accept` and `accepted` return 404 |
| driver | `GET api/v1/passenger/ride/{id}/extra-info` | `data.driver_info{first_name,last_name,photo_url,rating(4.56),age(«۳ سال و ۱۲ ماه», time with Snapp),finish_rides,driver_badge{badges[{title}]}}` |
| ride detail | `GET api-base/v2/passenger/ride/{id}` | `ride_info`, `driver`, `driver_location_info`, `notice_message`, … |
| receipt | `GET api-base/v2/passenger/ride/{id}/receipt` | 400 for a cancelled ride |

**Cancelling after acceptance cost nothing this time.** In the history the ride shows `latest_ride_status 6` with `final_price 0`,
`GET api-base/api/v1/passenger/totaldebt` gives `total 0`, and `GET api-base/api/v1/passenger/debts` has no entries.
Snapp's state 19 ("cancelled with a fee") exists, so Besrah still warns, and now shows Snapp's own heads-up first.

## Account

| Call | Shape | Besrah |
|---|---|---|
| `GET api-base/v2/passenger/place` | `data.places[{id,name,location{lat,lng,formatted_address},detailed_address,order}]` | **used**: «آدرس‌های ذخیره‌شده در اسنپ» on the places page, added one by one, stored on the device only |
| `GET api-base/v2/passenger/ride/history?page=N` | `data.rides[{human_readable_id,latest_ride_status,title,origin,destination,service_type_name,final_price,price{…},rows[],created_at,driver_name,vehicle_model,…}]`, 15 per page | not used yet (see below) |
| `GET api-base/v2/passenger/balance` | `data.balance`, `balance_v2{price,numeric_price,currency}` | not used |
| `GET api-base/api/v1/passenger/totaldebt`, `…/debts` | `total`, `warning`, `banned` | not used (could warn before a request) |
| `GET api-base/api/v1/passengers/payments` | `data.wallets[{wallet_title,enough_balance,to_pay_v2,details[]}]` | not used |
| `GET api-base/v2/passenger/profile` | personal data (name, phone, e-mail) | **never read by Besrah** |
| `GET api/api-loyalty/v1/user/point` | `data.point` | not used |
| `GET api-base/v2/passenger/user/voucher/unseen` | voucher counts | not used |
| `GET api/v1/passenger/notifications` | message-centre counts | not used |
| `v1/profile/side-menu`, `v1/user/point`, `v1/state/passenger` (on `api/`) | return 417 from the PWA host | — |

## Map place search (the search inside Snapp's app)

`GET client-search/v1/v2/place/autocomplete/json?language=fa&input=…&gps_location=lat,lng&origin_location=lat,lng`

- Each prediction has:
  - `structured_formatting{main_text,secondary_text}`, where `secondary_text` is the address («مشهد، محله جنت، نزدیک بولوار بهار»);
  - `type` (OSM tag, e.g. `amenity:hospital`);
  - `location{latitude,longitude}` (strings);
  - `distance` (metres from `gps_location`);
  - `gateways[{name,location}]`: the named doors of large places, e.g. Imam Reza Hospital → «درِ گلستان شرقی - چمران ۱۲», «درِ چمران ۱۴»;
  - `index_name` (`super_popular`, …), `es_score`, `IsEndUserData`.
- `smapp:autocorrection` and `smapp:suggestion` items are dropped, as Snapp's own app does.
- **Without `gps_location` the answer is nationwide.** A first test returned a hospital in Ahvaz. Besrah now always sends the
  map centre, or central Mashhad when there is no map centre.
- Quality: «دانشگاه آزاد» returns the Ghasemabad campus first, followed by the faculties, each with its neighbourhood.

**Besrah:** with a linked account, place search merges three sources in this order: stations and typed coordinates; up to 8 Snapp
results labelled «نقشهٔ اسنپ», with the gates offered as separate choices; then Besrah's own OSM index for whatever Snapp did
not return (duplicates within 120 m are dropped). Without a linked account nothing changes.

## How the calls are made

- **The map key comes from the environment, never from the code:** `BESRAH_SNAPP_MAP_KEY` in `/etc/besrah-snapp/snapp.env`, as
  with the other Snapp web-app constants. `/app/api/snapp/config` serves it to the apps. Without it there is no Snapp map
  search: the route returns 503 and the app shows only Besrah's own results, so nothing breaks.
- **Android app, bridge 5** (APK 0.6.0): the calls go from the phone, using the keys `map-search`, `saved-places`,
  `ride-headsup` and `ride-driver`. All are GET requests to fixed URLs; the ride id and the query string are checked.
- **Browser, Telegram and older APKs:** `POST /app/api/snapp/places/search|places/saved|ride/headsup|ride/driver` pass the
  session through and do not keep it. The limit is 40 requests per minute per client.
- The server has no Snapp session of its own (`BESRAH_SNAPP_SERVICE_FILE` is not set), so Snapp's map search cannot be
  offered to people who have not linked an account. Doing that would mean keeping the owner's session on the server, which
  the standing rule forbids. Changing this is the owner's decision.

## Seen but not built (candidates)

1. ~~Live driver position~~: **built** (owner 2026-12-07). `GET locations.snapp.site/v4/passenger/ride/{id}/driver-location`
   (header `X-Fallback: false`) → `data{location{lat,lng,bearing,accuracy,timestamp},eta{formatted},state,ride_id}`, as read from
   Snapp's web app. It is polled with the ride status while a driver has the ride and drawn on the trip map, with Snapp's
   arrival time in the tracker. The shape is read from the bundle; it will be confirmed on the next ride.
2. **Ride history → personal Snapp price model.** The owner's last 30 rides (17 finished) show the same 3.4 km trip at
   92,000 to 175,000 toman depending on the hour (late night cheapest, early evening most expensive). This could feed a
   per-person "Snapp is cheaper at …" hint. Only if the owner wants it, and the history would stay on the device.
3. **Debt check before a request** (`totaldebt.banned/warning`).
4. **Change destination during the ride** (`…/change-destination/{id}/validate`, `…/change-destination/price/…`).
5. **Re-request with another driver** (the `FIND_ANOTHER_DRIVER` action in the cancellation reasons).
