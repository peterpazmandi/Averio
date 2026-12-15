using Averio.Application.Goals;
using Averio.Application.Transfers;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class GoalPlanningVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture fixture, MutableTimeProvider clock)
    {
        var ct = CancellationToken.None;
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        user.UserId = fixture.OwnerUserId;
        Guid savingsId, payingId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var savings = Account.Create(fixture.HouseholdId, [], "Planning savings", AccountType.Savings,
                AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 200m,
                today, clock.GetUtcNow());
            var paying = Account.Create(fixture.HouseholdId, [], "Planning checking", AccountType.Checking,
                AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 100m,
                today, clock.GetUtcNow());
            db.Accounts.AddRange(savings, paying);
            await db.SaveChangesAsync(ct);
            savingsId = savings.Id;
            payingId = paying.Id;
        }
        Guid carId, repairsId, allocationId, purchaseId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var goals = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            carId = await goals.CreateAsync(fixture.HouseholdId, false, "Planning car", null,
                "EUR", 100m, today.AddMonths(3), ct, 25m);
            repairsId = await goals.CreateAsync(fixture.HouseholdId, false, "Planning repairs", null,
                "EUR", 100m, null, ct);
            await goals.AllocateAsync(fixture.HouseholdId, carId, savingsId, 100m, ct);
            allocationId = await goals.AllocateAsync(fixture.HouseholdId, repairsId, savingsId, 50m, ct);
            await goals.MoveAsync(fixture.HouseholdId, repairsId, carId, allocationId, 20m, ct);
            var views = await goals.ListAsync(fixture.HouseholdId, today, ct);
            if (views.Single(x => x.Id == carId) is not { Saved: "120", OnTrack: true }
                || views.Single(x => x.Id == repairsId).Saved != "30"
                || views.Single(x => x.Id == carId).Activity.All(x => x.Type != "moved_in"))
                throw new Exception("A move must update both goals and their audit history.");
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var expense = Transaction.Create(fixture.HouseholdId, payingId, fixture.OwnerMemberId,
                TransactionKind.Expense, TransactionVisibility.Household, CurrencyCode.Eur,
                "Car deposit", null, today, [new TransactionItemDraft("Deposit", TestIds.Groceries, "Groceries", "🛒", 50m)],
                [], clock.GetUtcNow());
            db.Transactions.Add(expense);
            await db.SaveChangesAsync(ct);
            purchaseId = expense.Id;
            await goals.LinkPurchaseAsync(fixture.HouseholdId, carId, purchaseId, 50m, expense.UpdatedAt, ct, savingsId);
            var availability = (await goals.AccountAvailabilityAsync(fixture.HouseholdId, ct))
                .Single(x => x.AccountId == savingsId);
            if (availability.Reserved != "150" || availability.Committed != "50"
                || availability.Available != "50")
                throw new Exception($"A pending cross-account purchase must not release its funding twice: balance={availability.Balance}, reserved={availability.Reserved}, committed={availability.Committed}, available={availability.Available}.");
        }
        Guid settlementId;
        await using (var scope = provider.CreateAsyncScope())
            settlementId = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .CreateAsync(fixture.HouseholdId, savingsId, payingId,
                    new(50m, 50m, today, "cover car deposit"), ct);
        await using (var scope = provider.CreateAsyncScope())
        {
            var goals = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            var transfer = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .GetAsync(fixture.HouseholdId, settlementId, ct);
            await goals.SetPurchaseSettlementAsync(fixture.HouseholdId, carId, purchaseId,
                settlementId, transfer.UpdatedAt, ct);
            var view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == carId);
            var availability = (await goals.AccountAvailabilityAsync(fixture.HouseholdId, ct))
                .Single(x => x.AccountId == savingsId);
            if (view.Saved != "120" || view.Spent != "50" || !view.Purchases.Single().Settled
                || availability.Reserved != "100" || availability.Committed != "0"
                || availability.Available != "50")
                throw new Exception("Settlement must release only the funding account reservation.");
            await goals.SetPurchaseSettlementAsync(fixture.HouseholdId, carId, purchaseId,
                null, null, ct);
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == carId);
            availability = (await goals.AccountAvailabilityAsync(fixture.HouseholdId, ct))
                .Single(x => x.AccountId == savingsId);
            if (view.Purchases.Single() is not { Settled: false, HasSettlement: false }
                || availability.Reserved != "150" || availability.Committed != "50")
                throw new Exception("Removing the payment match must restore the pending reservation.");
            await goals.SetPurchaseSettlementAsync(fixture.HouseholdId, carId, purchaseId,
                settlementId, transfer.UpdatedAt, ct);
            await goals.CreateAutoRuleAsync(fixture.HouseholdId, repairsId, savingsId, 25m, 1, ct);
            var ruleId = (await goals.ListAsync(fixture.HouseholdId, today, ct))
                .Single(x => x.Id == repairsId).AutoRules.Single().Id;
            user.UserId = null; // The nightly worker has no signed-in user.
            await goals.ProcessAutoRuleAsync(ruleId, ct);
            await goals.ProcessAutoRuleAsync(ruleId, ct);
            user.UserId = fixture.OwnerUserId;
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == repairsId);
            if (view.Saved != "55" || view.Activity.Count(x => x.Type == "automatic_allocation") != 1)
                throw new Exception("A monthly automatic allocation must run at most once.");
            var automatic = view.Allocations.Single(x => x.Amount == "25");
            await goals.RemoveAllocationAsync(fixture.HouseholdId, repairsId, automatic.Id, ct);
            user.UserId = null;
            await goals.ProcessAutoRuleAsync(ruleId, ct);
            user.UserId = fixture.OwnerUserId;
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == repairsId);
            if (view.Saved != "30")
                throw new Exception("Releasing an automatic allocation must not recreate it in the same month.");
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var waitingId = await goals.CreateAutoRuleAsync(fixture.HouseholdId, repairsId, savingsId, 100m, 1, ct);
            user.UserId = null;
            await goals.ProcessAutoRuleAsync(waitingId, ct);
            user.UserId = fixture.OwnerUserId;
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == repairsId);
            if (view.Saved != "30" || view.AutoRules.Single(x => x.Id == waitingId).LastSkippedAt is null)
                throw new Exception("An automatic rule must wait rather than overallocate an account.");
            var income = Transaction.Create(fixture.HouseholdId, savingsId, fixture.OwnerMemberId,
                TransactionKind.Income, TransactionVisibility.Household, CurrencyCode.Eur,
                "Extra savings", null, today, [new TransactionItemDraft("Income", TestIds.Salary, "Salary", "💶", 100m)],
                [], clock.GetUtcNow());
            db.Transactions.Add(income);
            await db.SaveChangesAsync(ct);
            user.UserId = null;
            await goals.ProcessAutoRuleAsync(waitingId, ct);
            user.UserId = fixture.OwnerUserId;
            view = (await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == repairsId);
            if (view.Saved != "100" || view.AutoRules.Single(x => x.Id == waitingId).LastSkippedAt is not null)
                throw new Exception("The rule must retry after money becomes available, capped at the target.");
            user.UserId = fixture.MemberUserId;
            if ((await goals.ListAsync(fixture.HouseholdId, today, ct)).Single(x => x.Id == repairsId)
                .AutoRules.All(x => x.Id != waitingId))
                throw new Exception("Household members must see a shared goal's allocation rule.");
            user.UserId = fixture.OwnerUserId;
            if (await db.Transactions.SingleAsync(x => x.Id == purchaseId, ct) is not { Kind: TransactionKind.Expense })
                throw new Exception("Goal purchases must remain ordinary expenses.");
        }
    }
}
