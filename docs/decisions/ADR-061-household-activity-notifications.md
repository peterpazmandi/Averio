# ADR-061 — Household activity notifications

Status: Accepted

Date: 2026-12-02

## Context

ADR-058 created recipient-owned reminder rows and deferred ordinary transaction events. ADR-060 delivers private realtime refresh hints. Household members also need to know when another member creates or changes a household-visible transaction or a transfer they can see. A transfer may expose only one side to a recipient, and an Owner must not receive private-account details merely because of their role. This ADR supersedes ADR-058's no-ordinary-transaction-event rule for the four explicitly listed household activity events; its other privacy and recipient rules remain in force.

## Decision

Persist `HouseholdTransactionCreated`, `HouseholdTransactionUpdated`, `HouseholdTransferCreated` and `HouseholdTransferUpdated` in the same database transaction as the financial mutation. The existing per-recipient notification row is the durable event. The occurrence key is unique to the successful mutation; rejected stale edits and retries create no event. Send a payload-free SignalR hint after commit, with the authorized HTTP inbox as the recovery path if the process stops between commit and delivery.

Exclude the actor. For transactions, notify active household members only when the new state is posted, household-visible and readable through the normal transaction access query. A private transaction never generates a household activity event. For transfers, notify each active member who can see at least one account side under the existing transfer visibility policy. A transfer with one private side has a generic label and target ID only; its destination page redacts the hidden side. Recheck live membership and target access on every inbox/count/read request. If the underlying target becomes inaccessible or void, the old event disappears from the authorized view. Ordinary event rows are not removed by due-reminder reconciliation.

Recurring due and blocked reminders remain creator-only. An edit, manual confirmation or blocked automatic posting reconciles that creator after commit, making an actionable reminder visible and signaling their tabs without a timer. The nightly maintenance remains the fallback for dates advancing without a mutation. A successful automatic or manually confirmed household transaction follows the same household recipient policy.

These activity events are in-app only. Email preferences remain scoped to actionable reimbursement and recurring reminders. No amount, merchant, note, private account name or counterparty identity is stored in the notification payload. The destination performs full authorization and uses its target filter.

## Consequences

Notifications are durable and transactionally coupled to financial mutations; SignalR delivery remains best effort. Writes add recipient checks and inserts, proportional to the household's active membership rather than a background polling interval. The inbox displays only the currently authorized view, including after household departure or visibility changes.
