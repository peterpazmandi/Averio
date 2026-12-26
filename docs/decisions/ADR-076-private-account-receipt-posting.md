# ADR-076: Private account selection for scanned receipts

Status: Accepted

## Context

Free households may create and use private accounts for ordinary transactions. Receipt scanning is a separate workflow with its own household entitlement. Its account picker previously allowed recording a scanned receipt to a private account on Free.

## Decision

Keep private account creation, visibility, and normal transaction entry available on Free. In scanned receipt review, show private accounts with the Premium crown, but disable their selection unless the household currently has Premium. The selector explains the restriction and links to the household Premium page. Manual receipt entry uses the normal transaction editor and retains its existing account choices.

At confirmation, the receipt posting handler checks the current household entitlement before recording a scanned receipt to a private account. This protects direct API submissions and changes in subscription status while the review is open. The existing shared receipt rule still permits only household accounts, regardless of Premium.

A saved review that points to a private account remains available after Premium ends, but the account is no longer an eligible choice for posting until Premium returns. The reviewer can choose a household-visible account without losing the item corrections.

## Consequences

No account ownership or privacy changes on downgrade. The new receipt-only capability is `receipts.privateAccount`; the API rejects attempts to confirm to a private account from a Free household with `receipt_private_account_premium_required`.
