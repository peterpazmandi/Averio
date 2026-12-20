using Averio.Application.Common.Abstractions;
using Averio.Domain.Accounts;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class AccountChangeRepository(AverioDbContext db) : IAccountChangeRepository
{
    public void Add(AccountChange change) => db.AccountChanges.Add(change);

    public async Task<IReadOnlyList<AccountChange>> ListAsync(Guid householdId, Guid accountId, CancellationToken ct)
        => await db.AccountChanges.AsNoTracking()
            .Where(x => x.HouseholdId == householdId && x.AccountId == accountId)
            .OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id).ToListAsync(ct);
}
