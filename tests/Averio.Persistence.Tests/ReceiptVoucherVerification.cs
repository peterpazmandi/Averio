using System.Text.Json;
using Averio.Application.Receipts;
using Averio.Application.Transactions.Common;
using Averio.Application.Transactions.CreateTransaction;
using Averio.Domain.Accounts;
using Averio.Domain.Categories;
using Averio.Domain.Common;
using Averio.Domain.Receipts;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class ReceiptVoucherVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture fixture, MutableTimeProvider clock)
    {
        user.UserId = fixture.OwnerUserId;
        var now = clock.GetUtcNow();
        var day = DateOnly.FromDateTime(now.UtcDateTime);
        Guid accountId;
        Guid[] categories;
        ReceiptScan scan;
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var account = Account.Create(fixture.HouseholdId, [], "Voucher regression", AccountType.Checking,
                AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Huf, 0, day, now);
            categories = await db.Categories.Where(category => category.IsBase && !category.IsArchived && category.Kind == CategoryKind.Expense)
                .OrderBy(category => category.Id).Select(category => category.Id).Take(2).ToArrayAsync();
            Check(categories.Length == 2, "Two expense categories required");
            accountId = account.Id;
            scan = ReceiptScan.Create(fixture.HouseholdId, fixture.OwnerMemberId, Guid.NewGuid(), new string('b', 64), 1, now);
            db.Add(account); db.Add(scan); await db.SaveChangesAsync();
            var draft = JsonSerializer.Serialize(new ReceiptDraft("Synthetic shop", day.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), "HUF", "3015", [
                new("Item one", "399", "Item"), new("Item two", "399", "Item"), new("Item three", "699", "Item"), new("Item four", "2756", "Item"),
                new("Product reduction", "-50", "Discount"), new("Product reduction", "-44", "Discount"), new("Product reduction", "-44", "Discount"),
                new("Promotional voucher 600", "-600", "Discount"), new("Promotional voucher 500", "-500", "Discount"),
                new("Bank card", "3015", "Payment")
            ], []));
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE receipt_scans SET status = 'Ready', attempts = 1, draft_json = {draft} WHERE id = {scan.Id}");
        }
        var command = new CreateTransactionCommand(fixture.HouseholdId, accountId, TransactionKind.Expense,
            TransactionVisibility.Household, "Synthetic shop", null, day, [
                new TransactionItemInput("Item one", categories[0], 260m),
                new TransactionItemInput("Item two", categories[0], 260m),
                new TransactionItemInput("Item three", categories[0], 476m),
                new TransactionItemInput("Item four", categories[1], 2019m),
            ], []);
        async Task<Guid> Confirm()
        {
            using var scope = provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<PostReceiptHandler>().HandleAsync(
                fixture.HouseholdId, scan.Id, scan.Version, "HUF", 3015m, command, default);
        }
        var transactionId = await Confirm();
        Check(await Confirm() == transactionId, "Confirmation retry must not duplicate voucher effects");
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var transaction = await db.Transactions.Include(transaction => transaction.Items).SingleAsync(transaction => transaction.Id == transactionId);
            Check(transaction.Amount == 3015m && transaction.Items.Count == 4, "Only positive net item prices reach the ledger");
            Check(transaction.Items.Where(item => item.CategoryId == categories[0]).Sum(item => item.Amount) == 996m
                && transaction.Items.Where(item => item.CategoryId == categories[1]).Sum(item => item.Amount) == 2019m, "Item category totals must include voucher reductions");
            foreach (var period in new[] { TransactionAggregatePeriod.Day, TransactionAggregatePeriod.Month, TransactionAggregatePeriod.Year })
            {
                var rows = await db.TransactionAggregates.Where(row => row.AccountId == accountId && row.Period == period).ToListAsync();
                Check(rows.Where(row => row.DimensionType == TransactionAggregateDimension.Account).Sum(row => row.ExpenseAmount) == 3015m, "Cash-flow statistics use net expenditure");
                var categoryRows = rows.Where(row => row.DimensionType == TransactionAggregateDimension.Category).ToArray();
                Check(categoryRows.Single(row => row.DimensionId == categories[0]).ExpenseAmount == 996m
                    && categoryRows.Single(row => row.DimensionId == categories[1]).ExpenseAmount == 2019m
                    && categoryRows.Sum(row => row.ExpenseAmount) == 3015m, "Daily/monthly/yearly category statistics must reconcile to net payment");
            }
            Check(await db.Transactions.CountAsync(transaction => transaction.AccountId == accountId) == 1, "Voucher savings must not create another income or expense transaction");
        }
        Console.WriteLine("PASS receipt voucher net prices, category/cash-flow aggregates and confirmation idempotency");
    }

    private static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
}
