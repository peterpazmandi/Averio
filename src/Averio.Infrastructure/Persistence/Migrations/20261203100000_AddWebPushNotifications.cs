using System;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable
namespace Averio.Infrastructure.Persistence.Migrations;

[DbContext(typeof(AverioDbContext))]
[Migration("20261203100000_AddWebPushNotifications")]
public sealed class AddWebPushNotifications : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>("notification_push_reminders", "users", "boolean", nullable: false, defaultValue: false);
        migrationBuilder.AddColumn<bool>("notification_push_household_activity", "users", "boolean", nullable: false, defaultValue: false);

        migrationBuilder.CreateTable("web_push_subscriptions", table => new
        {
            id = table.Column<Guid>("uuid", nullable: false),
            user_id = table.Column<Guid>("uuid", nullable: false),
            endpoint = table.Column<string>("character varying(2048)", maxLength: 2048, nullable: false),
            p256dh = table.Column<string>("character varying(256)", maxLength: 256, nullable: false),
            auth = table.Column<string>("character varying(256)", maxLength: 256, nullable: false),
            created_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: false),
            updated_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: false)
        }, constraints: table =>
        {
            table.PrimaryKey("pk_web_push_subscriptions", x => x.id);
            table.ForeignKey("fk_web_push_subscriptions_users_user_id", x => x.user_id, "users", "id", onDelete: ReferentialAction.Cascade);
        });

        migrationBuilder.CreateTable("notification_push_outbox", table => new
        {
            id = table.Column<Guid>("uuid", nullable: false),
            notification_id = table.Column<Guid>("uuid", nullable: false),
            recipient_user_id = table.Column<Guid>("uuid", nullable: false),
            created_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: false),
            available_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: false),
            lease_until = table.Column<DateTimeOffset>("timestamp with time zone", nullable: true),
            completed_at = table.Column<DateTimeOffset>("timestamp with time zone", nullable: true),
            attempts = table.Column<int>("integer", nullable: false)
        }, constraints: table =>
        {
            table.PrimaryKey("pk_notification_push_outbox", x => x.id);
            table.ForeignKey("fk_notification_push_outbox_user_notifications_notification_id", x => x.notification_id,
                "user_notifications", "id", onDelete: ReferentialAction.Cascade);
            table.ForeignKey("fk_notification_push_outbox_users_recipient_user_id", x => x.recipient_user_id,
                "users", "id", onDelete: ReferentialAction.Cascade);
        });

        migrationBuilder.CreateIndex("ux_web_push_subscriptions_endpoint", "web_push_subscriptions", "endpoint", unique: true);
        migrationBuilder.CreateIndex("ix_web_push_subscriptions_user_id", "web_push_subscriptions", "user_id");
        migrationBuilder.CreateIndex("ux_notification_push_outbox_notification", "notification_push_outbox", "notification_id", unique: true);
        migrationBuilder.CreateIndex("ix_notification_push_outbox_pending", "notification_push_outbox",
            new[] { "completed_at", "available_at", "lease_until" }, filter: "completed_at IS NULL");
        migrationBuilder.CreateIndex("ix_notification_push_outbox_recipient_user_id", "notification_push_outbox", "recipient_user_id");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("notification_push_outbox");
        migrationBuilder.DropTable("web_push_subscriptions");
        migrationBuilder.DropColumn("notification_push_reminders", "users");
        migrationBuilder.DropColumn("notification_push_household_activity", "users");
    }
}

