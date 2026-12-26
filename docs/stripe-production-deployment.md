# Stripe production deployment — operator runbook

Status: implementation candidate; do not activate until the release checks and business gates below pass. Nothing in this runbook authorizes an actual payment, account change or deployment. The tested contract is 2026-12-16.endive; do not select "latest".

## 1. Decide who sells the subscription

Averio uses standard Stripe Billing, hosted Checkout, Customer Portal and Stripe Tax. Averio's selling business is the merchant of record, not Stripe Tax. The fixed offer is USD 9.90 per household per month, tax included, quantity one, no trial, no promotion or annual plan. Existing household, original-payer, cancellation and entitlement rules remain.

Stripe Managed Payments is a separate merchant-of-record offering for eligible digital goods and software subscriptions. It handles supported indirect tax collection, filing/remittance, transaction-related support and disputes. Standard Stripe leaves those responsibilities with the selling business, although Tax and other services can assist. Managed Payments works with Checkout and Billing in supported circumstances but changes the seller, customer communications, management experience, tax and payment contract; the Averio verification flow and original-payer portal require a separate design and acceptance exercise. Do not silently enable it.

As of 2026-12-23, Stripe's Hungarian public pricing advertises Managed Payments at 3.5% of successful gross transactions (about USD 0.35 on USD 9.90), additional to processing; Billing pay-as-you-go is advertised at 0.7% of subscription volume, and FX, international cards and other charges may apply. Standard Stripe Tax has separate pricing. Check actual account eligibility, product/market restrictions, commercial terms and pricing before deciding; no assumption of eligibility for Averio. Sources: [Managed Payments](https://stripe.com/en-hu/managed-payments), [pricing](https://stripe.com/en-hu/managed-payments/pricing), [Hungary pricing](https://stripe.com/en-hu/pricing), [Managed Payments fees](https://support.stripe.com/questions/stripe-managed-payments-pricing-and-payment-methods), [Tax](https://docs.stripe.com/tax).

In the integration sandbox, Managed Payments being enabled prevented normal Tax registration creation, even though Tax settings reported active (tax_registration_stripe_tax_is_inactive). Switching that sandbox to Tax resolved the issue. This is diagnostic history, not an instruction to switch a live account blindly. Inspect the selected account's actual product setup and contact Stripe support if the intended standard Tax controls are unavailable.

### Business gates (owner action, before sales)

- Establish the legal selling entity and bank/payout arrangements; activate Stripe with genuine business and representative details. Confirm Stripe supports your business and intended customer markets. Review verification and payout restrictions.
- Obtain professional advice for digital subscription sales, applicable registrations, VAT/OSS and Hungarian invoicing/reporting obligations where relevant, including NAV requirements and whether Stripe invoices meet them. Determine where you may sell, tax classification, collection, returns, remittance, records and B2B treatment. Do not enter invented registrations or assume Tax performs registration/filing by default.
- Publish accurate terms, privacy notice (including Stripe data handling), recurring USD 9.90 tax-inclusive price, customer support contact, renewal/cancellation/refund information, and any mandatory consumer rights or withdrawal disclosures. Existing voluntary end-of-period cancellation policy must comply with applicable law; do not change it through Dashboard settings without review.
- Confirm invoicing numbering, legal seller information, customer information and delivery, payment receipts, refunds/disputes support process, accounting/payout reconciliation and payment-method costs. Revenue is gross less applicable tax, payment fees and operating costs, including receipt scanning.
- If any business gate is unresolved, keep new purchases disabled. The repository cannot satisfy legal registration or tax obligations.

## 2. Live Stripe setup (owner only)

Dashboard labels vary by role, country and version. The paths below are documented starting points, not a claim that every control is present in your account. Use Dashboard search or the linked Stripe documentation if a label differs; if permission, eligibility or activation blocks a control, stop and resolve it with Stripe, do not substitute a sandbox resource.

### 2.1 Activate and identify the correct account

1. Open https://dashboard.stripe.com/ and use the account/sandbox picker at top left. Select the intended business's **live account**, not Averio Local, Averio Integration, a sandbox called Averio, or test mode.
2. Follow the Dashboard activation/verification prompt (often **Activate payments** or **Activate account**). Under Settings → Business details, enter genuine legal identity, website https://averioapp.com, representative, support email, bank/payout details and statement descriptor as required. Complete identity checks.
3. Check account status and any outstanding requirements; live API key prefixes are sk_live_ or rk_live_, and authenticated live objects have livemode=true. Record the selected account identity privately. Never copy a test key from another environment.
4. See [account activation](https://docs.stripe.com/get-started/account/activate) and [API keys](https://docs.stripe.com/keys). If activation is unavailable, check your Stripe role and outstanding verification.

### 2.2 Create the live product and Price

1. With live mode visibly selected, open **Product catalogue** (search for Products if not in the sidebar), then **Add product**.
2. Name: Averio Premium. Description: household Premium subscription, monthly recurring access.
3. Add a recurring flat-rate Price: USD, 9.90, every 1 month. Choose **tax included / inclusive**, not automatic or exclusive. Select the appropriate genuine product tax code agreed with the adviser. Do not add a trial, promotion, tier, usage metering, alternate currency or quantity changes.
4. Save, open the Price details and copy its price_ ID, not prod_. Verify USD 9.90/month, active and inclusive. If tax behaviour is immutable or wrong, create a correct new Price; do not overwrite or migrate past purchases.
5. The code authenticates the price with the configured server key and verifies its amount, recurrence, currency, active status, tax behaviour and mode. An ID prefix alone proves nothing. See [products and prices](https://docs.stripe.com/products-prices/how-products-and-prices-work).

### 2.3 Configure Tax

1. Open **Tax** in the live Dashboard (use search if missing). Open settings/activation, enter actual head-office address, review default product tax code and price tax treatment.
2. Under **Registrations**, add only jurisdictions in which you genuinely are registered or complete the appropriate registration process. Enter true details and effective dates. Do not reuse sandbox test VAT numbers.
3. Confirm Tax settings status, active registrations and product tax code. A calculation may be zero if no applicable registration; active settings are not proof of legal compliance. If registration creation says tax_registration_stripe_tax_is_inactive, check live vs sandbox, account selection and whether Managed Payments rather than standard Tax is configured; contact support before switching anything.
4. Hosted Checkout requests automatic tax and tax-inclusive pricing. Keep the final charge USD 9.90; taxes reduce net revenue. Confirm geographic coverage, invoice delivery and reporting with your adviser. See [Tax setup](https://docs.stripe.com/tax/set-up), [registrations](https://docs.stripe.com/tax/registering).

### 2.4 Customer Portal

1. Settings → Billing → Customer portal, or search for Customer portal. Configure a live portal configuration and save it.
2. Allow invoice history, payment method management and cancellation at period end. Disable subscription updates (price/plan/quantity), pause, promotion/retention coupons, and other unimplemented flows. Ensure legal and support links are correct; do not enable a public portal login link that bypasses Averio's original-payer flow.
3. Retrieve the configuration ID bpc_ from the portal configuration or via Workbench read-only API tools (billing_portal configurations list/retrieve). There can be several configurations; select the one you just verified. Confirm active=true, features.subscription_update.enabled=false, features.subscription_cancel.enabled=true and mode=at_period_end.
4. If the setting is unavailable, confirm Billing activation/role, then use [portal configuration](https://docs.stripe.com/customer-management/configure-portal). Averio creates short-lived hosted sessions server-side only for the original payer, including former household members; a new manager cannot access that payer's portal. Voluntary resumption is accepted only under existing authority rules.

### 2.5 Payment methods

1. Settings → Payments → Payment methods (search if missing), select live configuration used by Checkout.
2. Start with cards supporting recurring payments and SCA. Review wallets/other methods individually; enable only recurring methods proven in the integration sandbox with the actual invoice → InvoicePayment → PaymentIntent → captured Charge verification. Checkout uses dynamic methods, not a hard-coded list.
3. Disable incompatible credit/balance, split, manual/out-of-band or otherwise unsupported payment flows for this offer. Do not enable Adaptive Pricing or discounts. Checkout explicitly disables adaptive pricing; final verified amount is 990 USD cents.
4. Verify success, delayed success/failure, renewal and recovery in sandbox; do not test with a real card here. See [payment methods](https://docs.stripe.com/payments/payment-methods), [Checkout](https://docs.stripe.com/payments/checkout).

### 2.6 Restricted live API key

1. Open Developers → API keys (or Workbench → API keys, or Dashboard search). Confirm live account. Choose **Create restricted key**, name it Averio production billing. Choose server-side use if prompted.
2. Grant the following operation-level access; Stripe may group permissions or require parent-resource permissions. Use the narrowest applicable read/write groups and test them in sandbox first. Write includes read where the Dashboard exposes combined permissions.

| Resource | Required access and purpose |
| --- | --- |
| Prices | Read fixed offer and historical Price |
| Checkout Sessions | Read/write: create, retrieve, expire |
| Subscriptions | Read/write: retrieve, update cancellation, delete when existing rules require it |
| Events | Read: retrieve canonical Event |
| Invoices | Read: verify recurring invoice and relationship |
| Invoice Payments | Read: list paid invoice allocations and reverse payment lookup |
| PaymentIntents | Read: verify successful payment |
| Charges | Read: capture, refund and dispute state |
| Disputes | Read: risk-event lookup |
| Billing Portal configurations | Read: validate active restrictions |
| Billing Portal sessions | Write/create: original-payer management |

Do not grant refund creation, product/price writes, payout writes, webhook administration or Tax registration writes to the app. If Stripe requires additional grouped access for Checkout-created customers, verify the denial and grant only the needed permission; actual labels and dependencies must be confirmed against the account. No direct Customers API call exists in this integration.

3. Save and securely retain the rk_live_ key in your secret manager. A standard sk_live_ key is supported but broader; prefer restricted. Set IP restrictions only if production's stable egress addresses are known. Never place keys in React, VITE_ settings, Git, screenshots, command history or support chat. See [restricted keys](https://docs.stripe.com/keys).

### 2.7 Live webhook destination

1. In live mode open **Workbench → Webhooks** and choose **Add destination** (older UI: Developers → Webhooks → Add endpoint).
2. Choose **Your account** events, snapshot events if asked; do not choose Connect/connected accounts or thin-only delivery. Choose the exact tested version **2026-12-16.endive**. If the version cannot be selected, stop; do not silently select latest or upgrade the account-wide version.
3. Select exactly these events:

- checkout.session.completed
- checkout.session.expired
- checkout.session.async_payment_succeeded
- checkout.session.async_payment_failed
- invoice.paid
- invoice.payment_failed
- customer.subscription.updated
- customer.subscription.deleted
- charge.refunded
- charge.dispute.created

4. Choose **Webhook endpoint**, enter https://api.averioapp.com/api/v1/billing/stripe/events, name Averio production billing, review and save. This is the API domain, not the frontend, and not integration-api.averioapp.com.
5. Open that destination, reveal its **Signing secret**, copy whsec_ securely. It belongs to this exact destination, not a sandbox or Stripe CLI listener. The endpoint may initially reject deliveries until the server is configured. Do not use a test event as a paid entitlement.
6. Verify endpoint URL, version, mode and selected event list. See [webhooks](https://docs.stripe.com/webhooks), [versioning](https://docs.stripe.com/api/versioning). Existing historical snapshots can be processed using current resource refetching; the new destination must use the tested pin.

### 2.8 Read-only configuration check

In the selected live account use Workbench API Explorer or Shell to retrieve the Price and portal configuration and inspect livemode=true and the fields above. Check the restricted key separately: from a private trusted terminal run the following Python 3 script; it issues only GETs, prints no response or secret, and prompts for the values. Do not execute with shell tracing or record the terminal.

~~~python
import getpass, json, re, urllib.request
key = getpass.getpass("Live restricted API key: ")
price = input("Live Price ID: ").strip()
portal = input("Live portal config ID: ").strip()
assert key.startswith(("rk_live_", "sk_live_"))
assert re.fullmatch(r"price_[A-Za-z0-9_]+", price)
assert re.fullmatch(r"bpc_[A-Za-z0-9_]+", portal)
def get(path):
    req = urllib.request.Request("https://api.stripe.com/v1/" + path,
        headers={"Authorization": "Bearer " + key, "Stripe-Version": "2026-12-16.endive"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)
p = get("prices/" + price)
assert p["id"] == price and p["livemode"] is True and p["active"]
assert p["currency"] == "usd" and p["unit_amount"] == 990
assert p["tax_behavior"] == "inclusive" and p["billing_scheme"] == "per_unit"
assert p["type"] == "recurring" and p["recurring"]["interval"] == "month"
assert p["recurring"]["interval_count"] == 1 and p["recurring"]["usage_type"] == "licensed"
assert not p["recurring"].get("trial_period_days")
c = get("billing_portal/configurations/" + portal)
assert c["id"] == portal and c["livemode"] is True and c["active"]
assert not c["features"]["subscription_update"]["enabled"]
assert c["features"]["subscription_cancel"]["enabled"]
assert c["features"]["subscription_cancel"]["mode"] == "at_period_end"
print("Live Price and portal configuration checks passed (no charge).")
~~~

If a GET fails, inspect the account and API request logs privately. The server authenticates and validates returned objects; choosing the intended legal Stripe account remains an operator responsibility. Do not rotate to another account with existing subscriptions/ambiguous attempts; ordinary key rotation must preserve account and mode.

## 3. Configure the production deployment

### 3.1 Locate actual host settings (do not guess paths)

1. GitHub → peterpazmandi/Averio → Settings → Environments → production → Environment variables. Record COMPOSE_PROJECT, COMPOSE_FILE, ENV_FILE, MIGRATION_ENV_FILE, DEPLOY_INSTANCE_ID, AWS_REGION, API_URL and FRONTEND_URL. Production values must identify the production EC2 host, DB and domains. API_URL=https://api.averioapp.com, FRONTEND_URL=https://averioapp.com.
2. Compare integration environment separately. Never copy its database or Stripe values to production. Local and integration each use their own sandbox and database. Do not relabel billing rows or change mode on a populated database.
3. Existing workflow deploy-environment.yml passes those settings plus AWS_ROLE_ARN, ECR_REGISTRY, CLOUDFLARE_PAGES_PROJECT/BRANCH/ACCOUNT_ID and CLOUDFLARE_API_TOKEN to the relevant stages. SMOKE_EMAIL/SMOKE_PASSWORD are integration-only. Stripe keys are **not** injected by GitHub Actions. Use the actual host runtime file referenced by ENV_FILE; MIGRATION_ENV_FILE is for database migration, not Stripe.
4. Connect to production using your established SSH/SSM access. Inspect the actual Compose mapping privately. Production Compose is host-managed, not versioned in the repository; this runbook cannot certify its exact contents. Back up the env and Compose files with restricted access. Keep runtime env readable only by the operator/root.

### 3.2 Runtime env entries

Edit the exact ENV_FILE privately using sudoedit or a trusted editor. Insert or replace each entry once, preserving other application settings. Values below are placeholders except literal flags/origin:

~~~dotenv
Billing__Environment=production
Billing__Stripe__Enabled=true
Billing__Stripe__NewCheckoutsEnabled=false
Billing__Stripe__ApiKey=rk_live_REPLACE_PRIVATELY
Billing__Stripe__WebhookSecret=whsec_REPLACE_PRIVATELY
Billing__Stripe__MonthlyPriceId=price_REPLACE_WITH_LIVE_PRICE
Billing__Stripe__PortalConfigurationId=bpc_REPLACE_WITH_LIVE_PORTAL
Email__FrontendBaseUrl=https://averioapp.com
~~~

For local/integration retain Billing__Environment=sandbox and their own test/restricted test keys, endpoint signing secrets, IDs and frontend origin; new purchases may explicitly be true in sandboxes (existing enabled sandbox installations default to true). Keep Enabled=false for environments not intended to process billing. Production admission defaults false even if Enabled=true.

### 3.3 Compose injection

A Compose --env-file argument supplies interpolation variables; it does not automatically inject them into containers. If your Compose uses x-averio-environment: &averio-environment, add the following entries inside that existing shared mapping (do not replace unrelated entries):

~~~yaml
  Billing__Environment: "${Billing__Environment:-sandbox}"
  Billing__Stripe__Enabled: "${Billing__Stripe__Enabled:-false}"
  Billing__Stripe__NewCheckoutsEnabled: "${Billing__Stripe__NewCheckoutsEnabled:-false}"
  Billing__Stripe__ApiKey: "${Billing__Stripe__ApiKey:-}"
  Billing__Stripe__WebhookSecret: "${Billing__Stripe__WebhookSecret:-}"
  Billing__Stripe__MonthlyPriceId: "${Billing__Stripe__MonthlyPriceId:-}"
  Billing__Stripe__PortalConfigurationId: "${Billing__Stripe__PortalConfigurationId:-}"
  Email__FrontendBaseUrl: "${Email__FrontendBaseUrl}"
~~~

Ensure both services merge that mapping (showing the relevant portion only):

~~~yaml
services:
  webapi:
    environment:
      <<: *averio-environment
  worker:
    environment:
      <<: *averio-environment
~~~

Preserve service-specific settings. If instead both services already have env_file referring to the runtime file, no duplicate mapping is needed; explicit environment mappings override env_file, so remove stale overrides or update them. If neither mechanism exists, add the same environment keys to both services. Do not put secret values in Compose itself or frontend deployment. If the shared mapping is also used in integration, explicitly set NewCheckoutsEnabled=true there when wanted; the interpolation fallback above is intentionally safe.

## 4. Release and deploy with sales paused

Do not deploy the candidate until CI and sandbox acceptance pass.

1. Merge the reviewed PR into develop; ensure latest develop Verify succeeds. Reconcile any EF model snapshot conflicts (including receipt work); regenerate/validate migration metadata before merging.
2. GitHub → Actions → **Create release** → Run workflow → branch develop, kind feature. Record the produced release tag. The release includes the matching API, Worker, migrator and frontend.
3. Actions → **Deploy release** → Run workflow on develop. Set release to that tag, environment=integration, leave integration_run_id empty. Check migration then API/Worker and frontend smoke results. Record the successful run ID.
4. Run sandbox acceptance below. No automatic production promotion occurs.
5. Prepare production env/mapping as above with admission false. Do not recreate old sandbox-only binaries with Enabled=true before the new release. Once ready, Actions → Deploy release → Run workflow on develop; choose the identical release tag, environment=production, integration_run_id=the successful integration run ID. Review environment approval if configured. The workflow verifies the integration manifest, applies migration using the migrator, then deploys matching API/Worker and frontend.
6. Migration 20261223230000_StripeProductionCheckoutContract adds the nullable original frontend origin. Existing rows are preserved. Schema epoch rises to 5; deploy-host.sh stops old API and Worker before crossing the floor. Do not mix old and new binaries. Older unknown Checkout contracts require review, not replay; known sessions remain reconcilable.
7. For later runtime changes, use the actual production Compose variables from GitHub and the retained release overlay. Recreate both services, not merely restart, to reload their environment. The following is for the production host; enter actual paths and project, not placeholders guessed from integration.

~~~bash
read -r -p "Production COMPOSE_PROJECT: " project
read -r -p "Production COMPOSE_FILE absolute path: " composefile
read -r -p "Production ENV_FILE absolute path: " envfile
compose=(sudo docker compose --project-name "$project" --env-file "$envfile" -f "$composefile" -f /etc/averio/deploy-production/current.yml)
"${compose[@]}" config --quiet
"${compose[@]}" up -d --force-recreate --no-deps webapi worker
"${compose[@]}" ps
~~~

Do not run expanded compose config or docker inspect environment output in shared logs. Check settings without printing values:

~~~bash
for service in webapi worker; do
  "${compose[@]}" exec -T "$service" sh -ec '
    test "$Billing__Environment" = production
    test "$Billing__Stripe__Enabled" = true
    test "$Billing__Stripe__NewCheckoutsEnabled" = false
    case "$Billing__Stripe__ApiKey" in rk_live_*|sk_live_*) ;; *) exit 1;; esac
    case "$Billing__Stripe__WebhookSecret" in whsec_*) ;; *) exit 1;; esac
    case "$Billing__Stripe__MonthlyPriceId" in price_*) ;; *) exit 1;; esac
    case "$Billing__Stripe__PortalConfigurationId" in bpc_*) ;; *) exit 1;; esac
    test "$Email__FrontendBaseUrl" = https://averioapp.com
    echo "Production billing settings present; new purchases paused"
  ' || exit 1
done
curl -fsS https://api.averioapp.com/api/v1/system/health
"${compose[@]}" logs --since 10m --tail 200 webapi worker
~~~

Check both services healthy. The shell checks presence/mode, not validity or equality of actual secrets; check the shared source mapping and authenticated read-only resource tests. If the image lacks sh, inspect the mapping locally or use an approved private diagnostic approach. Never print environment contents. No frontend secret configuration is required. The Premium UI receives billing availability from the API.

## 5. Acceptance gates and expected results

### A. Automated (no real Stripe calls)

Run repository Verify on the PR and on merged develop: .NET build, transaction/domain tests, PostgreSQL persistence/migrations and migration model checks, OpenAPI generation/contract, frontend clean install/build/lint and billing browser tests. Use the actual commands and isolated PostgreSQL setup in .github/workflows/verify.yml; do not point test projects at production. Synthetic Stripe HttpMessageHandler exercises both modes and uses fake keys; no real charge. Require all checks green. Verify no unreviewed generated files or schema drift.

### B. Integration sandbox acceptance

Use [Premium billing testing](premium-billing-testing.md), with the latest self-payment UX (one confirmation). In a household without an operator grant, choose Premium → I will pay for our household → confirm → Continue checkout. For another payer, nominate and accept as that member. Use Stripe sandbox test cards only. After Checkout, UI pending is normal until payment is verified; household then Premium; original payer sees purchase in Profile → My purchases, other member sees entitlements but no payer portal.

| Scenario | UI and provider expectations; inspect Worker/API logs |
| --- | --- |
| First purchase / double click / timeout | One checkout/subscription, no access until linked captured payment; ambiguous attempt retained and reconciled, no duplicate |
| Delayed payment success/failure | Pending until actual paid allocation; success grants access; failure does not |
| Duplicate/out-of-order and old Event delivery | Signed intake durable; current provider resources decide state; no extra activation |
| Renewal failure / recovery | Grace anchored to existing paid boundary; no extension on retries; recovered payment extends paid access |
| Voluntary cancel / resume | Cancellation requested until provider confirms; paid access retained; allowed original payer can resume |
| Departure/archive and required cancellation | Existing cancellation rules win; former payer can manage own purchases but not new household owner's payments |
| Partial vs full refund / dispute | Partial preserves access under existing policy; full refund or dispute revokes according to verified risk; cancellation retried if Stripe unavailable |
| Webhook interrupted | Worker reconciles verified resources even without delivery; replay after restoring webhook does not duplicate |
| Pause new purchases | No new Checkout creation or hosted URL via Averio; existing portal, cancellation, verification and renewal continue |
| Cross-mode / privacy | Wrong-mode signed fixtures rejected; sandbox never grants live paid access; only original payer has portal |

Use sandbox-specific testing and provider-supported simulation/test clocks when available. Do not invent a successful delayed-method or dispute test if it was not run.

### C. Production no-charge checks

Keep NewCheckoutsEnabled=false. Confirm deployment health, both container settings, authenticated live Price and portal read-only checks, Stripe destination settings and account activation. Open production Averio and verify Premium shows new subscriptions temporarily unavailable, no self-payment/start CTA, and no sandbox label; independent beta grants and existing management remain. My purchases must never show integration purchases. Do not create a live Checkout session merely to test readiness. A new live account can have no events/purchases yet; empty Events is not proof of a fault. A genuine signed event may be absent until live activity. Do not use test-mode delivery as proof of live payment verification.

### D. Optional real-payment acceptance (separate explicit owner authorization)

Only after business, CI, sandbox and no-charge gates are passed, owner may choose to enable production admission (next section). Use a designated household and a consenting real payer; confirm USD 9.90 recurring, expected invoice and actual payment. Check Stripe Checkout, subscription, invoice/payment/charge, Worker processing and household entitlement. Confirm original-payer portal, cancellation request and confirmed period end. This incurs a real charge and may incur non-refundable fees. Do not simulate refunds or disputes with real money. Do not automatically refund/cancel a real purchase. Document result and any authorized follow-up separately.

## 6. Observe and troubleshoot

Stripe live Dashboard: **Workbench → Events** (or search Events) shows event IDs/types; open an Event to inspect mode/object/version. **Workbench → Webhooks → Averio production billing → Event deliveries** shows request attempts, HTTP status, retry and response; use resend only for the correct real event when appropriate. **Workbench → Logs** shows API method/status/request ID for the configured live key. In **Billing → Subscriptions**, inspect current state, cancellation and invoice; **Payments** shows captured payment/refund/dispute. Labels may differ. Never share customer payment details or secrets.

Averio: use Compose logs command above; inspect API intake and Worker reconciliation separately. Authorized UI shows household entitlement, paid-through/access-until and cancellation requested/confirmed. DB operator may inspect billing_checkouts, billing_webhooks and household_subscriptions read-only on the correct database, scoped by environment. Do not modify records to simulate payment. Webhook HTTP 2xx means accepted durable intake, not verified payment. A warning such as Stripe ... deferred (ExceptionType=...) indicates retry; investigate request logs without exposing provider bodies.

| Problem | Action |
| --- | --- |
| No Stripe events | Check selected account/sandbox; live activity does not appear in integration. Check actual API request logs and webhook endpoint filters. |
| Premium activates but delivery failed | Worker reconciliation independently verified the payment. Fix webhook secret/URL/destination and retry delivery; do not revoke just because delivery failed. |
| Webhook 400 | Check correct whsec_ for exact endpoint, raw request signature, server clock, mode and supported API version; do not disable signature checks. |
| Accepted delivery but no entitlement | Check Worker running, matching config/DB, event processing/retry, correct permissions, payment relationship and actual captured amount. |
| Invalid container config | Compare GitHub production variables to actual host file/mapping, verify both services, recreate; restart alone won't load changed settings. |
| Payment completed but household Free | Check original checkout/household association, invoice payment allocation, currency/amount and risk flags; inspect Worker retries. Do not create a second subscription or manually grant paid state. |
| Cancellation/resumption not reflected | Compare actual subscription state and durable intent, verify delivery and Worker logs; allow reconciliation. Required cancellation cannot be undone by payer resumption. |
| Ambiguous checkout | Preserve reservation and idempotency key. New contract retains original return origin and Price; old unknown contracts or elapsed retry window require manual recovery via verified provider evidence, not another POST or deletion. |
| Restricted key 403 | Identify exact endpoint from private request logs, check permission group and account/mode. Grant least privilege only; no broad refund/payout permissions. |

## 7. Activate or roll back

Exact activation sequence after sign-off: live account/business/tax/policy ready → PR and develop Verify green → integration release and acceptance green → same release production deployment, sales paused → no-charge production checks green → owner explicitly approves opening sales → edit production runtime ENV_FILE only, set Billing__Stripe__NewCheckoutsEnabled=true, leave Billing__Stripe__Enabled=true and environment=production → recreate webapi and worker using the same current release overlay → repeat the presence check with expected true, health and UI → monitor. Optional real payment requires separate authorization.

To stop sales, first set NewCheckoutsEnabled=false and recreate both containers. Do not set Enabled=false: that disables provider processing and portal, and stops lifecycle updates needed for real subscribers. Existing known sessions continue reconciliation; URLs already issued by Stripe can remain usable until expiry or authorized cancellation. The gate prevents new creation/reissue via Averio but cannot retroactively invalidate links outside Averio. Review outstanding attempts before reopening. Existing renewal charges are not stopped by this gate, intentionally.

Preserve all subscription, checkout, event and entitlement records and the exact database/account mode. Never delete or relabel history, automatically cancel or refund subscriptions, or downgrade to sandbox-only binaries. The schema epoch floor and migration downgrade guard prevent ordinary rollback across the new contract; use a compatible forward fix or reviewed same-epoch release. A database restore can lose verified payments and requires an incident/reconciliation plan, not routine rollback. Keep the payment-management path working. See [deployment pipeline](deployment-pipeline.md) and [ADR-051](decisions/ADR-051-deployment-schema-compatibility.md).

## Readiness record

Implementation and synthetic tests are provided on the production-support branch. Actual CI, migration/model regeneration and sandbox end-to-end results must be recorded before merging or releasing. The live account's eligibility, registrations, terms, payment methods, permissions, actual host Compose/env values and no-charge checks are operator-owned and have not been verified by this change. No live Stripe action or deployment is part of this PR.
