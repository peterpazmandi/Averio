# Integration database reset

This manual workflow removes all Averio users and household data from integration, including financial data, custom categories, MFA/passkeys and push subscriptions. System categories, icons, EF migration history and data-protection keys remain. Receipt and profile files in S3 are not removed. It does not run migrations.

## Configure

In GitHub Settings > Environments > integration, configure:

- Secret `INTEGRATION_RESET_DATABASE_URL`: a libpq PostgreSQL URL with `sslmode=verify-full` for the integration branch/database. This role needs TRUNCATE, DELETE and SELECT on the affected tables. Use an appropriately restricted role.
- Variable `INTEGRATION_RESET_DATABASE_HOST`: the exact hostname from that URL.
- Variable `INTEGRATION_RESET_DATABASE_NAME`: the database name.

Independently verify that these point to integration, not production. Matching the configured hostname and database is a guard against mistakes, not proof of environment identity. Configure integration environment reviewers and branch restrictions if available. GitHub-hosted runners must be able to reach Neon, and the runner must trust the TLS certificate chain. The workflow logs no connection string.

## Run

Verify a restorable backup. Stop integration API and worker and prevent deployments or other writers until the reset completes. In Actions, select **Reset integration data** on develop, run **preview**, and inspect the counts and status. Preview executes the real operations inside a transaction and rolls back; it takes locks. Run **reset**, enter `RESET INTEGRATION`, and confirm the backup checkbox. Check the result; then restart the API and worker and verify registration and onboarding. Users must set up MFA, passkeys and push again.

The table inventory and latest migration are deliberately pinned to 20261218135910_StripeEndiveCheckoutContract. If either changes, the workflow fails closed. Review all new tables, relationships, and global data and update the SQL and tests before use. RESTRICT prevents implicit cascading to other tables. An error rolls back the transaction; if a run is cancelled or its result is unknown, check the database before retrying. Do not run deployment and reset concurrently.
