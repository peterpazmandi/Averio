using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261225090000_AddReceiptReviewLease")]
public sealed class AddReceiptReviewLease : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>("review_editor_member_id", "receipt_scans", "uuid", nullable: true);
        migrationBuilder.AddColumn<Guid>("review_editor_token", "receipt_scans", "uuid", nullable: true);
        migrationBuilder.AddColumn<DateTimeOffset>("review_editor_until", "receipt_scans", "timestamp with time zone", nullable: true);
        migrationBuilder.AddColumn<Guid>("review_requested_by_member_id", "receipt_scans", "uuid", nullable: true);
        migrationBuilder.AddCheckConstraint("ck_receipt_review_editor", "receipt_scans", "(review_editor_member_id IS NULL AND review_editor_token IS NULL AND review_editor_until IS NULL AND review_requested_by_member_id IS NULL) OR (status = 'Ready' AND shared_for_review AND review_editor_member_id IS NOT NULL AND review_editor_token IS NOT NULL AND review_editor_until IS NOT NULL)");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropCheckConstraint("ck_receipt_review_editor", "receipt_scans");
        migrationBuilder.DropColumn("review_editor_member_id", "receipt_scans");
        migrationBuilder.DropColumn("review_editor_token", "receipt_scans");
        migrationBuilder.DropColumn("review_editor_until", "receipt_scans");
        migrationBuilder.DropColumn("review_requested_by_member_id", "receipt_scans");
    }
}
