# ADR-075: Server-saved and explicitly shared receipt reviews

Status: Accepted

## Context

Long receipts take more than one session to review. Device-local corrections cannot follow a user to another device or let another household member continue. Earlier receipt decisions kept scans private to the uploader and review corrections transient until posting.

## Decision

Save receipt review corrections in the receipt scan row on the server. A separate nullable review version protects concurrent edits without changing the scan version used for posting. Only a Ready, unexpired receipt may accept review updates. A stale review version returns a conflict; clients preserve their unsaved corrections and ask the user to reopen the latest review. Posting, discarding and expiry clear the saved review.

Scans remain private to the uploader by default. The uploader may explicitly share a Ready receipt with their current household. Sharing grants active members access to the receipt photo, extracted lines and saved review, and permission to finish and post it. Only the uploader may discard, change sharing or delete the saved photo. Sharing can be revoked while the review is Ready or after posting. A departed uploader's receipt is no longer visible to other members.

When a previously private review becomes shared, its personal account selection, Personal Money allocation, inapplicable labels and activity association are removed before any member can read it. A selected active household account is retained, together with the reviewed item keys, amounts, categories, checked-item signatures, dates, totals and discount assignments. The uploader can save the current editor state and proceed to the explicit sharing confirmation directly from the review. The handoff does not create another scan or expose any unshared review. Shared review updates use only household-scope accounts, retain authorized household/account labels, and do not save Personal Money or private activity associations. Review state is structurally validated before persistence; schema version 1 allows incomplete monetary input. Posting a shared receipt requires a household account and household transaction visibility, with no Personal Money charge. The resulting transaction then follows normal transaction authorization.

This changes the uploader-only access decision for explicitly shared receipts in ADR-035 and ADR-037. Receipt quota accounting and upload idempotency remain bound to the uploader and household. The receipt badge counts Ready scans visible to the current member.

## Consequences

Deploy `AddReceiptReviewProgress` before the updated API. A saved review is temporary financial content with the same retention and authorization boundaries as the scan. No review corrections become ledger entries until explicit confirmation. A sharing change rotates the scan version so stale posting attempts fail safely.
