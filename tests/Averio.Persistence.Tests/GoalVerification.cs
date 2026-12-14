using Averio.Application.Common.Exceptions;
using Averio.Application.Statistics.Reports;
using Averio.Application.Transfers;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class GoalVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture fixture, MutableTimeProvider clock)
    {
        var ct = CancellationToken.None;
        var today = new DateOnly(2026, 9, 21);
        user.UserId = fixture.OwnerUserId;
        Guid goalId;
        Guid privateGoalId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var account = Account.Create(fixture.HouseholdId, [], "Shared goal verification", AccountType.Savings,
                AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 0m,
                new DateOnly(2026, 9, 1), clock.GetUtcNow());
            var privateGoal = Account.Create(fixture.HouseholdId, [fixture.OwnerMemberId], "Private goal verification", AccountType.Savings,
                AccountScope.Personal, AccountVisibility.Private, false, CurrencyCode.Eur, 0m,
                new DateOnly(2026, 9, 1), clock.GetUtcNow());
            db.Accounts.AddRange(account, privateGoal);
            await db.SaveChangesAsync(ct);
            goalId = account.Id;
            privateGoalId = privateGoal.Id;
            await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .SetGoalAsync(fixture.HouseholdId, goalId, 100m, account.UpdatedAt, ct);
            await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .SetGoalAsync(fixture.HouseholdId, privateGoalId, 50m, privateGoal.UpdatedAt, ct);
        }
        await using (var scope = provider.CreateAsyncScope())
        {
            var goal = (await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct)).Single(g => g.AccountId == goalId);
            Check(goal.Target == "100" && goal.TargetDate is null && goal.MonthlyRequired is null,
                "Existing undated goals stay visible and have no monthly pace.");
            Check((await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .GoalsAsync(fixture.HouseholdId, "EUR", true, today, ct)).Any(g => g.AccountId == privateGoalId),
                "An owner can see their private goal.");
            await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .SetGoalAsync(fixture.HouseholdId, goalId, 100m, goal.Version, ct, today.AddMonths(2));
        }
        await using (var scope = provider.CreateAsyncScope())
        {
            var reports = scope.ServiceProvider.GetRequiredService<StatisticsReports>();
            var dated = (await reports.GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct))
                .Single(g => g.AccountId == goalId);
            await reports.SetGoalAsync(fixture.HouseholdId, goalId, 100m, dated.Version, ct);
            var preserved = (await reports.GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct))
                .Single(g => g.AccountId == goalId);
            Check(preserved.TargetDate == today.AddMonths(2), "Older clients must not erase a saved deadline.");
        }
        Guid transferId;
        await using (var scope = provider.CreateAsyncScope())
        {
            transferId = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .CreateAsync(fixture.HouseholdId, fixture.PrivateAccountId, goalId,
                    new(25m, 25m, today, "private source details"), ct);
        }
        string before;
        await using (var scope = provider.CreateAsyncScope())
        {
            var reports = scope.ServiceProvider.GetRequiredService<StatisticsReports>();
            before = (await reports.OverviewAsync(fixture.HouseholdId, "EUR", true, today, ct)).Current.Expenses;
            var transfer = await scope.ServiceProvider.GetRequiredService<TransferHandler>().GetAsync(fixture.HouseholdId, transferId, ct);
            await reports.SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, true, ct);
        }
        await using (var scope = provider.CreateAsyncScope())
        {
            var reports = scope.ServiceProvider.GetRequiredService<StatisticsReports>();
            var goal = (await reports.GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct)).Single(g => g.AccountId == goalId);
            Check(goal.Balance == "25" && goal.Remaining == "75" && goal.MonthlyRequired == "25"
                && goal.LinkedContributions == "25", "Linked transfer contributes once to goal progress.");
            var after = (await reports.OverviewAsync(fixture.HouseholdId, "EUR", true, today, ct)).Current.Expenses;
            Check(decimal.Parse(before) - decimal.Parse(after) == 25m, "Linked funding is excluded from expense totals.");
            var handler = scope.ServiceProvider.GetRequiredService<TransferHandler>();
            var transfer = await handler.GetAsync(fixture.HouseholdId, transferId, ct);
            Check(transfer.GoalAccountId == goalId && transfer.Note == "private source details",
                "Linking must preserve the transfer.");
            try
            {
                await reports.SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, true, ct);
                throw new Exception("A transfer was linked twice.");
            }
            catch (ConflictException) { }
            await handler.UpdateAsync(fixture.HouseholdId, transferId, new(40m, 40m, today, "private source details"), transfer.UpdatedAt, ct);
        }
        await using (var scope = provider.CreateAsyncScope())
        {
            var reports = scope.ServiceProvider.GetRequiredService<StatisticsReports>();
            var goal = (await reports
                .GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct)).Single(g => g.AccountId == goalId);
            Check(goal.Balance == "40" && goal.Remaining == "60" && goal.LinkedContributions == "40",
                "An edited transfer updates goal progress without copying an amount.");
            var transfer = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .GetAsync(fixture.HouseholdId, transferId, ct);
            await reports.SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, false, ct);
            var unlinked = (await reports.GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct))
                .Single(g => g.AccountId == goalId);
            Check(unlinked.Balance == "40" && unlinked.LinkedContributions == "0",
                "Unlinking preserves the original transfer and the account balance.");
            transfer = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .GetAsync(fixture.HouseholdId, transferId, ct);
            await reports.SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, true, ct);
        }
        user.UserId = fixture.MemberUserId;
        try
        {
            await using var scope = provider.CreateAsyncScope();
            var transfer = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                .GetAsync(fixture.HouseholdId, transferId, ct);
            Check(transfer.Source is null && transfer.Destination?.AccountId == goalId && transfer.Note is null,
                "A member sees the shared goal side without private source details.");
            var reports = scope.ServiceProvider.GetRequiredService<StatisticsReports>();
            var shared = await reports.GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct);
            Check(shared.Single(g => g.AccountId == goalId).LinkedContributions == "0",
                "A shared goal must not enumerate or total another member's private transfer details.");
            Check(!shared.Any(g => g.AccountId == privateGoalId)
                && !(await reports.GoalsAsync(fixture.HouseholdId, "EUR", true, today, ct)).Any(g => g.AccountId == privateGoalId),
                "Another member cannot enumerate a private goal in either scope.");
            try
            {
                await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                    .SetContributionAsync(fixture.HouseholdId, goalId, transferId, transfer.UpdatedAt, false, ct);
                throw new Exception("A member modified another member's private transfer.");
            }
            catch (NotFoundException) { }
        }
        finally { user.UserId = fixture.OwnerUserId; }
        await using (var scope = provider.CreateAsyncScope())
        {
            var handler = scope.ServiceProvider.GetRequiredService<TransferHandler>();
            var transfer = await handler.GetAsync(fixture.HouseholdId, transferId, ct);
            await handler.VoidAsync(fixture.HouseholdId, transferId, transfer.UpdatedAt, ct);
            var goal = (await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct)).Single(g => g.AccountId == goalId);
            Check(goal.Balance == "0" && goal.Remaining == "100" && goal.LinkedContributions == "0",
                "A voided transfer stops contributing to the goal.");
            await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .SetGoalAsync(fixture.HouseholdId, goalId, 100m, goal.Version, ct, null, true);
            var undated = (await scope.ServiceProvider.GetRequiredService<StatisticsReports>()
                .GoalsAsync(fixture.HouseholdId, "EUR", false, today, ct)).Single(g => g.AccountId == goalId);
            Check(undated.TargetDate is null && undated.MonthlyRequired is null,
                "Clearing only the deadline leaves the savings target intact.");
        }
    }

    private static void Check(bool success, string message)
    {
        if (!success) throw new Exception(message);
    }
}
