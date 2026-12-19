using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable
namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261219150000_AccountChanges")]
public sealed class AccountChanges : Migration
{
    protected override void Up(MigrationBuilder m)
    {
        m.CreateTable("account_changes", columns: t => new
        {
            id = t.Column<Guid>(type: "uuid", nullable: false),
            household_id = t.Column<Guid>(type: "uuid", nullable: false),
            account_id = t.Column<Guid>(type: "uuid", nullable: false),
            actor_member_id = t.Column<Guid>(type: "uuid", nullable: false),
            kind = t.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
            field = t.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
            before = t.Column<string>(type: "text", nullable: true),
            after = t.Column<string>(type: "text", nullable: true),
            delta = t.Column<decimal>(type: "numeric(20,4)", nullable: false),
            effective_date = t.Column<DateOnly>(type: "date", nullable: false),
            created_at = t.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
        }, constraints: t =>
        {
            t.PrimaryKey("PK_account_changes", x => x.id);
            t.ForeignKey("FK_account_changes_accounts", x => new { x.household_id, x.account_id },
                "accounts", new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
            t.ForeignKey("FK_account_changes_members", x => new { x.household_id, x.actor_member_id },
                "household_members", new[] { "household_id", "id" }, onDelete: ReferentialAction.Restrict);
        });
        m.CreateIndex("IX_account_changes_household_id_account_id_created_at", "account_changes",
            new[] { "household_id", "account_id", "created_at" });
        m.CreateIndex("IX_account_changes_household_id_actor_member_id", "account_changes",
            new[] { "household_id", "actor_member_id" });
    }

    protected override void Down(MigrationBuilder m) => m.DropTable("account_changes");
}
