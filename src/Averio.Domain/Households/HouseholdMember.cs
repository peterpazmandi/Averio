namespace Averio.Domain.Households;

public sealed class HouseholdMember
{
    private HouseholdMember()
    {
    }

    private HouseholdMember(
        Guid id,
        Guid householdId,
        Guid userId,
        HouseholdRole role,
        DateTimeOffset joinedAtUtc)
    {
        Id = id;
        HouseholdId = householdId;
        UserId = userId;
        Role = role;
        JoinedAtUtc = joinedAtUtc;
    }

    public Guid Id { get; private set; }

    public Guid HouseholdId { get; private set; }

    public Guid UserId { get; private set; }

    public HouseholdRole Role { get; private set; }

    public DateTimeOffset? PremiumInterestAt { get; private set; }

    public DateTimeOffset? PremiumInterestDeclinedAt { get; private set; }

    public void SetPremiumInterest(bool? interested, DateTimeOffset now)
    {
        PremiumInterestAt = interested == true ? PremiumInterestAt ?? now : null;
        PremiumInterestDeclinedAt = interested == false ? PremiumInterestDeclinedAt ?? now : null;
    }

    public DateTimeOffset? ReviewReminderEnabledAt { get; private set; }

    public void SetReviewReminder(bool enabled, DateTimeOffset now)
        => ReviewReminderEnabledAt = enabled ? ReviewReminderEnabledAt ?? now : null;

    public DateTimeOffset JoinedAtUtc { get; private set; }
    public DateTimeOffset? LeftAtUtc { get; private set; }
    public void Leave(DateTimeOffset now)
    {
        LeftAtUtc = now;
        SetPremiumInterest(null, now);
    }

    internal void BecomeOwner() => Role = HouseholdRole.Owner;
    internal static HouseholdMember CreateMember(Guid householdId, Guid userId, DateTimeOffset now)
        => new(Guid.NewGuid(), householdId, userId, HouseholdRole.Member, now);

    internal static HouseholdMember CreateOwner(
        Guid householdId,
        Guid userId,
        DateTimeOffset joinedAtUtc)
    {
        return new HouseholdMember(
            Guid.NewGuid(),
            householdId,
            userId,
            HouseholdRole.Owner,
            joinedAtUtc);
    }
}

