# ADR-063 - Optional household activity previews on this device

Status: Accepted

Existing subscriptions use the generic lock-screen message. A signed-in recipient can explicitly allow actor names and household activity on one browser profile. The device stores the consenting Averio user ID and clears consent on disable or logout.

The encrypted push still carries only an inbox ID and culture. For an opted-in browser, the service worker requests a short-lived, authenticated, non-cacheable preview. The API checks inbox ownership, active membership, unread status and current target visibility. It returns the activity type and the acting member's display name for household transaction and transfer events. A missing name is rendered as “Someone”. Amounts, merchants, account names and target IDs are excluded. The browser checks that the returned recipient matches the device's consent before displaying details.

Private mode, reminders, expired sessions, inaccessible events, failed requests and timeouts use the generic message. Tapping either version opens the same authenticated inbox entry.
