# Notification email deployment

Deploy the database migration `20261130100000_AddNotificationEmailPreferences` before the matching API and Worker. Existing users start with email disabled. The API serves their preferences; the Worker performs the actual morning send.

The Worker container must receive the following settings in both integration and production Compose environments, in addition to its existing database connection:

| Environment key | Meaning |
| --- | --- |
| `Email__Provider` | `Brevo` for live delivery. |
| `Email__BrevoApiKey` | Brevo transactional API key, supplied from the existing protected environment file. |
| `Email__SenderEmail` | Verified Averio sending address, such as `support@averioapp.com`. |
| `Email__SenderName` | `Averio`. |
| `Email__FrontendBaseUrl` | The frontend for that environment; use the integration frontend URL for integration. |
| `Email__LogoUrl` | Public HTTPS URL for the Averio email logo. |

Do not assume the API container's email settings are inherited by the Worker. If the production Worker is missing provider, key or sender, it logs an error and leaves pending digests unclaimed. In Development, the existing development sender logs a generic email instead of contacting Brevo.

To verify integration, sign in with a verified email address, enable email reminders in **Notifications → Email reminders**, create one due recurring or reimbursement task, and wait for the 09:00 Europe/Budapest job (or restart the Worker once after 09:00 to catch up). Confirm one generic email arrived, without financial details. Restarting the Worker on the same calendar day must not send another digest. If the task is read, resolved or no longer visible before the job runs, no email should be sent.
