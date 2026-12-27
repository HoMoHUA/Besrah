# Besrah account and billing sandbox

Profile editing, password rotation and revocation of other Besrah sessions use the existing account cookie. Revoking a Besrah session cannot remotely erase a provider token on a different device.

Use a separate non-production database. To exercise the sandbox, set BESRAH_BILLING_SANDBOX=1 and set BESRAH_MONTHLY_TOMAN, BESRAH_QUARTERLY_TOMAN and BESRAH_ANNUAL_TOMAN to positive integers up to 100000000. All three are required. No price defaults. Only verified phone accounts see test balances. NODE_ENV=production disables sandbox configuration. BESRAH_TRIAL_PREVIEW remains independent.

The server prices each quote. A single pending order expires in ten minutes. Deposits and direct purchases simulate settlement only. Wallet debits and subscription dates are committed together with the receipt. Test periods use UTC calendar months clamped to the last day. The UI shows Tehran time. The latest 25 records appear in the account. Full test history is included in account export and removed with the account.

No production money, automatic renewal, withdrawals, real refunds or premium authorization. Never convert sandbox rows into live balances. Production requires a partner ledger and reconciliation, order-bound server verification, a unique provider reference, approved pricing and renewal, refund, deletion and migration policies. Keep account management and cancellation accessible independently of membership.
