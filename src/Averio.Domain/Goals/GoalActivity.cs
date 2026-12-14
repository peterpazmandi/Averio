namespace Averio.Domain.Goals;

// An audit entry records a planning change, never a ledger transaction.
public sealed class GoalActivity
{
    private GoalActivity() { }
    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid GoalId { get; private set; }
    public string Type { get; private set; } = null!;
    public decimal Amount { get; private set; }
    public Guid? AccountId { get; private set; }
    public Guid? RelatedGoalId { get; private set; }
    public Guid? TransferId { get; private set; }
    public Guid? TransactionId { get; private set; }
    public Guid? ActorMemberId { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }

    public static GoalActivity Create(Guid householdId, Guid goalId, string type, decimal amount,
        DateTimeOffset now, Guid? actorMemberId = null, Guid? accountId = null,
        Guid? relatedGoalId = null, Guid? transferId = null, Guid? transactionId = null)
    {
        if (householdId == Guid.Empty || goalId == Guid.Empty || string.IsNullOrWhiteSpace(type))
            throw new ArgumentException("Invalid goal activity.");
        return new() { Id = Guid.NewGuid(), HouseholdId = householdId, GoalId = goalId,
            Type = type, Amount = amount, AccountId = accountId, RelatedGoalId = relatedGoalId,
            TransferId = transferId, TransactionId = transactionId, ActorMemberId = actorMemberId,
            CreatedAt = now };
    }
}
