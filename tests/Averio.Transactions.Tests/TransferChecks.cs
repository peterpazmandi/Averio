using Averio.Domain.Common;
using Averio.Domain.Transfers;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;

internal static class TransferChecks
{
    public static void Invariants()
    {
        var savings = Averio.Domain.Accounts.Account.Create(Guid.NewGuid(), [Guid.NewGuid()], "Emergency fund",
            Averio.Domain.Accounts.AccountType.Savings, Averio.Domain.Accounts.AccountScope.Personal,
            Averio.Domain.Accounts.AccountVisibility.Private, false, CurrencyCode.Eur, 100m,
            new DateOnly(2026, 1, 1), DateTimeOffset.UtcNow);
        savings.SetSavingsTarget(1000m, DateTimeOffset.UtcNow);
        if (savings.SavingsTarget != 1000m || savings.SavingsTargetDate is not null)
            throw new Exception("Existing goals must remain valid without a target date.");
        savings.SetSavingsTarget(1000m, DateTimeOffset.UtcNow, new DateOnly(2027, 6, 1));
        if (savings.SavingsTargetDate != new DateOnly(2027, 6, 1))
            throw new Exception("Goal target date was not retained.");
        savings.SetSavingsTarget(null, DateTimeOffset.UtcNow);
        if (savings.SavingsTargetDate is not null) throw new Exception("Removing the target must clear its date.");
        var jsonOptions = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
        var oldRequest = System.Text.Json.JsonSerializer.Deserialize<Averio.Api.Controllers.SavingsTargetRequest>(
            "{\"target\":\"100\",\"version\":\"2026-01-01T00:00:00Z\"}", jsonOptions)!;
        var clearDateRequest = System.Text.Json.JsonSerializer.Deserialize<Averio.Api.Controllers.SavingsTargetRequest>(
            "{\"target\":\"100\",\"version\":\"2026-01-01T00:00:00Z\",\"targetDate\":null}", jsonOptions)!;
        if (oldRequest.TargetDateSpecified || !clearDateRequest.TargetDateSpecified)
            throw new Exception("The API must distinguish an omitted deadline from an explicit clear.");
        var today = new DateOnly(2026, 12, 14);
        Func<decimal, DateOnly?, DateOnly, decimal?> pace = Averio.Application.Statistics.Reports.StatisticsReports.MonthlyRequired;
        if (pace(300m, new DateOnly(2027, 2, 1), today) != 100m
            || pace(1m, today, today) != 1m
            || pace(1m, today.AddDays(-1), today) is not null
            || pace(1m, null, today) is not null
            || pace(0m, today.AddDays(-1), today) != 0m)
            throw new Exception("Goal pace must cover current, future, overdue, flexible and completed goals.");
        var account = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        Transfer Create(Guid destination, decimal sent, decimal received, CurrencyCode currency)
            => Transfer.Create(Guid.NewGuid(), account, destination, Guid.NewGuid(), CurrencyCode.Eur,
                currency, sent, received, new DateOnly(2026, 9, 23), null, now);
        Reject<ArgumentException>(() => Create(account, 1m, 1m, CurrencyCode.Eur));
        Reject<ArgumentException>(() => Create(Guid.NewGuid(), 1m, 2m, CurrencyCode.Eur));
        Reject<ArgumentOutOfRangeException>(() => Create(Guid.NewGuid(), 0m, 0m, CurrencyCode.Eur));
        Reject<ArgumentOutOfRangeException>(() => Create(Guid.NewGuid(), 1.00001m, 1.00001m, CurrencyCode.Eur));
        var transfer = Create(Guid.NewGuid(), 10m, 12.3456m, CurrencyCode.Usd);
        transfer.SetGoalAccount(transfer.DestinationAccountId, now);
        if (transfer.GoalAccountId != transfer.DestinationAccountId) throw new Exception("Goal link missing.");
        var oldVersion = transfer.UpdatedAt;
        transfer.Update(20m, 24m, new DateOnly(2026, 9, 23), "updated", now.AddDays(-1));
        if (transfer.UpdatedAt <= oldVersion || transfer.UpdatedAt.UtcTicks % 10 != 0)
            throw new Exception("Transfer versions must advance at PostgreSQL precision.");
        if (transfer.GoalAccountId != transfer.DestinationAccountId || transfer.ReceivedAmount != 24m)
            throw new Exception("Contribution must follow the edited transfer amount.");
        transfer.Void(now);
        var version = transfer.UpdatedAt;
        transfer.Void(now.AddDays(1));
        if (transfer.UpdatedAt != version) throw new Exception("Repeated void must be idempotent.");
        Reject<InvalidOperationException>(() => transfer.Update(1m, 1m, new DateOnly(2026, 9, 23), null, now));
        Reject<InvalidOperationException>(() => transfer.SetGoalAccount(null, now));
    }

    public static void PersistenceModel()
    {
        using var db = new AverioDbContext(new DbContextOptionsBuilder<AverioDbContext>()
            .UseNpgsql("Host=localhost;Database=unused;Username=unused;Password=unused").Options);
        var model = db.GetService<IDesignTimeModel>().Model;
        var entity = model.FindEntityType(typeof(Transfer))!;
        if (!entity.FindProperty(nameof(Transfer.UpdatedAt))!.IsConcurrencyToken)
            throw new Exception("Transfer concurrency token missing.");
        if (entity.GetCheckConstraints().Count() != 5 || entity.GetForeignKeys().Count() != 4)
            throw new Exception("Transfer integrity constraints missing.");
        if (db.Database.HasPendingModelChanges()) throw new Exception("Migration snapshot does not match the model.");
    }

    private static void Reject<T>(Action action) where T : Exception
    { try { action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}."); }
}
