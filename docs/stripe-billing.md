# Stripe billing (PR3)

## What is available

Backend-only test-mode Checkout Sessions, durable signed webhook delivery, paid subscription
projection, renewal grace/recovery, cancellation reconciliation, refunds/disputes and self-only
Billing Portal access. The customer upgrade/settings UI comes later. The launch offer remains
USD 9.90 per household/month, including unlimited monthly receipt scans.

Apply `20261217065311_StripeBillingDelivery` before deploying API and Worker. Migrations remain
an explicit deployment step. With `Billing__Stripe__Enabled` absent/false, no provider calls are
made and the Worker does not poll billing tables. Existing operator grants remain independent;
remove them from a test household when validating actual payment-driven entitlement changes.

## Configure a Stripe sandbox

1. In a separate Stripe sandbox/test environment, create the Averio Premium Product and an active
   recurring **USD 9.90 monthly**, quantity-based Price with **inclusive** tax behavior, no trial,
   custom amount or quantity transformation. Configure Stripe Tax business location/product tax
   classification and test registrations as required by the sandbox. Price validation is server-side.
2. Create a test Billing Portal configuration: enable invoices/payment method management as needed,
   disable subscription updates/price changes, and set subscription cancellation to period end.
   Copy its `bpc_...` configuration ID. Never reuse another payer's customer ID.
3. Set these server settings identically on integration API and Worker, using actual secret values:

   ```text
   Billing__Environment=sandbox
   Billing__Stripe__Enabled=true
   Billing__Stripe__ApiKey=<Stripe sk_test_... or adequately scoped rk_test_... secret>
   Billing__Stripe__WebhookSecret=<endpoint whsec_... signing secret>
   Billing__Stripe__MonthlyPriceId=<price_...>
   Billing__Stripe__PortalConfigurationId=<bpc_...>
   Email__FrontendBaseUrl=<integration frontend HTTPS origin>
   ```

   The frontend receives none of these secrets. Use your existing environment/container secret
   mechanism and recreate containers after changing settings. Production keeps Enabled=false;
   startup rejects enabling this adapter with production environment or live API keys.
4. Register `POST https://<integration-api-host>/api/v1/billing/stripe/events` with API version
   **2025-02-24.acacia** and the events below. Configure local Stripe CLI forwarding with the same
   snapshot API version; the CLI listener uses its own signing secret, not the Dashboard secret.
   Inspect the emitted event's `api_version` if deliveries return 400.

   - `checkout.session.completed`, `checkout.session.expired`
   - `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`
   - `invoice.paid`, `invoice.payment_failed`
   - `customer.subscription.updated`, `customer.subscription.deleted`
   - `charge.refunded`, `charge.dispute.created`

5. Keep the Worker running. API webhook success means the verified ID was durably stored;
   entitlement changes follow asynchronous processing. Check sanitized `Stripe ... deferred`
   logs and due records if processing stalls. Do not log request/response payloads or hosted URLs.

## API contract

All browser mutations require normal signed-in cookie/CSRF handling.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/v1/households/{householdId}/billing/checkouts` | Accepted active manager reserves/recovers one checkout; returns ID, status and optional hosted URL. No client-supplied price, payer, amount or redirect. |
| `GET /api/v1/billing/checkouts/{id}` | Original payer reads its state/optional URL; no creation or remote mutation. |
| `POST /api/v1/billing/checkouts/{id}/cancellation-requests` | Original payer records durable cancellation intent, including races with completed payment. |
| `POST /api/v1/billing/purchases/{id}/portal-sessions` | Original payer receives a short-lived hosted portal URL, including after departure. |
| `POST /api/v1/billing/stripe/events` | Anonymous raw signed provider endpoint; only this POST bypasses cookie CSRF. |

Use existing manager nomination/acceptance APIs first. `Pending` may mean a lost/ambiguous provider
response, not payment failure. `Open` includes a hosted URL only while consent remains valid.
`Completed` never substitutes for the household billing summary's verified paid status.
`CancellationRequested` confirms that the completed checkout forwarded durable cancellation intent, not that Stripe has confirmed it.
`Expired` releases the checkout reservation. `NeedsReview` blocks replacement until recovery.
Treat returned hosted URLs as bearer-sensitive and do not save or share them.

## Recovery and acceptance checks

Use a synthetic household without beta grants. Verify successful checkout, abandonment/expiry,
failed initial payment (no access/grace), duplicate and reordered webhook deliveries, a failed
renewal with a fixed grace boundary, successful recovery, and cancellation retaining the paid period.
Test full versus partial refunds, dispute revocation, provider cancellation outage/retry, manager
replacement, payer departure and former-payer portal isolation. Check API/Worker restarts recover
pending delivery and duplicate POSTs cannot create a second purchase.

Unit/persistence regressions use an HTTP fake with no external charges. They do not prove the
Stripe account's Tax/portal configuration or actual hosted payment flow; run that sandbox acceptance
before enabling any customer-facing upgrade UI.

Periodic reconciliation checks current subscription state and its latest invoice/charge. If an API
outage outlasts Stripe's webhook retries, replay undelivered refund/dispute events too, particularly
for older invoices: a subscription-only lookup cannot reconstruct all historical charge events.

For `NeedsReview`, investigate the checkout UUID in Stripe Session `client_reference_id` and
`averio_checkout_id` metadata. A verified matching session event can bind/recover it even after
23 hours. If no session can be found, investigate Stripe request logs and expired sessions before
any operator repair; never release an ambiguous reservation solely because a request timed out.
Retries use fixed request parameters, so avoid changing frontend origin/Stripe account settings
while resolving an ambiguous attempt. Database reset does not cancel external sandbox subscriptions;
cancel them in Stripe before resetting integration.

Stripe's tax-inclusive Price and Tax calculation do not make Averio a merchant-of-record service.
Seller tax registrations, invoicing, refunds and launch readiness must be addressed before a future
live-billing change. Live charging is deliberately unavailable in PR3.
