# ADR-072: Upgrade sandbox billing to Stripe Endive

Date: 2026-12-18
Status: Accepted
Supersedes: ADR-069's API pin and Checkout creation contract only

## Context

The sandbox defaults to `2026-12-16.endive`. Downgrading its account default to the adapter's original Acacia version would retain an old integration contract before launch. The stable Endive release requires changes to subscription periods, invoice parents/line pricing and payment relationships; changing the header alone is insufficient.

## Decision

- Pin API requests to `2026-12-16.endive`, not a floating latest/preview version. Keep the existing HTTP adapter; no SDK version is involved.
- Read subscription periods from subscription items and invoice subscription/price relationships from their new parent/pricing structures.
- Verify a paid fixed-price invoice using the paid Invoice Payment allocation, succeeded PaymentIntent and captured Charge, checking customer, USD currency and 990-cent amount. Reject out-of-band payment records and incomplete or unrelated payment chains.
- Resolve refund/dispute Charge → PaymentIntent → paid Invoice Payments → Invoice → Subscription. Paginate every page, including unrelated invoices. Persist each verified revocation before attempting provider cancellation; an outage cannot preserve access.
- Accept signed current-version and legacy Acacia deliveries for recovery. Retrieved historic Events are immutable snapshots and may retain their original version. Use only their stable type/object IDs; refetch financial resources under the pinned API version. Reject unsupported delivery versions.
- Let Checkout use Dashboard-managed dynamic payment methods. Async completion never grants paid access; subsequent succeeded/failed events reconcile the known subscription even when the checkout is closed.
- Add one stable `integration_identifier` for the new Checkout contract. Persist `contract_version`: database default 1 identifies pre-upgrade attempts; new domain creations explicitly use 2. Known legacy Session IDs remain verifiable. Unknown old creation outcomes require review, preventing changed-parameter retries under an existing idempotency key.
- Keep billing off by default and sandbox-only. Sandbox display names do not affect configuration. No account-default, Tax, payment-method or live-account mutation is performed by deployment.

## Deployment and validation

Apply `20261218135910_StripeEndiveCheckoutContract` and predecessors before updated API/Worker startup. The migration adds one default-1 integer without deleting rows. Existing required cancellation rules remain intact. Downgrading code after creating contract-2 attempts requires resolving those attempts first; old code does not understand their request contract.

Persistence fixtures cover modern responses without legacy invoice/charge fields, partial allocations/captures, mismatched customers, out-of-band payment records, legacy unknown/known checkout recovery, immutable old Event versions, refund/dispute pagination and cancellation outages. Unit checks cover the API pin, delivery allowlist and new contract version. Real sandbox acceptance and restricted-key permissions must still be verified with the configured account.

## References

- [Stripe changelog](https://docs.stripe.com/changelog)
- [Invoice parent changes](https://docs.stripe.com/changelog/basil/2025-03-31/adds-new-parent-field-to-invoicing-objects)
- [Subscription item periods](https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end)
- [Invoice Payments](https://docs.stripe.com/api/invoice-payment/list)
- [Immutable Event versions](https://docs.stripe.com/webhooks)
- [Checkout integration identifier](https://docs.stripe.com/changelog/dahlia/2026-03-25/adds-integration-identifier-parameter-to-checkout-sessions)
