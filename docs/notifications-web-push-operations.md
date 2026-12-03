# Web Push setup and integration test plan

## VAPID key generation

Generate a new key pair separately for each environment. With Node.js, run this once in PowerShell; store the output directly in the environment's secret manager and do not save it in the repository:

```powershell
node -e "const c=require('node:crypto').createECDH('prime256v1'); c.generateKeys(); console.log('PublicKey='+c.getPublicKey('base64url')); console.log('PrivateKey='+c.getPrivateKey('base64url'));"
```

Set the subject and public key on the API. Set all three values on the Worker; it needs the private key to sign VAPID requests:

```text
Notifications__WebPush__VapidSubject=mailto:support@averioapp.com
Notifications__WebPush__PublicKey=<environment-specific public key>
Notifications__WebPush__PrivateKey=<matching environment-specific private key>
```

Do not reuse one pair across local, integration and production. Never put the private key in `appsettings.json`, the frontend's `VITE_*` settings, Cloudflare Pages variables, GitHub workflow output, or logs.

## Local development

1. Use HTTPS locally when testing phone delivery. Browser Web Push requires a secure context; `localhost` is also treated as secure for desktop-only development.
2. Set subject/public values as process environment variables or user secrets for `apps/Averio.Api`. Set subject/public/private values for `apps/Averio.Worker`. Do not set them in tracked JSON settings.
3. Use the same local pair in both processes. Only the Worker receives the private key.
4. Sign in, open Notifications → Preferences, enable a Web Push category, then enable the current device. Permission is requested only after the button tap.

## Integration

1. Generate a dedicated integration VAPID pair.
2. Store all three settings in `/etc/averio/.env.integration` on the integration EC2 instance.
3. Ensure `/etc/averio/compose.integration.yml` passes subject/public key to `webapi` and all three settings to `worker`. The public key is exposed through the authenticated API's public-key route; the private key must reach only the Worker.
4. Restart the integration compose project after changing environment values. No additional GitHub Actions secret is needed when the values are provisioned on the host.
5. Test using `https://integration.averioapp.com` (or the configured integration frontend URL) and its matching HTTPS API. Do not test production subscriptions against integration.

## Production

1. Generate a separate production VAPID pair.
2. Store all three settings in `/etc/averio/.env.release` on the production EC2 instance.
3. Ensure `/etc/averio/compose.release.yml` passes subject/public key to `webapi` and all three settings to `worker`. The API public key and Worker private key must match exactly.
4. Restart the production compose project after changing environment values. Do not add these values to the release artifact, Cloudflare Pages or GitHub Actions logs.

## Integration verification plan

Run against an isolated integration database with two household members (A and B), and use a browser profile or device for each subscription:

1. **Defaults and multiple devices:** verify A's email preferences are unchanged and both push category flags default off. Enable push on A's phone and desktop separately; confirm two subscriptions are stored and each can be removed independently. A preference change must not enable email.
2. **Two-member household events:** B creates then updates a household-visible posted transaction. A receives one generic push per active device, and B (the actor) receives none. Tapping the push opens A's authorized, focused inbox item and Review reaches the filtered transaction.
3. **Recurring and reimbursement reminders:** create eligible reminder rows for A with each category enabled; verify A receives generic pushes on all subscribed devices. Disable only reminders and verify household activity still arrives.
4. **Denied permission:** deny browser permission and attempt enable. Verify no subscription is stored, the UI explains how to change browser permission, and in-app inbox plus SignalR continue working.
5. **Offline device and recovery:** disconnect the phone or stop the Worker while a notification is committed. Verify the financial mutation succeeds, the outbox row remains pending, restart the Worker / reconnect the device, and verify bounded delivery. Force transient provider failure to verify retry timing and terminal handling.
6. **Private transaction:** B posts a private transaction and A must receive no event, inbox row, push, or badge change.
7. **Shared/private transfer:** B creates and updates a transfer with one shared and one private side. A may receive a generic household transfer notice if visible under ADR-061; lock-screen copy and payload reveal no private side, amount or account name, and the destination redacts that side.
8. **Revocation and invalid endpoints:** unsubscribe from a device and confirm the server subscription is removed. Revoke permission or use an expired endpoint; verify 404/410 removes only that endpoint and does not retry indefinitely.
9. **Restart and duplicate safety:** stop the Worker after it claims a row, restart after the lease expires, and verify recovery. For a multi-device partial failure, verify duplicate suppression by notification tag where supported and that the failed endpoint receives its retry.
10. **iPhone/iPad:** on iOS/iPadOS 16.4+, verify a normal browser tab gets the Home Screen install guidance; add Averio to the Home Screen, open its icon, tap enable, allow the permission prompt, then test lock-screen delivery and tap-through.

## Platform references

- [Apple: Sending web push notifications in web apps and browsers](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)
- [WebKit: Web Push for Web Apps on iOS and iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
