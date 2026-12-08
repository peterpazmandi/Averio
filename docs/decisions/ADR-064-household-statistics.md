# ADR-064 · Household statistics and Premium beta access

**Status** Accepted for the statistics beta.

## Reporting scope

The household view reads posted household-visible transactions on accounts participating in household reports. The personal account view reads posted transactions visible to the current holder on their personal accounts. Each report uses one currency. Transfers between accounts in scope cancel out. A transfer across the reporting boundary contributes only its in-scope leg, aggregated without counterparty details.

Cash flow counts the gross purchase on the spending date and incoming money on its receipt date. Category drilldowns therefore use original receipt-item amounts. The Money back panel shows today's recovery status for purchases in the chosen period. It applies the existing refund visibility and claim-owner policy. Wallet entitlement, usage and rollover come from the member's Personal Money ledger.

A household can designate a dedicated savings account as a goal by setting a positive target. Its name identifies the goal. The current links classify historical contributions as incoming transfers, excluding transfers between linked goal accounts within the reporting scope. Editing a target changes planning metadata. Account write permissions and optimistic concurrency also apply to this change.

## Premium access and reminders

Until billing is available, operators grant Premium to individual households through the **API and Worker** environment. Set `Statistics__PremiumHouseholds` to a comma-separated list of household UUIDs. An omitted or empty value gives every household Free access. Recreate the containers after changing their environment. The API checks active household membership and Premium access for review, comparison and forecast requests. All household members receive the same plan.

A review reminder is an individual opt-in stored on the current membership. The inbox and nightly reconciliation make one reminder available after a subscribed calendar month closes in Europe/Budapest. The previous month's reminder expires when the next review becomes available. Reminders respect device push preferences. Financial details stay off the lock screen.

Saved comparisons store date ranges, category selection and report name on the device, scoped by user, household, reporting scope and currency. Exports are generated on demand from the figures visible to that member. Forecasts start from the tracked balance as of today and include the member's visible recurring rules, with optional additional daily spending. Goal scenarios calculate completion dates from hypothetical monthly contributions.
