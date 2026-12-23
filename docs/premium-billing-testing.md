# Premium billing UI: local and integration testing

PR4 adds **Premium** in Averio's navigation and **My purchases** as a separate entry in the **Profile** section menu (mobile: the Profile section picker). Users without a household retain access from onboarding or directly at `/purchases`. It uses PR3's sandbox backend. The offer is **USD 9.90 per household per month, tax included**. This implementation deliberately supports test payments only. The review update requires migration **20261218135910_StripeEndiveCheckoutContract** on API and Worker before startup; the standard explicit migration deployment applies it.

Use the English interface while following the button names below: open the language selector and choose **English**. Repeat the layout checks in German and Hungarian afterwards.

## 1. Prepare test data and understand the three environments

| App you are testing | Stripe environment | Webhook destination | Signing secret |
| --- | --- | --- | --- |
| Local API on your PC | A separate **Averio Local** sandbox | Stripe CLI forwards to localhost | The `whsec_...` printed by `stripe listen` |
| Integration API on EC2 | **Averio Integration** sandbox | Public integration API endpoint | The `whsec_...` in that Dashboard destination |
| Production | Keep billing disabled | Do not configure for this test | Not used |

Use a synthetic household without an operator/beta Premium grant. A grant can keep Premium active independently of payment, so it would hide whether a payment actually activated access. Keep any household you care about out of cancellation/refund/departure tests.

You need an existing working local PostgreSQL database, .NET 10 SDK, Node/npm, and your normal local authentication/email setup. The API and Worker must use the **same local database**. Do not copy production credentials. Starting an empty API without applying migrations does not create its tables.

## 2. Configure Stripe for your PC

**Purpose:** create the exact product, Tax configuration, portal and keys that local Checkout needs.

1. Open [Stripe Dashboard](https://dashboard.stripe.com/).
2. Click the **account name picker → Switch to sandbox → Create sandbox**.
3. Name it **Averio Local**; leave **Copy live account to sandbox** off.
4. Open **Show options → API version** and choose **2026-12-16.endive**, the tested stable version. An existing sandbox named **Averio** is fine; if it already has this default, leave it unchanged. Names below are examples. Keep local and integration keys/destinations separate even if you reuse a sandbox; separate sandboxes make that isolation clearer.
5. Click **Create sandbox**, then open it. Check the sandbox name before every following step.
6. Follow [Configure a Stripe sandbox, steps 2–6](stripe-billing.md#step-2---set-up-stripe-tax-inside-that-sandbox), substituting **Averio Local** for **Averio Integration**. Those steps walk through **Settings → Tax**, test tax registration, **Product catalog → Add product**, **Settings → Billing → Customer portal**, and **API keys**.
7. Collect this sandbox's **inclusive USD 9.90 monthly `price_...`**, active **`bpc_...`**, and server **`sk_test_...`**. A publishable `pk_test_...` is not used by React.

**Check:** all three values belong to Averio Local. You do not need a public localhost webhook endpoint in the Dashboard.

### Install and connect the Stripe CLI

1. Open **Start → Terminal → PowerShell**.
2. Install the CLI:

   ```powershell
   winget install Stripe.StripeCLI
   ```

3. Close that terminal and open a new PowerShell tab so PATH is refreshed.
4. Run `stripe login`. The terminal prints a pairing code and a browser link.
5. Press **Enter** to open the link, sign in if prompted, compare the pairing code, and approve the CLI connection to the intended account. If your account requires CLI access to be enabled, check **Settings → Team and security → MCP and CLI access**.
6. Run `stripe switch` and select **Averio Local**. Check the selected account/sandbox; do not use `--live`.
7. Start the listener and leave this terminal open:

   ```powershell
   stripe listen --events "checkout.session.completed,checkout.session.expired,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,invoice.paid,invoice.payment_failed,customer.subscription.updated,customer.subscription.deleted,charge.refunded,charge.dispute.created" --forward-to http://localhost:5180/api/v1/billing/stripe/events
   ```

8. Copy the printed **webhook signing secret** (`whsec_...`) privately. This is the local listener secret; do not use integration's Dashboard secret.
9. Inspect the listener's API version/startup output. It should show **2026-12-16.endive**. Avoid the floating `--latest` option: it could select an untested release later. If the listener uses a different delivery version, use the pinned tunnel destination below. The adapter also accepts signed **2025-02-24.acacia** deliveries for migration recovery. A retrieved historic Event can retain a different original version; the worker uses its IDs/type and fetches financial resources again with the Endive header rather than reading old snapshot payment fields.

**Check:** the terminal says it is ready. `stripe trigger` sample events are useful for connectivity, but cannot create a purchase bound to an Averio checkout. Start the actual purchase from Averio.

### Alternative: local tunnel when the CLI event version does not match

This keeps the app/database on your PC while using a version-pinned Dashboard destination. Choose this **instead of** the listener above, not in addition to it.

1. Stop `stripe listen` with **Ctrl+C**.
2. If you already have `cloudflared`, open a terminal for it. Otherwise open [Cloudflare's Windows downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/#windows), click the **64-bit MSI** link, run that installer, then open a fresh PowerShell tab.
3. Run `cloudflared tunnel --url http://localhost:5180`. Copy its generated `https://...trycloudflare.com` hostname and leave the terminal open. This temporary URL exposes your local API while the process runs; use synthetic development data and stop the tunnel when finished. Do not enable interactive email access protection: Stripe cannot complete a browser login challenge.
4. In Stripe choose **Averio Local → Workbench → Webhooks → Create destination**. Follow [setup steps 7–8](stripe-billing.md#step-7---create-the-webhook-destination), but replace the integration URL with **your temporary hostname + `/api/v1/billing/stripe/events`**. Select the same ten events and **2026-12-16.endive**; use that guide's Workbench Shell fallback if the version selector does not offer it.
5. Reveal this destination's `whsec_...`. Use **this secret** in both local API and Worker settings below, replacing the CLI listener secret. Keep `Email__FrontendBaseUrl=http://localhost:5173`; only webhook traffic goes through the tunnel.
6. Continue with section 3 and the same purchase clicks. Check **Event deliveries** in the Dashboard for delivery responses instead of the CLI output.
7. After testing, disable/delete this temporary destination and stop `cloudflared`. A new Quick Tunnel hostname requires updating the destination URL before the next test.

See [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) for the temporary hostname and lifecycle behavior.

## 3. Start the local app with matching configuration

**Purpose:** run API, Worker and frontend together. API accepts durable signed events; Worker verifies them and updates access. Running only the frontend and API is insufficient.

### Get the branch and apply existing migrations

In your repository terminal, first save/commit unrelated local work, then:

```powershell
Set-Location C:\Trash2\Programming\OwnProjects\Averio
git fetch origin
git switch feat/premium-billing-ui
```

If the branch is not local yet, use `git switch --track origin/feat/premium-billing-ui`. After this PR is merged, switch to `develop` and pull instead. These commands do not discard your changes.

Apply the normal local EF migration workflow before starting the services, including **20261218135910_StripeEndiveCheckoutContract** and its predecessors. From the repository root, run this complete block. The design-time factory deliberately requires a connection explicitly and does not read API user secrets:

```powershell
$billingMigrationDatabase = Read-Host 'Local development PostgreSQL connection string' -AsSecureString
$env:AVERIO_MIGRATION_CONNECTION_STRING = [System.Net.NetworkCredential]::new('', $billingMigrationDatabase).Password
dotnet tool restore --tool-manifest dotnet-tools.json
dotnet ef database update --project src/Averio.Infrastructure --startup-project apps/Averio.Api
```

Check that EF finishes successfully. Do not substitute integration or production for a local test.

### API terminal

1. Open another PowerShell tab, go to the repository root, and preserve your usual local database/email configuration.
2. Run the entire block below. At each prompt paste the value privately. Secure prompts avoid recording secrets directly in command history.

   ```powershell
   $env:Billing__Environment = 'sandbox'
   $env:Billing__Stripe__Enabled = 'true'
   $env:Email__FrontendBaseUrl = 'http://localhost:5173'
   $env:Billing__Stripe__MonthlyPriceId = Read-Host 'Averio Local price_ ID'
   $env:Billing__Stripe__PortalConfigurationId = Read-Host 'Averio Local bpc_ ID'
   $billingApiKey = Read-Host 'Averio Local sk_test_ secret' -AsSecureString
   $env:Billing__Stripe__ApiKey = [System.Net.NetworkCredential]::new('', $billingApiKey).Password
   $billingHookKey = Read-Host 'Local listener or local tunnel destination whsec_ secret' -AsSecureString
   $env:Billing__Stripe__WebhookSecret = [System.Net.NetworkCredential]::new('', $billingHookKey).Password
   dotnet run --project apps/Averio.Api --launch-profile http
   ```

3. Leave the tab running. Confirm the API listens on **http://localhost:5180**.

Environment variables take precedence over appsettings/user secrets. They apply to processes launched from this tab; they do not automatically appear in the Worker tab.

Stripe return URLs intentionally use the existing **`Email:FrontendBaseUrl`** configuration. A separate `Billing:Stripe:FrontendBaseUrl` setting is overwritten by the infrastructure registration, so use the exact environment variable above.

### Worker terminal

1. Open another PowerShell tab and go to the same repository root.
2. Ensure `ConnectionStrings__AverioDatabase` identifies the same local database as the API. If needed, enter it privately:

   ```powershell
   $billingDatabase = Read-Host 'Local development PostgreSQL connection string' -AsSecureString
   $env:ConnectionStrings__AverioDatabase = [System.Net.NetworkCredential]::new('', $billingDatabase).Password
   ```

3. Run **the same billing assignments and secure prompts from the API block**, with the same values. Replace only the final `dotnet run` line with:

   ```powershell
   $env:DOTNET_ENVIRONMENT = 'Development'
   dotnet run --project apps/Averio.Worker
   ```

4. Leave it running. The Worker does not inherit the API project's user secrets merely because both processes are on your PC.

### Frontend terminal

1. Open a fourth tab and run:

   ```powershell
   Set-Location C:\Trash2\Programming\OwnProjects\Averio\apps\averio-web
   npm ci
   $env:VITE_API_URL = 'http://localhost:5180'
   npm run dev -- --port 5173 --strictPort
   ```

2. Open **http://localhost:5173** in Chrome. Use `localhost` consistently for API and frontend so your existing cookie/CORS development settings match.
3. Sign in, or click **Register**, create a synthetic account, verify its email through your normal local mail setup, and complete onboarding.
4. Open the navigation menu and click the crown **Premium** item under settings. On a narrow screen, open the navigation menu first.

**Check:** the page shows **Test payments - no real charges**. If it shows **Online billing is not available yet**, the API did not load the enabled settings. Do not continue until the sandbox banner appears.

## 4. Click through a successful purchase

**Purpose:** prove explicit consent, hosted payment, Worker verification and household-wide access.

1. As household owner, open **Premium → Billing manager**.
2. Click **Choose a household member**, select your own name, then **Nominate member**.
3. Read the dialog and click **Confirm**. Nomination must not open Stripe or charge a card.
4. Click **Accept billing responsibility**. Read the separate consent dialog and click **Confirm**. Acceptance must still not charge a card.
5. Under **Household access**, click **Start monthly subscription**.
6. Check the confirmation says **USD 9.90 per month**, tax included, for the household. Click **Continue to Stripe** once.
7. On the hosted page, verify the address bar is **checkout.stripe.com**, the sandbox/test indicator is present, and the price is correct.
8. Enter a test email and any requested name/address. Use an address in the Tax test location you registered.
9. Enter test card **4242 4242 4242 4242**, any future expiry and any three-digit CVC. Never enter a real card for these tests.
10. Click Stripe's subscription/payment confirmation button. The exact wording can vary with Stripe's localization.
11. Wait to return to Averio. It may initially say **Waiting for payment confirmation**. Keep the CLI, API and Worker running.
12. Wait for verification or click **Refresh status**. Automatic polling stops after about two minutes; you can safely refresh manually afterwards.

**Expected:** **Premium is available**, a paid-period end date, unlimited receipt scans, and an active subscription. A verified-return confirmation appears only when the checkout belongs to this household, is completed, and the server reports paid Premium access. A query string alone is not proof of payment.

13. In Stripe Dashboard, keep **Averio Local** selected, open **Payments**, and open the test payment. Check USD 9.90 and the associated subscription/customer.
14. Back in Averio, click **Profile → My purchases** (mobile: open Profile and select My purchases in the section picker), or use **Manage my subscription** in the Household plan card as the original payer. Your purchase appears with the household label and dates. The normal sidebar/header remain visible for active members. Click **Manage in Stripe** and verify invoices/payment methods are hosted at **billing.stripe.com**. Return to Averio using the portal's return link.
15. Open Statistics and verify entitled reports work. If receipt scanning is configured separately, verify its quota indicates unlimited access. Billing does not enable an otherwise disabled receipt scanner.

## 5. Abandonment, decline and cancellation

Run the first two checks on a **different unpaid synthetic household**; a current purchase correctly prevents another subscription.

### Leave checkout without paying

1. Nominate/accept, start checkout, then use Stripe's **Back** link without submitting a payment.
2. Back in Premium, expect Free access and an unconfirmed checkout. Returning from checkout does not cancel it automatically.
3. Click **Continue checkout**, confirm, and verify it recovers the existing attempt instead of creating parallel subscriptions.
4. Return again, click **Cancel this checkout → Confirm**, and wait/refresh for processing. This records cancellation intent; it does not pretend Stripe has already confirmed it.

### Declined initial payment

1. Start checkout for a fresh unpaid household.
2. Use Stripe's decline test card **4000 0000 0000 0002**, a future expiry and any CVC.
3. Submit the payment and check Stripe's decline message.
4. Return to Averio and refresh. No paid Premium or renewal grace should be granted for a failed first payment.

### Cancel future renewals after a successful purchase

1. Open **Premium → Cancel renewal**.
2. Read the confirmation and click **Confirm** once.
3. Expect **Cancellation requested - waiting for confirmation**, unless the Worker has already confirmed it by the next read.
4. Click **Refresh status** after processing. Expect confirmed cancellation with the existing paid access date retained.
5. In Stripe, open the subscription and verify its end-of-period cancellation. Do not expect Premium to disappear immediately while its paid period remains valid.
6. Alternatively, as the original payer, use **My purchases → Manage in Stripe → Cancel subscription**. Confirm there and return to Averio; refresh for verified status.

## 6. Roles, privacy, stale pages and UI checks

Use separate browser profiles, or Chrome and Firefox, for the owner and another invited active household member. Complete the normal household invitation flow before testing billing roles.

| Click sequence | Expected result |
| --- | --- |
| Owner nominates another member; that member opens Premium | Only the nominee can accept. An ordinary member has no nomination control. |
| Owner stays signed in after someone else pays | Household Premium is visible. Ownership does not reveal the payer's card/invoices or grant their Stripe portal. |
| Owner changes the accepted manager after someone else paid | The existing purchase remains with the original payer; no duplicate checkout or inherited portal access. |
| Open a nomination confirmation in tab A; change nomination in tab B; confirm A | Conflict message, refreshed status, no silent overwrite. Review and explicitly confirm a new choice. |
| Manually visit `/app/premium?billing=success` in an unpaid household | Still Free; no verified payment confirmation. |
| Stop the Worker, pay in the sandbox, then return | Pending confirmation; restart Worker to recover. Do not create a second purchase to fix waiting. |
| Reload while a checkout is open | Recover/continue the open attempt. Double-clicking an action must not submit parallel mutations. |
| Original payer leaves through the normal household move flow | Acknowledge the shown cancellation consequence. **My purchases** remains reachable from Profile/onboarding or directly at `/purchases`; old household financial records are not loaded by that page. |
| Another user opens My purchases | Only that user's own purchases appear. |
| Return from an old household checkout after moving households | It must not confirm payment for the new household; use My purchases for the old purchase. |
| Resize to 320/390 px; switch EN/DE/HU and dark mode | No horizontal overflow; dialogs are usable bottom sheets on mobile and centered on desktop. Tab reaches controls, Escape dismisses idle dialogs, visible focus remains clear. |

For renewal failure, grace expiry, recovery, full/partial refund and dispute scenarios, see [PR3 recovery checks](stripe-billing.md#recovery-and-acceptance-checks). Do not change your PC clock or edit paid database fields to imitate a verified payment. Stripe Test Clocks require a compatible test-clock customer/subscription setup; they cannot simply be attached retrospectively to every Checkout-created subscription. The automated persistence suite covers these lifecycle boundaries with controlled provider responses; a real sandbox run still validates your Stripe configuration.

## 7. Deploy and test on integration

**Purpose:** repeat the same UI purchase against the deployed API/Worker, with public signed webhook delivery instead of the local CLI.

1. Merge PR4 when its checks and review pass. In GitHub open **Averio → Actions → Create release → Run workflow**. Choose branch **develop**, set **kind** to **feature**, then click **Run workflow**. Open the completed run and copy its published release tag. Next click **Actions → Deploy release → Run workflow**, choose **develop**, paste that tag into **release**, choose **integration** for **environment**, leave **integration_run_id** empty, and run it. Wait for the deployment and smoke checks to pass. Deploy the API, Worker and frontend from the same release, applying **20261218135910_StripeEndiveCheckoutContract** before API/Worker startup.
2. Open the deployed integration frontend and confirm **Premium** appears. If it does not, check the deployed frontend release/cache before configuring Stripe again.
3. In Stripe, choose **Averio Integration**. Follow [the complete Dashboard click guide](stripe-billing.md#configure-a-stripe-sandbox---click-by-click-guide), including **Workbench → Webhooks → Create destination**, the ten event types, snapshot format and version **2026-12-16.endive**.
4. Set the destination URL to **https://integration-api.averioapp.com/api/v1/billing/stripe/events**. The frontend address does not belong here.
5. Open that destination's details, reveal its signing secret, and privately collect `whsec_...`. Do not reuse the CLI secret.
6. SSH to integration EC2. Edit the existing `/etc/averio/.env.integration` with your usual privileged editor. Insert/update these values, keeping the other settings:

   ```dotenv
   Billing__Environment=sandbox
   Billing__Stripe__Enabled=true
   Billing__Stripe__ApiKey=sk_test_REPLACE_WITH_INTEGRATION_SECRET
   Billing__Stripe__WebhookSecret=whsec_REPLACE_WITH_DESTINATION_SECRET
   Billing__Stripe__MonthlyPriceId=price_REPLACE_WITH_INTEGRATION_PRICE
   Billing__Stripe__PortalConfigurationId=bpc_REPLACE_WITH_INTEGRATION_CONFIGURATION
   Email__FrontendBaseUrl=https://REPLACE_WITH_YOUR_INTEGRATION_FRONTEND_HOST
   ```

   Replace the frontend value with your actual integration frontend origin, without a path. API and Worker require **all seven values**. These are EC2 runtime settings, not automatically GitHub Environment secrets. If your deployment explicitly injects secrets from GitHub, follow that existing mechanism instead of maintaining two sources.

7. Open `/etc/averio/compose.integration.yml`. Check **both `webapi` and `worker`** receive the values through their existing `env_file` or explicit `environment` mappings. `--env-file` alone only supplies Compose interpolation. [Setup steps 9–10](stripe-billing.md#step-9---put-the-settings-into-both-integration-containers) explain the mappings and preserving the deployed image overlay.
8. Validate and recreate the two services with their current pinned images:

   ```bash
   sudo docker compose --project-name averio-integration --env-file /etc/averio/.env.integration -f /etc/averio/compose.integration.yml -f /etc/averio/deploy-integration/current.yml config --quiet
   sudo docker compose --project-name averio-integration --env-file /etc/averio/.env.integration -f /etc/averio/compose.integration.yml -f /etc/averio/deploy-integration/current.yml up -d --force-recreate --no-deps webapi worker
   sudo docker compose --project-name averio-integration --env-file /etc/averio/.env.integration -f /etc/averio/compose.integration.yml -f /etc/averio/deploy-integration/current.yml ps
   ```

   If your deployment has a different actual overlay path, use its existing Compose command. Do not create an empty `current.yml` or guess image tags. A plain `restart` does not load changed container environment values. Avoid printing expanded Compose configuration or environment dumps containing secrets.

9. In the integration frontend, sign in to a synthetic owner account and open **Premium**. Confirm **Test payments - no real charges**.
10. Repeat **section 4**, from nomination through payment and My purchases, using this sandbox's test payment. Local Stripe CLI is not involved.
11. In Stripe open **Workbench → Webhooks → your integration destination → Event deliveries → a checkout/invoice event → Delivery attempts**. Check the response is `200` and `api_version` is the pinned version.
12. Wait for Worker verification, then **Premium → Refresh status**. `200` proves durable intake, not completed financial verification. Check access and paid-through dates in Averio.
13. Repeat cancellation, member/owner isolation and mobile checks from sections 5–6 on integration. Record the release, synthetic household, expected/actual result and any sanitized error details.

## 8. Troubleshooting and finishing

For the API upgrade, also follow [Endive upgrade checks](stripe-billing.md#endive-upgrade-checks): confirm the request and destination pin, restricted-key Invoice Payments/PaymentIntents permissions, and a fresh successful purchase. Known legacy Session IDs remain recoverable; an unknown legacy creation outcome becomes **NeedsReview** and keeps its reservation. Do not remove that row to force a purchase. Deployment adds one contract-version column and preserves existing cancellation recovery data.

### Review-update acceptance clicks (local and integration)

Navigation/layout acceptance: open **Premium** and check that **Household plan** contains access,
usage and the Free/Premium comparison, followed by a separate **Billing manager** card. A Free
household has no empty paid dates; a Premium household can expand the comparison. Open
**Profile → My purchases** (mobile: use the section picker), verify the normal app navigation stays
visible, and use **View household plan** from the empty state. As the original payer, check the
contextual **Manage my subscription** link in the plan card. As a former payer without a household,
open `/purchases` directly and verify the standalone page still lets you manage your own purchase.

While a checkout is pending, watch several automatic status polls in the Network tab: **Refresh status**
and **Continue checkout** must stay enabled without fading on each request. Click **Refresh status**:
the controls should disable for that explicit refresh, then become available again. Repeat the
background/manual refresh check on **My purchases** after a portal return. Request errors must still
show an error state and block unsafe billing actions.

Use a new unpaid synthetic household for the guided setup:

1. Open **Premium → Billing manager → I will pay for our household**.
2. Click **Confirm** on the nomination. The acceptance dialog should open automatically, without accepting on your behalf.
3. Read **Accept billing responsibility? → Confirm**. The monthly-price dialog should open automatically.
4. Read the recurring USD 9.90 offer and click **Continue to Stripe**. Only this final action starts hosted checkout. Back/Escape at an idle dialog stops the guided flow without an automatic payment.
5. After verified payment, check the successful monthly receipt count and **Open your Premium statistics**. Expand **Explore the Premium benefits**; its sample values must be labelled as illustrative, not your actual finances.
6. Open the information control beside **Unlimited monthly receipt scans**. Check the configured rolling 24-hour upload protection is explained. A disabled scanner must have an explicit unavailable message.
7. Cancel a new paid purchase as its original payer and wait for confirmation. Open **Manage in Stripe**, renew the subscription before the paid period ends, then return and **Refresh status**. Averio should clear the voluntary cancellation and preserve the verified paid boundary; no second purchase should be created.
8. For a required cancellation (another owner's cancellation, departure or revocation), check that portal renewal cannot restore the purchase. Existing cancellation records migrated without known origin deliberately remain non-resumable.
9. In a failed-renewal fixture/sandbox scenario, check the exact recovery deadline and original payer's prominent **Update payment method** action. Other members get a generic instruction and no card/portal authority.
10. With a slow provider response, navigate to another app page using browser Back, or expire the originating session, before the response returns. It must not redirect your later page/session to Stripe.
11. Open an expired checkout URL while a newer own checkout exists. The current attempt and its cancellation control should be shown. An old URL must not override it.
12. Expire the session while on **My purchases**, then trigger the normal session refresh. Expect login with a return to My purchases. A recoverable authentication failure must offer **Try again**, not an endless loading message.
13. See [conversion and scanning-cost measurement](premium-billing-measurement.md) for private local counters and the read-only operator report. No collector or third-party analytics deployment is assumed.

| Symptom | Where to click/check | Meaning/action |
| --- | --- | --- |
| No Premium navigation | Integration deployed frontend release; local branch/dev server | PR4 frontend is missing or stale. |
| Billing unavailable | API runtime settings | Enabled defaults to false. Restart/recreate with sandbox values. |
| No Start monthly subscription button | Premium → Billing manager | Owner nomination and nominee acceptance are separate required steps; an existing/open purchase can also block replacement. |
| Local webhook `400` | CLI startup secret/version; API configuration | Check CLI `whsec_...`, event version and same sandbox. Do not use `--latest`. |
| Integration webhook `404` | Dashboard destination URL and deployed API | API hostname/path or deployed release is wrong. |
| Event `200`, household stays Free | Worker logs/configuration; matching database and sandbox | Intake is asynchronous. Check provider verification, correct Price/Tax, and that checkout began in Averio. |
| Tax error | Sandbox Settings → Tax → Registrations | Finish setup and use an address in the configured test location. |
| Portal error | Sandbox customer portal configuration | Verify active same-sandbox `bpc_...` with fixed-plan update restrictions. |
| Billing changed | Premium → Refresh status | Another action won the concurrency check. Review before retrying. |
| Still Premium after cancellation/refund | Paid date, independent grant, full vs partial refund | Inspect the actual source/boundary; do not delete household records to force Free. |

After local testing, press **Ctrl+C** in the four terminals and close the API/Worker shells to remove their process-local secret variables. Cancel any test renewals you no longer need. Keep production billing disabled; live activation requires its own separate readiness decision.

Official references: [Stripe CLI installation](https://github.com/stripe/stripe-cli#installation), [login](https://docs.stripe.com/cli/login), [switch](https://docs.stripe.com/cli/switch), [listen options](https://docs.stripe.com/cli/listen), [sandbox management](https://docs.stripe.com/sandboxes/dashboard/manage), and [test cards](https://docs.stripe.com/testing).

> For production readiness use [the production deployment runbook](stripe-production-deployment.md). On current develop, self-payment is a single explicit confirmation; nominate and accept only when choosing another payer. Sandbox tests remain mandatory. The new-checkout pause does not stop existing payment processing.
