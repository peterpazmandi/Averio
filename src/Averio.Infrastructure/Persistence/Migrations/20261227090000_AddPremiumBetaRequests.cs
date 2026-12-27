using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261227090000_AddPremiumBetaRequests")]
public sealed class AddPremiumBetaRequests : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateTimeOffset>("premium_beta_requested_at", "households", "timestamp with time zone", nullable: true);
        migrationBuilder.AddColumn<DateTimeOffset>("premium_beta_first_viewed_at", "households", "timestamp with time zone", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("premium_beta_requested_at", "households");
        migrationBuilder.DropColumn("premium_beta_first_viewed_at", "households");
    }
}
