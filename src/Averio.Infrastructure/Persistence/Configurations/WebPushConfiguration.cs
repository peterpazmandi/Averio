using Averio.Infrastructure.Identity;
using Averio.Domain.Notifications;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Averio.Infrastructure.Persistence.Configurations;

internal sealed class WebPushSubscriptionConfiguration : IEntityTypeConfiguration<WebPushSubscription>
{
    public void Configure(EntityTypeBuilder<WebPushSubscription> b)
    {
        b.ToTable("web_push_subscriptions");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        b.Property(x => x.UserId).HasColumnName("user_id");
        b.Property(x => x.Endpoint).HasColumnName("endpoint").HasMaxLength(2048).IsRequired();
        b.Property(x => x.P256dh).HasColumnName("p256dh").HasMaxLength(256).IsRequired();
        b.Property(x => x.Auth).HasColumnName("auth").HasMaxLength(256).IsRequired();
        b.Property(x => x.CreatedAt).HasColumnName("created_at");
        b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
        b.HasIndex(x => x.Endpoint).IsUnique().HasDatabaseName("ux_web_push_subscriptions_endpoint");
        b.HasIndex(x => x.UserId).HasDatabaseName("ix_web_push_subscriptions_user_id");
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
    }
}

internal sealed class NotificationPushOutboxConfiguration : IEntityTypeConfiguration<NotificationPushOutbox>
{
    public void Configure(EntityTypeBuilder<NotificationPushOutbox> b)
    {
        b.ToTable("notification_push_outbox");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        b.Property(x => x.NotificationId).HasColumnName("notification_id");
        b.Property(x => x.RecipientUserId).HasColumnName("recipient_user_id");
        b.Property(x => x.CreatedAt).HasColumnName("created_at");
        b.Property(x => x.AvailableAt).HasColumnName("available_at");
        b.Property(x => x.LeaseUntil).HasColumnName("lease_until");
        b.Property(x => x.CompletedAt).HasColumnName("completed_at");
        b.Property(x => x.Attempts).HasColumnName("attempts");
        b.HasIndex(x => x.NotificationId).IsUnique().HasDatabaseName("ux_notification_push_outbox_notification");
        b.HasIndex(x => x.RecipientUserId).HasDatabaseName("ix_notification_push_outbox_recipient_user_id");
        b.HasIndex(x => new { x.CompletedAt, x.AvailableAt, x.LeaseUntil })
            .HasDatabaseName("ix_notification_push_outbox_pending")
            .HasFilter("completed_at IS NULL");
        b.HasOne<UserNotification>().WithMany().HasForeignKey(x => x.NotificationId).OnDelete(DeleteBehavior.Cascade);
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.RecipientUserId).OnDelete(DeleteBehavior.Cascade);
    }
}

