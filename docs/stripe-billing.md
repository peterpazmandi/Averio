# Stripe billing (PR3 foundation and PR4 Endive upgrade)

## What is available

Backend-only test-mode Checkout Sessions, durable signed webhook delivery, paid subscription
projection, renewal grace/recovery, cancellation reconciliation, refunds/disputes and self-only
Billing Portal access. PR4 adds the customer Premium and My purchases screens; see the
[local and integration click-by-click testing guide](premium-billing-testing.md). The launch offer remains
USD 9.90 per household/month, including unlimited monthly receipt scans.

Apply `20261218135910_StripeEndiveCheckoutContract` and its predecessors before deploying API and Worker. Migrations remain
an explicit deployment step. With `Billing__Stripe__Enabled` absent/false, no provider calls are
made and the Worker does not poll billing tables. Existing operator grants remain independent;
remove them from a test household when validating actual payment-driven entitlement changes.

## Configure a Stripe sandbox - click-by-click guide

This walkthrough prepares **Averio integration**, using a sandbox named **Averio Integration**. A Stripe sandbox simulates payments; Averio's integration deployment is the separate copy of the app that will talk to it. **If you already named your sandbox Averio, keep it.** These names are descriptive labels; the selected sandbox's keys, Price and webhook configuration determine which environment Averio uses. Renaming or recreating it is unnecessary.

You can prepare the Stripe Dashboard before deployment. Complete the server steps only after a release containing the PR4 Endive upgrade and migration `20261218135910_StripeEndiveCheckoutContract` has been deployed to integration. Keep production billing disabled.

Stripe sometimes moves navigation items or uses slightly different labels. The paths below follow its current documentation, checked on **18 December 2026**. If a link opens your live account or a different sandbox, use the account picker to return to **your integration sandbox** before continuing.

The upgraded adapter pins every API request to **2026-12-16.endive**, the current stable release checked on that date. Keep the same sandbox default and choose that explicit version for new webhook destinations. Do not select the similarly dated **preview** version. Deploy PR4 with migration `20261218135910_StripeEndiveCheckoutContract` and its predecessors before sending Endive events; PR3 alone used the older Acacia contract. See [the upgrade decision](decisions/ADR-072-stripe-endive-upgrade.md).

### Before starting: what you will collect

Keep these four values in your password manager or another private secret store as you work:

| Value | What it means | Where you obtain it |
| --- | --- | --- |
| `price_...` | The exact USD 9.90 monthly Price | Product catalog, step 3 |
| `bpc_...` | Rules for the hosted customer billing portal | Portal settings and Workbench Shell, steps 4-5 |
| `sk_test_...` | Server secret used to call Stripe | Sandbox API keys, step 6 |
| `whsec_...` | Secret used to verify this webhook destination | Webhook destination details, steps 7-8 |

`prod_...` is a Product ID; Averio needs the associated **Price ID** instead. `pk_test_...` is a publishable key; it does not replace the server secret. `we_...` identifies a webhook endpoint; it does not replace its signing secret. All four values must come from the **same sandbox**.

### Step 1 - Create and open "Averio Integration"

**Purpose:** isolate Averio's test payments, settings and keys from live billing.

1. Sign in at [Stripe Dashboard](https://dashboard.stripe.com/).
2. Click the **account/business name picker**, usually at the top left.
3. Choose **Switch to sandbox** or **Sandboxes**.
4. Click **Create sandbox**.
5. Enter **Averio Integration** in **Name**.
6. For a fresh setup, turn off **Copy live account to sandbox**. You will configure the required settings below.
7. Open **Show options**, if available, and choose **2026-12-16.endive**. If an existing sandbox already shows this default under **Settings → Developers → Preferences → Default API version**, leave it as it is. Do not downgrade it to Acacia. This sandbox setting does not upgrade your live account.
8. Click **Create sandbox**, then **Open** if necessary.

**Check:** the Dashboard banner identifies the sandbox, and the picker shows **Averio Integration**. If sandbox creation is unavailable, check your Stripe role rather than switching to live billing.

### Step 2 - Set up Stripe Tax inside that sandbox

**Purpose:** Averio enables automatic tax on Checkout. Configure its sandbox tax settings so checkout can calculate tax correctly.

1. Stay in **Averio Integration** and click **Settings** (gear icon).
2. Find **Tax**, or open [Tax settings](https://dashboard.stripe.com/settings/tax) and recheck the selected sandbox.
3. If prompted, click the setup/activation action for **Stripe Tax**.
4. Confirm the **head office/business address** used for this sandbox.
5. Select the preset product tax category that matches the service you sell. You can also set a more specific category on the Averio Product in step 3; search for **software** or **SaaS** to inspect the available categories.
6. Set the default price tax behavior to **Inclusive / include tax in the price** if offered. The Price in step 3 must also explicitly be inclusive.
7. Open **Tax  Registrations** (sometimes shown under **Locations**).
8. Choose **Add registration**, select the country/jurisdiction you will use for a test customer address, and complete the sandbox registration flow.

**Check:** the sandbox has tax settings and a test registration. Later, use a checkout billing address in that registered location to test a tax calculation. A sandbox registration does not register your business with a tax authority or configure live tax collection.

### Step 3 - Create the Product and its monthly Price

**Purpose:** define exactly what Averio sells. The backend validates the Price rather than accepting an amount from the browser.

1. Open **More  Product catalog**; some layouts show **Product catalog** directly.
2. Click **+ Add product**.
3. Enter **Averio Premium** as the name.
4. Optionally enter: **Premium for one household, including unlimited monthly receipt scanning**.
5. In pricing, select **Flat-rate pricing**, then **Recurring**. Open **Advanced pricing options** if needed.
6. Set **Currency** to **USD** and **Amount** to **9.90**. Enter dollars, not `990`; the API represents this as 990 cents.
7. Set the billing interval to **Monthly**, every **1 month**.
8. Set **Include tax in price / Tax behavior** to **Yes / Inclusive**.
9. Keep usage-based pricing, tiers, packages, custom amounts and free trials off.
10. Save the Product and Price. Open the saved pricing row and copy its `price_...` ID. If the ID is hidden, use the row's details/overflow controls. Copy the Price's ID, not the Product's `prod_...` ID.

**Check:** the Price shows **USD 9.90 per month**, inclusive tax, and is active. Save its ID as `Billing__Stripe__MonthlyPriceId`. A Price created with the wrong amount/currency/tax behavior should be replaced with a correct Price; keep the new ID.

### Step 4 - Configure the customer portal

**Purpose:** let the original payer view invoices, change their payment method and cancel, while keeping Averio's one fixed plan.

1. Click **Settings  Billing  Customer portal**. Alternatively, open [Customer portal settings](https://dashboard.stripe.com/settings/billing/portal) and recheck the sandbox.
2. Complete any initial portal setup and use these settings:

   | Portal option | Setting for Averio |
   | --- | --- |
   | Invoice history | On |
   | Payment methods | On |
   | Cancel subscription | On, **at the end of the billing period** |
   | Switch plan / subscription updates | Off |
   | Update quantities | Off |
   | Promotion codes / retention coupons | Off |
   | Pause subscriptions, if offered | Off |

3. Set the business name to **Averio** if prompted.
4. For the default return link, use your integration frontend origin, copied from the integration app's browser address bar. Do not enter the API hostname here.
5. Click **Save** (or the initial **Activate** action if that is how this sandbox presents setup).

**Check:** the saved configuration allows cancellation at period end and disables subscription updates. Averio verifies those two rules before returning a portal session.

### Step 5 - Find the `bpc_...` portal configuration ID

**Purpose:** tell Averio which saved portal rules to use. This ID can be difficult to find in the normal settings page.

If the portal settings expose a **Configuration ID** or **Copy ID**, copy that `bpc_...` value. Otherwise:

1. Stay in **Averio Integration**.
2. Open **Developers  Workbench**.
3. Select **Shell**. This runs inside the Dashboard; nothing needs to be installed on Windows.
4. Paste this read-only command into that Shell and press **Enter**:

   ```text
   stripe billing_portal configurations list --limit=10
   ```

5. In the response's `data` array, find the active default configuration (`active: true`, `is_default: true`) saved through the Dashboard.
6. Confirm its `features.subscription_update.enabled` is `false`, and its `features.subscription_cancel` has `enabled: true` and `mode: "at_period_end"`.
7. Copy that object's `id`, starting with `bpc_`.

If `data` is empty, return to step 4, save/activate the portal and retry. If several configurations exist, choose the one whose settings you checked; do not copy the ID from an unrelated configuration.

**Check:** save the chosen ID as `Billing__Stripe__PortalConfigurationId`. A `bps_...` value is a temporary portal **session**, not this configuration.

### Step 6 - Copy the sandbox server API key

**Purpose:** authenticate API and Worker calls to Stripe.

1. Open **Developers  API keys**, or use [API keys](https://dashboard.stripe.com/apikeys).
2. Recheck that **Averio Integration** is selected.
3. Under the secret/server keys, use **Reveal test key** or the relevant reveal/copy action for a test secret key. Stripe may require authentication. If there is no server secret yet, use **Create secret key** in this sandbox and follow its permission selection; the recurring billing template/custom permissions must cover this adapter's operations.
4. Copy the complete `sk_test_...` value into your private secret store.

**Check:** save it as `Billing__Stripe__ApiKey`. Do not copy the `pk_test_...` publishable key. This backend integration does not need a publishable key in React.

Prefer an adequately scoped **restricted test key** (`rk_test_...`); a sandbox secret key (`sk_test_...`) also works. Restricted permissions must allow reading Prices, Events, Subscriptions, Invoices, **Invoice Payments**, **PaymentIntents**, Charges, Disputes and portal configurations; creating/reading/expiring Checkout Sessions, updating/canceling subscriptions and creating portal sessions. The Endive upgrade adds Invoice Payments and PaymentIntents reads. Stripe's permission groups can cover several of these operations together; test both API and Worker with the chosen scope. A denied read must leave payment unverified. Never put the key in Git, a frontend variable, or a screenshot shared for troubleshooting.

### Step 7 - Create the webhook destination

**Purpose:** let Stripe notify the integration API after payments, renewals, cancellations, refunds and disputes.

1. Open **Developers  Workbench  Webhooks**.
2. Click **Create new destination** or **Add destination**.
3. Choose **Events on your account**. Averio does not use connected-account/Connect events.
4. Select **Snapshot events** if Stripe offers a snapshot/thin-event choice.
5. Select event API version **2026-12-16.endive** explicitly. If a newer version is offered later, keep this tested pin until the adapter has been reviewed and tested for that release. If the selector cannot offer it, use the fallback below.
6. In the event picker, search for and select each of these **10 events**, then click **Continue**:

   ```text
   checkout.session.completed
   checkout.session.expired
   checkout.session.async_payment_succeeded
   checkout.session.async_payment_failed
   invoice.paid
   invoice.payment_failed
   customer.subscription.updated
   customer.subscription.deleted
   charge.refunded
   charge.dispute.created
   ```

7. Choose **Webhook** as the destination type.
8. Enter this endpoint for Averio integration:

   ```text
   https://integration-api.averioapp.com/api/v1/billing/stripe/events
   ```

9. Use **Averio integration billing** as the description/name if offered, then click **Create destination**.

**Check:** the destination points to the integration **API**, includes all 10 events, and uses `2026-12-16.endive`. The frontend URL and production API URL do not belong here.

#### Fallback: the Dashboard cannot select the required API version

Use this only instead of creating the destination through the wizard above. It creates one sandbox webhook endpoint with an explicit version.

1. In the same sandbox, open **Developers  Workbench  Shell**.
2. Paste the following **single command** and press **Enter**. This is a Dashboard Shell command, not a PowerShell command:

   ```text
   stripe webhook_endpoints create --url="https://integration-api.averioapp.com/api/v1/billing/stripe/events" -d "api_version=2026-12-16.endive" -d "enabled_events[0]=checkout.session.completed" -d "enabled_events[1]=checkout.session.expired" -d "enabled_events[2]=checkout.session.async_payment_succeeded" -d "enabled_events[3]=checkout.session.async_payment_failed" -d "enabled_events[4]=invoice.paid" -d "enabled_events[5]=invoice.payment_failed" -d "enabled_events[6]=customer.subscription.updated" -d "enabled_events[7]=customer.subscription.deleted" -d "enabled_events[8]=charge.refunded" -d "enabled_events[9]=charge.dispute.created"
   ```

3. Confirm the response has the intended URL, `livemode: false` and `api_version: "2026-12-16.endive"`.
4. Privately retain the returned `secret` (`whsec_...`) for step 8. Return to **Workbench  Webhooks** to find the new endpoint.

Do not change the live account's default API version to solve a sandbox webhook problem. If Stripe rejects the pinned version, retain the error and resolve compatibility before enabling Averio billing. If an incorrect destination was already created, disable that extra sandbox destination after confirming the correct one exists.

### Step 8 - Copy this destination's signing secret

**Purpose:** authenticate incoming webhook messages. The API key and signing secret serve different directions of communication.

1. Open **Workbench  Webhooks**.
2. Click the **Averio integration billing** destination (or the endpoint created in the fallback).
3. Find **Signing secret**, then click **Reveal** and copy the complete `whsec_...` value.
4. Save it as `Billing__Stripe__WebhookSecret` in your private secret store.

**Check:** this secret belongs to the exact integration destination created in step 7. A local `stripe listen` listener has its own signing secret; do not use that listener's secret for the deployed integration endpoint.

### Step 9 - Put the settings into both integration containers

**Purpose:** connect your deployed API and Worker to the same sandbox. This step happens on EC2, not in Stripe.

The repository's deployment script retains the existing host Compose/environment configuration. **Creating new GitHub Environment secrets alone does not inject arbitrary Stripe settings into the containers.** The current workflow does not automatically map newly named Stripe secrets. Do not put these in Cloudflare frontend variables either.

Your final runtime settings must be:

| Container setting | Value to enter |
| --- | --- |
| `Billing__Environment` | `sandbox` |
| `Billing__Stripe__Enabled` | `true` |
| `Billing__Stripe__ApiKey` | The `sk_test_...` from step 6 |
| `Billing__Stripe__WebhookSecret` | The `whsec_...` from step 8 |
| `Billing__Stripe__MonthlyPriceId` | The `price_...` from step 3 |
| `Billing__Stripe__PortalConfigurationId` | The `bpc_...` from step 5 |
| `Email__FrontendBaseUrl` | Your integration frontend origin, such as `https://<integration-frontend-host>` |

For the existing `/etc/averio` integration setup:

1. Connect to the integration EC2 instance using your normal SSH session.
2. Open the runtime environment file with `sudo nano /etc/averio/.env.integration`.
3. Add/update the seven settings above as `NAME=value` lines. Use actual complete values without `<...>` placeholders. Keep unrelated settings intact. If `Email__FrontendBaseUrl` is already correct, retain it.
4. Save in nano with **Ctrl+O**, **Enter**, then exit with **Ctrl+X**.
5. Check `/etc/averio/compose.integration.yml` locally on the server. Both **webapi** and **worker** must receive these settings, through a service-level `env_file` or explicit `environment` mappings.

**Important distinction:** Docker Compose's command-line `--env-file` supplies interpolation values; it does not automatically pass every line into a container. If the services already use that file as their `env_file`, the new settings are included. Otherwise, add mappings for the settings inside **each existing service's environment block**, using this pattern for each name: `Billing__Stripe__ApiKey: ${Billing__Stripe__ApiKey}`. If the existing environment block uses list syntax (`- NAME=value`), use `- Billing__Stripe__ApiKey=${Billing__Stripe__ApiKey}` instead. Apply the same pattern to all seven names above. Keep the existing service definitions; do not replace the Compose file with a partial example.

**Check:** the API and Worker receive the same sandbox settings. Do not paste the expanded output of `docker compose config` or a container environment dump into chat; these can expose secrets. Use `config --quiet` for syntax validation in step 10.

### Step 10 - Recreate the integration services and verify delivery

**Purpose:** load changed environment values. A plain container restart does not replace its configured environment.

After the PR3 migration/release is deployed, and if your deployment uses the repository's existing `current.yml` image overlay, run on integration EC2:

```bash
sudo docker compose --project-name averio-integration --env-file /etc/averio/.env.integration -f /etc/averio/compose.integration.yml -f /etc/averio/deploy-integration/current.yml config --quiet
sudo docker compose --project-name averio-integration --env-file /etc/averio/.env.integration -f /etc/averio/compose.integration.yml -f /etc/averio/deploy-integration/current.yml up -d --force-recreate --no-deps webapi worker
sudo docker compose --project-name averio-integration --env-file /etc/averio/.env.integration -f /etc/averio/compose.integration.yml -f /etc/averio/deploy-integration/current.yml ps
```

Keep the `current.yml` overlay so this configuration change retains the release's pinned images. If that overlay does not exist on your installation, use its actual deployment Compose command instead; do not create an empty overlay or guess image tags. These commands do not apply migrations.

Then:

1. In Stripe, open **Workbench  Webhooks  your destination  Event deliveries**.
2. Once a test checkout has generated events, click a delivery and inspect **Delivery attempts**, its response status, and the event's `api_version`.
3. `200` means Averio durably accepted the signed event; the Worker processes it asynchronously. Wait for its next pass before checking the household billing summary.
4. A Stripe-generated sample/test event can help test connectivity, but it does not represent a known Averio checkout and must not grant Premium.

PR3 contains the backend; PR4 adds **Premium → Start monthly subscription** after manager nomination and acceptance. A real integration acceptance test must start through this Averio flow (or its checkout API), using an accepted billing manager. Creating a Product, Payment Link, or subscription manually in Stripe does not create Averio's checkout binding.

When that Averio-created hosted checkout opens, use Stripe test card **4242 4242 4242 4242**, any future expiry and a three-digit CVC. Use a test billing address in the registration location from step 2. Confirm USD 9.90/month before submitting. Verify payment/subscription details in Stripe and verified Premium status in Averio; the success redirect alone is not proof of activation.

### Troubleshooting the first setup

| What you see | What to check next |
| --- | --- |
| No API calls/events after creating a Product | Product setup alone does not run checkout. An Averio checkout API request must initiate the purchase. |
| Webhook `404` | Correct integration API hostname/path, and a deployed release containing PR3. A destination can be prepared before the API endpoint exists. |
| Webhook `400` | Endpoint's `whsec_...`, enabled billing, snapshot event format, and exact event `api_version`. Do not substitute `sk_test_...` for the signing secret. |
| Stripe authentication/permission errors | Same-sandbox server key; restricted keys need sufficient permissions for the full adapter. |
| Tax/business-location error | Complete sandbox Tax setup and use a test registration/address combination. |
| Checkout stays `Pending` | Check sanitized API/Worker logs for `Stripe ... deferred`; verify the Price matches the fixed offer. Avoid repeatedly creating different sessions. |
| Portal creation fails | Correct active `bpc_...`; subscription updates off; cancellation enabled at period end. |
| Stripe delivery is `200`, but Averio is still Free | Worker is running with matching environment/keys; event relates to a known Averio checkout; actual invoice/payment verification has completed. |
| Household is Premium before payment | Remove independent beta grants from the synthetic test household before testing payment-driven access. |

### Official references for the Dashboard steps

- [Create and open sandboxes](https://docs.stripe.com/sandboxes/dashboard/manage)
- [Configure Stripe Tax](https://docs.stripe.com/tax/set-up) and [test Tax registrations](https://docs.stripe.com/tax/testing)
- [Create Products and Prices](https://docs.stripe.com/products-prices/manage-prices)
- [Configure the customer portal](https://docs.stripe.com/customer-management/configure-portal) and [list its configurations](https://docs.stripe.com/api/customer_portal/configurations/list)
- [API keys and key types](https://docs.stripe.com/keys)
- [Create destinations and inspect deliveries](https://docs.stripe.com/workbench/event-destinations)
- [Workbench Shell and API Explorer](https://docs.stripe.com/workbench/shell), [create a versioned webhook endpoint](https://docs.stripe.com/api/webhook_endpoints/create), and [test cards](https://docs.stripe.com/testing)

## Endive upgrade checks

After deploying the updated API and Worker with migration `20261218135910_StripeEndiveCheckoutContract`:

1. In your sandbox click **Settings → Developers → Preferences**. Check **Default API version: 2026-12-16.endive**. If it already matches, click nothing. This is the screen in the setup screenshot; its **Default SDK language: .NET** controls examples, not Averio's HTTP adapter.
2. Click **Developers → Workbench → Webhooks**, open **Averio integration billing**, then its destination settings/edit action. Check the URL, ten events and **2026-12-16.endive** snapshot version. If you replace an older destination, update `Billing__Stripe__WebhookSecret` in both API and Worker and restart/redeploy them together before testing. Avoid two destinations with different secrets delivering to the same URL.
3. Click **Settings → Payment methods** and inspect the sandbox methods. Checkout now uses Stripe's dynamic Dashboard configuration instead of a hardcoded card list. Keep the card method available for the test guide. Before enabling delayed methods, exercise their asynchronous success/failure paths in the sandbox; completion alone never grants paid access.
4. Start a **new** purchase from Averio using the test card in the testing guide. In **Workbench → Logs**, open a request for `/v1/invoices`, `/v1/invoice_payments` or `/v1/payment_intents` and check its API version is **2026-12-16.endive**. Do not copy secret headers or payment/customer details into issue reports.
5. Open **Workbench → Webhooks → your destination → Event deliveries**, select the payment event and confirm a successful delivery. Then wait for Worker verification and check Premium becomes active in Averio. A `2xx` delivery means the event was durably accepted, not that payment verification has finished.
6. Follow the [local/integration acceptance scenarios](premium-billing-testing.md), including renewal, partial/full refunds, disputes and required cancellations. A fully paid invoice is verified through its paid Invoice Payment, succeeded PaymentIntent and captured Charge, with matching customer, currency and fixed amount. An out-of-band payment record, partial allocation or unrelated customer cannot grant access.

Existing Checkout rows retain request contract **1**; newly created rows use **2** (dynamic payment methods and a stable integration identifier). A known old Session ID can still be fetched and verified through Endive. An unknown old creation outcome becomes **NeedsReview** instead of being retried with changed parameters under the same idempotency key. Keep its reservation until investigation or a verified matching event resolves it. Do not delete the row to force a new checkout.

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

Periodic reconciliation checks current subscription state and its latest invoice/payment/charge chain. If an API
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

> Production-mode support and the independent purchase-admission switch are described in [Stripe production deployment](stripe-production-deployment.md). This guide remains sandbox-specific. Do not use its keys or resources in production. Apply StripeProductionCheckoutContract before deploying the new billing binaries.
