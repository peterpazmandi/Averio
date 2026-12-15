using Averio.Domain.Goals;
using Averio.Domain.Accounts;
using Averio.Domain.Households;
using Averio.Domain.Transfers;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence.Converters;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Averio.Infrastructure.Persistence.Configurations;

public sealed class GoalConfiguration : IEntityTypeConfiguration<Goal>
{
    public void Configure(EntityTypeBuilder<Goal> builder)
    {
        builder.ToTable("goals", table => table.HasCheckConstraint("ck_goals_target", "target_amount > 0"));
        builder.HasKey(x => x.Id);
        builder.HasAlternateKey(x => new { x.HouseholdId, x.Id });
        builder.Property(x => x.Id).HasColumnName("id");
        builder.Property(x => x.HouseholdId).HasColumnName("household_id");
        builder.Property(x => x.OwnerHouseholdMemberId).HasColumnName("owner_household_member_id");
        builder.Property(x => x.Name).HasColumnName("name").HasMaxLength(100).IsRequired();
        builder.Property(x => x.Description).HasColumnName("description").HasMaxLength(500);
        builder.Property(x => x.Currency).HasColumnName("currency_code")
            .HasConversion<CurrencyCodeConverter>().HasMaxLength(3).IsRequired();
        builder.Property(x => x.TargetAmount).HasColumnName("target_amount").HasPrecision(19, 4);
        builder.Property(x => x.TargetDate).HasColumnName("target_date");
        builder.Property(x => x.PlannedMonthlyAmount).HasColumnName("planned_monthly_amount").HasPrecision(19, 4);
        builder.Property(x => x.CreatedAt).HasColumnName("created_at");
        builder.Property(x => x.UpdatedAt).HasColumnName("updated_at").IsConcurrencyToken();
        builder.HasOne<Household>().WithMany().HasForeignKey(x => x.HouseholdId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<HouseholdMember>().WithMany()
            .HasForeignKey(x => new { x.HouseholdId, x.OwnerHouseholdMemberId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(x => new { x.HouseholdId, x.OwnerHouseholdMemberId });
    }
}

public sealed class GoalContributionConfiguration : IEntityTypeConfiguration<GoalContribution>
{
    public void Configure(EntityTypeBuilder<GoalContribution> builder)
    {
        builder.ToTable("goal_contributions");
        builder.HasKey(x => x.TransferId); // A transfer can fund at most one purpose.
        builder.Property(x => x.HouseholdId).HasColumnName("household_id");
        builder.Property(x => x.GoalId).HasColumnName("goal_id");
        builder.Property(x => x.TransferId).HasColumnName("transfer_id");
        builder.HasOne<Goal>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.GoalId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Transfer>().WithMany().HasForeignKey(x => x.TransferId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasIndex(x => new { x.HouseholdId, x.GoalId });
    }
}

public sealed class GoalAllocationConfiguration : IEntityTypeConfiguration<GoalAllocation>
{
    public void Configure(EntityTypeBuilder<GoalAllocation> builder)
    {
        builder.ToTable("goal_allocations", table => table.HasCheckConstraint("ck_goal_allocations_amount", "amount > 0"));
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id");
        builder.Property(x => x.HouseholdId).HasColumnName("household_id");
        builder.Property(x => x.GoalId).HasColumnName("goal_id");
        builder.Property(x => x.AccountId).HasColumnName("account_id");
        builder.Property(x => x.Amount).HasColumnName("amount").HasPrecision(19, 4);
        builder.Property(x => x.CreatedAt).HasColumnName("created_at");
        builder.Property(x => x.AutoRuleId).HasColumnName("auto_rule_id");
        builder.Property(x => x.AutoPeriod).HasColumnName("auto_period");
        builder.HasOne<Goal>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.GoalId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Account>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.AccountId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(x => new { x.HouseholdId, x.AccountId });
        builder.HasIndex(x => new { x.HouseholdId, x.GoalId });
        builder.HasIndex(x => new { x.AutoRuleId, x.AutoPeriod }).IsUnique()
            .HasFilter("auto_rule_id IS NOT NULL");
    }
}

public sealed class GoalActivityConfiguration : IEntityTypeConfiguration<GoalActivity>
{
    public void Configure(EntityTypeBuilder<GoalActivity> builder)
    {
        builder.ToTable("goal_activities");
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id");
        builder.Property(x => x.HouseholdId).HasColumnName("household_id");
        builder.Property(x => x.GoalId).HasColumnName("goal_id");
        builder.Property(x => x.Type).HasColumnName("type").HasMaxLength(40).IsRequired();
        builder.Property(x => x.Amount).HasColumnName("amount").HasPrecision(19, 4);
        builder.Property(x => x.AccountId).HasColumnName("account_id");
        builder.Property(x => x.RelatedGoalId).HasColumnName("related_goal_id");
        builder.Property(x => x.TransferId).HasColumnName("transfer_id");
        builder.Property(x => x.TransactionId).HasColumnName("transaction_id");
        builder.Property(x => x.ActorMemberId).HasColumnName("actor_member_id");
        builder.Property(x => x.CreatedAt).HasColumnName("created_at");
        builder.HasOne<Goal>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.GoalId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        builder.HasIndex(x => new { x.HouseholdId, x.GoalId, x.CreatedAt });
        builder.HasIndex(x => x.TransferId);
    }
}

public sealed class GoalAutoAllocationRuleConfiguration : IEntityTypeConfiguration<GoalAutoAllocationRule>
{
    public void Configure(EntityTypeBuilder<GoalAutoAllocationRule> builder)
    {
        builder.ToTable("goal_auto_allocation_rules", table => table.HasCheckConstraint(
            "ck_goal_auto_allocation_rules_amount_day", "amount > 0 AND day_of_month BETWEEN 1 AND 28"));
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id");
        builder.Property(x => x.HouseholdId).HasColumnName("household_id");
        builder.Property(x => x.GoalId).HasColumnName("goal_id");
        builder.Property(x => x.AccountId).HasColumnName("account_id");
        builder.Property(x => x.OwnerMemberId).HasColumnName("owner_member_id");
        builder.Property(x => x.Amount).HasColumnName("amount").HasPrecision(19, 4);
        builder.Property(x => x.DayOfMonth).HasColumnName("day_of_month");
        builder.Property(x => x.Active).HasColumnName("active");
        builder.Property(x => x.LastSkippedAt).HasColumnName("last_skipped_at");
        builder.Property(x => x.LastAppliedPeriod).HasColumnName("last_applied_period");
        builder.Property(x => x.CreatedAt).HasColumnName("created_at");
        builder.HasOne<Goal>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.GoalId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Account>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.AccountId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<HouseholdMember>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.OwnerMemberId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(x => new { x.HouseholdId, x.GoalId });
        builder.HasIndex(x => new { x.Active, x.DayOfMonth });
    }
}

public sealed class GoalPurchaseConfiguration : IEntityTypeConfiguration<GoalPurchase>
{
    public void Configure(EntityTypeBuilder<GoalPurchase> builder)
    {
        builder.ToTable("goal_purchases", table => table.HasCheckConstraint("ck_goal_purchases_amount", "amount > 0"));
        builder.HasKey(x => x.TransactionId); // A posted expense can be assigned to only one goal.
        builder.Property(x => x.HouseholdId).HasColumnName("household_id");
        builder.Property(x => x.GoalId).HasColumnName("goal_id");
        builder.Property(x => x.TransactionId).HasColumnName("transaction_id");
        builder.Property(x => x.AccountId).HasColumnName("account_id");
        builder.Property(x => x.Amount).HasColumnName("amount").HasPrecision(19, 4);
        builder.Property(x => x.SettlementTransferId).HasColumnName("settlement_transfer_id");
        builder.HasOne<Goal>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.GoalId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Transaction>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.TransactionId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Account>().WithMany().HasForeignKey(x => new { x.HouseholdId, x.AccountId })
            .HasPrincipalKey(x => new { x.HouseholdId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Transfer>().WithMany().HasForeignKey(x => x.SettlementTransferId)
            .OnDelete(DeleteBehavior.SetNull);
        builder.HasIndex(x => new { x.HouseholdId, x.AccountId });
        builder.HasIndex(x => new { x.HouseholdId, x.GoalId });
        builder.HasIndex(x => x.SettlementTransferId);
    }
}
