using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Averio.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class StripeBillingDelivery : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "next_sync_at",
                table: "household_subscriptions",
                type: "timestamp with time zone",
                nullable: false,
                defaultValue: new DateTimeOffset(new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)));

            migrationBuilder.CreateTable(
                name: "billing_checkouts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    household_id = table.Column<Guid>(type: "uuid", nullable: false),
                    payer_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    household_label = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    environment = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    price_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    session_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    open = table.Column<bool>(type: "boolean", nullable: false),
                    cancellation_requested = table.Column<bool>(type: "boolean", nullable: false),
                    requires_review = table.Column<bool>(type: "boolean", nullable: false),
                    status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    next_attempt_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    attempts = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_billing_checkouts", x => x.id);
                    table.CheckConstraint("ck_billing_checkouts_environment", "environment IN ('sandbox', 'production')");
                    table.ForeignKey(
                        name: "FK_billing_checkouts_households_household_id",
                        column: x => x.household_id,
                        principalTable: "households",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_billing_checkouts_users_payer_user_id",
                        column: x => x.payer_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "billing_webhooks",
                columns: table => new
                {
                    environment = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    event_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    next_attempt_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    processed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    attempts = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_billing_webhooks", x => new { x.environment, x.event_id });
                    table.CheckConstraint("ck_billing_webhooks_environment", "environment IN ('sandbox', 'production')");
                });

            migrationBuilder.CreateIndex(
                name: "IX_household_subscriptions_environment_next_sync_at",
                table: "household_subscriptions",
                columns: new[] { "environment", "next_sync_at" },
                filter: "is_current AND provider = 'stripe'");

            migrationBuilder.CreateIndex(
                name: "IX_billing_checkouts_environment_next_attempt_at",
                table: "billing_checkouts",
                columns: new[] { "environment", "next_attempt_at" },
                filter: "(open OR (cancellation_requested AND status = 'Completed')) AND NOT requires_review");

            migrationBuilder.CreateIndex(
                name: "IX_billing_checkouts_environment_session_id",
                table: "billing_checkouts",
                columns: new[] { "environment", "session_id" },
                unique: true,
                filter: "session_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_billing_checkouts_household_id_environment",
                table: "billing_checkouts",
                columns: new[] { "household_id", "environment" },
                unique: true,
                filter: "open");

            migrationBuilder.CreateIndex(
                name: "IX_billing_checkouts_payer_user_id",
                table: "billing_checkouts",
                column: "payer_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_billing_webhooks_environment_next_attempt_at",
                table: "billing_webhooks",
                columns: new[] { "environment", "next_attempt_at" },
                filter: "processed_at IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "billing_checkouts");

            migrationBuilder.DropTable(
                name: "billing_webhooks");

            migrationBuilder.DropIndex(
                name: "IX_household_subscriptions_environment_next_sync_at",
                table: "household_subscriptions");

            migrationBuilder.DropColumn(
                name: "next_sync_at",
                table: "household_subscriptions");
        }
    }
}
