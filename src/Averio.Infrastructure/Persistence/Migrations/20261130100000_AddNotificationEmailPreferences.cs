using System;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable
namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261130100000_AddNotificationEmailPreferences")]
public sealed class AddNotificationEmailPreferences : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>("notification_email_enabled", "users", "boolean", nullable: false, defaultValue: false);
        migrationBuilder.AddColumn<bool>("notification_email_reimbursements", "users", "boolean", nullable: false, defaultValue: true);
        migrationBuilder.AddColumn<bool>("notification_email_recurring", "users", "boolean", nullable: false, defaultValue: true);
        migrationBuilder.AddColumn<DateTimeOffset>("email_sent_at", "user_notifications", "timestamp with time zone", nullable: true);
        migrationBuilder.CreateTable("notification_email_digests", columns: table => new
        {
            recipient_user_id = table.Column<Guid>("uuid", nullable: false),
            local_date = table.Column<DateOnly>("date", nullable: false),
            claimed_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: false),
            sent_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: true)
        }, constraints: table =>
        {
            table.PrimaryKey("pk_notification_email_digests", x => new { x.recipient_user_id, x.local_date });
            table.ForeignKey("fk_notification_email_digests_users_recipient_user_id", x => x.recipient_user_id,
                "users", "id", onDelete: ReferentialAction.Cascade);
        });
        migrationBuilder.CreateIndex("ix_user_notifications_pending_email", "user_notifications",
            new[] { "recipient_user_id", "created_at", "id" },
            filter: "email_sent_at IS NULL AND resolved_at IS NULL AND dismissed_at IS NULL AND read_at IS NULL");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("notification_email_digests");
        migrationBuilder.DropIndex("ix_user_notifications_pending_email", "user_notifications");
        migrationBuilder.DropColumn("email_sent_at", "user_notifications");
        migrationBuilder.DropColumn("notification_email_enabled", "users");
        migrationBuilder.DropColumn("notification_email_reimbursements", "users");
        migrationBuilder.DropColumn("notification_email_recurring", "users");
    }
}
