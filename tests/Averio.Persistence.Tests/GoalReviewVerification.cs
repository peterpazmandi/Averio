using Averio.Application.Goals;
using Averio.Application.Common.Exceptions;
using Averio.Application.Transfers;
using Averio.Application.Transactions.Common;
using Averio.Application.Transactions.CreateTransaction;
using Averio.Application.Transactions.Refunds;
using Averio.Application.Transactions.UpdateTransaction;
using Averio.Application.Transactions.VoidTransaction;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class GoalReviewVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture fixture, TimeProvider clock)
    {
        user.UserId = fixture.OwnerUserId;
        await ConcurrentMovesAsync(provider, fixture, clock);
        await PurchaseEditsAsync(provider, fixture, clock);
        await SettlementCapacityAsync(provider, fixture, clock);
        Console.WriteLine("PASS goal review regressions: stale allocation moves, purchase edits, settlement retries, voids and refunds");
    }

    private static async Task ConcurrentMovesAsync(IServiceProvider provider, Fixture f, TimeProvider clock)
    {
        var (accountId, _) = await AccountsAsync(provider, f, clock);
        Guid sourceId, targetOneId, targetTwoId, allocationId;
        await using (var seed = provider.CreateAsyncScope())
        {
            var goals = seed.ServiceProvider.GetRequiredService<GoalsHandler>();
            sourceId = await GoalAsync(goals, f, "Move source");
            targetOneId = await GoalAsync(goals, f, "Move target one");
            targetTwoId = await GoalAsync(goals, f, "Move target two");
            allocationId = await goals.AllocateAsync(f.HouseholdId, sourceId, accountId, 100m, default);
        }
        await using var first = provider.CreateAsyncScope();
        await using var second = provider.CreateAsyncScope();
        // Simulate scopes that loaded the allocation before another command changed it.
        // The household lock serializes the commands, but EF must also refresh tracked values.
        foreach (var scope in new[] { first, second })
            _ = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().GoalAllocations
                .SingleAsync(x => x.Id == allocationId);
        await Task.WhenAll(
            first.ServiceProvider.GetRequiredService<GoalsHandler>()
                .MoveAsync(f.HouseholdId, sourceId, targetOneId, allocationId, 40m, default),
            second.ServiceProvider.GetRequiredService<GoalsHandler>()
                .MoveAsync(f.HouseholdId, sourceId, targetTwoId, allocationId, 40m, default))
            .WaitAsync(TimeSpan.FromSeconds(20));
        await using var check = provider.CreateAsyncScope();
        var db = check.ServiceProvider.GetRequiredService<AverioDbContext>();
        var amounts = await db.GoalAllocations.Where(x => x.AccountId == accountId).ToListAsync();
        Check(amounts.Sum(x => x.Amount) == 100m && amounts.Single(x => x.Id == allocationId).Amount == 20m,
            "Concurrent partial moves must conserve the original allocation.");
    }

    private static async Task PurchaseEditsAsync(IServiceProvider provider, Fixture f, TimeProvider clock)
    {
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        var (accountId, _) = await AccountsAsync(provider, f, clock);
        Guid goalId, expenseId;
        await using (var seed = provider.CreateAsyncScope())
        {
            var goals = seed.ServiceProvider.GetRequiredService<GoalsHandler>();
            goalId = await GoalAsync(goals, f, "Edited purchase");
            await goals.AllocateAsync(f.HouseholdId, goalId, accountId, 100m, default);
            expenseId = await ExpenseAsync(seed.ServiceProvider, f, accountId, today, clock);
            var expense = await seed.ServiceProvider.GetRequiredService<AverioDbContext>().Transactions.SingleAsync(x => x.Id == expenseId);
            await goals.LinkPurchaseAsync(f.HouseholdId, goalId, expenseId, 100m, expense.UpdatedAt, default);
        }
        await EditAsync(TransactionKind.Income, today);
        await ExpectAsync("0", "100", false);
        await EditAsync(TransactionKind.Expense, today.AddDays(1));
        await ExpectAsync("0", "100", false);
        await EditAsync(TransactionKind.Expense, today);
        await ExpectAsync("100", "0", true);

        async Task EditAsync(TransactionKind kind, DateOnly on)
        {
            await using var scope = provider.CreateAsyncScope();
            var expense = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Transactions
                .AsNoTracking().SingleAsync(x => x.Id == expenseId);
            await scope.ServiceProvider.GetRequiredService<UpdateTransactionHandler>().HandleAsync(new(
                f.HouseholdId, expenseId, accountId, kind, TransactionVisibility.Household,
                "Review purchase", null, on,
                [new TransactionItemInput("Purchase", kind == TransactionKind.Income ? TestIds.Salary : TestIds.Groceries, 100m)],
                [], expense.UpdatedAt), default);
        }
        async Task ExpectAsync(string spent, string reserved, bool active)
        {
            await using var scope = provider.CreateAsyncScope();
            var goals = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            var view = (await goals.ListAsync(f.HouseholdId, today, default)).Single(x => x.Id == goalId);
            var availability = (await goals.AccountAvailabilityAsync(f.HouseholdId, default)).Single(x => x.AccountId == accountId);
            Check(view.Spent == spent && view.Purchases.Single().IsActive == active && availability.Reserved == reserved,
                "Only a posted expense through today may consume a goal reservation.");
        }
    }

    private static async Task SettlementCapacityAsync(IServiceProvider provider, Fixture f, TimeProvider clock)
    {
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        var (fundingId, payingId) = await AccountsAsync(provider, f, clock);
        await using var setup = provider.CreateAsyncScope();
        var goals = setup.ServiceProvider.GetRequiredService<GoalsHandler>();
        var goalId = await GoalAsync(goals, f, "Settlement capacity");
        await goals.AllocateAsync(f.HouseholdId, goalId, fundingId, 100m, default);
        var firstId = await ExpenseAsync(setup.ServiceProvider, f, payingId, today, clock);
        await LinkAsync(firstId, 100m);
        var transfers = setup.ServiceProvider.GetRequiredService<TransferHandler>();
        var transferId = await transfers.CreateAsync(f.HouseholdId, fundingId, payingId, new(100m, 100m, today, null), default);
        var transfer = await transfers.GetAsync(f.HouseholdId, transferId, default);
        await SettleAsync(firstId);
        await SettleAsync(firstId); // An identical PUT must succeed without another activity.
        var view = (await goals.ListAsync(f.HouseholdId, today, default)).Single(x => x.Id == goalId);
        Check(view.Activity.Count(x => x.Type == "settled") == 1, "A settlement retry must not duplicate audit history.");

        await using (var scope = provider.CreateAsyncScope())
        {
            var expense = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Transactions.SingleAsync(x => x.Id == firstId);
            await scope.ServiceProvider.GetRequiredService<VoidTransactionHandler>()
                .HandleAsync(f.HouseholdId, firstId, expense.UpdatedAt, default);
        }
        var replacementId = await ExpenseAsync(setup.ServiceProvider, f, payingId, today, clock);
        await LinkAsync(replacementId, 100m);
        await SettleAsync(replacementId);
        await using (var scope = provider.CreateAsyncScope())
        {
            var expense = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Transactions
                .Include(x => x.Items).SingleAsync(x => x.Id == replacementId);
            await scope.ServiceProvider.GetRequiredService<ItemRefundHandler>().RecordAsync(f.HouseholdId, replacementId,
                new(expense.Items.Single().Id, 50m, today, Guid.NewGuid(), expense.UpdatedAt, true), default);
        }
        var lastId = await ExpenseAsync(setup.ServiceProvider, f, payingId, today, clock, 50m);
        await LinkAsync(lastId, 50m);
        await SettleAsync(lastId);
        await SettleAsync(replacementId); // Retry the partially refunded match at its effective amount.
        view = (await goals.ListAsync(f.HouseholdId, today, default)).Single(x => x.Id == goalId);
        Check(view.Spent == "100" && view.Purchases.Count(x => x.IsActive && x.Settled) == 2,
            "Voided purchases and refunded amounts must free settlement capacity without making valid matches pending.");
        var availability = (await goals.AccountAvailabilityAsync(f.HouseholdId, default)).Single(x => x.AccountId == fundingId);
        Check(availability.Reserved == "0" && availability.Committed == "0", "Settled net purchases release the funding reservation exactly once.");
        var otherGoalId = await GoalAsync(goals, f, "No settlement overuse");
        await goals.AllocateAsync(f.HouseholdId, otherGoalId, fundingId, 100m, default);
        var extraId = await ExpenseAsync(setup.ServiceProvider, f, payingId, today, clock, 1m);
        await using (var scope = provider.CreateAsyncScope())
        {
            var handler = scope.ServiceProvider.GetRequiredService<GoalsHandler>();
            var expense = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Transactions.SingleAsync(x => x.Id == extraId);
            await handler.LinkPurchaseAsync(f.HouseholdId, otherGoalId, extraId, 1m, expense.UpdatedAt, default, fundingId);
            try
            {
                await handler.SetPurchaseSettlementAsync(f.HouseholdId, otherGoalId, extraId, transferId, transfer.UpdatedAt, default);
                throw new Exception("A transfer must not settle more than its amount across goals.");
            }
            catch (ConflictException) { }
        }

        async Task LinkAsync(Guid expenseId, decimal amount)
        {
            await using var scope = provider.CreateAsyncScope();
            var expense = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Transactions.SingleAsync(x => x.Id == expenseId);
            await scope.ServiceProvider.GetRequiredService<GoalsHandler>()
                .LinkPurchaseAsync(f.HouseholdId, goalId, expenseId, amount, expense.UpdatedAt, default, fundingId);
        }
        async Task SettleAsync(Guid expenseId)
        {
            await using var scope = provider.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<GoalsHandler>()
                .SetPurchaseSettlementAsync(f.HouseholdId, goalId, expenseId, transferId, transfer.UpdatedAt, default);
        }
    }

    private static async Task<(Guid Funding, Guid Paying)> AccountsAsync(IServiceProvider provider, Fixture f, TimeProvider clock)
    {
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        var funding = Account.Create(f.HouseholdId, [], "Review funding", AccountType.Savings,
            AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 500m, today, clock.GetUtcNow());
        var paying = Account.Create(f.HouseholdId, [], "Review paying", AccountType.Checking,
            AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 500m, today, clock.GetUtcNow());
        db.Accounts.AddRange(funding, paying);
        await db.SaveChangesAsync();
        return (funding.Id, paying.Id);
    }

    private static Task<Guid> GoalAsync(GoalsHandler goals, Fixture f, string name)
        => goals.CreateAsync(f.HouseholdId, false, name, null, "EUR", 100m, null, default);

    private static async Task<Guid> ExpenseAsync(IServiceProvider services, Fixture f, Guid accountId,
        DateOnly today, TimeProvider clock, decimal amount = 100m)
    {
        return await services.GetRequiredService<CreateTransactionHandler>().HandleAsync(new(
            f.HouseholdId, accountId, TransactionKind.Expense, TransactionVisibility.Household,
            "Review purchase", null, today, [new TransactionItemInput("Purchase", TestIds.Groceries, amount)], []), default);
    }

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }
}
