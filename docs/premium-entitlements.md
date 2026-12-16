# Premium entitlement foundation

## Scope and launch offer

The launch price decision is **US$9.90 per household per month**. Billing is not enabled.
Premium adds unlimited monthly receipt scanning to the existing Statistics bundle.
Free retains basic budgeting, household collaboration, Goals and its configured receipt allowance.

## Configuration

Set the same dated grant on the API and Worker, using an actual household UUID:

```text
Entitlements__PremiumHouseholds__<household-uuid>=2027-02-01T00:00:00Z
```

This is an operator-only beta grant, not proof of payment. Recreate containers when changing
configuration. Expiry itself is evaluated from the clock, so it needs no restart.
Do not put grants or private configuration in the frontend.

Remove a household from `Statistics__PremiumHouseholds` when migrating it to a dated grant;
otherwise that legacy no-expiry grant continues to win. Legacy Statistics grants now include
unlimited scans. Existing dated `Receipts__PaidHouseholds__<uuid>` grants remain receipt-only.
`Receipts__PaidMonthlyLimit` is accepted for configuration compatibility but ignored.

Integration and production must have separate grants and databases.
No billing provider credentials are needed in this PR. No database migration is required.

## API behavior

Statistics overview returns the existing `premium` flag plus `capabilities` and `premiumUntil`.
Null expiry on legacy beta access means no configured expiry, not a lifetime purchase.
Receipt capabilities returns `monthlyLimit: null` for unlimited access, plus actual monthly usage.
Clients must test for null; zero remains a valid exhausted Free allowance.
The shared resolver never changes membership, account visibility or transaction permissions.

Expired Premium does not erase financial data, goal automation or saved comparison settings.
Protected requests are denied, review notifications stop, and the same month's Free scan limit
applies immediately. An admitted scan may finish and an idempotent retry remains safe.
Upload size and daily per-member rate limits remain operational safeguards.

## Verification

- Transaction regression suite: Free defaults, household isolation, exclusive expiry,
  legacy compatibility, receipt-only scope and unlimited representation.
- PostgreSQL suite: Free quota race/idempotency, unlimited grants, expiry/reset,
  uploader privacy, paid report privacy, departed-member denial and expiry.
- Existing Worker dependency-graph check ensures API/Worker registrations resolve.
- Generated OpenAPI client, frontend build/lint and browser flows run in Verify.

Future billing work must replace operator grants with verified persistent subscription state.
Do not treat these configuration grants as paid customer records.
