# ADR-074 Fully discounted receipt lines and manual discounts

Status: Accepted

Date: 2026-12-21

## Context

ADR-066 rejected a discount assignment that left any item at zero. A printed
charge cancelled by a promotion (for example a basket charge) is a valid
receipt. The user explicitly requested full-price discounts, deposit category
memory, actionable reasons for disabled receipt actions, and discounts and
vouchers during manual expense entry.

## Decision

Keep fully discounted items and their original amounts visible in the review.
Only an item whose zero net amount is explained by an applied negative discount
may reconcile; an unexplained zero or negative amount remains invalid. Exclude
zero-net lines from the posted transaction since ledger items must be positive.
Any other positive item must remain, and the total must reconcile exactly.
Consequently zero-net lines have no category expenditure or refund entitlement.

Treat receipt deposits as eligible for explicit household category memory using
the same exact merchant and original printed line rule as products. Extraction
must keep printed positive surcharges even if a later discount cancels them.
Show concrete reconciliation and target problems where disabled actions occur.

During manual expense entry, allow item discounts and proportional receipt-wide
vouchers using the same calculation as scanned receipt review. Require applying
the allocation before saving. Save net positive expense items. Gross prices and
voucher labels remain review-only and do not become persisted ledger metadata.
Gift cards used as payment are outside this discount flow.

This explicitly supersedes ADR-066's nonzero requirement; its other allocation,
privacy and net reporting decisions remain in effect.
