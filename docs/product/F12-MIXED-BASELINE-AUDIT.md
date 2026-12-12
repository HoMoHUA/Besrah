# F1.2 mixed-baseline test audit

The eight failures recorded during the F1.2 production reconciliation were **not** failures of a clean checkout of public `main`. That run combined production Mini App assets with tests and `packages/core/src/miniapp.ts` from an older public snapshot. The same eight failures occurred in the reconciled baseline before the F1.2 corrections. They must not be treated as a green suite or suppressed.

| Test | Observed cause in the mixed fixture | Consequence / next action |
| --- | --- | --- |
| `asset-allowlist`: reachable relative imports | Live `app.js` imports `ui/crowd.js` and `ui/smart-hints.js`, but the public-snapshot Core source used by the test does not list those paths. | This is a source/runtime mismatch in the test fixture: both paths returned HTTP 200 on the live server. Keep testing the actual deployed Core allowlist separately. |
| `asset-allowlist`: service-worker shell | The live service worker includes those same two modules, while the public-snapshot Core allowlist in the mixed fixture lacks them. | Same fixture mismatch; independently verify the deployed Core and offline shell together. |
| `home-segmented`: three service titles | The test expects `بسخرید`; the live home renders `بسپی`. | Confirm intended product naming before reconciling the differing UI and tests. |
| `metro-r3b`: opt-out accessibility/privacy note | The test expects `فقط انتخاب ورود ذخیره می شود`; the live mixed view's corresponding note is empty. | The expected disclosure is absent at that tested point. Review the live privacy disclosure and restore or explicitly replace it; the failure is not dismissed as cosmetic. |
| `metro-r3b`: current board context | The test expects `اکنون`; the live board instead displays `حرکت های مبدأ · زمان فعلی` and lacks the public view's separate explanatory sentence. | Review whether the current-time and estimate explanation remains sufficiently clear in the live interface. |
| `planner`: invitation and non-persistence | The test expects `Asia/Tehran`; live planner text uses `به وقت تهران` and omits the public planner's separate timezone explanation. | Review timezone and consent copy; the failed text assertion alone does not establish persistence behavior. |
| `superapp`: metro confidence explanation | The test expects `فاز`; the live metro view omits the public view's line-2 phase/measurement explanation. | Review and restore or explicitly replace the model-confidence disclosure. |
| `trip`: location disclosure | The test expects `هنگام جست وجو دریافت می شود`; the live trip view omits that tag. | Review the point-of-use location disclosure; the failed text assertion does not by itself establish when GPS is read. |

No baseline assertion was deleted or weakened to clear these failures. The clean public checkout should be tested independently, and production-only UI/allowlist reconciliation is a separate task from this narrow F1.2 backport. The test that previously expected online shopping to obtain location implicitly has been strengthened: it now asserts no GPS access during online search, requires an explicit nearby action, and retains the original branch-distance, exclusion and ordering assertions.

## Remaining scope

The deployed food view and public `main` differ in budget handling: the deployed preset path may attribute an Ask-supplied cap to Profile, while the public view accepts arbitrary integer caps and marks an explicit cap as not sourced from Profile. This backport preserves the public behavior; a dedicated regression covers it. The separate Core Ask parser may snap inputs to presets before either view receives them.

The explicit nearby-shopping GPS callback is separate from the online-search correction: a delayed callback can still complete after navigation or another place selection. It was not changed in this behavior-equivalent backport and requires a separate regression and correction in both codebases. Native Telegram WebView behavior was not verified here.
