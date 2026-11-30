# ADR-059 — Opt-in notification email digests

Status: Accepted

Date: 2026-11-30

## Context

ADR-058 established a private, authorized inbox for reimbursement and recurring reminders. Email can help when someone has not opened Averio, but a message may be read by someone else who can access the mailbox. Repeating a scan every minute would also undo the database-read reduction in PR #47.

## Decision

- Keep in-app action reminders available independently of email. Email is **off by default**, requires a confirmed address and explicit user opt-in, and can be disabled separately for reimbursement and recurring reminders. Preferences belong to the user, across their households.
- At 09:00 Europe/Budapest, the Worker runs one daily batch, using the existing notification rows rather than polling claim and rule tables. Only unresolved, unread, undismissed entries without a previous email send are candidates. It rechecks active membership and current target visibility with the inbox authorization policy before delivery.
- Send **at most one digest per recipient per Budapest calendar day**. The message includes only the number of eligible actions and a link to the authenticated inbox. It never contains household names, merchants, amounts, target IDs or claim details. The recipient's preferred UI language determines the email copy.
- Claim the daily `(recipient, date)` key in PostgreSQL before contacting the provider. Mark included occurrences sent after provider acceptance. A Worker restart cannot repeat a normal day's send. A failed or interrupted attempt is eligible again on the next day; a crash after provider acceptance but before recording it can result in one repeated reminder on the next day. This is acceptable for a generic reminder, and is logged without financial content.
- The production Worker must have Brevo provider configuration, key, sender address, frontend base URL and email logo URL. If its production email configuration is missing, it must neither claim a digest nor mark any occurrence sent. The API's email settings alone do not configure the separate Worker.

## Consequences

There is one scheduled email scan each morning and no notification database timer during the day. An action created after the morning send waits until the next morning. Notifications already read, resolved or made inaccessible are excluded. The morning schedule uses a fixed Budapest time; individual time zones, quiet hours, push and finer frequency controls require a subsequent decision. The unique daily claim favors avoiding repeat email after a restart over same-day retries after failure.
