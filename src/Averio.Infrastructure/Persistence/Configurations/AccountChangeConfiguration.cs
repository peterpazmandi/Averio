using Averio.Domain.Accounts;
using Averio.Domain.Households;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Averio.Infrastructure.Persistence.Configurations;

public sealed class AccountChangeConfiguration : IEntityTypeConfiguration<AccountChange>
{
    public void Configure(EntityTypeBuilder<AccountChange> b)
    {
        b.ToTable("account_changes");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasColumnName("id");
        b.Property(x => x.HouseholdId).HasColumnName("household_id");
        b.Property(x => x.AccountId).HasColumnName("account_id");
        b.Property(x => x.ActorMemberId).HasColumnName("actor_member_id");
        b.Property(x => x.Kind).HasColumnName("kind").HasMaxLength(30).IsRequired();
        b.Property(x => x.Field).HasColumnName("field").HasMaxLength(50);
        b.Property(x => x.Before).HasColumnName("before");
        b.Property(x => x.After).HasColumnName("after");
        b.Property(x => x.Delta).HasColumnName("delta").HasPrecision(29, 4);
        b.Property(x => x.EffectiveDate).HasColumnName("effective_date");
        b.Property(x => x.CreatedAt).HasColumnName("created_at");
        b.HasOne<Account>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.AccountId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<HouseholdMember>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.ActorMemberId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(x => new { x.HouseholdId, x.AccountId, x.CreatedAt });
    }
}
