# ADR-073 — Explicit Stripe production mode and purchase admission

Status: Accepted design for this implementation candidate; deployment requires separate readiness approval.
Date: 2026-12-23

## Context

ADR-072 established the Endive API and sandbox-only Checkout contract. Live charging needs explicit environment checks, financial verification and a safe sales pause. The prior request reconstructed redirect URLs from mutable settings after ambiguous provider creation.

## Decision

- Retain standard Stripe Billing, hosted Checkout, Customer Portal and Tax; no Managed Payments migration. Offer remains USD 9.90 monthly inclusive, no trial. Original payer, household authority, grace, cancellations, risk handling and independent grants remain.
- Billing is off by default. Enabled production requires matching live secret/restricted key, live resources and exact HTTPS averioapp.com origin. Sandbox uses test keys and non-production origin; separate databases/accounts/configuration. Mode and authenticated identity are verified throughout resource access, including InvoicePayment list entries and embedded prices; historical Event data is refetched rather than trusted.
- NewCheckoutsEnabled separately gates purchase creation and hosted URL exposure. Enabled production defaults to no new purchases; enabled sandbox retains existing default unless explicitly paused. Existing processing and original-payer portal remain enabled. Previously issued hosted URLs may remain payable until expiry or cancellation; pause is not a retroactive Stripe cancellation.
- Contract 3 persists the normalized original frontend origin alongside the immutable price, attempt identity and existing idempotency key before provider creation. Replays use identical parameters. Unknown contract 1/2 or expired-window attempts require review, never a speculative new creation. Known sessions continue reconciliation. The contract must be versioned again if request parameters change.
- Preserve environment-scoped histories and deduplication; do not relabel. Deployment schema epoch 5 prevents old writers from replaying incompatible checkout contracts. Migration adds nullable origin without rewriting historical records.

## Consequences

Live onboarding, genuine tax registrations, legal seller/policies, restricted-key permissions, exact host mappings, and sandbox/production acceptance are operator gates. Authenticated retrieval checks resource ownership in the configured account; operator must verify it is the intended legal account. No provider network preflight at startup, so a provider outage does not prevent the rest of the app from starting. New checkout validates live offer and portal configuration before reservation; portal validates configuration before session creation. See [production runbook](../stripe-production-deployment.md).

This supersedes only ADR-072's sandbox-only restriction and previous checkout request contract; the explicit Endive version and financial verification stay unchanged.
