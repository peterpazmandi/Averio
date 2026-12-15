namespace Averio.Domain.Goals;

public sealed class GoalAutoAllocationRule
{
    private GoalAutoAllocationRule() { }
    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid GoalId { get; private set; }
    public Guid AccountId { get; private set; }
    public Guid OwnerMemberId { get; private set; }
    public decimal Amount { get; private set; }
    public int DayOfMonth { get; private set; }
    public bool Active { get; private set; }
    public DateTimeOffset? LastSkippedAt { get; private set; }
    public DateOnly? LastAppliedPeriod { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }

    public static GoalAutoAllocationRule Create(Guid householdId, Guid goalId, Guid accountId,
        Guid ownerMemberId, decimal amount, int day, DateTimeOffset now)
    {
        if (householdId == Guid.Empty || goalId == Guid.Empty || accountId == Guid.Empty
            || ownerMemberId == Guid.Empty || amount <= 0m || decimal.Round(amount, 4) != amount
            || day is < 1 or > 28)
            throw new ArgumentException("Invalid automatic goal allocation rule.");
        return new() { Id = Guid.NewGuid(), HouseholdId = householdId, GoalId = goalId,
            AccountId = accountId, OwnerMemberId = ownerMemberId, Amount = amount,
            DayOfMonth = day, Active = true, CreatedAt = now };
    }

    public void Pause() => Active = false;
    public void MarkSkipped(DateTimeOffset now) => LastSkippedAt = now;
    public void MarkApplied(DateOnly period) { LastAppliedPeriod = period; LastSkippedAt = null; }
}
