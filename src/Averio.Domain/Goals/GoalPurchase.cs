namespace Averio.Domain.Goals;

// Links a real expense to the purpose; the expense remains a normal expense.
public sealed class GoalPurchase
{
    private GoalPurchase() { }
    public Guid HouseholdId { get; private set; }
    public Guid GoalId { get; private set; }
    public Guid TransactionId { get; private set; }
    public Guid AccountId { get; private set; }
    public decimal Amount { get; private set; }
    public Guid? SettlementTransferId { get; private set; }

    public void SetSettlement(Guid? transferId) => SettlementTransferId = transferId;

    public static GoalPurchase Create(Guid householdId, Guid goalId, Guid transactionId, Guid accountId, decimal amount)
    {
        if (householdId == Guid.Empty || goalId == Guid.Empty || transactionId == Guid.Empty || accountId == Guid.Empty
            || amount <= 0m || amount > 999999999999999.9999m || decimal.Round(amount, 4) != amount)
            throw new ArgumentException("A purchase needs a valid positive amount, goal and transaction.");
        return new() { HouseholdId = householdId, GoalId = goalId, TransactionId = transactionId,
            AccountId = accountId, Amount = amount };
    }
}
