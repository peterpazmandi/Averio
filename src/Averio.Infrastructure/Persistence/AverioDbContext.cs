using Averio.Domain.Households;
using Averio.Domain.Accounts;
using Averio.Domain.Categories;
using Averio.Domain.Labels;
using Averio.Domain.Transactions;
using Averio.Domain.PersonalMoney;
using Averio.Domain.Notifications;
using Averio.Domain.Goals;
using Averio.Infrastructure.Identity;
using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence;

public sealed class AverioDbContext(
    DbContextOptions<AverioDbContext> options): IdentityUserContext<ApplicationUser, Guid>(options), IDataProtectionKeyContext
{
    public DbSet<Household> Households => Set<Household>();
    public DbSet<HouseholdMember> HouseholdMembers => Set<HouseholdMember>();
    public DbSet<DataProtectionKey> DataProtectionKeys
    {
        get;
        set;
    } = null!;
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<AccountChange> AccountChanges => Set<AccountChange>();
    public DbSet<Category> Categories => Set<Category>();
    public DbSet<IconCatalogEntry> Icons => Set<IconCatalogEntry>();
    public DbSet<Label> Labels => Set<Label>();
    public DbSet<Averio.Domain.Transfers.Transfer> Transfers => Set<Averio.Domain.Transfers.Transfer>();
    public DbSet<Goal> Goals => Set<Goal>();
    public DbSet<GoalContribution> GoalContributions => Set<GoalContribution>();
    public DbSet<GoalAllocation> GoalAllocations => Set<GoalAllocation>();
    public DbSet<GoalPurchase> GoalPurchases => Set<GoalPurchase>();
    public DbSet<GoalActivity> GoalActivities => Set<GoalActivity>();
    public DbSet<GoalAutoAllocationRule> GoalAutoAllocationRules => Set<GoalAutoAllocationRule>();
    public DbSet<PersonalMoneyWallet> PersonalMoneyWallets => Set<PersonalMoneyWallet>();
    public DbSet<PersonalMoneyEntry> PersonalMoneyEntries => Set<PersonalMoneyEntry>();
    public DbSet<RecurringAllowanceRule> RecurringAllowanceRules => Set<RecurringAllowanceRule>();
    public DbSet<UserNotification> UserNotifications => Set<UserNotification>();
    public DbSet<WebPushSubscription> WebPushSubscriptions => Set<WebPushSubscription>();
    public DbSet<NotificationPushOutbox> NotificationPushOutboxRows => Set<NotificationPushOutbox>();
    public DbSet<Transaction> Transactions => Set<Transaction>();
    public DbSet<TransactionItem> TransactionItems => Set<TransactionItem>();
    public DbSet<TransactionLabel> TransactionLabels => Set<TransactionLabel>();
    public DbSet<TransactionAggregate> TransactionAggregates => Set<TransactionAggregate>();

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        StagePushOutboxRows();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        StagePushOutboxRows();
        return base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    private void StagePushOutboxRows()
    {
        var added = ChangeTracker.Entries<UserNotification>()
            .Where(entry => entry.State == EntityState.Added)
            .Select(entry => entry.Entity)
            .ToArray();
        foreach (var notification in added)
            NotificationPushOutboxRows.Add(NotificationPushOutbox.Create(notification.Id, notification.RecipientUserId, notification.CreatedAt));
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(AverioDbContext).Assembly);
    }
}

