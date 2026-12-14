namespace Averio.Domain.Goals;

// Earmarking is a planning entry. It never posts an account movement.
public sealed class GoalAllocation
{
    private GoalAllocation() { }
    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid GoalId { get; private set; }
    public Guid AccountId { get; private set; }
    public decimal Amount { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public Guid? AutoRuleId { get; private set; }
    public DateOnly? AutoPeriod { get; private set; }

    public static GoalAllocation Create(Guid householdId, Guid goalId, Guid accountId, decimal amount, DateTimeOffset now,
        Guid? autoRuleId = null, DateOnly? autoPeriod = null)
    {
        if (householdId == Guid.Empty || goalId == Guid.Empty || accountId == Guid.Empty
            || amount <= 0m || amount > 999999999999999.9999m || decimal.Round(amount, 4) != amount)
            throw new ArgumentException("An allocation needs a valid positive amount, goal and account.");
        return new() { Id = Guid.NewGuid(), HouseholdId = householdId, GoalId = goalId,
            AccountId = accountId, Amount = amount, CreatedAt = now,
            AutoRuleId = autoRuleId, AutoPeriod = autoPeriod };
    }

    public void Reduce(decimal amount)
    {
        if (amount <= 0m || amount >= Amount) throw new ArgumentOutOfRangeException(nameof(amount));
        Amount -= amount;
    }
}
