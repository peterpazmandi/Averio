# ADR-073: Household plan and personal purchase navigation

Status: Accepted
Date: 2026-12-19
Refines: ADR-070 presentation and navigation; billing authority is unchanged

The Premium page combines current household access, receipt usage, relevant paid dates and the Free/Premium comparison into one Household plan card. Mark the current plan in the comparison. Omit absent paid dates for Free households. Keep payment recovery, cancellation, grants, consent and verified checkout behavior. Billing-manager setup follows the plan card.

My purchases is a separate entry in the Profile section menu and its mobile picker. Remove the global shortcut from Premium; show Manage my subscription in the plan card only for the current purchase's original payer. The header avatar links to Profile.

Keep `/purchases` authenticated and independent of household membership. Render it in AppShell with the shared profile navigation when onboarding is complete and a current household exists. Otherwise retain the standalone account page. The fallback must not load household records or redirect a former payer into household setup before they can manage their purchase. Purchases queries remain user-scoped, never filtered by the selected household.

The empty state explains that only personally paid subscriptions appear, while another member's payment can provide household Premium. Provide one contextual household-plan action for active members and one onboarding return for users without a household.

Validate real route transitions, profile menu/picker selection, app-shell retention, former-payer isolation, payer-only plan links, localized EN/DE/HU desktop/mobile layouts, and the existing payment/recovery flows. This change requires no API or database migration.
