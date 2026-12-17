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

## Persistent subscription foundation (PR2)

Apply the `HouseholdSubscriptionLifecycle` migration before deploying this version. API and Worker
read the same database projection through asynchronous entitlement resolution. Set
`Billing__Environment=sandbox` on integration and `Billing__Environment=production` on production.
The default is sandbox; mismatched environments never share subscription access. Keep API and
Worker configuration identical. Continue to separate their integration and production databases.

`household_subscriptions` stores provider identity, original payer, lifecycle and cancellation
intent. `household_billing_managers` stores owner nomination and member acceptance. No payment
state mutation API is exposed. The current-record and provider-ID indexes prevent duplicate records.

Authenticated APIs:

- `GET /api/v1/households/{householdId}/billing`: sanitized subscription/authority summary.
- `PUT .../billing/manager-nomination`: owner nominates an active member with expected version.
- `PUT .../billing/manager`: nominated member accepts with expected version.
- `POST .../billing/cancellation-requests`: owner/original payer records intent for the displayed `subscriptionId`; stale targets conflict.
- `GET /api/v1/billing/purchases?skip=0`: self-only purchase administration, including after departure.
- `POST /api/v1/billing/purchases/{id}/cancellation-requests`: original payer records intent for their purchase.

Household billing hides the payer identity from non-payers. Former-payer purchase views include a
stored household label and access boundary so the payer can distinguish and act on their own
historical purchases without receiving any former household financial data. Cancellation
capabilities become false once intent has been recorded.

Invitation departure previews expose when accepting will request subscription cancellation and how
long paid access remains. The acceptance request carries a separate acknowledgement for this billing
side effect; a changed or unacknowledged plan is rejected under the household lock.

All mutation endpoints retain normal cookie/CSRF protection. A new nomination is not payment
consent, and changing managers never transfers payment instruments or invoices. No external billing
configuration is required yet. Pending cancellation is distinct from confirmed cancellation.
See [ADR-068](decisions/ADR-068-subscription-lifecycle-and-billing-authority.md).

## Stripe delivery (PR3)

Stripe test billing extends this foundation. Apply `20261217065311_StripeBillingDelivery` first.
The adapter is off by default; see [Stripe configuration and acceptance](stripe-billing.md) and
[ADR-069](decisions/ADR-069-stripe-billing-delivery.md). Live charging remains disabled.
