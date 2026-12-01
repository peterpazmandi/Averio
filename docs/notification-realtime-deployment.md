# Notification realtime deployment

After deploying the API and Worker from the same release, set these values on both integration and production compose environments:

| Container | Environment variable | Value |
| --- | --- | --- |
| API | `Notifications__WorkerSignalKey` | Same random secret of at least 32 characters as the Worker |
| Worker | `Notifications__WorkerSignalKey` | Same random secret as the API |
| Worker | `Notifications__ApiBaseUrl` | `http://webapi:8080` on the compose network |

Add the keys to the containers' `environment` entries in `/etc/averio/compose.integration.yml` and `/etc/averio/compose.release.yml`, and store the secret in the corresponding restricted environment files. For example, generate it locally with `openssl rand -hex 32`. Do not put its value in Git. Restart both services to activate the Worker wakeup path.

Allow browser connections to `/hubs/notifications` through the existing API hostname, including WebSocket upgrades and the SignalR negotiate request. Keep the existing credentialed frontend CORS origins. A WebSocket connection is not a database connection. No migration is needed. If the internal Worker wakeup cannot reach the API, the Worker logs a warning; the next authorized inbox read still converges.
