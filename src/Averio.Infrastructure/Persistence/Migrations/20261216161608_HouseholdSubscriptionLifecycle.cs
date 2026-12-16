using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Averio.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class HouseholdSubscriptionLifecycle : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "household_billing_managers",
                columns: table => new
                {
                    household_id = table.Column<Guid>(type: "uuid", nullable: false),
                    manager_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    nominee_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    version = table.Column<Guid>(type: "uuid", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_household_billing_managers", x => x.household_id);
                    table.ForeignKey(
                        name: "FK_household_billing_managers_households_household_id",
                        column: x => x.household_id,
                        principalTable: "households",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_household_billing_managers_users_manager_user_id",
                        column: x => x.manager_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_household_billing_managers_users_nominee_user_id",
                        column: x => x.nominee_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "household_subscriptions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    household_id = table.Column<Guid>(type: "uuid", nullable: false),
                    payer_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    household_label = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    environment = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    provider = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    provider_subscription_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    provider_customer_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    is_current = table.Column<bool>(type: "boolean", nullable: false),
                    paid_through = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    first_unpaid_renewal_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    cancellation_requested_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    cancellation_confirmed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    version = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_household_subscriptions", x => x.id);
                    table.CheckConstraint("ck_subscriptions_environment", "environment IN ('sandbox', 'production')");
                    table.CheckConstraint("ck_subscriptions_grace_anchor", "first_unpaid_renewal_at IS NULL OR (paid_through IS NOT NULL AND first_unpaid_renewal_at = paid_through)");
                    table.CheckConstraint("ck_subscriptions_paid_period", "paid_through IS NULL OR paid_through > created_at");
                    table.CheckConstraint("ck_subscriptions_paid_status", "status NOT IN ('Active', 'PastDue') OR paid_through IS NOT NULL");
                    table.CheckConstraint("ck_subscriptions_status", "status IN ('Pending', 'Active', 'PastDue', 'Canceled', 'Revoked')");
                    table.ForeignKey(
                        name: "FK_household_subscriptions_households_household_id",
                        column: x => x.household_id,
                        principalTable: "households",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_household_subscriptions_users_payer_user_id",
                        column: x => x.payer_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_household_billing_managers_manager_user_id",
                table: "household_billing_managers",
                column: "manager_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_household_billing_managers_nominee_user_id",
                table: "household_billing_managers",
                column: "nominee_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_household_subscriptions_environment_cancellation_requested_~",
                table: "household_subscriptions",
                columns: new[] { "environment", "cancellation_requested_at" },
                filter: "cancellation_requested_at IS NOT NULL AND cancellation_confirmed_at IS NULL AND is_current");

            migrationBuilder.CreateIndex(
                name: "IX_household_subscriptions_environment_provider_provider_subsc~",
                table: "household_subscriptions",
                columns: new[] { "environment", "provider", "provider_subscription_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_household_subscriptions_household_id_environment",
                table: "household_subscriptions",
                columns: new[] { "household_id", "environment" },
                unique: true,
                filter: "is_current");

            migrationBuilder.CreateIndex(
                name: "IX_household_subscriptions_payer_user_id",
                table: "household_subscriptions",
                column: "payer_user_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "household_billing_managers");

            migrationBuilder.DropTable(
                name: "household_subscriptions");
        }
    }
}
