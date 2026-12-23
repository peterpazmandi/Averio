# Premium conversion and scanning economics

## What is collected

The `Averio.Billing` meter publishes `averio.billing.funnel`, tagged only by `stage` and billing
`environment`. Stages are `upgrade_viewed`, `benefit_preview`, `manager_nominated`, `manager_accepted`,
`checkout_reserved`, `payment_verified`, `renewal_payment_failed`, `cancellation_requested` and
`renewal_resumed`. Browser events have the same cookie/CSRF/active-membership protections as billing.
They never change subscription state. Telemetry failure does not block the purchase UI.

These count events, not unique users or households. A repeated page visit is another view; a provider
retry or rolled-back transaction may produce another operational observation. Do not divide arbitrary
time-window event totals and call the result an exact customer conversion rate. Use the persisted
checkout/purchase cohort report for verified purchase counts.

The existing `Averio.Receipts` meter exposes extraction outcomes, processing duration, admitted uploads
and `averio.receipts.provider.tokens`, with prompt/candidate/thought token kinds. Collect API **and**
Worker processes: browser actions and background verification/extraction occur in different services.
Counters are not retained across restarts without a collector. This PR adds instrumentation and a
read-only report; it does not deploy an external analytics service or metrics collector.

## Check locally

1. Start the API/Worker using the sandbox testing guide.
2. In another terminal, run `dnx dotnet-counters ps` and identify each application's process ID.
3. Run this command for the API, replacing `1234` with its actual process ID:

   ```powershell
   dnx dotnet-counters collect --process-id 1234 --counters Averio.Billing,Averio.Receipts --format json --output billing-api.json
   ```

4. Repeat for the Worker in another terminal, with its process ID and `--output billing-worker.json`.
5. Open Premium, expand the benefit preview, nominate/accept, complete a verified test purchase,
   and run a test scan if scanning is configured. Stop collection with Ctrl+C and inspect the files.
6. Expect only bounded stage/environment and receipt outcome/token-kind dimensions; no household/user
   IDs or receipt contents. Store these operational files privately.

For integration, attach an approved collector in the API/Worker container diagnostics context; a host
process ID is not a container process ID. Follow Microsoft's [dotnet-counters diagnostic-port guidance](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-counters).
Do not open an unauthenticated public diagnostics endpoint. Collectors/exporters are an operational
configuration decision; the application does not send telemetry to a third party automatically.

## Read-only household and cohort report

Open `scripts/maintenance/premium-usage-report.sql` in the intended environment's SQL editor, or
run it using your normal operator PostgreSQL connection. Edit **both** `params` CTEs if selecting
a different interval/environment. The default is the current UTC month and `sandbox`.

The first result shows household upload/success/failure counts, processing attempts, attempts per
success and current subscription state. It contains household IDs, so it is private operator output.
Success follows receipt accounting, including successful scans later discarded. Attempts count
processing claims and are a workload indicator, not necessarily billable provider calls. No merchant,
image, draft, account or transaction details are selected. Counts use scan creation month.

The second result counts checkout attempts, purchases ever paid and purchases with cancellation
intent for the creation cohort. Retired purchases stay in the cohort. Billing environment is filtered;
deployment databases remain physically separate. The report uses a read-only transaction and timeout.
It does not create a public reporting API or change records.

## Assess the USD 9.90 offer

Use the real Stripe settlement/tax figures, AI provider invoice and storage/hosting costs for the same
period. Revenue is tax-inclusive, so USD 9.90 is not automatically net revenue. Track:

- verified purchases relative to checkout attempts in the same cohort;
- voluntary cancellation and successful payment recovery;
- failed/retried extraction work and provider token consumption;
- typical and heavy household usage from the operator report;
- net receipts minus payment fees, actual extraction and storage/hosting cost.

Do not infer a dollar cost directly from scan count: models, token use, retries and pricing differ.
Use the measured workload to explain provider spend, retain the daily safety limit, and review heavy
usage before changing allowances or adding further paid plans. No real provider price is hardcoded.

> For live rollout gates and operational monitoring see [Stripe production deployment](stripe-production-deployment.md). Keep sandbox activity separate from real revenue; only verified production payments count as paid sales.
