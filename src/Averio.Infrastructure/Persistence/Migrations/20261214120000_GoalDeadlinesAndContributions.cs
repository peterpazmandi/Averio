using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261214120000_GoalDeadlinesAndContributions")]
public partial class GoalDeadlinesAndContributions : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateOnly>(name: "savings_target_date", table: "accounts", type: "date", nullable: true);
        migrationBuilder.AddCheckConstraint(name: "ck_accounts_savings_target_date", table: "accounts",
            sql: "savings_target_date IS NULL OR savings_target IS NOT NULL");
        migrationBuilder.AddColumn<Guid>(name: "goal_account_id", table: "transfers", type: "uuid", nullable: true);
        migrationBuilder.AddCheckConstraint(name: "ck_transfers_goal_destination", table: "transfers",
            sql: "goal_account_id IS NULL OR goal_account_id = destination_account_id");
        migrationBuilder.CreateIndex(name: "IX_transfers_household_id_goal_account_id", table: "transfers",
            columns: new[] { "household_id", "goal_account_id" });
        migrationBuilder.AddForeignKey(name: "FK_transfers_accounts_household_id_goal_account_id", table: "transfers",
            columns: new[] { "household_id", "goal_account_id" }, principalTable: "accounts",
            principalColumns: new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropForeignKey(name: "FK_transfers_accounts_household_id_goal_account_id", table: "transfers");
        migrationBuilder.DropIndex(name: "IX_transfers_household_id_goal_account_id", table: "transfers");
        migrationBuilder.DropCheckConstraint(name: "ck_transfers_goal_destination", table: "transfers");
        migrationBuilder.DropColumn(name: "goal_account_id", table: "transfers");
        migrationBuilder.DropCheckConstraint(name: "ck_accounts_savings_target_date", table: "accounts");
        migrationBuilder.DropColumn(name: "savings_target_date", table: "accounts");
    }
}
