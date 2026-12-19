using Averio.Domain.Accounts;

namespace Averio.Application.Common.Abstractions;

public interface IAccountChangeRepository
{
    void Add(AccountChange change);
    Task<IReadOnlyList<AccountChange>> ListAsync(Guid householdId, Guid accountId, CancellationToken ct);
}
