# ADR-079 Receipt extraction providers

Status: Accepted

## Context

Receipt prices can drift across quantity lines. A single provider can also be unavailable. A failed second reading previously left a draft that looked fully checked.

## Decision

Keep one API-owned durable extraction job and a common validation boundary. Gemini remains the default. Operators may explicitly choose OpenAI or authorize a second provider for transient initial failures. Keep fixed HTTPS endpoints, per-request credentials, no redirects and a bounded response. Separate untrusted household catalogue data from instructions. Verification is a second reading of the same receipt, limited to two calls per attempt including failover. Preserve conflicting observations for human review.

## Consequences

No schema change or automatic ledger write. An alternate provider expands the set of possible processors and requires privacy review before rollout. Retried requests can add cost. Aggregate token, reconciliation and correction metrics help compare runs without collecting receipt text. See [receipt operations](../receipt-scanning.md) for rollback and benchmark requirements.
