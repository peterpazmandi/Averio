namespace Averio.Domain.Goals;

// The transfer remains the financial record; this row only earmarks it for a purpose.
public sealed class GoalContribution
{
    private GoalContribution() { }
    public Guid HouseholdId { get; private set; }
    public Guid GoalId { get; private set; }
    public Guid TransferId { get; private set; }

    public static GoalContribution Create(Guid householdId, Guid goalId, Guid transferId)
    {
        if (householdId == Guid.Empty || goalId == Guid.Empty || transferId == Guid.Empty)
            throw new ArgumentException("A contribution needs a goal and a transfer.");
        return new() { HouseholdId = householdId, GoalId = goalId, TransferId = transferId };
    }
}
