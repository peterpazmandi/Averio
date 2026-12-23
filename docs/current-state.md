# Averio Current State

2026-12-19 billing navigation update: Premium uses one Household plan card for access, usage
and plan comparison, followed by billing-manager setup. My purchases lives in the shared Profile
section menu and mobile picker. Active members retain AppShell; former payers retain standalone
user-scoped access. Empty states and contextual original-payer links are localized. See ADR-073.

## Premium billing UI - 2026-12-17

2026-12-18 update: Stripe requests now pin `2026-12-16.endive`, with modern invoice/payment
verification, paginated refund/dispute linkage and legacy checkout recovery protection.
Apply `20261218135910_StripeEndiveCheckoutContract` and predecessors before updated API/Worker startup.
Keep the sandbox's matching default; its display name can remain Averio. See [ADR-072](decisions/ADR-072-stripe-endive-upgrade.md).

PR4 adds household Premium settings and a self-only My purchases page, including manager
nomination/acceptance, sandbox hosted checkout, verified return states, renewal cancellation and
original-payer portal access after departure. EN/DE/HU screens follow the shared responsive UI.
Billing remains default-off and test-only. The review update adds migration
`20261217132553_BillingCancellationRecovery`, guided payer setup, payment recovery, monthly scan
usage, benefit previews and aggregate measurement; see ADR-071.
See [local and integration testing](premium-billing-testing.md) and [ADR-070](decisions/ADR-070-premium-billing-ui.md).

## Deployment pipeline — 2026-11-11

Release creation, per-component versioning, AMD64/ARM64 image publication, explicit
migration bundles, integration-to-production promotion and deployed smoke checks
are implemented in the deployment pipeline PR. Activation requires the external
configuration in [deployment-pipeline.md](deployment-pipeline.md). No live release
or infrastructure configuration is implied by merging the workflow files.

Deployment review follow-up: production now requires the manifest digest verified
in integration; Pages preflight verifies the target hostname; public checks cover
HTML/runtime/entry assets and real browser API routing. Integration login/logout uses
the actual UI. Recovery references survive failed migrations/startup and unchanged
backend containers are retained during frontend-only releases.

**Status date:** 2026-10-28
**Scope:** restarted implementation on the `develop` branch

This document describes only the restarted codebase. Features from the earlier
implementation are not counted unless they exist in the current repository.

## Repository and platform foundation — implemented

The solution is a .NET 10 modular monolith with explicit application handlers:

```text
apps/Averio.Api
apps/averio-web
src/Averio.Application
src/Averio.Contracts
src/Averio.Domain
src/Averio.Infrastructure
```

The backend foundation includes ASP.NET Core, PostgreSQL/EF Core migrations,
FluentValidation, localized Problem Details, cookie authentication, CSRF
protection, rate limiting, OpenAPI, and Scalar. MediatR is not used.

The frontend uses React, TypeScript, Vite, Tailwind, TanStack Router, TanStack
Query, and react-i18next. English, German, and Hungarian are supported.

The backend OpenAPI document is the authoritative frontend contract. The
generated TypeScript client covers every implemented API area, and CI fails if
regeneration produces a diff. Handwritten feature adapters may narrow UI-only
literal types, but do not duplicate API DTO shapes.

## Identity and authentication — implemented foundation

Implemented flows include:

- registration and email verification
- resend verification
- login, logout, cookie session, and current-user state
- forgot-password and password reset
- localized auth pages and errors

## Household and onboarding — implemented

The current model includes `Household`, `HouseholdMember`, identity membership,
profile/household onboarding, and first-account setup. The first-account use
case retains explicit transaction handling and household-row locking.

The household context is the authorization boundary used by account,
transaction, dashboard, and statistics use cases.

## Account Management — implemented

Account Management provides:

- active and optional archived account lists
- dedicated create and edit routes with direct-link loading
- household and personal economic scope
- explicit personal-account holders
- household/private visibility and reporting participation
- immutable currency and balance-anchor fields after creation
- archive and restore without deleting financial history
- server-side visibility and modification checks
- optimistic concurrency through `updated_at`
- current balances derived from each account's anchor plus posted, visible
  ledger movements on or after the anchor date

Household-scope accounts are household-visible and included in reports.
Personal accounts require at least one holder. Private accounts are personal,
excluded from household reports, and remain inaccessible to other household
members. Household role does not grant access to another member's private
account.

## Transaction Management — implemented foundation

The transaction slice includes:

- itemized Income and Expense transactions
- exact four-decimal amounts with totals derived from item values
- merchant, note, occurrence date, status, and optimistic version fields
- Household and Private transaction visibility constrained by account rules
- edit and non-destructive void workflows
- searchable, cursor-paginated transaction history
- a collapsible transaction filter panel with saved views, a count and removable
  summary of active criteria, including the default current-month date range;
  empty states distinguish visible history from filtered results. Activity
  assignment can select loaded eligible transactions up to 100 at a time.
  Saved views exclude text search and the archived, imported and Personal
  Money switches; applying a view clears search and leaves those switches unchanged
- a hierarchical category model with exactly 100 seeded system categories
- stable category localization keys with EN/DE/HU frontend names
- category name/icon snapshots on transaction items
- a 240-entry icon catalog; categories copy icon values and have no icon FK
- reusable Household and Account labels
- synchronous Account and Category aggregates at Day, Month, and Year grain
- currency-separated cash-flow and category-statistics read models
- account and dashboard balances derived from posted requester-visible entries
- shared transaction editor entry points from the header, dashboard, and list,
  with compact item-level Personal Money controls, visible privacy selection,
  and expandable notes, labels, activity, recurrence and reimbursement details
- a searchable category picker with parent context and responsive statistics UI

Aggregate writes participate in the same PostgreSQL transaction as ledger
create, update, and void operations. Private transactions do not contribute to
household aggregates. Category statistics retain the source account dimension
so current account visibility/reporting rules are applied when reading them.

## Dashboard and statistics — implemented foundation

The dashboard endpoint returns visible accounts with current balances,
household balances by currency, six months of cash flow, and the latest visible
transactions. Dashboard and Statistics cash flow use the same household report
scope and gross-purchase, refund-receipt and boundary-transfer rules from
[ADR-064](decisions/ADR-064-household-statistics.md). Archived reportable
accounts remain included in history; currencies are never combined. Dashboard
transaction counts retain their existing aggregate definition and include only
transactions through the current UTC date. Statistics uses the same UTC date.

The free Statistics view includes year-to-date category totals and a rolling
12-month cash-flow summary ending on the selected report date. Earlier timeline
months load through the 12-month overview, with directional loading feedback
and an explicit retry. The Premium six-month comparison uses the same elapsed
days in each prior month for an incomplete month, and six full calendar months
for a completed month; shorter months are capped at month-end. Category
spending shows the top 10 categories initially and reveals 10 more at a time;
percentages remain based on the full report total. Category drilldowns show the
selected and applicable comparison periods separately.
Forecasts assume unconfirmed occurrences due today or earlier happen on the
first forecast day; their original due dates remain visible.
Premium report actions appear beside their related Statistics content; free
households see the premium information dialog instead. Premium dialogs identify
the report scope and currency, and the forecast explicitly starts from today.
Purpose goals have their own name, target, currency, optional deadline, and
household or personal owner. They do not require a savings account. A member can
earmark an amount from an eligible account without changing its ledger balance,
or link an existing transfer into the goal. The same account money cannot be
newly allocated to multiple goals beyond its current unallocated balance.
Linked transfers remain intact; their current received amount funds the goal,
and voided transfers cease to fund it. A completed goal may link a posted
expense as a separate purchase. The user chooses which allocated account covers
the purchase, including when a checking or credit card account paid it. Funded
progress remains visible and the expense stays in ordinary expense totals. If
the money is in another account, it stays committed until a matching transfer
from the funding account to the paying account is linked. Edits and voids of
that transfer restore the pending state. The Goals, Accounts, and dashboard
surfaces show reserved and unallocated balances by currency. Allocations can
move atomically between compatible goals; an activity timeline explains the
change. A planned monthly amount provides an estimated completion date and
on-track status. Optional monthly rules allocate only money currently available
and retry after an insufficient-balance night, at most once per month. Shared goal allocations use
household-visible accounts, and private goals are visible only to their owner.
Existing savings-account targets remain supported in Statistics, including
undated targets, but they are separate from purpose goals. Goal scenarios remain
a separate Premium statistics tool.

The dashboard category card shows month-to-date household-reportable expenses using daily aggregates through today (UTC), separate currencies, exact totals, and the largest four direct categories plus Other. Unlike the gross cash-flow report, these category aggregates reflect net item expenses after refunds and exclude boundary transfers; their totals therefore need not match Statistics cash-flow expenses. See [Dashboard category spending](dashboard-category-spending.md).

## Personal Money foundation — in this PR (not yet merged)

ADR-029 formalizes member-specific entitlement separate from financial accounts and reporting. This branch introduces Wallet/Entry persistence, manual Owner grants with operation idempotency, an owner-only wallet read, explicitly linked private charges, and explicit transfer funding purposes. Existing transfer edits/voids and transaction edits/voids append correcting entries. No automatic monthly grants or bank execution is introduced.

Important first-slice limitations: no shared-account charges, no dedicated boundary cash-flow metric, no refund/return settlement, no cross-currency attribution, no wallet snapshot inside a departed household history, and no dedicated Personal Money dashboard outside Household Settings. The initial EN/DE/HU Household Settings allowance controls, private purchase charge form, and transfer funding purpose selector are present, but dedicated end-to-end personal-money browser tests remain needed. These must be resolved before presenting the feature as a complete household finance solution.

## Personal Money Shared Spending & Reconciliation — PR 2 (merged)

This new PR adds ADR-030, shared-account spending attribution, manual refund linkage, private funding returns and entitlement surrender, plus a distinct monthly financial-boundary projection that does not mutate existing categorized income/expense aggregates. UI includes shared purchases, refund/surrender and funding return selection. The complete source and integration checks must pass before merge. Cross-currency matching, automation and scheduled grants remain deferred.

## Monthly Recurring Personal Money — PR 3 (merged)

PR 3 builds on merged manual Personal Money and PR 2 reconciliation. It introduces recurring monthly **entitlement** rules, owner-only lifecycle controls, anchored month-end dates, member-only upcoming grant visibility, an append-only occurrence receipt with database uniqueness, worker catch-up, EN/DE/HU UI and explicit non-transfer semantics. See ADR-031 and docs/personal-money-recurring.md. The feature was merged in PR #18 after migration, PostgreSQL, OpenAPI, browser and collaboration checks.

## Item-Level Personal Money and Transaction Lifecycle — PR 4 (draft)

[PR #19](https://github.com/peterpazmandi/Averio/pull/19) builds on merged PR 3 and ADR-032. This draft introduces optional private per-item partial/full wallet charges on eligible shared/private receipts, stable IDs across transaction edits, privacy-preserving source correction and reversals, an append-only item reference in the member-private ledger, responsive item-level Tailwind controls with EN/DE/HU translations, and authorized archive/restore distinct from financial void. Migration, OpenAPI TypeScript client, PostgreSQL and browser regression checks are part of the PR. The PR must not merge before all checks pass. Dedicated holder-private notification/outbox delivery and member-only hide preferences remain explicitly deferred.

## Verification and CI — implemented

The repository has three executable backend verification suites:

- `tests/Averio.Accounts.Tests` for account domain/application/EF regressions
- `tests/Averio.Transactions.Tests` for transaction domain and EF-model checks
- `tests/Averio.Persistence.Tests` for disposable PostgreSQL integration checks

The PostgreSQL suite creates an isolated temporary database and verifies the
complete migration chain, seeded catalogs, transactional rollback, persisted
transaction details, aggregate and balance changes across create/update/void,
privacy boundaries, stale-write handling, idempotent voiding, and database
optimistic concurrency. It always removes its temporary database.

GitHub Actions now verifies:

- solution restore and Release build
- all three executable backend suites against PostgreSQL 17
- frontend clean install, production build, and repository-wide lint
- deterministic OpenAPI client regeneration

## Canonical UI concept

`docs/ui/averio-ui-concept.html` remains the canonical design reference. It is
a product/UI specification, not evidence that every illustrated feature has
been implemented.

The authenticated mobile header groups language and theme preferences in a
bottom sheet; desktop retains the direct controls. On very narrow screens,
sign-out remains directly accessible as an icon button. The preferences sheet
animates in and out unless reduced motion is requested, and closes on backdrop
click.

## Current boundaries

The following are not yet treated as implemented:

- member removal, leaving and ownership transfer
- advanced recurring schedules, recurring transfers and reminders
- category drag reordering, shared system-category customization, and private categories
- goals
- cross-currency personal-money attribution, bank refund detection and automatic settlement
- historical CSV/XLSX import
- production rollout of AI receipt scanning (disabled by default; provider benchmark and operational gates pending)
- bank connections
- 2FA and social login
- production Worker project

Aggregate repair/rebuild tooling is also not present yet. Current aggregate
maintenance is synchronous and transactional.

## Infrastructure status and target

The target remains Cloudflare for frontend edge/static hosting, AWS EC2 with
Docker Compose for the API and future Worker, Neon PostgreSQL, and ECR where
container images are used. Earlier deployed containers do not represent the
restarted application's current production readiness.

## Recommended next implementation milestone

Verify the two-person beta journey and operational email configuration next. Invitations implement ADR-023 lifecycle security and ADR-024 account cutover with retained, read-only history. Standalone leaving and removal remain deferred. Recurring income/expense execution is implemented in ADR-025 with confirmation by default and an optional separate worker.

## Household settings — 2026-10-05

- Household profile and member directory at `/app/household`, following the canonical UI with EN/DE/HU text, responsive Tailwind cards and light/dark states.
- Members can view their own household's profile, display names, roles and join dates. The directory does not expose login emails or financial data.
- Owner-only settings writes require an expected UUID version; stale requests and database races return localized conflicts. Completed financial onboarding cannot overwrite these settings through the onboarding endpoints.
- Preferred reporting currency changes no ledger amounts or account currencies.
- `AddHouseholdVersion` migration, regenerated OpenAPI client and PostgreSQL regression coverage.
- ADR-023 invitation/joining policy is implemented: owner create/list/resend/revoke, verified email matching, explicit acceptance, full query-cache reset and EN/DE/HU UI/email copy. See [Household invitations](household-invitations.md).

See [Household settings](household-settings.md) for API compatibility and deployment.


## Transfer Management — 2026-09-23

Merged into develop through PR #7 (ADR-018):

- Atomic create, edit and void of paired account movements; preserved history and optimistic concurrency.
- Same-currency and explicitly entered cross-currency settlement amounts, without cash-flow double counting.
- Server-side per-side privacy, hidden counterparty/note redaction and authorized account filters.
- Anchor/as-of-aware balance projection; archived-account void support.
- Generated OpenAPI client, localized EN/DE/HU transfer page, filters, editor and confirmation dialog.
- AddTransfers EF migration, database constraints/indexes and PostgreSQL regression coverage.

Deployment requires explicitly applying the AddTransfers migration. This does not implement bank execution, recurring transfers, fees as part of a transfer, personal-money attribution or FX reporting.



## Category Management — 2026-09-30

Implemented on the category-management feature branch (ADR-019):
- Household custom categories: create, edit, archive and restore; system definitions stay read-only.
- Nested hierarchy with household/type/parent lifecycle validation and optimistic concurrency.
- Localized management page with filters, shared Tailwind cards/dialogs, catalog icons and colors.
- Existing item references preserve category snapshots, including archived assignments, through transaction edits.
- Category validation holds PostgreSQL shared row locks through ledger commit to serialize with archival.
- No ledger deletion, aggregate rewrite, private-category semantics, shared system preference overrides or drag ordering.

### Category preferences follow-up - 2026-10-01

ADR-020 adds database-backed personal category pins (including system categories), localized alphabetical ordering, shared category selectors, and a responsive named icon picker with 240 EN/DE/HU names. Pins always precede eligible unpinned choices; archived assignments remain subject to the existing lifecycle rules.

### Category tree and pin sequence follow-up - 2026-10-01

ADR-021 enables subcategory parents with cycle protection, saved personal pin sequences with stale-write protection, and popup-based hierarchical selectors. Category selection uses the shared AverioDialog and does not expand transaction forms. New migration: AddCategoryPinOrder.


## Personal Activities — 2026-10-03

Activity cards also provide an on-demand transaction chart: daily income/expense bars, a currency selector, horizontally scrollable date labels, and an exact-value table. The private timeline endpoint aggregates all eligible assigned transactions server-side, independently of transaction-list pagination. No additional migration is required for the chart.

Implemented in the activity-tracking change (ADR-022): personal activities, optional dates, close/reopen, exact per-currency income/expenses/net, transaction editor assignment, atomic bulk assignment/removal, and activity-filtered history. Names and assignments remain private to each member; current transaction/account visibility is enforced server-side. Future and voided entries do not contribute to results; corrections still affect closed activities.

Includes the generated OpenAPI client, EN/DE/HU UI, `AddActivities` migration and PostgreSQL regression coverage. Apply the migration explicitly before deploying the API. Expected reimbursements, shared activities, partial allocation and currency conversion remain deferred. See [Activities](activities.md) for use, semantics and deployment.


## Invitation cutover — 2026-10-09

- Averio-branded invitation emails and invitation-aware registration/onboarding, including cross-tab verified-recipient discovery and explicit decline.
- Existing members may join with sole-holder personal account copies and reviewed opening balances; no old transactions or transfers enter the destination. Household-owned/joint accounts stay behind.
- Original financial history and former-holder attribution are preserved. The last-member household is archived, not deleted; departing users receive immutable, private, read-only history snapshots with date-filtered cash flow.
- Owner succession during acceptance, active membership uniqueness, serialized financial writes, exact decimal string contracts and PostgreSQL regression coverage.
- See [ADR-024](decisions/ADR-024-invitation-cutover-and-retained-history.md) and the [deployment guide](household-invitations.md).


## Collaboration verification and polish - 2026-10-11

- Real two-user browser verification against the production API pipeline and an isolated PostgreSQL database, including registration/verification, invitations, privacy, cutover, retained history and session switching.
- Complete financial query/mutation cleanup on logout and membership changes, preserving the mounted current-user observer. CSRF requests cannot restore a token from a previous identity.
- Replacement invitation links opened in the same tab refresh the credential and reset review/consent instead of retaining the previous hash token.
- Localized requester-visible tracked balance explanations on the dashboard and account cards, with EN/DE/HU desktop/mobile and light/dark browser checks.
- CI failure screenshots, browser traces and server logs, plus a release smoke evidence checklist. Provider/inbox and staging checks are recorded separately from automated captured-mail verification.
- No new migration or API contract. See [Collaboration verification](collaboration-verification.md).

Dashboard category card refinements: “This month so far” subtitle; adjacent currency and Expenses/Income selectors; independently ranked top four with a separated Other row; shared green-left-border surfaces across dashboard cards. See `dashboard-category-spending.md` for reporting semantics and browser coverage.

Dashboard category reports now support contextual empty-state actions, simpler expandable help, URL-preserved date/currency/type filters, complete category totals and daily category drill-down. Transaction entry opens with the requested income/expense type.


## Recurring transactions — 2026-10-15

Member-private weekly/monthly/yearly schedules, review/actual amount/skip, opt-in automatic recording, pause/resume/stop, anchored dates, atomic idempotent ledger posting and visible occurrence history are implemented. The EN/DE/HU screens use shared Tailwind cards/dialogs and the canonical design. Apply AddRecurringTransactions explicitly and deploy Averio.Worker for automatic recording. See [Recurring transactions](recurring-transactions.md) for operation, limits and verification.



## Private receipt scanning foundation

Receipt uploads create uploader-only expiring drafts, processed by a leased background worker. Extraction alone never writes ledger transactions. The capture/inbox/review slice adds EN/DE/HU image capture/upload, polling, private image/evidence review, editable fields and category suggestions, explicit account/currency/privacy selection, exact reconciliation and human confirmation through the existing transaction editor. Posting atomically commits the normal ledger/aggregate/optional Personal Money effects and the receipt's unique transaction link and immutable confirmation fingerprint; identical retries return the original transaction, while changed intent conflicts. Temporary image cleanup preserves that link. The feature remains disabled by default; production provider benchmarking, paid quotas, metrics and permanent attachment retention remain PR 3 work. Apply AddReceiptPosting and AddReceiptConfirmationFingerprint before deploying this slice. See [receipt scanning](receipt-scanning.md) and [ADR-035](decisions/ADR-035-receipt-confirmation-request-identity.md).


## Receipt category suggestions (PR 24 follow-up)

- Gemini suggests only from the household expense catalogue, with current-category validation and explicit apply actions.
- Users can opt in to remembering exact merchant/printed-item matches for the household at confirmation. Rules take precedence over model suggestions and commit atomically with the expense; retry identity includes rule-sharing intent.
- EN/DE/HU UI, generated API contracts, EF migration `AddReceiptCategoryRules`, and regression coverage accompany ADR-036. No production migration or live provider benchmark has been run.

## Receipt rollout controls (PR 3)

Household UTC monthly receipt allowances, time-bounded operator-managed paid entitlements, uploader-only exact-photo duplicate warnings, opt-in retained posted photos and content-free metrics are implemented. Posted-photo deletion preserves the financial transaction and immutable confirmation identity. No new schema migration is needed. See [ADR-037](decisions/ADR-037-receipt-rollout-quotas-and-retention.md) and [rollout/benchmark instructions](receipt-scanning.md). Real provider accuracy and production storage checks remain release gates; checkout/billing is not implemented.


## XLSX import review and recovery

Import now includes explicit cross-file overlap decisions, remembered account/category mappings, a completion summary with actual counts, balance reconciliation and partial safe undo. Undo voids eligible records atomically, preserving edited or dependent records and balance references. Batch privacy and exact decimals are maintained. See [XLSX import](xlsx-import.md) and [ADR-038](decisions/ADR-038-import-review-and-safe-undo.md).


## Independent manual deployment control — 2026-11-12

Create release publishes artifacts only. Deploy release selects one environment and a
release tag; successful integration never triggers production. A separate manual production
run validates saved evidence from the supplied successful integration run ID and deploys
the exact tested manifest. See [ADR-040](decisions/ADR-040-independent-manual-deployments.md)
and [deployment instructions](deployment-pipeline.md).


## SSM deployment transport — 2026-11-13

The pipeline PR uses AWS Systems Manager Run Command with separate environment-scoped
GitHub OIDC roles and exact instance IDs. SSH may remain restricted to the operator's
home IP. Manual release creation and independent integration/production dispatches,
including required integration evidence for production, remain unchanged.
Activation requires [SSM setup](deployment-ssm-setup.md); no live deployment or IAM
change is implied. See [ADR-041](decisions/ADR-041-ssm-manual-deployments.md).

## Item refunds — 2026-11-19

Received refunds can be recorded or linked from an existing incoming credit to one item on an ordinary expense. Multiple partial returns are supported per receipt. Refund credits are classified separately from income; expense/category/activity amounts use net costs while dated bank balances retain the original purchase and actual returned-money movements. See [item-refunds.md](item-refunds.md) and ADR-048 for the workflow, migration and current same-account/currency boundary.

## Existing-credit refund reversal — 2026-11-20

Existing recorded/imported credits now restore as independent posted Income when an item-refund link is reversed, preserving original item identity/classification, metadata and import origin. Newly created refund credits still void. Migration `PreserveRefundCreditOrigin` adds private snapshot provenance and an active-only unique credit index; pre-upgrade links remain Unknown and require evidence before reversal. Repeated cancellation, re-linking, Personal Money and privacy are covered by unit/PostgreSQL/browser regression tests. See [ADR-050](decisions/ADR-050-existing-refund-credit-reversal.md).

## Reimbursement payment reconciliation — 2026-11-20

Submitted claims can match whole existing Income credits in their destination account/currency, with multiple receipts, partial/full statuses, remaining totals and retained unlink history. Bank transactions, income/expense statistics, activities and Personal Money stay unchanged. Privacy, import dependencies, late/concurrent retries and active transaction protection apply. AddReimbursementPayments requires compatibility epoch 2; see ADR-052 and mortgage-reimbursements.md. Pooled credits, currency conversion and automatic matching remain deferred.

## Stripe billing delivery (PR3)

The Stripe test-mode backend extends household subscription persistence with durable checkout
reservations, signed webhook IDs, payment verification, renewal recovery/grace, provider cancellation
retries, full refund/dispute revocation and original-payer portal sessions. Generic in-app activation
notices are localized in EN/DE/HU. Checkout/settings UI remains separate. Live charging is disabled;
see `docs/stripe-billing.md` for migration, configuration, sandbox acceptance and ambiguity recovery.

## Stripe production support (implementation candidate, 2026-12-23)

Explicit sandbox/production key and resource validation, independent new-checkout admission, durable contract-3 Checkout return origin, migration/schema epoch 5 and synthetic both-mode regression fixtures are included in the production-support change. Existing billing rules and price remain. Production is not activated; CI, sandbox acceptance, legal/account setup and no-charge checks are required. See [ADR-073](decisions/ADR-073-stripe-production-mode.md) and [production deployment](stripe-production-deployment.md).
