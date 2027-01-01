# Jorin · جورین

Read [the repository-wide brand decision](brand/JORIN.md) before changing product copy, service names, identity assets or public links. It supersedes older naming instructions. For UI work follow the [Jorin design system](brand/DESIGN-SYSTEM.md) and keep the vendored HM7 runtime unchanged. Search the HMSymbol map from the [brand kit](brand/README.md) before adding an icon. Use the Commerce glyph and existing icon helper when available. Keep the three primary service icons free of extra frames. New links use https://jorin.arklyn.ir/.

Keep the Besrah repository and runtime identifiers, app signing and package identity, WebView origin pin, encrypted provider vault, account cookies and saved service IDs compatible. Serve the same app at the old origin for existing installations. Never mass-rename persisted keys, migrate tokens via URLs, or redirect existing sessions to another host for branding. See [deployment and rollback](deploy/README.md#jorin-rollout).
