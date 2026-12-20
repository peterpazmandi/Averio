# ADR-070: Account balance corrections and change history

Status: Accepted

## Context

The opening balance and its date are fixed when an account is created. The displayed
balance is derived from that starting point and visible posted transactions and
transfers. An incorrect or out-of-sync balance previously had no safe correction
path. Creating a fictitious income or expense would distort financial reports.

## Decision

- An authorized member can set the tracked balance to an actual amount today. Store
  the difference as a dated, signed balance correction; retain the opening balance,
  date, and existing financial entries. Corrections do not count as income,
  expenses, transfers, or goal contributions.
- Corrections affect account balances from their effective date onward. The
  history records the balance visible to the acting member before and after each
  correction. A shared account can display different tracked balances to members
  if their underlying visible entries differ.
- Every active household member may correct a household-scope account. Only its
  holders may correct a personal-scope account, even when it is shared for viewing.
  Archived and departed accounts cannot be corrected.
- Append account creation, later balance corrections, account detail changes,
  archives, and reactivations to an account history. Each entry records the actor
  and time, and corrections also record their effective date and before/after
  amounts. Existing accounts have no retroactive history before this feature.
- Only members who still have authorization to see the account may see its
  history. Personal-scope histories remain available only to holders, including
  after a personal account's visibility changes.
- Corrections and account version changes commit together. The request supplies
  both the account version and the balance the member reviewed. A change to
  either returns a conflict, so a newly posted transaction cannot silently
  change the intended correction. All parts of a balance read use one database
  statement and therefore one committed snapshot. The correction response
  returns the exact committed account version; an editor advances a local
  details draft only when its base version matches the correction's base.
- The correction endpoint accepts a derived reviewed balance wider than an
  editable target, while retaining four decimal places. The stored delta has
  enough precision for the full supported reviewed range and opposite-signed
  target. Conflict recovery accepts exactly the balance displayed to the user;
  a successful correction remains successful if the later detail refresh fails.

## Consequences

Account balance calculations include corrections without changing cash-flow
statistics. The account detail view shows its change history. Historical
transactions remain intact, and older account history is unchanged.
