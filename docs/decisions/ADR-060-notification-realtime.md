# ADR-060 — Private realtime notification hints

Status: Accepted

Date: 2026-12-01

## Context

ADR-058's authorized HTTP inbox is durable, but a second browser tab and a connected household member do not learn about new or resolved reminders until a subsequent read. Polling the unread count every minute would repeatedly reconcile against financial tables. The API and nightly Worker run in separate processes.

## Decision

Use an authenticated ASP.NET Core SignalR hub at `/hubs/notifications`. A server event named `NotificationChanged` has no payload. Send it only to the authenticated recipient's normalized user ID, never a household group. The browser invalidates that user's cached household count and list queries and fetches the active authorized HTTP resources. One connection remains open as the user switches households. A hub connection cannot read or change notifications; existing server authorization remains authoritative.

Publish only after a committed inbox reconciliation actually creates or resolves rows, or after a read or dismiss operation changes them. The Worker sends a best-effort HTTP wakeup to the API for each changed recipient using a long shared secret. The internal endpoint relays the same per-user hint; it never includes financial details. The Worker and API share `Notifications__WorkerSignalKey`, and the Worker sets `Notifications__ApiBaseUrl` to the private Docker service address. Without those settings, nightly updates still appear on the next authorized HTTP read. No periodic notification database read, persistent PostgreSQL listener or SignalR backplane is introduced.

Only WebSockets are allowed; long polling would generate repeated HTTP and authentication traffic. If WebSockets are unavailable, the initial count request and normal focus refresh still recover missed hints. SignalR reconnect triggers a query invalidation. The client retries a failed initial connection without making database requests. The backend treats sending failures as nonfatal; the inbox commit is never rolled back because a client is offline.

## Security and operations

The hub requires the existing cookie authentication and allowed frontend origins. User IDs are normalized for SignalR's recipient mapping; no client-supplied recipient is accepted. The Worker wakeup endpoint rejects requests without the matching secret, uses constant-time comparison and is excluded from OpenAPI. Configure a random key of at least 32 characters on both containers and restrict the internal endpoint to the container network at the proxy when practical. The single API instance currently hosts connections; if the API is scaled horizontally, the Worker must notify every instance or a shared backplane must be chosen first.

## Consequences

The usual connection costs one SignalR negotiation, with no ongoing count poll. Database reads occur on initial load, focus, reconnect and genuine notification changes. Finance changes that do not reconcile the inbox immediately are still discovered by the existing authorized reads or nightly Worker; extending mutation-triggered reconciliation is separate work. The realtime signal is never a source of financial truth.
