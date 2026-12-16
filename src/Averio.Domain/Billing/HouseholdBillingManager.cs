namespace Averio.Domain.Billing;

public sealed class HouseholdBillingManager
{
    private HouseholdBillingManager() { }
    public Guid HouseholdId { get; private set; }
    public Guid? ManagerUserId { get; private set; }
    public Guid? NomineeUserId { get; private set; }
    public Guid Version { get; private set; } = Guid.NewGuid();
    public DateTimeOffset UpdatedAt { get; private set; }
    public static HouseholdBillingManager Create(Guid household, DateTimeOffset now)
        => household == Guid.Empty ? throw new ArgumentException("Household required.") : new() { HouseholdId = household, UpdatedAt = now };
    public void Nominate(Guid user, DateTimeOffset now)
    {
        if (user == Guid.Empty) throw new ArgumentException("Nominee required.");
        NomineeUserId = user; Touch(now);
    }
    public void Accept(Guid user, DateTimeOffset now)
    {
        if (NomineeUserId != user) throw new InvalidOperationException("No matching nomination.");
        ManagerUserId = user; NomineeUserId = null; Touch(now);
    }
    public void Depart(Guid user, DateTimeOffset now)
    {
        if (ManagerUserId != user && NomineeUserId != user) return;
        if (ManagerUserId == user) ManagerUserId = null;
        if (NomineeUserId == user) NomineeUserId = null;
        Touch(now);
    }
    private void Touch(DateTimeOffset now) { UpdatedAt = now; Version = Guid.NewGuid(); }
}
