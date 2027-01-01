# Jorin design system source

[Product naming](../brand/JORIN.md) · [Jorin UI guide](../brand/DESIGN-SYSTEM.md) · [Offline HMSymbol search](../brand/README.md).

`hm7-commerce/` is the owner-supplied HM7 Commerce design system (Persian RTL, light/dark tokens, glass materials, motion engine) used as the visual and interaction basis for the Jorin Mini App. It holds the written book (`README.md`, `01`–`11` chapters), `tokens.json` and one README/preview per component.

Runtime files (tokens, bundle, fonts) are vendored unmodified in `apps/miniapp/vendor/hm7/`. Jorin-specific colour and font changes live only in a separate skin file loaded after `tokens.css`, as the design system prescribes. Do not edit vendored files; regenerate them from a new export instead.

The existing Commerce runtime and fonts stay at their checked-in versions. The 2026-11-18 handoff was used for comparison. Its HMSymbol binary and the 2,482 named CSS glyph mappings match this checkout. The other portions of that handoff are not redistributed here. Load tokens, the component bundle, the Jorin skin, loading styles and app layout in that order.

The other exported systems (`hm7-panel`, `hm7-player`, `homogram`) are intentionally not part of this repository.

Fonts and the icon font are licensed by their owners to the design-system owner; confirm that public web redistribution is covered before opening this repository or the Mini App beyond the private deployment.
