using Averio.Application.Billing;
using Averio.Application.Entitlements;
using Averio.Application.Receipts;
using Averio.Domain.Billing;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Billing;

internal sealed class BillingUsageReader(AverioDbContext db) : IBillingUsageReader
{
    public Task<int> SuccessfulScansAsync(Guid household, DateTimeOffset start, DateTimeOffset end, CancellationToken ct)
        => db.Set<Averio.Domain.Receipts.ReceiptScan>().AsNoTracking().CountAsync(x => x.HouseholdId == household
            && x.CreatedAt >= start && x.CreatedAt < end && (x.Status == Averio.Domain.Receipts.ReceiptScanStatus.Ready
                || x.Status == Averio.Domain.Receipts.ReceiptScanStatus.Posted
                || x.Status == Averio.Domain.Receipts.ReceiptScanStatus.Discarded && x.Attempts > 0 && x.FailureCode == null), ct);
}

internal sealed class HouseholdBillingRepository(AverioDbContext db) : IHouseholdBillingRepository
{
    public Task<HouseholdBillingManager?> ManagerAsync(Guid household, CancellationToken ct)
        => db.Set<HouseholdBillingManager>().SingleOrDefaultAsync(x => x.HouseholdId == household, ct);
    public Task<HouseholdSubscription?> CurrentAsync(Guid household, string environment, CancellationToken ct)
        => db.Set<HouseholdSubscription>().SingleOrDefaultAsync(x => x.HouseholdId == household
            && x.Environment == environment && x.IsCurrent, ct);
    public Task<BillingCheckout?> OpenCheckoutAsync(Guid household, string environment, CancellationToken ct)
        => db.Set<BillingCheckout>().AsNoTracking().SingleOrDefaultAsync(x => x.HouseholdId == household && x.Environment == environment && x.Open, ct);
    public void Add(HouseholdBillingManager manager) => db.Add(manager);
    public async Task<IReadOnlyList<HouseholdSubscription>> PurchasesAsync(Guid payer, string environment, int skip, CancellationToken ct)
        => await db.Set<HouseholdSubscription>().AsNoTracking().Where(x => x.PayerUserId == payer && x.Environment == environment)
            .OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Skip(skip).Take(100).ToListAsync(ct);
    public async Task<HouseholdSubscription?> PurchaseAsync(Guid id, Guid payer, CancellationToken ct)
    {
        var row = await db.Set<HouseholdSubscription>().SingleOrDefaultAsync(x => x.Id == id && x.PayerUserId == payer, ct);
        if (row is not null && db.Database.CurrentTransaction is not null) await db.Entry(row).ReloadAsync(ct);
        return row;
    }
    public async Task LockHouseholdAsync(Guid household, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Transaction required.");
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM households WHERE id = {household} FOR UPDATE", ct);
    }
}

internal sealed class SubscriptionEntitlements(AverioDbContext db, HouseholdEntitlements beta,
    ReceiptOptions receipts, BillingOptions options, TimeProvider clock) : IHouseholdEntitlements
{
    public async Task<HouseholdAccessState> GetAsync(Guid householdId, CancellationToken ct = default)
    {
        var existing = beta.Get(householdId);
        var subscription = await db.Set<HouseholdSubscription>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.HouseholdId == householdId && x.IsCurrent && x.Environment == options.Environment, ct);
        var until = subscription?.AccessUntil();
        var grant = await PremiumBeta.ActiveUntilAsync(db, householdId, options.Environment, clock.GetUtcNow(), ct);
        if (grant.HasValue && (!until.HasValue || grant.Value > until.Value)) until = grant;
        if (until is null || until <= clock.GetUtcNow()
            || existing.Premium && (existing.PremiumUntil is null || existing.PremiumUntil >= until)) return existing;
        // Reuse the capability definition; subscription persistence does not own feature policy.
        return new HouseholdEntitlements(new() { PremiumHouseholds = { [householdId] = until.Value } }, receipts, clock).Get(householdId);
    }
}
