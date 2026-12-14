using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable
namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261214140000_GoalPlanning")]
public partial class GoalPlanning : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<decimal>("planned_monthly_amount", "goals", type: "numeric(19,4)", nullable: true);
        migrationBuilder.AddColumn<Guid>("auto_rule_id", "goal_allocations", type: "uuid", nullable: true);
        migrationBuilder.AddColumn<DateOnly>("auto_period", "goal_allocations", type: "date", nullable: true);
        migrationBuilder.AddColumn<Guid>("settlement_transfer_id", "goal_purchases", type: "uuid", nullable: true);
        migrationBuilder.CreateIndex("IX_goal_allocations_auto_rule_id_auto_period", "goal_allocations",
            new[] { "auto_rule_id", "auto_period" }, unique: true, filter: "auto_rule_id IS NOT NULL");
        migrationBuilder.CreateIndex("IX_goal_purchases_settlement_transfer_id", "goal_purchases", "settlement_transfer_id");
        migrationBuilder.AddForeignKey("FK_goal_purchases_transfers_settlement_transfer_id", "goal_purchases",
            "settlement_transfer_id", "transfers", principalColumn: "id", onDelete: ReferentialAction.SetNull);

        migrationBuilder.CreateTable("goal_activities", columns: table => new
        {
            id = table.Column<Guid>(type: "uuid", nullable: false),
            household_id = table.Column<Guid>(type: "uuid", nullable: false),
            goal_id = table.Column<Guid>(type: "uuid", nullable: false),
            type = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
            amount = table.Column<decimal>(type: "numeric(19,4)", nullable: false),
            account_id = table.Column<Guid>(type: "uuid", nullable: true),
            related_goal_id = table.Column<Guid>(type: "uuid", nullable: true),
            transfer_id = table.Column<Guid>(type: "uuid", nullable: true),
            transaction_id = table.Column<Guid>(type: "uuid", nullable: true),
            actor_member_id = table.Column<Guid>(type: "uuid", nullable: true),
            created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_goal_activities", x => x.id);
            table.ForeignKey("FK_goal_activities_goals_household_id_goal_id", x => new { x.household_id, x.goal_id },
                "goals", new[] { "household_id", "id" }, onDelete: ReferentialAction.Cascade);
        });
        migrationBuilder.CreateIndex("IX_goal_activities_household_id_goal_id_created_at", "goal_activities",
            new[] { "household_id", "goal_id", "created_at" });
        migrationBuilder.CreateIndex("IX_goal_activities_transfer_id", "goal_activities", "transfer_id");

        migrationBuilder.CreateTable("goal_auto_allocation_rules", columns: table => new
        {
            id = table.Column<Guid>(type: "uuid", nullable: false),
            household_id = table.Column<Guid>(type: "uuid", nullable: false),
            goal_id = table.Column<Guid>(type: "uuid", nullable: false),
            account_id = table.Column<Guid>(type: "uuid", nullable: false),
            owner_member_id = table.Column<Guid>(type: "uuid", nullable: false),
            amount = table.Column<decimal>(type: "numeric(19,4)", nullable: false),
            day_of_month = table.Column<int>(type: "integer", nullable: false),
            active = table.Column<bool>(type: "boolean", nullable: false),
            last_skipped_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
            last_applied_period = table.Column<DateOnly>(type: "date", nullable: true),
            created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_goal_auto_allocation_rules", x => x.id);
            table.CheckConstraint("ck_goal_auto_allocation_rules_amount_day", "amount > 0 AND day_of_month BETWEEN 1 AND 28");
            table.ForeignKey("FK_goal_auto_allocation_rules_goals_household_id_goal_id", x => new { x.household_id, x.goal_id },
                "goals", new[] { "household_id", "id" }, onDelete: ReferentialAction.Cascade);
            table.ForeignKey("FK_goal_auto_allocation_rules_accounts_household_id_account_id", x => new { x.household_id, x.account_id },
                "accounts", new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
            table.ForeignKey("FK_goal_auto_allocation_rules_household_members_household_id_owner_member_id",
                x => new { x.household_id, x.owner_member_id }, "household_members",
                new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
        });
        migrationBuilder.CreateIndex("IX_goal_auto_allocation_rules_household_id_goal_id", "goal_auto_allocation_rules",
            new[] { "household_id", "goal_id" });
        migrationBuilder.CreateIndex("IX_goal_auto_allocation_rules_household_id_account_id", "goal_auto_allocation_rules",
            new[] { "household_id", "account_id" });
        migrationBuilder.CreateIndex("IX_goal_auto_allocation_rules_household_id_owner_member_id", "goal_auto_allocation_rules",
            new[] { "household_id", "owner_member_id" });
        migrationBuilder.CreateIndex("IX_goal_auto_allocation_rules_active_day_of_month", "goal_auto_allocation_rules",
            new[] { "active", "day_of_month" });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("goal_activities");
        migrationBuilder.DropTable("goal_auto_allocation_rules");
        migrationBuilder.DropForeignKey("FK_goal_purchases_transfers_settlement_transfer_id", "goal_purchases");
        migrationBuilder.DropIndex("IX_goal_purchases_settlement_transfer_id", "goal_purchases");
        migrationBuilder.DropIndex("IX_goal_allocations_auto_rule_id_auto_period", "goal_allocations");
        migrationBuilder.DropColumn("settlement_transfer_id", "goal_purchases");
        migrationBuilder.DropColumn("auto_rule_id", "goal_allocations");
        migrationBuilder.DropColumn("auto_period", "goal_allocations");
        migrationBuilder.DropColumn("planned_monthly_amount", "goals");
    }
}
