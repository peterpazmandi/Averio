using Averio.Application.Notifications;
using Averio.Domain.Accounts;
using Averio.Domain.Notifications;
using Averio.Domain.Transactions;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class HouseholdActivityNotifications(
    AverioDbContext db, TimeProvider clock, INotificationChangePublisher changes) : IHouseholdActivityNotifications
{
    public async Task<IReadOnlyList<Guid>> StageTransactionAsync(Guid householdId, Guid actorUserId,
        Guid transactionId, bool updated, CancellationToken ct)
    {
        var candidates = await CandidatesAsync(householdId, actorUserId, ct);
        var recipients = new List<(Guid UserId, Guid MemberId)>();
        foreach (var candidate in candidates)
        {
            if (await db.VisibleTransactions(householdId, candidate.MemberId).AnyAsync(t =>
                    t.Id == transactionId && t.Visibility == TransactionVisibility.Household
                    && t.Status == TransactionStatus.Posted, ct))
                recipients.Add(candidate);
        }
        return Stage(actorUserId, householdId, transactionId,
            updated ? "HouseholdTransactionUpdated" : "HouseholdTransactionCreated", recipients);
    }

    public async Task<IReadOnlyList<Guid>> StageTransferAsync(Guid householdId, Guid actorUserId,
        Guid transferId, bool updated, CancellationToken ct)
    {
        var transfer = await db.Transfers.AsNoTracking().SingleAsync(t =>
            t.HouseholdId == householdId && t.Id == transferId, ct);
        var candidates = await CandidatesAsync(householdId, actorUserId, ct);
        var recipients = new List<(Guid UserId, Guid MemberId)>();
        foreach (var candidate in candidates)
        {
            var visible = await db.Accounts.AsNoTracking().AnyAsync(a =>
                a.HouseholdId == householdId
                && (a.Id == transfer.SourceAccountId || a.Id == transfer.DestinationAccountId)
                && (a.Visibility == AccountVisibility.Household
                    || a.Owners.Any(o => o.HouseholdMemberId == candidate.MemberId)), ct);
            if (visible) recipients.Add(candidate);
        }
        return Stage(actorUserId, householdId, transferId,
            updated ? "HouseholdTransferUpdated" : "HouseholdTransferCreated", recipients);
    }

    private async Task<(Guid UserId, Guid MemberId)[]> CandidatesAsync(Guid householdId, Guid actorUserId, CancellationToken ct)
    {
        var members = await db.HouseholdMembers.AsNoTracking().Where(m => m.HouseholdId == householdId
                && m.LeftAtUtc == null && m.UserId != actorUserId)
            .Select(m => new { m.UserId, MemberId = m.Id }).ToArrayAsync(ct);
        return members.Select(m => (m.UserId, m.MemberId)).ToArray();
    }

    private IReadOnlyList<Guid> Stage(Guid actorUserId, Guid householdId, Guid targetId, string type,
        IReadOnlyList<(Guid UserId, Guid MemberId)> recipients)
    {
        if (recipients.Count == 0) return [];
        var now = clock.GetUtcNow();
        var occurrence = Guid.NewGuid().ToString("N");
        db.UserNotifications.AddRange(recipients.Select(r => UserNotification.Create(
            r.UserId, householdId, r.MemberId, type, targetId, occurrence, now, actorUserId)));
        return recipients.Select(r => r.UserId).ToArray();
    }

    public async Task PublishAsync(IReadOnlyList<Guid> recipientUserIds, CancellationToken ct)
    {
        foreach (var userId in recipientUserIds.Distinct())
            await changes.ChangedAsync(userId, ct);
    }
}
