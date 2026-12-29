# Besrah account and billing sandbox

Profile editing, password rotation and revocation of other Besrah sessions use the existing account cookie. Revoking a Besrah session cannot remotely erase a provider token on a different device.

Use a separate non-production database. To exercise the sandbox, set BESRAH_BILLING_SANDBOX=1 and set BESRAH_MONTHLY_TOMAN, BESRAH_QUARTERLY_TOMAN and BESRAH_ANNUAL_TOMAN to positive integers up to 100000000. All three are required. No price defaults. Only verified phone accounts see test balances. NODE_ENV=production disables sandbox configuration. BESRAH_TRIAL_PREVIEW remains independent.

The server prices each quote. A single pending order expires in ten minutes. Deposits and direct purchases simulate settlement only. Wallet debits and subscription dates are committed together with the receipt. Test periods use UTC calendar months clamped to the last day. The UI shows Tehran time. The latest 25 records appear in the account. Full test history is included in account export and removed with the account.

No production money, automatic renewal, withdrawals, real refunds or premium authorization. Never convert sandbox rows into live balances. Production requires a partner ledger and reconciliation, order-bound server verification, a unique provider reference, approved pricing and renewal, refund, deletion and migration policies. Keep account management and cancellation accessible independently of membership.

## Reversal and reconciliation checks

The test-only refund policy allows the last future period before it starts, with no open checkout. Each reversal has a separate unique ID, original order and timestamp. The original amount and channel remain on the immutable paid receipt. An identical retry is a no-op. A reversal of a direct test purchase changes no wallet funds. A wallet reversal restores only the original debit. Deposits cannot be reversed through this action. Never count deposits as subscription sales.

For each owner, compare confirmed deposits minus confirmed wallet purchases plus wallet reversals with the displayed balance across the entire history. Use the same cutoff for every term. Exclude open, cancelled and expired orders. Keep the 25-row UI limit out of reconciliation. The automated test uses 32 orders and a reversal. No live conversion, revenue or retention metrics may be inferred from these fixtures.

## Optional test discount

BESRAH_SANDBOX_DISCOUNT_PERCENT accepts a whole percentage from 0 to 99. The server rounds the discount down to a whole toman per plan. Deposits remain at face value. A changed payable price requires a new quote. Discounted orders retain their list price through reversal. The profile shows wallet entries for the latest 25 orders. Neither a test balance nor a test payment constitutes revenue.

## Recovery

With the existing SMS settings enabled, a previously verified phone can recover a password from the sign-in form. The same six-digit template is used. Recovery challenges are independent of session verification. Each is valid for two minutes and up to five attempts, subject to the existing shared send window. A successful reset signs out all Besrah sessions and requires a fresh login. No recovery codes or challenge handles belong in access logs. Production requires a configured gateway and approved template. Trial preview remains separate. Account deletion currently deletes trial history, so keep public trials disabled pending an approved identity-retention policy.

## Private operations

On the server, in a clean checkout, use Python 3.11+ with zoneinfo. Run as an operator with read permission to the account database and its SQLite WAL. Set BESRAH_ACCOUNT_DB to the same path used by Core or pass --db PATH. No service credentials are required.

```sh
python3 scripts/besrah_ops.py
python3 scripts/besrah_ops.py --html "$HOME/besrah-ops-$(date +%s).html"
```

The report creates a private file, refuses overwrites and uses no web server. Keep it outside public directories. Counts are based on retained accounts, trials and sessions, so deletion and session expiry affect historical results. They cannot measure daily active users. Reconciliation covers all retained sandbox rows. Real sales, costs and behavioral analytics require separate data sources.

The independent --restart option accepts only besrah-core.service and besrah-food-refresh.timer. It requires --confirm-unit with the identical unit name and existing system permissions. Restarting Core interrupts requests. A timer restart does not run or repair a failed refresh. No command runs on a schedule. The report never triggers a restart.

### Optional reconciled finance input

Pass --finance PATH to the report command for a private UTF-8 CSV with the exact header below. Supply one row per reported Tehran calendar day using Gregorian YYYY-MM-DD. Each amount is a nonnegative integer in toman. Exclude sandbox data, wallet deposits and personal details. Use settled sales before refunds, actual refunds and recorded costs, with no duplicated fees. The report totals only supplied days, identifies gaps and rejects duplicate or future dates. The result is a cash summary of user-supplied data, without independent gateway verification or revenue recognition.

```csv
date,sales_toman,refunds_toman,costs_toman
```
