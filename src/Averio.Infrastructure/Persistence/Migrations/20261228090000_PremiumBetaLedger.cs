using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261228090000_PremiumBetaLedger")]
public sealed class PremiumBetaLedger : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE TABLE premium_beta_requests (
                id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
                requester_id uuid,
                environment text NOT NULL CHECK (environment IN ('sandbox','production')),
                requested_at timestamptz NOT NULL,
                approved_at timestamptz,
                expires_at timestamptz,
                revoked_at timestamptz,
                withdrawn_at timestamptz,
                declined_at timestamptz,
                question_shown boolean NOT NULL DEFAULT false,
                report_used boolean NOT NULL DEFAULT false,
                FOREIGN KEY (household_id, requester_id) REFERENCES household_members(household_id,id),
                CHECK (num_nonnulls(approved_at, withdrawn_at, declined_at) <= 1),
                CHECK ((approved_at IS NULL) = (expires_at IS NULL)),
                CHECK (approved_at >= requested_at AND expires_at > approved_at),
                CHECK (revoked_at IS NULL OR (approved_at IS NOT NULL AND revoked_at >= approved_at)),
                CHECK (withdrawn_at >= requested_at AND declined_at >= requested_at)
            );
            CREATE UNIQUE INDEX ux_premium_beta_pending ON premium_beta_requests(household_id, environment)
                WHERE approved_at IS NULL AND withdrawn_at IS NULL AND declined_at IS NULL;
            CREATE INDEX ix_premium_beta_history ON premium_beta_requests(household_id, environment, expires_at);
            CREATE INDEX ix_premium_beta_requester ON premium_beta_requests(household_id, requester_id);

            -- Serialize operator decisions with application writes and recheck the selected request.
            CREATE FUNCTION approve_premium_beta(request_id uuid, target_environment text, starts_at timestamptz DEFAULT statement_timestamp())
            RETURNS timestamptz LANGUAGE plpgsql AS $$
            DECLARE
                home uuid;
                ends_at timestamptz;
            BEGIN
                SELECT h.id INTO home FROM households h JOIN premium_beta_requests r ON r.household_id = h.id
                WHERE r.id = request_id AND r.environment = target_environment AND h.archived_at_utc IS NULL
                FOR UPDATE OF h;
                IF home IS NULL OR EXISTS (
                    SELECT 1 FROM billing_checkouts WHERE household_id = home AND environment = target_environment AND open
                ) OR EXISTS (
                    SELECT 1 FROM household_subscriptions WHERE household_id = home AND environment = target_environment
                      AND is_current AND status <> 'Revoked'
                      AND (status <> 'Canceled' OR paid_through > starts_at)
                ) OR EXISTS (
                    SELECT 1 FROM premium_beta_requests WHERE household_id = home AND environment = target_environment
                      AND expires_at > starts_at AND revoked_at IS NULL
                ) THEN RETURN NULL; END IF;
                UPDATE premium_beta_requests SET approved_at = starts_at, expires_at = starts_at + interval '720 hours'
                WHERE id = request_id AND approved_at IS NULL AND withdrawn_at IS NULL AND declined_at IS NULL
                RETURNING expires_at INTO ends_at;
                RETURN ends_at;
            END $$;
            REVOKE EXECUTE ON FUNCTION approve_premium_beta(uuid,text,timestamptz) FROM PUBLIC;

            -- Preserve unresolved pre-release requests. Old configuration-only grants
            -- have no reliable start date and cannot establish survey eligibility.
            INSERT INTO premium_beta_requests(household_id, requested_at, environment)
            SELECT id, premium_beta_requested_at, 'sandbox' FROM households
            WHERE premium_beta_requested_at IS NOT NULL AND archived_at_utc IS NULL;
            ALTER TABLE households DROP COLUMN premium_beta_requested_at, DROP COLUMN premium_beta_first_viewed_at;
            ALTER TABLE household_members ADD COLUMN premium_interest_declined_at timestamptz,
                ADD CONSTRAINT ck_premium_response CHECK (num_nonnulls(premium_interest_at, premium_interest_declined_at) <= 1);
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            ALTER TABLE households ADD COLUMN premium_beta_requested_at timestamptz, ADD COLUMN premium_beta_first_viewed_at timestamptz;
            UPDATE households h SET premium_beta_requested_at = r.requested_at FROM premium_beta_requests r
            WHERE r.household_id = h.id AND r.approved_at IS NULL AND r.withdrawn_at IS NULL AND r.declined_at IS NULL;
            ALTER TABLE household_members DROP COLUMN premium_interest_declined_at;
            DROP FUNCTION approve_premium_beta(uuid,text,timestamptz);
            DROP TABLE premium_beta_requests;
            """);
    }
}
