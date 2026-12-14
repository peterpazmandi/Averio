using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable
namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261214130000_PurposeGoals")]
public partial class PurposeGoals : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable("goals", columns: table => new
        {
            id = table.Column<Guid>(type: "uuid", nullable: false),
            household_id = table.Column<Guid>(type: "uuid", nullable: false),
            owner_household_member_id = table.Column<Guid>(type: "uuid", nullable: true),
            name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
            description = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
            currency_code = table.Column<string>(type: "character varying(3)", maxLength: 3, nullable: false),
            target_amount = table.Column<decimal>(type: "numeric(19,4)", nullable: false),
            target_date = table.Column<DateOnly>(type: "date", nullable: true),
            created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
            updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_goals", x => x.id);
            table.UniqueConstraint("AK_goals_household_id_id", x => new { x.household_id, x.id });
            table.CheckConstraint("ck_goals_target", "target_amount > 0");
            table.ForeignKey("FK_goals_households_household_id", x => x.household_id,
                "households", "id", onDelete: ReferentialAction.Restrict);
            table.ForeignKey("FK_goals_household_members_household_id_owner_household_member_id",
                x => new { x.household_id, x.owner_household_member_id }, "household_members",
                new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
        });
        migrationBuilder.CreateIndex("IX_goals_household_id_owner_household_member_id", "goals",
            new[] { "household_id", "owner_household_member_id" });
        migrationBuilder.CreateTable("goal_allocations", columns: table => new
        {
            id = table.Column<Guid>(type: "uuid", nullable: false),
            household_id = table.Column<Guid>(type: "uuid", nullable: false),
            goal_id = table.Column<Guid>(type: "uuid", nullable: false),
            account_id = table.Column<Guid>(type: "uuid", nullable: false),
            amount = table.Column<decimal>(type: "numeric(19,4)", nullable: false),
            created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_goal_allocations", x => x.id);
            table.CheckConstraint("ck_goal_allocations_amount", "amount > 0");
            table.ForeignKey("FK_goal_allocations_goals_household_id_goal_id", x => new { x.household_id, x.goal_id },
                "goals", new[] { "household_id", "id" }, onDelete: ReferentialAction.Cascade);
            table.ForeignKey("FK_goal_allocations_accounts_household_id_account_id", x => new { x.household_id, x.account_id },
                "accounts", new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
        });
        migrationBuilder.CreateIndex("IX_goal_allocations_household_id_account_id", "goal_allocations", new[] { "household_id", "account_id" });
        migrationBuilder.CreateIndex("IX_goal_allocations_household_id_goal_id", "goal_allocations", new[] { "household_id", "goal_id" });
        migrationBuilder.CreateTable("goal_purchases", columns: table => new
        {
            transaction_id = table.Column<Guid>(type: "uuid", nullable: false),
            household_id = table.Column<Guid>(type: "uuid", nullable: false),
            goal_id = table.Column<Guid>(type: "uuid", nullable: false),
            account_id = table.Column<Guid>(type: "uuid", nullable: false),
            amount = table.Column<decimal>(type: "numeric(19,4)", nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_goal_purchases", x => x.transaction_id);
            table.CheckConstraint("ck_goal_purchases_amount", "amount > 0");
            table.ForeignKey("FK_goal_purchases_goals_household_id_goal_id", x => new { x.household_id, x.goal_id },
                "goals", new[] { "household_id", "id" }, onDelete: ReferentialAction.Cascade);
            table.ForeignKey("FK_goal_purchases_accounts_household_id_account_id", x => new { x.household_id, x.account_id },
                "accounts", new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
            table.ForeignKey("FK_goal_purchases_transactions_household_id_transaction_id", x => new { x.household_id, x.transaction_id },
                "transactions", new[] { "household_id", "id" }, onDelete: ReferentialAction.Cascade);
        });
        migrationBuilder.CreateIndex("IX_goal_purchases_household_id_account_id", "goal_purchases", new[] { "household_id", "account_id" });
        migrationBuilder.CreateIndex("IX_goal_purchases_household_id_goal_id", "goal_purchases", new[] { "household_id", "goal_id" });
        migrationBuilder.CreateIndex("IX_goal_purchases_household_id_transaction_id", "goal_purchases", new[] { "household_id", "transaction_id" });
        migrationBuilder.CreateTable("goal_contributions", columns: table => new
        {
            transfer_id = table.Column<Guid>(type: "uuid", nullable: false),
            household_id = table.Column<Guid>(type: "uuid", nullable: false),
            goal_id = table.Column<Guid>(type: "uuid", nullable: false),
        }, constraints: table =>
        {
            table.PrimaryKey("PK_goal_contributions", x => x.transfer_id);
            table.ForeignKey("FK_goal_contributions_goals_household_id_goal_id", x => new { x.household_id, x.goal_id },
                "goals", new[] { "household_id", "id" }, onDelete: ReferentialAction.Cascade);
            table.ForeignKey("FK_goal_contributions_transfers_transfer_id", x => x.transfer_id,
                "transfers", "id", onDelete: ReferentialAction.Cascade);
        });
        migrationBuilder.CreateIndex("IX_goal_contributions_household_id_goal_id", "goal_contributions",
            new[] { "household_id", "goal_id" });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("goal_contributions");
        migrationBuilder.DropTable("goal_allocations");
        migrationBuilder.DropTable("goal_purchases");
        migrationBuilder.DropTable("goals");
    }
}
