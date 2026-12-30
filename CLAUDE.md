# ACTIVE — Jorin / جورین cloud handoff (2026-11-04)

> **Jorin · جورین** — [Repository-wide brand decision](brand/JORIN.md) · [Primary URL](https://jorin.arklyn.ir/) · [Session continuity and rollout](deploy/README.md#jorin-rollout). This supersedes older product and service names. Besrah technical identifiers and the previous origin remain in use for compatibility.

> **CURRENT INSTRUCTIONS — read before the historical brief below.** This repository is the three-domain **Jorin** product, not an unfinished Mashhad-Waze Phase 0 prototype. The old brief is preserved below as historical background and is **not an implementation plan, current status report, or authoritative UI/architecture specification**.

**For Claude Code Cloud and Opus:** Read and execute [`OPUS55-CLOUD-MISSION.md`](OPUS55-CLOUD-MISSION.md) in full. Start by verifying the checked-out HEAD, code and test inventory; then implement the highest-value unblocked task, test it, commit it on a **new feature branch**, push and open a PR if permissions permit. Do **not** request another project briefing. No direct commits to `main`, merges, production deploys, credential changes or destructive operations without explicit owner authorization.

**Current product:** Persian RTL, **HM7 / AzarMehr** (self-hosted) design system. Three connected services: **Transit** (place-to-place routing, metro schedule estimates, board and tracker, bus guide), **Jorin Food** (food/vendor search) and **Shopping** (limited sourced-offer comparison). The Intelligence Core must distinguish observed, estimated, stale and unknown facts. The product is not student-exclusive. The UI may show at most **two distinct end-to-end travel recommendations**. Never present metro schedules as live GPS, or stale prices as live prices.

**Authoritative reading order for current implementation:**
1. `OPUS55-CLOUD-MISSION.md` — active autonomous mission, scope and safe operating rules.
2. `docs/sprint/HANDOFF-FINAL.md` and `docs/sprint/DECISIONS-AND-BACKLOG.md` — last reported U7/U8 state and next steps.
3. `docs/sprint/ARCHITECTURE-AND-API.md`, `docs/sprint/DATA-SOURCES-AND-LICENSES.md`, `docs/sprint/USER-FLOWS-AND-OWNER-QA.md` — architecture, data rights, real user flows.
4. The **actual files, latest Git HEAD and executed tests** supersede any dated report. `main` is a sanitized source export, not the live VPS worktree or the deployment SHA.

**Current known constraints:** Reported U7 was deployed 2026-11-04; U8 food-ranking code is in the GitHub tree but **was not deployed at handoff** (verify again before acting). The public repository intentionally excludes `data/food/food-index-v1.json.gz`, `data/shop/catalog-v1.json`, and the private `research/vendors.sqlite`. Tests that require those datasets may skip; never claim production-data end-to-end verification based on a skip or fabricate replacement data. No real provider keys, Telegram secrets, location logs or owner account tokens belong in cloud changes. Live Neshan Search entitlement was unresolved; use safe fallbacks and avoid unauthorized external data access.

**Local test commands:** `cd packages/core && npm ci && npm test && npm run typecheck && npm run build`. Mini App and Python test commands are in the actual repository scripts and sprint handoff; do not infer scripts from this old brief. Current `main` is not branch-protected and has no CI workflow as of 2026-11-04: **PR review and tests are procedural requirements**, not an automatic GitHub enforcement claim.

---

## ARCHIVED — historical Mashhad-Waze notes from 2026-10-29 (non-authoritative)

The section below is retained for source/data history only. Ignore its former current-state claims (27 tests, transit routing postponed, Line 2 unsupported, Vazirmatn as the active UI font, initial setup/`git init`) when planning new work. Do not run old n8n migration steps or deploy anything solely because they appear below.

# Mashhad-Waze — project brief for Claude Code

## Mission
Fast multimodal trip assistant for Mashhad. The differentiator: it does not just show "public transit" or "taxi" like Neshan/Google; it computes **combined routes** (metro + walking + ride-hailing for a leg) and picks the fastest/cheapest given live-ish conditions (e.g. Friday-evening traffic makes metro to Kowsar + walk beat a direct Snapp ride).
Long-term goal: pitch to Mashhad Innovation Park and Mashhad Municipality as a city platform. Treat it like a startup product.
Surfaces (in order): Telegram bot (n8n, exists, v0) -> web app/PWA -> Bale/other messengers -> deep links/integration with Snapp/Tapsi.

## Owner
Hojjat. WordPress/WooCommerce developer; reads and writes Persian. **Reply in Persian** (code, identifiers, commit messages in English).
Strict constraint: Iranian intranet environment, **no external CDN**, self-hosted fonts (Vazirmatn), inline SVG, everything must run on his own VPS.
n8n already runs on his VPS. He prefers JS/TS and PHP over exotic stacks.

## Current state (2026-10-29)
- Phase 0 (metro core) is done in `packages/core`: time, network loader, engine (schedules, trips, nextPasses), Fastify API `GET /v1/next`, Persian bot text. 27 tests pass (`npm test`), typecheck passes.
- n8n is NOT yet rewired on the VPS. Replacement steps are in `packages/core/README.md` (HTTP Request -> IF -> Telegram). Time-AI, Time-Cal, Metro-Text must be removed.
- Friday 2026-10-16: golden-tested (A: Vakilabad 13:59:51 -> Shariati 14:29:43, Ghadir 14:40:28; B passes Ghadir within 22 s of the printed sheet).
- Thursday 2026-10-22: one partial train (`data/field/2026-10-22_line1_thursday_kowsar-vakilabad-ghadir.csv`). B phase :05:17 mod 30 (sheet + board). Vakilabad turnaround 119 s observed (the 431 s Friday value is day-specific). Thursday block in `network.json`.
- Normal days: site JSON headways (A 15 / 10.9 / 10, B 30), phase NOT measured (low confidence). Sheet's 24-min normal-day alternative is kept in `data/official` but not used.
- Buses: `packages/core/src/bus/osm.ts` converts Overpass `route=bus` output into `data/bus/lines.json`. Run `scripts/overpass/bus_mashhad.overpassql` on the VPS (Overpass is blocked in the build sandbox). Headways are unknown for all bus lines.
- Routing engine (walking/driving) is on hold by the owner. Neshan docs were not readable (robots); only search snippets were seen.
- Line 2 is not in the engine yet (only field data for Shariati->Fakouri and the legacy travel times).
- Full handoff: `HANDOFF.md`.

## Repo layout
- `data/network.json`  single source of truth (stations, coordinates, segment run times, dwell, terminals, services, derived estimates, open questions). Every number has a `quality` tag: measured / legacy_estimate / derived / hypothesis.
- `data/official/`      official site JSON (headways) + transcription of the printed airport-route sheet. Official headways are *averages*.
- `data/field/`         raw operator logs (never edit) + `corrections.json` (documented mis-taps).
- `packages/core/`      TypeScript engine + HTTP API (Phase 0). See its README.
- `data/bus/`           bus lines from OSM (after running the Overpass query on the VPS).
- `tools/`              original field logger (metro-logger.html) and the network generator (build_network.py).
- `data/anchors.json`   phase anchors for generating concrete departure times.
- `docs/FINDINGS.md`    what we learned; `docs/ROADMAP.md`; `docs/TASKS.md`.

## Domain model (important)
Line 1 has 24 stations: Vakilabad(terminal) ... Ghadir ... Bustan-e Reyhaneh, Airport. Two services share Vakilabad-Ghadir:
- **A (shuttle)**: Vakilabad <-> Ghadir.
- **B (airport through-service)**: Vakilabad <-> Airport via Ghadir and Bustan-e Reyhaneh. Hypothesis, well supported (see network.json evidence).
Official "main route" headway = combined A+B. Friday: 12 = 1/24+1/24. Weekday off-peak: 10 = 1/15+1/30 (the old "1 of 3 trains goes to airport" rule is valid on weekdays only).
Terminals: trains do not cross over by points; they loop on track, so terminal entry/exit segments are ~2x slower (about 16 km/h vs ~40 km/h average) and layover is about 7 min (Ghadir total 442 s measured; Vakilabad ~430 s derived). Fakouri (Line 2) now has two platforms (total layover ~358 s).
Times: Iran uses Asia/Tehran (+03:30; no DST now) — **never use server-local time** (v0 bug).
Operator reaction error ~ +-5 s per timestamp.

## What to build first (Phase 0/1)
1. TypeScript (Node >=20), strict mode, vitest. No framework in the core package.
2. `packages/core`: zod schema + validator for `data/network.json`; clock module (Asia/Tehran, day type: friday / thursday / normal; holidays config file, initially empty).
3. `nextDepartures({ stationId, at, limit })` -> list of { line, service, towardStation, departAt, etaSeconds, confidence }. Generate departures at origin terminals from headway/anchors, propagate with cumulative run+dwell per station and direction. Use measured values where present, else legacy estimates (lower confidence).
4. Golden tests from `data/field/*.csv`: the engine, anchored to the Friday patterns, must reproduce observed pass times (A service: Vakilabad depart 13:59:51 reaches Shariati 14:29:44, Ghadir 14:40:34) within +-30 s, and must reproduce the sheet's Friday Ghadir pass times for service B.
5. Thin HTTP API (Fastify) + replace n8n Time-Cal with an HTTP Request node calling it. n8n stays as the Telegram glue only.
6. Only after the above: routing (RAPTOR over the same network + walking graph from OSM), ride-hailing leg estimates.

## Rules
- Do not invent data. If something is not in `data/` and not stated by the user, ask (see `open_questions` in network.json). Mark any new estimate with a quality tag.
- Never edit raw files in `data/field/`; add entries to `corrections.json`.
- Persian user-facing strings, RTL, Vazirmatn; no CDN.
- Small commits, tests first for time logic; run tests before declaring done.
- Plan before large changes; ask Hojjat one concise question at a time when blocked.

## Known gaps (collect more field data before trusting)
Weekday/Thursday run times; return-direction Shariati->Vakilabad; Line 2 Tabarsi..Shariati (legacy only); Line 3 stations; extension Ghadir->Airport (derived only, ~9.5 min one way); buses (only approximate headways ever).

## Cloud handoff — Besrah Opus

For a Claude Code cloud task, read the full root `OPUS55-CLOUD-MISSION.md` before making changes. If the submitted start message says to execute that mission, begin the documented inspect → implement → test → commit loop immediately, without requesting an additional project briefing. Follow this repository's existing commands, permission rules and security policies. Do not deploy or merge without owner authorization.
