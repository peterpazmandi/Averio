# ADR-066 Receipt-level vouchers and net category spending

Status: Accepted

Date: 2026-12-11

## Context

A promotional voucher can reduce the receipt total without belonging to one product. Assigning it to an arbitrary item distorts category expenditure and refund limits. The user selected net category spending with a separate before-voucher/savings/net breakdown during review.

## Decision

Each extracted Discount row can target a specific item or the whole receipt with explicit eligible items. Whole-receipt scope is a deliberate user choice; a word such as voucher is insufficient to identify either its scope or whether it is a discount. Deposits are excluded from eligibility by default and can be included explicitly. Recognizable product target controls may be prefilled without applying an unmatched voucher.

Restore previously tracked deductions before replacing assignments. Apply all product discounts first, then allocate receipt-level vouchers in proportion to eligible post-product-discount prices. Group voucher rows with identical eligibility, so splitting or reordering vouchers cannot change their combined rounding. Different eligibility groups use the same pre-voucher weights. Reject invalid/missing targets, empty/duplicate eligibility, unsupported currency precision, nonpositive resulting items, or any mismatch with the reviewed receipt total.

Use integer arithmetic and largest remainders: whole forints for HUF and cents for EUR/USD. Stable receipt item order breaks remainder ties. Shares sum exactly to the voucher amount. Price corrections remain in the restored base; reallocation is previewed before being applied. Updating assignments never subtracts the old discounts twice and requires renewed confirmation.

Save only positive net item prices through the existing receipt-posting path. The ordinary transaction total, account cash flow, category aggregates, allowances and item-refund limits therefore use actual paid expenditure. Do not create a negative voucher item, an income transaction, or a separate discount spending category. For the example: gross items 4,253 Ft minus product discounts 138 Ft minus vouchers 1,100 Ft gives category expenditure of 3,015 Ft.

Keep the original Discount observations visible during review. Show pre-voucher prices, voucher shares/savings, categories and net item amounts in an allocation preview, localized in EN/DE/HU. This change does not add persisted historical gross-spending or voucher-savings analytics; that would require explicit discount metadata and a separate privacy/reporting design. Existing posted transactions are unchanged.

A previously purchased gift card is payment from another financial asset, not a reduction in purchase price. Explicit gift-card tender remains Payment evidence and is excluded from expense items/discount allocation. The extraction prompt distinguishes tender from promotional deductions; its output remains subject to human review. Full multi-tender/gift-card-account accounting is outside this receipt-discount change.

## Verification

Exact-decimal tests cover product-first allocation, the 3,015 Ft example, multiple categories, voucher splitting/order, eligibility changes, deposits, currency minor units, stable ties, large values and repeated application. Browser fixtures cover EN/DE/HU, light/dark and mobile/desktop preview/edit/confirmation with only net item prices submitted. PostgreSQL receipt posting checks day/month/year account and category aggregates and idempotent confirmation.
