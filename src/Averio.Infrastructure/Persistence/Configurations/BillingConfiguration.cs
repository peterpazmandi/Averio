using Averio.Domain.Billing;
using Averio.Domain.Households;
using Averio.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Averio.Infrastructure.Persistence.Configurations;

internal sealed class HouseholdSubscriptionConfiguration : IEntityTypeConfiguration<HouseholdSubscription>
{
    public void Configure(EntityTypeBuilder<HouseholdSubscription> b)
    {
        b.ToTable("household_subscriptions", t =>
        {
            t.HasCheckConstraint("ck_subscriptions_environment", "environment IN ('sandbox', 'production')");
            t.HasCheckConstraint("ck_subscriptions_status", "status IN ('Pending', 'Active', 'PastDue', 'Canceled', 'Revoked')");
            t.HasCheckConstraint("ck_subscriptions_paid_period", "paid_through IS NULL OR paid_through > created_at");
            t.HasCheckConstraint("ck_subscriptions_grace_anchor", "first_unpaid_renewal_at IS NULL OR (paid_through IS NOT NULL AND first_unpaid_renewal_at = paid_through)");
            t.HasCheckConstraint("ck_subscriptions_paid_status", "status NOT IN ('Active', 'PastDue') OR paid_through IS NOT NULL");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasColumnName("id");
        b.Property(x => x.HouseholdId).HasColumnName("household_id");
        b.Property(x => x.PayerUserId).HasColumnName("payer_user_id");
        b.Property(x => x.HouseholdLabel).HasColumnName("household_label").HasMaxLength(200);
        b.Property(x => x.Environment).HasColumnName("environment").HasMaxLength(20);
        b.Property(x => x.Provider).HasColumnName("provider").HasMaxLength(30);
        b.Property(x => x.ProviderSubscriptionId).HasColumnName("provider_subscription_id").HasMaxLength(100);
        b.Property(x => x.ProviderCustomerId).HasColumnName("provider_customer_id").HasMaxLength(100);
        b.Property(x => x.Status).HasColumnName("status").HasConversion<string>().HasMaxLength(20);
        b.Property(x => x.IsCurrent).HasColumnName("is_current");
        b.Property(x => x.PaidThrough).HasColumnName("paid_through");
        b.Property(x => x.FirstUnpaidRenewalAt).HasColumnName("first_unpaid_renewal_at");
        b.Property(x => x.CancellationRequestedAt).HasColumnName("cancellation_requested_at");
        b.Property(x => x.CancellationConfirmedAt).HasColumnName("cancellation_confirmed_at");
        b.Property(x => x.CancellationMayBeResumed).HasColumnName("cancellation_may_be_resumed").HasDefaultValue(false);
        b.Property(x => x.CreatedAt).HasColumnName("created_at");
        b.Property(x => x.NextSyncAt).HasColumnName("next_sync_at");
        b.HasIndex(x => new { x.Environment, x.NextSyncAt }).HasFilter("is_current AND provider = 'stripe'");
        b.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
        b.HasOne<Household>().WithMany().HasForeignKey(x => x.HouseholdId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.PayerUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(x => new { x.HouseholdId, x.Environment }).IsUnique().HasFilter("is_current");
        b.HasIndex(x => new { x.Environment, x.Provider, x.ProviderSubscriptionId }).IsUnique();
        b.HasIndex(x => x.PayerUserId);
        b.HasIndex(x => new { x.Environment, x.CancellationRequestedAt })
            .HasFilter("cancellation_requested_at IS NOT NULL AND cancellation_confirmed_at IS NULL AND is_current");
    }
}
internal sealed class HouseholdBillingManagerConfiguration : IEntityTypeConfiguration<HouseholdBillingManager>
{
    public void Configure(EntityTypeBuilder<HouseholdBillingManager> b)
    {
        b.ToTable("household_billing_managers");
        b.HasKey(x => x.HouseholdId);
        b.Property(x => x.HouseholdId).HasColumnName("household_id").ValueGeneratedNever();
        b.Property(x => x.ManagerUserId).HasColumnName("manager_user_id");
        b.Property(x => x.NomineeUserId).HasColumnName("nominee_user_id");
        b.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
        b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
        b.HasOne<Household>().WithMany().HasForeignKey(x => x.HouseholdId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.ManagerUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.NomineeUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(x => x.ManagerUserId);
        b.HasIndex(x => x.NomineeUserId);
    }
}
