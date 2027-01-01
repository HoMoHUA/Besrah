# Jorin Mini App — multi-service discovery

The HM7 Commerce runtime stays vendored and unmodified. This is a vanilla ES-module frontend with a strict same-origin CSP, local fonts and HMSymbol service icons. No external CDN, added framework or build dependency.

## Product boundaries

[Brand and compatibility](../../brand/JORIN.md). The live tiles are جورین‌راه (trip), جورین‌فود (food) and جورین‌کالا (shop). Keep the saved IDs in services.js stable. The header offers «از جورین بپرس» and service search. Station search stays within transit. Primary tabs are home, saved, services, settings and profile. Preserve in-view history, focus, back and forward navigation.

## Code map

- `services.js`: one service registry; names, HMSymbol names, copy, status and actions.
- `navigation.js`: pure indexed history; nested views map to the services tab.
- `service-store.js`: separate versioned product-saves store. `store.js`: original station data/preferences, unchanged.
- `views/home.js`, `views/services.js`, `views/saved.js`: product discovery.
- `views/metro.js`: metro workspace wrapping the existing stations view and hero state helpers.
- `views/settings.js`: original theme/sound/haptic controls. `views/about.js`: product/privacy disclosure.
- `ui/service-card.js`: shared cards and HMSymbol rendering; no per-render subscriptions.
- `assets/services/{rail,caravan,rahyab,savar}.svg`: legacy art kept for old client URLs only. `assets/hero-brand.svg`: city illustration with no rail focus.
- `ui/loading.js`, `loading.css`: shared wait indicator and the Jorin Rah route trace.
- `app.css`, `skin.css`: app layout and [Jorin design system](../../brand/DESIGN-SYSTEM.md). `vendor/hm7/**`: do not edit.
- Server asset allowlist: `packages/core/src/miniapp.ts`. Every new module/SVG must be registered.

## Device-only storage and privacy

Existing station records are preserved: `besrah:recents`, `besrah:favs`, `besrah:last`, `besrah:theme`. New `besrah:services:v1` stores only product identifiers; it never overwrites station favourites. HM7 owns its sound/haptic preferences. No coordinates are persisted or sent to the API. Clearing site data removes local preferences/saves. The in-app disclosure and bot `/privacy` both disclose the service identifiers.

## Performance and accessibility

No pointer-follow light, reveal layer, multi-layer blur, infinite animation or backdrop-filter on service cards. Preserve the single masked scroll-edge under the header. SVGs are local and lightweight; no font dependency inside logos. Support dark/light, reduced motion, visible keyboard focus and 44px controls. Unavailable labels remain legible rather than dimmed below contrast requirements.

## Verification

```sh
npm --prefix packages/core test
npm --prefix packages/core run typecheck
npm --prefix packages/core run build
node --test apps/miniapp/*.test.mjs tests/n8n/*.test.mjs tests/data/*.test.mjs
```

Browser acceptance: 360/390/768/1440px × both themes × home/services/metro/saved/settings/about; no overflow, missing images, JS errors, external requests or CSP violations. Check nested Back/Forward, station sheets, service persistence, old station favourites, global-vs-metro search and themes. Validate populated metro boards using a fixed-time query on a spare local core only; the public edge continues to reject `at`.

## Deployment

Both `https://jorin.arklyn.ir/` and the existing-session host `https://besrah.arklyn.ir/` map to `/app/` on loopback core 3080. Take a private backup of `/srv/besrah/apps/miniapp` and `packages/core/dist`; run all checks before rsync/restart. Keep data and timing code unchanged. Read back live assets/API and verify the public browser, not only localhost. A Chromium pass is not a physical Telegram-client sign-off.
