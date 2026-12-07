# Bus time model and combined trips (2026-12-06)

Bus times in Besrah are **estimates** unless the Mashhad municipal system reports a live arrival. Every estimate is labelled «تخمینی» in the app.

## Ride time

`ride = running time + (stops − 1) × (dwell + stop loss)`

| Parameter | Value | Source |
|---|---|---|
| Dwell per stop | 20 s | TCQSM (TRB), Part 4: 20–30 s per stop in mixed traffic |
| Stop loss (brake + pull out) | 7 s | TCQSM: ~1.2 m/s² acceleration/deceleration from ~30 km/h |
| Running speed between stops | 22 km/h | Chosen so ordinary lines come out at about 15–16 km/h overall |
| Overall check | 15 km/h ordinary lines, 18.2 km/h fleet average | Mashhad bus organisation (Mehr news, ILNA) |
| Router car time × 1.1 | when a car time between the stops is known | buses are slower than cars on the same street |
| Rush hours (Tehran time 07–09, 13–14, 17–20; not Friday) | ride × 1.25 | conservative traffic factor |

## Wait at the stop

| Case | Wait | Label |
|---|---|---|
| Live report, bus still coming when you reach the stop | live − walk | «زندهٔ سامانهٔ شهرداری» |
| Live report, bus passes before you reach the stop | live + 15 min − walk | «اتوبوس بعدی (تخمینی)» |
| No report | 8 min | «تخمینی، میانگین شهری» |
| Trip planned for later than 10 min from now | 8 min (live reports apply only to now) | «تخمینی» |
| 23:30–05:30 | estimated buses are not offered | note on the first card |

Expected wait is half the headway for frequent service (headway ≤ 10–12 min; random arrivals). Mashhad reports average waits of 4.2 min (Bana) to about 9 min (IRNA); 8 min is the cautious end.

An estimated option ranks 2 min behind a live or timetabled option with the same arrival.

## Combined trips

* **Bus + bus** — one change, the two stops within 350 m, at least 3 stops on each line; a line and its own branch («38» / «38/1») is not a change.
* **Walk or bus → metro → walk or bus** — metro stations up to 5 km from each end; a side farther than 1.1 km is reached by bus.
* **Metro line change** at an interchange (Shariati): 3 min assumed between platforms, one fare.
* The bus after a metro ride always uses the estimated wait.

## What is shown

Two cards (earliest arrival and a different kind of trip), and up to four more under «گزینه‌های دیگر»: other bus lines, combined trips, other stations. Choosing one moves it into the cards.
