# ADR-065 Successful receipt scans consume the monthly allowance

Status: Accepted

Date: 2026-12-11

## Context

Failed receipt extraction currently consumes the same monthly allowance as a usable result. The user has explicitly changed this product decision: failed scans must not count.

## Decision

This supersedes only ADR-037's rule that failed scans consume monthly quota. Other rollout, privacy, retention and entitlement decisions remain in force.

Uploading, queued and processing scans reserve one household slot under the existing admission lock. Automatic provider retries and operation-ID replays share that reservation. A Ready result consumes the slot permanently within its upload's UTC month, including after posting, discard, expiration or photo deletion.

Failed extraction releases the reservation. Failed rows remain excluded after discard and cleanup because their failure code survives those transitions. Live uploads reserve until their existing settlement deadline; interrupted uploads release capacity when that deadline passes, without waiting for nightly physical cleanup. Expired unfinished jobs and final-attempt jobs with expired leases also release capacity.

Discard and cleanup stamp a failure code on unfinished work before clearing its status/draft, preserving the distinction between an unsuccessful reservation and a discarded successful result. Historical Failed rows and discarded failures with retained failure codes are excluded immediately by the query; no migration is needed. Historical discarded rows with attempted processing and no failure code retain their existing charge because their cleared drafts cannot prove a failure.

The same timestamped query serves capabilities and locked admission. Pending work still prevents concurrent uploads from exceeding the limit. The daily upload limit remains an independent abuse control and includes attempts. Operational attempt metrics retain their existing meanings.

The frontend refreshes capabilities once when it observes a completed scan state, including failure, so an exhausted monthly allowance becomes usable again without a full reload. EN/DE/HU copy explains successful usage, temporary reservations and released failures.

## Verification

PostgreSQL regressions cover permanent failure, retry exhaustion, repeated provider attempts, interrupted uploads, discard/cleanup after failure, successful discard, and concurrent admission into a released last slot. The browser suite verifies allowance refresh on an asynchronously failed scan.
