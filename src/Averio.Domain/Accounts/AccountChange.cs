namespace Averio.Domain.Accounts;

// Append-only account history. Balance changes are ledger-neutral corrections, not income.
public sealed class AccountChange
{
    private AccountChange() { }

    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid AccountId { get; private set; }
    public Guid ActorMemberId { get; private set; }
    public string Kind { get; private set; } = null!;
    public string? Field { get; private set; }
    public string? Before { get; private set; }
    public string? After { get; private set; }
    public decimal Delta { get; private set; }
    public DateOnly EffectiveDate { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }

    public static AccountChange Record(Guid householdId, Guid accountId, Guid actorMemberId,
        string kind, string? field, string? before, string? after, decimal delta,
        DateOnly effectiveDate, DateTimeOffset now) => new()
        {
            Id = Guid.NewGuid(), HouseholdId = householdId, AccountId = accountId,
            ActorMemberId = actorMemberId, Kind = kind, Field = field,
            Before = before, After = after, Delta = delta,
            EffectiveDate = effectiveDate, CreatedAt = now,
        };
}
