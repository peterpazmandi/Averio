using Averio.Application.Receipts;
using Averio.Domain.Receipts;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
namespace Averio.Infrastructure.Receipts;

public sealed class ReceiptRepository(AverioDbContext db, ReceiptOptions? options = null) : IReceiptRepository
{
    private IQueryable<ReceiptScan> Owned(Guid h, Guid m) => db.Set<ReceiptScan>().AsNoTracking()
        .Where(x => x.HouseholdId == h && x.HouseholdMemberId == m
            && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == m && y.LeftAtUtc == null));
    private IQueryable<ReceiptScan> Visible(Guid h, Guid m) => db.Set<ReceiptScan>().AsNoTracking()
        .Where(x => x.HouseholdId == h && (x.HouseholdMemberId == m || x.SharedForReview)
            && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == m && y.LeftAtUtc == null)
            && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == x.HouseholdMemberId && y.LeftAtUtc == null));
    public Task<ReceiptScan?> FindOperationAsync(Guid h, Guid m, Guid op, CancellationToken ct)
        => Owned(h,m).SingleOrDefaultAsync(x => x.OperationId == op, ct);
    public Task<int> CountUploadsAsync(Guid h, Guid m, DateTimeOffset since, CancellationToken ct)
        => Owned(h,m).CountAsync(x => x.CreatedAt >= since, ct);
    public Task<int> CountMonthlyQuotaUsageAsync(Guid h, DateTimeOffset start, DateTimeOffset end, DateTimeOffset now, CancellationToken ct)
        // Successful results stay charged after posting, discard or image cleanup.
        // Active uploads/jobs reserve capacity under the household admission lock.
        // Failed jobs and interrupted/expired reservations release capacity without
        // waiting for physical document cleanup. Provider retries reuse one row.
        => db.Set<ReceiptScan>().CountAsync(x => x.HouseholdId == h && x.CreatedAt >= start && x.CreatedAt < end
            && (x.Status == ReceiptScanStatus.Ready || x.Status == ReceiptScanStatus.Posted
                || (x.Status == ReceiptScanStatus.Discarded && x.Attempts > 0 && x.FailureCode == null)
                || (x.ExpiresAt > now && (
                    (x.Status == ReceiptScanStatus.Uploading && x.CreatedAt > now - ReceiptOptions.UploadSettlementWindow)
                    || x.Status == ReceiptScanStatus.Queued
                    || (x.Status == ReceiptScanStatus.Processing
                        && (x.Attempts < ReceiptOptions.MaxAttempts || x.LeaseUntil > now))))), ct);
    public async Task<IReadOnlySet<string>> DuplicateHashesAsync(Guid h, Guid m, string[] hashes, DateTimeOffset now, CancellationToken ct)
        => (await Visible(h, m).Where(x => hashes.Contains(x.ContentHash)
                && (x.Status == ReceiptScanStatus.Posted || (x.ExpiresAt > now
                    && (x.Status == ReceiptScanStatus.Queued || x.Status == ReceiptScanStatus.Processing || x.Status == ReceiptScanStatus.Ready))))
            .GroupBy(x => x.ContentHash).Where(g => g.Count() > 1).Select(g => g.Key).ToListAsync(ct)).ToHashSet();
    public Task<ReceiptScan?> FindDuplicateAsync(Guid h, Guid m, Guid id, string hash, DateTimeOffset now, CancellationToken ct)
        => Visible(h, m).Where(x => x.Id != id && x.ContentHash == hash
                && (x.Status == ReceiptScanStatus.Posted || (x.ExpiresAt > now
                    && (x.Status == ReceiptScanStatus.Queued || x.Status == ReceiptScanStatus.Processing || x.Status == ReceiptScanStatus.Ready))))
            .OrderByDescending(x => x.Status == ReceiptScanStatus.Posted).ThenBy(x => x.CreatedAt).ThenBy(x => x.Id)
            .FirstOrDefaultAsync(ct);
    public async Task<bool> DeletePostedImageAsync(Guid id, Guid version, DateTimeOffset now, CancellationToken ct)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && x.Version == version
                && x.Status == ReceiptScanStatus.Posted && x.CreatedAt < now && x.ExpiresAt > now)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.ExpiresAt, now).SetProperty(x => x.NextAttemptAt, now)
                .SetProperty(x => x.UpdatedAt, now).SetProperty(x => x.Version, Guid.NewGuid()), ct) == 1;
    public void Add(ReceiptScan scan) => db.Add(scan);
    public async Task<bool> QueueAsync(Guid id, DateTimeOffset now, CancellationToken ct)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && x.Status == ReceiptScanStatus.Uploading
            && x.CreatedAt > now - ReceiptOptions.UploadSettlementWindow && x.DocumentDeletedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, ReceiptScanStatus.Queued)
                .SetProperty(x => x.UpdatedAt, now).SetProperty(x => x.Version, Guid.NewGuid()), ct) == 1;
    public async Task<IReadOnlyList<ReceiptScan>> ListAsync(Guid h, Guid m, int skip, CancellationToken ct)
        => await Visible(h,m).OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Skip(skip).Take(50).ToListAsync(ct);
    public Task<int> CountReadyAsync(Guid h, Guid m, DateTimeOffset now, CancellationToken ct)
        => Visible(h,m).CountAsync(x => x.Status == ReceiptScanStatus.Ready && x.ExpiresAt > now, ct);
    public Task<ReceiptScan?> GetAsync(Guid h, Guid m, Guid id, CancellationToken ct)
        => Visible(h,m).SingleOrDefaultAsync(x => x.Id == id, ct);
    // Each browser/editor has its own token. The row update arbitrates competing
    // acquisitions, renewals and releases, including requests from the same user.
    public async Task<bool> ChangeReviewLeaseAsync(Guid h, Guid m, Guid id, Guid token, string action, DateTimeOffset now, CancellationToken ct)
    {
        var ready = Visible(h, m).Where(x => x.Id == id && x.SharedForReview
            && x.Status == ReceiptScanStatus.Ready && x.ExpiresAt > now && x.DocumentDeletedAt == null);
        var active = ready.Where(x => x.ReviewEditorToken != null && x.ReviewEditorUntil > now
            && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == x.ReviewEditorMemberId && y.LeftAtUtc == null));
        var owned = active.Where(x => x.ReviewEditorMemberId == m && x.ReviewEditorToken == token);
        var until = now.AddSeconds(90);
        return action switch
        {
            "acquire" => await ready.Where(x => x.ReviewEditorToken == null || x.ReviewEditorUntil <= now
                || (x.ReviewEditorToken == Guid.Empty && x.ReviewEditorMemberId == m)
                || !db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == x.ReviewEditorMemberId && y.LeftAtUtc == null))
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.ReviewEditorMemberId, (Guid?)m)
                    .SetProperty(x => x.ReviewEditorToken, (Guid?)token)
                    .SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)until)
                    .SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null), ct) == 1,
            "renew" => await owned.ExecuteUpdateAsync(s => s.SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)until), ct) == 1,
            "release" => await owned.ExecuteUpdateAsync(s => s.SetProperty(x => x.ReviewEditorMemberId, (Guid?)null)
                .SetProperty(x => x.ReviewEditorToken, (Guid?)null).SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null), ct) == 1,
            "handover" => await owned.Where(x => x.ReviewRequestedByMemberId != null
                    && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == x.ReviewRequestedByMemberId && y.LeftAtUtc == null))
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.ReviewEditorMemberId, x => x.ReviewRequestedByMemberId)
                    .SetProperty(x => x.ReviewEditorToken, (Guid?)Guid.Empty)
                    .SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)now.AddSeconds(30))
                    .SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null), ct) == 1,
            "request" => await active.Where(x => x.ReviewEditorToken != token && x.ReviewEditorToken != Guid.Empty
                    && (x.ReviewRequestedByMemberId == null || x.ReviewRequestedByMemberId == m
                        || !db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == x.ReviewRequestedByMemberId && y.LeftAtUtc == null)))
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)m), ct) == 1,
            _ => false,
        };
    }

    public async Task<bool> SaveReviewAsync(Guid h, Guid m, Guid id, Guid scanVersion, Guid? expectedVersion,
        string json, Guid nextVersion, DateTimeOffset now, CancellationToken ct, Guid? editorToken = null)
        => await db.Set<ReceiptScan>().Where(x => x.HouseholdId == h && (x.HouseholdMemberId == m || x.SharedForReview)
                && (!x.SharedForReview || (editorToken != null && x.ReviewEditorMemberId == m
                    && x.ReviewEditorToken == editorToken && x.ReviewEditorUntil > now))
                && x.Id == id && x.Version == scanVersion && x.ReviewVersion == expectedVersion
                && x.Status == ReceiptScanStatus.Ready && x.ExpiresAt > now && x.DocumentDeletedAt == null
                && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == m && y.LeftAtUtc == null)
                && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == x.HouseholdMemberId && y.LeftAtUtc == null))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.ReviewJson, json)
                .SetProperty(x => x.ReviewVersion, nextVersion).SetProperty(x => x.ReviewUpdatedAt, now), ct) == 1;
    public async Task<bool> SetSharingAsync(Guid h, Guid m, Guid id, Guid expectedVersion, Guid? expectedReviewVersion, bool shared,
        string? reviewJson, Guid? reviewVersion, DateTimeOffset now, CancellationToken ct)
        => await db.Set<ReceiptScan>().Where(x => x.HouseholdId == h && x.HouseholdMemberId == m
                && x.Id == id && x.Version == expectedVersion && x.ReviewVersion == expectedReviewVersion
                && (x.Status == ReceiptScanStatus.Ready || (!shared && x.Status == ReceiptScanStatus.Posted && x.SharedForReview))
                && x.ExpiresAt > now && x.DocumentDeletedAt == null
                && db.HouseholdMembers.Any(y => y.HouseholdId == h && y.Id == m && y.LeftAtUtc == null))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.SharedForReview, shared)
                .SetProperty(x => x.ReviewJson, reviewJson).SetProperty(x => x.ReviewVersion, reviewVersion)
                .SetProperty(x => x.ReviewEditorMemberId, (Guid?)null).SetProperty(x => x.ReviewEditorToken, (Guid?)null)
                .SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)null).SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null)
                .SetProperty(x => x.Version, Guid.NewGuid()).SetProperty(x => x.UpdatedAt, now), ct) == 1;
    public async Task<bool> DiscardAsync(Guid id, Guid version, DateTimeOffset now, CancellationToken ct)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && x.Version == version && x.Status != ReceiptScanStatus.Posted)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.FailureCode, x => x.Status == ReceiptScanStatus.Failed ? x.FailureCode ?? "processing_failed" :
                    x.Status == ReceiptScanStatus.Uploading || x.Status == ReceiptScanStatus.Queued || x.Status == ReceiptScanStatus.Processing
                        ? x.FailureCode ?? "scan_cancelled" : x.FailureCode)
                .SetProperty(x => x.Status, ReceiptScanStatus.Discarded)
                .SetProperty(x => x.DraftJson, (string?)null).SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.ReviewJson, (string?)null).SetProperty(x => x.ReviewVersion, (Guid?)null)
                .SetProperty(x => x.ReviewUpdatedAt, (DateTimeOffset?)null)
                .SetProperty(x => x.ReviewEditorMemberId, (Guid?)null).SetProperty(x => x.ReviewEditorToken, (Guid?)null)
                .SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)null).SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.Version, Guid.NewGuid()).SetProperty(x => x.UpdatedAt, now), ct) == 1;
    public async Task<bool> PostAsync(Guid id, Guid version, Guid transactionId, string confirmationFingerprint, DateTimeOffset now, CancellationToken ct,
        Guid? reviewer = null, Guid? editorToken = null, Guid? expectedReviewVersion = null)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && x.Version == version
                && x.Status == ReceiptScanStatus.Ready && x.ExpiresAt > now && x.DocumentDeletedAt == null
                && x.ReviewVersion == expectedReviewVersion
                && (!x.SharedForReview || (reviewer != null && editorToken != null && x.ReviewEditorMemberId == reviewer
                    && x.ReviewEditorToken == editorToken && x.ReviewEditorUntil > now && x.ReviewVersion == expectedReviewVersion
                    && db.HouseholdMembers.Any(m => m.HouseholdId == x.HouseholdId && m.Id == reviewer && m.LeftAtUtc == null)
                    && db.HouseholdMembers.Any(m => m.HouseholdId == x.HouseholdId && m.Id == x.HouseholdMemberId && m.LeftAtUtc == null))))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, ReceiptScanStatus.Posted)
                .SetProperty(x => x.PostedTransactionId, transactionId).SetProperty(x => x.ConfirmationFingerprint, confirmationFingerprint)
                // Only the new prefix is outside the legacy eight-day S3 lifecycle.
                .SetProperty(x => x.ExpiresAt, x => x.ObjectKey.StartsWith("receipt-images/")
                    ? now.AddDays(options == null ? 365 : options.PostedImageRetentionDays) : x.ExpiresAt)
                .SetProperty(x => x.DraftJson, (string?)null)
                .SetProperty(x => x.ReviewJson, (string?)null).SetProperty(x => x.ReviewVersion, (Guid?)null)
                .SetProperty(x => x.ReviewUpdatedAt, (DateTimeOffset?)null)
                .SetProperty(x => x.ReviewEditorMemberId, (Guid?)null).SetProperty(x => x.ReviewEditorToken, (Guid?)null)
                .SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)null).SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null)
                .SetProperty(x => x.Version, Guid.NewGuid()).SetProperty(x => x.UpdatedAt, now), ct) == 1;
    public async Task<ReceiptScan?> ClaimAsync(DateTimeOffset now, CancellationToken ct)
    {
        // Final-attempt crashes must not leave a job permanently Processing.
        await db.Set<ReceiptScan>().Where(x => x.Status == ReceiptScanStatus.Processing
                && x.LeaseUntil <= now && x.Attempts >= ReceiptOptions.MaxAttempts)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, ReceiptScanStatus.Failed)
                .SetProperty(x => x.FailureCode, "attempts_exhausted").SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.UpdatedAt, now).SetProperty(x => x.Version, Guid.NewGuid()), ct);
        var token = Guid.NewGuid();
        var lease = now.AddMinutes(2);
        // One atomic claim, no transaction held during provider I/O.
        var result = await db.Set<ReceiptScan>().FromSqlInterpolated($"""
            UPDATE receipt_scans AS r SET status = 'Processing', attempts = attempts + 1,
                lease_token = {token}, lease_until = {lease}, updated_at = {now}, version = {token}
            WHERE r.id = (
                SELECT s.id FROM receipt_scans s
                WHERE ((s.status = 'Queued' AND s.next_attempt_at <= {now})
                    OR (s.status = 'Processing' AND s.lease_until <= {now}))
                    AND s.attempts < {ReceiptOptions.MaxAttempts} AND s.expires_at > {now}
                    AND EXISTS (SELECT 1 FROM household_members m JOIN households h ON h.id = m.household_id
                        WHERE m.id = s.household_member_id AND m.household_id = s.household_id
                        AND m.left_at_utc IS NULL AND h.archived_at_utc IS NULL)
                ORDER BY s.next_attempt_at, s.id FOR UPDATE OF s SKIP LOCKED LIMIT 1
            ) RETURNING r.*
            """).AsNoTracking().ToListAsync(ct);
        return result.SingleOrDefault();
    }
    public Task<DateTimeOffset?> NextProcessingAtAsync(DateTimeOffset now, CancellationToken ct)
        => db.Set<ReceiptScan>().Where(scan =>
                // Final-attempt crashes still need to transition to Failed.
                (scan.Status == ReceiptScanStatus.Processing && scan.LeaseUntil != null
                    && scan.Attempts >= ReceiptOptions.MaxAttempts)
                || (scan.ExpiresAt > now && scan.Attempts < ReceiptOptions.MaxAttempts
                    && ((scan.Status == ReceiptScanStatus.Queued && scan.NextAttemptAt < scan.ExpiresAt)
                        || (scan.Status == ReceiptScanStatus.Processing && scan.LeaseUntil < scan.ExpiresAt))
                    && db.HouseholdMembers.Any(member => member.Id == scan.HouseholdMemberId
                        && member.HouseholdId == scan.HouseholdId && member.LeftAtUtc == null)
                    && db.Households.Any(household => household.Id == scan.HouseholdId && household.ArchivedAtUtc == null)))
            .MinAsync(scan => scan.Status == ReceiptScanStatus.Queued ? (DateTimeOffset?)scan.NextAttemptAt : scan.LeaseUntil, ct);

    public async Task<bool> FinishAsync(Guid id, Guid token, DateTimeOffset now, string? draft,
        string? failure, bool transient, CancellationToken ct, DateTimeOffset? retryAt = null)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && x.Status == ReceiptScanStatus.Processing
                && x.LeaseToken == token && x.LeaseUntil > now && x.ExpiresAt > now
                && db.HouseholdMembers.Any(m => m.Id == x.HouseholdMemberId && m.HouseholdId == x.HouseholdId && m.LeftAtUtc == null))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, x => draft != null ? ReceiptScanStatus.Ready
                    : transient && x.Attempts < ReceiptOptions.MaxAttempts ? ReceiptScanStatus.Queued : ReceiptScanStatus.Failed)
                .SetProperty(x => x.DraftJson, draft).SetProperty(x => x.FailureCode, failure)
                .SetProperty(x => x.NextAttemptAt, retryAt ?? now.AddMinutes(1))
                .SetProperty(x => x.LeaseToken, (Guid?)null).SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.Version, Guid.NewGuid()).SetProperty(x => x.UpdatedAt, now), ct) == 1;
    private IQueryable<ReceiptScan> Expired(DateTimeOffset now) => db.Set<ReceiptScan>().Where(x => x.DocumentDeletedAt == null
        // Even a discarded/departed upload may still be writing its object.
        // Its one-minute write deadline is anchored to CreatedAt; allow a settling
        // interval before recording physical deletion, including after API crashes.
        && x.CreatedAt <= now - ReceiptOptions.UploadSettlementWindow && x.NextAttemptAt <= now &&
        (x.Status == ReceiptScanStatus.Discarded || x.ExpiresAt <= now
            || (x.Status == ReceiptScanStatus.Uploading && x.CreatedAt <= now - ReceiptOptions.UploadSettlementWindow)
            || !db.HouseholdMembers.Any(m => m.Id == x.HouseholdMemberId && m.HouseholdId == x.HouseholdId && m.LeftAtUtc == null)));
    public async Task<IReadOnlyList<ReceiptScan>> CleanupCandidatesAsync(DateTimeOffset now, CancellationToken ct)
        => await Expired(now).AsNoTracking().OrderBy(x => x.NextAttemptAt).ThenBy(x => x.CreatedAt).ThenBy(x => x.Id).Take(50).ToListAsync(ct);
    public async Task<bool> ExpireAsync(Guid id, DateTimeOffset now, CancellationToken ct)
        => await Expired(now).Where(x => x.Id == id)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.FailureCode, x => x.Status == ReceiptScanStatus.Failed ? x.FailureCode ?? "processing_failed" :
                    x.Status == ReceiptScanStatus.Uploading || x.Status == ReceiptScanStatus.Queued || x.Status == ReceiptScanStatus.Processing
                        ? x.FailureCode ?? "scan_expired" : x.FailureCode)
                .SetProperty(x => x.Status, x => x.Status == ReceiptScanStatus.Posted ? ReceiptScanStatus.Posted : ReceiptScanStatus.Discarded)
                .SetProperty(x => x.NextAttemptAt, now.AddMinutes(2))
                .SetProperty(x => x.DraftJson, (string?)null).SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.ReviewJson, (string?)null).SetProperty(x => x.ReviewVersion, (Guid?)null)
                .SetProperty(x => x.ReviewUpdatedAt, (DateTimeOffset?)null)
                .SetProperty(x => x.ReviewEditorMemberId, (Guid?)null).SetProperty(x => x.ReviewEditorToken, (Guid?)null)
                .SetProperty(x => x.ReviewEditorUntil, (DateTimeOffset?)null).SetProperty(x => x.ReviewRequestedByMemberId, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.Version, Guid.NewGuid()).SetProperty(x => x.UpdatedAt, now), ct) == 1;
    public async Task DeferCleanupAsync(Guid id, DateTimeOffset retryAt, CancellationToken ct)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && (x.Status == ReceiptScanStatus.Discarded || x.Status == ReceiptScanStatus.Posted)
                && x.DocumentDeletedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.NextAttemptAt, retryAt), ct);
    public async Task MarkDocumentDeletedAsync(Guid id, DateTimeOffset now, CancellationToken ct)
        => await db.Set<ReceiptScan>().Where(x => x.Id == id && (x.Status == ReceiptScanStatus.Discarded || x.Status == ReceiptScanStatus.Posted))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.DocumentDeletedAt, now), ct);
}

