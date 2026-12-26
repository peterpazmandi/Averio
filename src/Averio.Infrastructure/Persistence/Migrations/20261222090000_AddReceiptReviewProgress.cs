using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261222090000_AddReceiptReviewProgress")]
public sealed class AddReceiptReviewProgress : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("review_json", "receipt_scans", "character varying(262144)", maxLength: 262144, nullable: true);
        migrationBuilder.AddColumn<Guid>("review_version", "receipt_scans", "uuid", nullable: true);
        migrationBuilder.AddColumn<DateTimeOffset>("review_updated_at", "receipt_scans", "timestamp with time zone", nullable: true);
        migrationBuilder.AddColumn<bool>("shared_for_review", "receipt_scans", "boolean", nullable: false, defaultValue: false);
        migrationBuilder.AddCheckConstraint("ck_receipt_review", "receipt_scans",
            "(review_json IS NULL AND review_version IS NULL AND review_updated_at IS NULL) OR (status = 'Ready' AND review_json IS NOT NULL AND review_version IS NOT NULL AND review_updated_at IS NOT NULL)");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropCheckConstraint("ck_receipt_review", "receipt_scans");
        migrationBuilder.DropColumn("review_json", "receipt_scans");
        migrationBuilder.DropColumn("review_version", "receipt_scans");
        migrationBuilder.DropColumn("review_updated_at", "receipt_scans");
        migrationBuilder.DropColumn("shared_for_review", "receipt_scans");
    }
}
