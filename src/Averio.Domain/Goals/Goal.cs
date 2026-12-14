using Averio.Domain.Common;

namespace Averio.Domain.Goals;

// A goal is a purpose, independent of the accounts that hold its money.
public sealed class Goal
{
    private Goal() { }

    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid? OwnerHouseholdMemberId { get; private set; }
    public string Name { get; private set; } = null!;
    public string? Description { get; private set; }
    public CurrencyCode Currency { get; private set; }
    public decimal TargetAmount { get; private set; }
    public DateOnly? TargetDate { get; private set; }
    public decimal? PlannedMonthlyAmount { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    public static Goal Create(Guid householdId, Guid? ownerId, string name, string? description,
        CurrencyCode currency, decimal targetAmount, DateOnly? targetDate, DateTimeOffset now,
        decimal? plannedMonthlyAmount = null)
    {
        if (householdId == Guid.Empty || ownerId == Guid.Empty)
            throw new ArgumentException("A goal needs a household and a valid optional owner.");
        var goal = new Goal { Id = Guid.NewGuid(), HouseholdId = householdId,
            OwnerHouseholdMemberId = ownerId, Currency = currency, CreatedAt = now, UpdatedAt = now };
        goal.Update(name, description, targetAmount, targetDate, now, plannedMonthlyAmount);
        return goal;
    }

    public void Update(string name, string? description, decimal targetAmount, DateOnly? targetDate, DateTimeOffset now,
        decimal? plannedMonthlyAmount = null)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100
            || description?.Trim().Length > 500 || targetDate is { } date && date == default
            || targetAmount <= 0 || targetAmount > 999999999999999.9999m
            || decimal.Round(targetAmount, 4) != targetAmount
            || plannedMonthlyAmount is { } planned && (planned <= 0m || planned > 999999999999999.9999m
                || decimal.Round(planned, 4) != planned))
            throw new ArgumentException("Invalid goal details.");
        Name = name.Trim();
        Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        TargetAmount = targetAmount;
        TargetDate = targetDate;
        PlannedMonthlyAmount = plannedMonthlyAmount;
        UpdatedAt = new(Math.Max(now.UtcTicks - now.UtcTicks % 10, UpdatedAt.UtcTicks + 10), TimeSpan.Zero);
    }
}
