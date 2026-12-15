using Averio.Application.Common.Exceptions;
using Averio.Application.Goals;
using Averio.Application.Transfers;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class PurposeGoalVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture fixture, MutableTimeProvider clock)
    {
        var ct = CancellationToken.None;
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        user.UserId = fixture.OwnerUserId;
        Guid accountId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var account = Account.Create(fixture.HouseholdId, [], "Car funding", AccountType.Checking,
                AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 500m,
                today, clock.GetUtcNow());
            db.Accounts.Add(account);
            await db.SaveChangesAsync(ct);
            accountId = account.Id;
        }
        Guid goalId;
        Guid personalId;
        Guid secondGoalId;
        Guid overdueId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var goals = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            goalId = await goals.CreateAsync(fixture.HouseholdId, false, "New car", "Family vehicle",
                "EUR", 150m, null, ct);
            personalId = await goals.CreateAsync(fixture.HouseholdId, true, "Private trip", null,
                "EUR", 100m, today.AddMonths(3), ct);
            secondGoalId = await goals.CreateAsync(fixture.HouseholdId, false, "House repairs", null,
                "EUR", 400m, null, ct);
            overdueId = await goals.CreateAsync(fixture.HouseholdId, false, "Past target", null,
                "EUR", 10m, today.AddDays(-1), ct);
            await goals.AllocateAsync(fixture.HouseholdId, goalId, accountId, 100m, ct);
            var personal = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == personalId);
            if (personal.Saved != "0" || personal.TargetDate != today.AddMonths(3)
                || personal.MonthlyRequired is null) throw new Exception("Personal goal or deadline is incorrect.");
            var overdue = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == overdueId);
            if (overdue.Remaining != "10" || overdue.MonthlyRequired is not null)
                throw new Exception("An overdue goal has no future monthly pace.");
        }
        Guid transferId;
        await using (var scope = provider.CreateAsyncScope())
            transferId = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .CreateAsync(fixture.HouseholdId, fixture.PrivateAccountId, accountId,
                    new(50m, 50m, today, "private source"), ct);
        Guid purchaseId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var goals = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            var transfer = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .GetAsync(fixture.HouseholdId, transferId, ct);
            await goals.SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, true, ct);
            try
            {
                await goals.SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, true, ct);
                throw new Exception("A transfer funded a goal twice.");
            }
            catch (ConflictException) { }
            try
            {
                await goals.AllocateAsync(fixture.HouseholdId, secondGoalId, accountId, 401m, ct);
                throw new Exception("The account money was overallocated.");
            }
            catch (ConflictException) { }
            await goals.AllocateAsync(fixture.HouseholdId, secondGoalId, accountId, 400m, ct);
            try
            {
                await goals.AllocateAsync(fixture.HouseholdId, goalId, accountId, 1m, ct);
                throw new Exception("An account funded the same money across two goals.");
            }
            catch (ConflictException) { }
            var view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == goalId);
            if (view.Saved != "150" || view.Remaining != "0" || view.MonthlyRequired != "0")
                throw new Exception("Goal progress is not based on its allocations.");
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var purchase = Transaction.Create(fixture.HouseholdId, accountId, fixture.OwnerMemberId,
                TransactionKind.Expense, TransactionVisibility.Household, CurrencyCode.Eur,
                "Car dealer", null, today, [new TransactionItemDraft("Deposit", TestIds.Groceries, "Groceries", "🛒", 30m)],
                [], clock.GetUtcNow());
            db.Transactions.Add(purchase);
            await db.SaveChangesAsync(ct);
            purchaseId = purchase.Id;
            await goals.LinkPurchaseAsync(fixture.HouseholdId, goalId, purchaseId, 30m, purchase.UpdatedAt, ct);
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == goalId);
            if (view.Saved != "150" || view.Spent != "30" || view.Available != "120"
                || view.Remaining != "0") throw new Exception("A purchase must not undo the funded goal.");
            if (await db.Transactions.SingleAsync(x => x.Id == purchaseId, ct) is not { Kind: TransactionKind.Expense })
                throw new Exception("The purchase must remain an expense.");
        }
        user.UserId = fixture.MemberUserId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var goals = await scope.ServiceProvider.GetRequiredService<GoalsHandler>()
                .ListAsync(fixture.HouseholdId, today, ct);
            if (goals.Any(x => x.Id == personalId) || goals.Single(x => x.Id == goalId).LinkedTransferIds.Contains(transferId)
                || goals.Single(x => x.Id == goalId).Saved != "150")
                throw new Exception("Shared progress leaked a private transfer or private goal.");
        }
        user.UserId = fixture.OwnerUserId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var handler = scope.ServiceProvider.GetRequiredService<TransferHandler>();
            var transfer = await handler.GetAsync(fixture.HouseholdId, transferId, ct);
            await handler.UpdateAsync(fixture.HouseholdId, transferId,
                new(70m, 70m, today, "private source"), transfer.UpdatedAt, ct);
            var goals = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            var view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == goalId);
            if (view.Saved != "170" || view.Spent != "30")
                throw new Exception("Transfer edits must change funding without duplicating purchases.");
            transfer = await handler.GetAsync(fixture.HouseholdId, transferId, ct);
            await handler.VoidAsync(fixture.HouseholdId, transferId, transfer.UpdatedAt, ct);
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == goalId);
            if (view.Saved != "100" || view.Remaining != "50")
                throw new Exception("Voiding a transfer must remove its contribution.");
        }
    }
}
