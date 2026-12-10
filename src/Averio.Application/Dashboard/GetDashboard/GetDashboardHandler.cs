using Averio.Application.Accounts.Common;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Application.Identity;
using Averio.Application.Statistics.Reports;
using Averio.Application.Transactions.GetTransactions;
using Averio.Domain.Accounts;
using Averio.Domain.Transactions;

namespace Averio.Application.Dashboard.GetDashboard;

public sealed class GetDashboardHandler(
    ICurrentUser currentUser,
    IIdentityService identityService,
    IHouseholdRepository householdRepository,
    IAccountRepository accountRepository,
    IAccountBalanceReader accountBalanceReader,
    ITransactionRepository transactionRepository,
    ITransactionAggregateRepository aggregateRepository,
    IStatisticsReportReader statisticsReader,
    HouseholdMemberDirectory memberDirectory,
    TimeProvider timeProvider)
{
    public async Task<DashboardResult> HandleAsync(
        Guid householdId,
        CancellationToken cancellationToken)
    {
        var userId = currentUser.UserId
            ?? throw new AuthenticationFailedException();

        var household =
            await householdRepository.GetByIdForUserAsync(
                householdId,
                userId,
                cancellationToken)
            ?? throw new NotFoundException(
                "household",
                householdId);

        if (!household.IsFinancialSetupCompleted)
            throw new OnboardingRequiredException();

        var user = await identityService.FindByIdAsync(
            userId,
            cancellationToken)
            ?? throw new AuthenticationFailedException();

        var membership = household.Members.Single(
            member => member.UserId == userId);

        var reportingCurrency =
            household.ReportingCurrency?.Value
            ?? throw new OnboardingRequiredException();

        var visibleAccounts =
            await accountRepository.GetVisibleAsync(
                householdId,
                membership.Id,
                false,
                cancellationToken);

        var activeAccounts = visibleAccounts
            .Where(account => account.Status == AccountStatus.Active)
            .ToArray();

        var today = DateOnly.FromDateTime(
            timeProvider.GetUtcNow().UtcDateTime);

        var currentBalances = await accountBalanceReader.GetCurrentBalancesAsync(
            household.Id,
            membership.Id,
            activeAccounts.Select(account => account.Id).ToArray(),
            today,
            cancellationToken);

        var householdBalances = activeAccounts
            .Where(account =>
                account.Visibility == AccountVisibility.Household
                && account.IncludeInHouseholdReports)
            .GroupBy(account => account.Currency.Value)
            .Select(group => new HouseholdBalanceResult(
                group.Key,
                group.Sum(account =>
                    currentBalances.GetValueOrDefault(
                        account.Id,
                        account.BalanceAnchorAmount)),
                group.Min(account => account.BalanceAnchorDate),
                group.Max(account => account.BalanceAnchorDate)))
            .OrderByDescending(balance =>
                balance.Currency == reportingCurrency)
            .ThenBy(balance => balance.Currency)
            .ToArray();

        var names = await memberDirectory.GetAsync(
            household,
            cancellationToken);

        var accounts = activeAccounts
            .Select(account => AccountResult.From(
                account,
                names,
                currentBalances.GetValueOrDefault(
                    account.Id,
                    account.BalanceAnchorAmount), household.Members.Select(x => x.Id).ToArray()))
            .ToArray();

        var currentMonth = new DateOnly(today.Year, today.Month, 1);
        var sixMonthStart = currentMonth.AddMonths(-5);

        var cashFlowRows = await aggregateRepository.GetCashFlowAsync(
            household.Id,
            sixMonthStart,
            today,
            TransactionAggregatePeriod.Day,
            cancellationToken);

        var allVisibleAccounts = await accountRepository.GetVisibleAsync(householdId, membership.Id, true, cancellationToken);
        var currencies = allVisibleAccounts
            .Where(a => a.Visibility == AccountVisibility.Household && a.IncludeInHouseholdReports)
            .Select(a => a.Currency).Distinct().ToArray();
        var cashFlow = new List<DashboardCashFlowPeriodResult>();
        foreach (var currency in currencies)
        {
            var rows = await statisticsReader.ReadAsync(
                new StatisticsContext(householdId, membership.Id, currency, false), sixMonthStart, today, cancellationToken);
            var counts = cashFlowRows.Where(row => row.Currency == currency.Value)
                .GroupBy(row => new DateOnly(row.PeriodStart.Year, row.PeriodStart.Month, 1))
                .ToDictionary(group => group.Key, group => group.Sum(row => row.TransactionCount));
            if (!rows.Any(row => row.Income != 0m || row.Expense != 0m) && counts.Count == 0) continue;
            foreach (var first in Enumerable.Range(0, 6).Select(offset => sixMonthStart.AddMonths(offset)))
            {
                var end = first == currentMonth ? today : first.AddMonths(1).AddDays(-1);
                var period = rows.Where(row => row.Day >= first && row.Day <= end);
                cashFlow.Add(new DashboardCashFlowPeriodResult(
                    currency.Value, first, period.Sum(row => row.Income), period.Sum(row => row.Expense),
                    counts.GetValueOrDefault(first)));
            }
        }

        var latestRows = await transactionRepository.GetLatestVisibleAsync(
            household.Id,
            membership.Id,
            6,
            cancellationToken);

        var latestTransactions = latestRows
            .Select(TransactionResult.From)
            .ToArray();

        return new DashboardResult(
            user.DisplayName,
            reportingCurrency,
            householdBalances,
            accounts,
            cashFlow,
            latestTransactions);
    }
}

