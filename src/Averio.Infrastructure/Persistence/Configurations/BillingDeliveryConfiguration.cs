using Averio.Domain.Billing;
using Averio.Domain.Households;
using Averio.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Averio.Infrastructure.Persistence.Configurations;

internal sealed class BillingCheckoutConfiguration : IEntityTypeConfiguration<BillingCheckout>
{
    public void Configure(EntityTypeBuilder<BillingCheckout> b)
    {
        b.ToTable("billing_checkouts", t => t.HasCheckConstraint("ck_billing_checkouts_environment", "environment IN ('sandbox', 'production')"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasColumnName("id");
        b.Property(x => x.HouseholdId).HasColumnName("household_id");
        b.Property(x => x.PayerUserId).HasColumnName("payer_user_id");
        b.Property(x => x.HouseholdLabel).HasColumnName("household_label").HasMaxLength(200);
        b.Property(x => x.Environment).HasColumnName("environment").HasMaxLength(20);
        b.Property(x => x.PriceId).HasColumnName("price_id").HasMaxLength(100);
        b.Property(x => x.ContractVersion).HasColumnName("contract_version").HasDefaultValue(1);
        b.Property(x => x.RequestFrontendBaseUrl).HasColumnName("request_frontend_base_url").HasMaxLength(512);
        b.Property(x => x.SessionId).HasColumnName("session_id").HasMaxLength(100);
        b.Property(x => x.Open).HasColumnName("open");
        b.Property(x => x.CancellationRequested).HasColumnName("cancellation_requested");
        b.Property(x => x.RequiresReview).HasColumnName("requires_review");
        b.Property(x => x.Status).HasColumnName("status").HasMaxLength(30);
        b.Property(x => x.CreatedAt).HasColumnName("created_at");
        b.Property(x => x.NextAttemptAt).HasColumnName("next_attempt_at");
        b.Property(x => x.Attempts).HasColumnName("attempts");
        b.HasOne<Household>().WithMany().HasForeignKey(x => x.HouseholdId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.PayerUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(x => new { x.HouseholdId, x.Environment }).IsUnique().HasFilter("open");
        b.HasIndex(x => new { x.Environment, x.SessionId }).IsUnique().HasFilter("session_id IS NOT NULL");
        b.HasIndex(x => new { x.Environment, x.NextAttemptAt }).HasFilter("(open OR (cancellation_requested AND status = 'Completed')) AND NOT requires_review");
        b.HasIndex(x => x.PayerUserId);
    }
}
internal sealed class BillingWebhookConfiguration : IEntityTypeConfiguration<BillingWebhook>
{
    public void Configure(EntityTypeBuilder<BillingWebhook> b)
    {
        b.ToTable("billing_webhooks", t => t.HasCheckConstraint("ck_billing_webhooks_environment", "environment IN ('sandbox', 'production')"));
        b.HasKey(x => new { x.Environment, x.EventId });
        b.Property(x => x.Environment).HasColumnName("environment").HasMaxLength(20);
        b.Property(x => x.EventId).HasColumnName("event_id").HasMaxLength(100);
        b.Property(x => x.ReceivedAt).HasColumnName("received_at");
        b.Property(x => x.NextAttemptAt).HasColumnName("next_attempt_at");
        b.Property(x => x.ProcessedAt).HasColumnName("processed_at");
        b.Property(x => x.Attempts).HasColumnName("attempts");
        b.HasIndex(x => new { x.Environment, x.NextAttemptAt }).HasFilter("processed_at IS NULL");
    }
}
