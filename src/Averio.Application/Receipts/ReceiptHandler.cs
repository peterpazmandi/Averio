using System.Security.Cryptography;
using Averio.Application.Entitlements;
using System.Text.Json;
using System.Text.Json.Nodes;
using Averio.Domain.Accounts;
using System.Diagnostics;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Receipts;
namespace Averio.Application.Receipts;

public sealed class ReceiptHandler(ICurrentUser user, IHouseholdRepository households,
    IReceiptRepository receipts, IReceiptImageNormalizer images, IReceiptDocumentStore documents,
    IUnitOfWork uow, ReceiptOptions options, TimeProvider clock, ReceiptCategorization? categorization = null,
    ILogger<ReceiptHandler>? logger = null, IReceiptProcessingSignal? processing = null, IHouseholdEntitlements? entitlements = null,
    IAccountRepository? accountAccess = null, ILabelRepository? labelAccess = null)
{
    private readonly IHouseholdEntitlements access = entitlements ?? new HouseholdEntitlements(new(), options, clock);
    private readonly ILogger<ReceiptHandler> log = logger ?? NullLogger<ReceiptHandler>.Instance;
    public async Task<ReceiptCapabilities> CapabilitiesAsync(Guid household, CancellationToken ct)
    {
        _ = await Authorize(household, ct);
        var now = clock.GetUtcNow();
        var start = ReceiptOptions.MonthStart(now);
        return new(options.Enabled, ReceiptOptions.MaxUploadBytes, (await access.GetAsync(household, ct)).ReceiptMonthlyLimit,
            await receipts.CountMonthlyQuotaUsageAsync(household, start, start.AddMonths(1), now, ct), start.AddMonths(1),
            options.RetainPostedImages ? options.PostedImageRetentionDays : 0);
    }
    public async Task<ReceiptScanResult> UploadAsync(Guid household, Guid operation, Stream input, CancellationToken ct)
    {
        var started = Stopwatch.GetTimestamp();
        using var scope = log.BeginScope("ReceiptOperationId={ReceiptOperationId} TraceId={TraceId}", operation, Activity.Current?.TraceId.ToString());
        log.LogInformation("Receipt upload started: OperationId={OperationId}, TraceId={TraceId}, ApiScanningEnabled={ApiScanningEnabled}", operation, Activity.Current?.TraceId.ToString(), options.Enabled);
        try
        {
            var result = await UploadCoreAsync(household, operation, input, ct);
            log.LogInformation("Receipt upload completed: OperationId={OperationId}, ScanId={ScanId}, Status={Status}, ElapsedMs={ElapsedMs}", operation, result.Id, result.Status, Stopwatch.GetElapsedTime(started).TotalMilliseconds);
            return result;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            log.LogWarning("Receipt upload request cancelled: OperationId={OperationId}; admission may already have succeeded, retry the same operation", operation);
            throw;
        }
        catch (Exception ex)
        {
            log.LogWarning("Receipt upload failed: OperationId={OperationId}, TraceId={TraceId}, ExceptionType={ExceptionType}, HResult={HResult}, ElapsedMs={ElapsedMs}", operation, Activity.Current?.TraceId.ToString(), ex.GetType().Name, ex.HResult, Stopwatch.GetElapsedTime(started).TotalMilliseconds);
            throw;
        }
    }
    private async Task<ReceiptScanResult> UploadCoreAsync(Guid household, Guid operation, Stream input, CancellationToken ct)
    {
        _ = await Authorize(household, ct);
        if (operation == Guid.Empty) throw Invalid();
        log.LogDebug("Receipt normalization started: OperationId={OperationId}", operation);
        var image = await images.NormalizeAsync(input, ct);
        log.LogDebug("Receipt normalization completed: OperationId={OperationId}, NormalizedBytes={NormalizedBytes}", operation, image.Length);
        var hash = Convert.ToHexStringLower(SHA256.HashData(image));
        ReceiptScan scan;
        await using (var tx = await uow.BeginTransactionAsync(ct))
        {
            // Existing household lock serializes departure, idempotency and admission limits.
            var member = await Authorize(household, ct);
            var previous = await receipts.FindOperationAsync(household, member, operation, ct);
            if (previous is not null)
            {
                if (previous.ContentHash != hash) throw Conflict();
                log.LogInformation("Receipt upload replay: OperationId={OperationId}, ScanId={ScanId}, Status={Status}; no new scan charged", operation, previous.Id, previous.Status);
                if (previous.Status is ReceiptScanStatus.Queued or ReceiptScanStatus.Processing)
                    processing?.Notify();
                return Map(previous);
            }
            if (!options.Enabled)
            {
                log.LogWarning("Receipt upload rejected: OperationId={OperationId}, Reason=receipt_disabled", operation);
                throw new BusinessRuleException("receipt_disabled", "Error_ReceiptDisabled");
            }
            var now = clock.GetUtcNow();
            var start = ReceiptOptions.MonthStart(now);
            var limit = (await access.GetAsync(household, ct)).ReceiptMonthlyLimit;
            if (limit is { } monthlyLimit && await receipts.CountMonthlyQuotaUsageAsync(household, start, start.AddMonths(1), now, ct) >= monthlyLimit)
            {
                ReceiptMetrics.Uploads.Add(1, new KeyValuePair<string, object?>("outcome", "monthly_limit"));
                log.LogWarning("Receipt upload rejected: OperationId={OperationId}, Reason=receipt_monthly_limit", operation);
                throw new BusinessRuleException("receipt_monthly_limit", "Error_ReceiptMonthlyLimit");
            }
            if (await receipts.CountUploadsAsync(household, member, now.AddDays(-1), ct) >= options.DailyUploadLimit)
                throw new BusinessRuleException("receipt_limit", "Error_ReceiptLimit");
            scan = ReceiptScan.Create(household, member, operation, hash, image.Length, now, options.RetainPostedImages);
            receipts.Add(scan);
            await uow.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        ReceiptMetrics.Uploads.Add(1, new KeyValuePair<string, object?>("outcome", "admitted"));
        log.LogInformation("Receipt upload admitted: OperationId={OperationId}, ScanId={ScanId}, Status=Uploading", operation, scan.Id);
        // No database locks across external I/O. Worker cleans abandoned uploads.
        // Anchor the write deadline to the durable record, not to process resumption.
        // Cleanup waits five minutes from creation, including for discarded uploads.
        var remaining = scan.CreatedAt.AddMinutes(1) - clock.GetUtcNow();
        if (remaining <= TimeSpan.Zero) throw Conflict();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(remaining);
        log.LogInformation("Receipt storage write started: ScanId={ScanId}, Bytes={Bytes}", scan.Id, image.Length);
        try
        {
            await documents.PutAsync(scan.ObjectKey, image, timeout.Token);
            log.LogInformation("Receipt storage write completed: ScanId={ScanId}", scan.Id);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            log.LogWarning("Receipt storage write failed: ScanId={ScanId}, ExceptionType={ExceptionType}, HResult={HResult}", scan.Id, ex.GetType().Name, ex.HResult);
            throw new BusinessRuleException("receipt_storage_unavailable", "Error_ReceiptStorage");
        }
        try
        {
            await using var tx = await uow.BeginTransactionAsync(ct);
            _ = await Authorize(household, ct);
            if (!await receipts.QueueAsync(scan.Id, clock.GetUtcNow(), ct)) throw Conflict();
            await tx.CommitAsync(ct);
        }
        finally
        {
            // Signal after the transaction is disposed, including if its commit result is unknown.
            processing?.Notify();
        }
        log.LogInformation("Receipt queued: ScanId={ScanId}, OperationId={OperationId}", scan.Id, operation);
        return await GetAsync(household, scan.Id, ct);
    }
    public async Task<IReadOnlyList<ReceiptScanResult>> ListAsync(Guid household, int skip, CancellationToken ct)
    {
        if (skip < 0 || skip > 10000) throw Invalid();
        var member = await Authorize(household, ct);
        var rows = await receipts.ListAsync(household, member, skip, ct);
        log.LogDebug("Receipt inbox polled: Count={Count}, Skip={Skip}, Queued={Queued}, Processing={Processing}, TraceId={TraceId}", rows.Count, skip, rows.Count(x => x.Status == ReceiptScanStatus.Queued), rows.Count(x => x.Status == ReceiptScanStatus.Processing), Activity.Current?.TraceId.ToString());
        var duplicates = await receipts.DuplicateHashesAsync(household, member, rows.Select(x => x.ContentHash).Distinct().ToArray(), clock.GetUtcNow(), ct);
        var mapped = rows.Select(x => Map(x) with { PossibleDuplicate = duplicates.Contains(x.ContentHash) || (x.Status == ReceiptScanStatus.Ready
            && rows.Any(y => y.Id != x.Id && y.Status == ReceiptScanStatus.Ready && y.ExpiresAt > clock.GetUtcNow()
                && ReceiptReviewValidation.Similar(x, y))), CanManage = x.HouseholdMemberId == member }).ToArray();
        return categorization is null ? mapped : await categorization.ApplyAsync(household, mapped, ct);
    }
    public async Task<int> CountReadyAsync(Guid household, CancellationToken ct)
    {
        var member = await Authorize(household, ct);
        return await receipts.CountReadyAsync(household, member, clock.GetUtcNow(), ct);
    }
    public async Task<ReceiptScanResult> GetAsync(Guid household, Guid id, CancellationToken ct)
    {
        var scan = await Find(household, id, ct);
        var member = await Authorize(household, ct);
        var match = await receipts.FindDuplicateAsync(household, member, scan.Id, scan.ContentHash, clock.GetUtcNow(), ct);
        if (match is null && scan.Status == ReceiptScanStatus.Ready)
            match = (await receipts.ListAsync(household, member, 0, ct))
                .FirstOrDefault(candidate => candidate.Id != scan.Id && candidate.Status == ReceiptScanStatus.Ready
                    && candidate.ExpiresAt > clock.GetUtcNow() && ReceiptReviewValidation.Similar(scan, candidate));
        var mapped = Map(scan) with { PossibleDuplicate = match is not null, MatchingReceiptId = match?.Id, CanManage = scan.HouseholdMemberId == member };
        return categorization is null ? mapped : (await categorization.ApplyAsync(household, [mapped], ct))[0];
    }
    public async Task<ReceiptReviewState> GetReviewAsync(Guid household, Guid id, CancellationToken ct)
    {
        var scan = await Find(household, id, ct);
        if (scan.Status != ReceiptScanStatus.Ready || scan.ExpiresAt <= clock.GetUtcNow()) throw Conflict();
        return new(scan.ReviewVersion, scan.ReviewJson is null ? null : JsonSerializer.Deserialize<JsonElement>(scan.ReviewJson), scan.ReviewUpdatedAt);
    }
    public async Task<ReceiptReviewPresence> ReviewPresenceAsync(Guid household, Guid id, Guid token, CancellationToken ct, bool includeReview = false)
    {
        var userId = user.UserId ?? throw new AuthenticationFailedException();
        var h = await households.GetByIdForUserAsync(household, userId, ct) ?? throw new NotFoundException("household", household);
        var member = h.Members.Single(x => x.UserId == userId && x.LeftAtUtc == null);
        var scan = await receipts.GetAsync(household, member.Id, id, ct) ?? throw new NotFoundException("receipt", id);
        if (!scan.SharedForReview || scan.Status != ReceiptScanStatus.Ready || scan.ExpiresAt <= clock.GetUtcNow()
            || scan.DocumentDeletedAt is not null) throw Conflict();
        var active = scan.ReviewEditorToken is not null && scan.ReviewEditorUntil > clock.GetUtcNow()
            && h.Members.Any(x => x.Id == scan.ReviewEditorMemberId && x.LeftAtUtc == null);
        var state = includeReview ? new ReceiptReviewState(scan.ReviewVersion,
            scan.ReviewJson is null ? null : JsonSerializer.Deserialize<JsonElement>(scan.ReviewJson), scan.ReviewUpdatedAt) : null;
        if (!active) return new(null, null, null, false, Review: state);
        if (scan.ReviewEditorToken == Guid.Empty)
            return new(null, scan.ReviewEditorUntil, null, false, scan.ReviewEditorMemberId, state);
        var owns = token != Guid.Empty && scan.ReviewEditorMemberId == member.Id && scan.ReviewEditorToken == token;
        return new(scan.ReviewEditorMemberId, scan.ReviewEditorUntil,
            h.Members.Any(x => x.Id == scan.ReviewRequestedByMemberId && x.LeftAtUtc == null)
                ? scan.ReviewRequestedByMemberId : null, owns, Review: state);
    }

    public async Task<ReceiptReviewPresence> ChangeReviewPresenceAsync(Guid household, Guid id, Guid token, string action, CancellationToken ct)
    {
        if (token == Guid.Empty || action is not ("acquire" or "renew" or "release" or "request" or "handover")) throw Invalid();
        var member = await Authorize(household, ct);
        _ = await ReviewPresenceAsync(household, id, token, ct);
        await receipts.ChangeReviewLeaseAsync(household, member, id, token, action, clock.GetUtcNow(), ct);
        return await ReviewPresenceAsync(household, id, token, ct);
    }

    // Only shared receipts trigger household realtime hints. No receipt content,
    // IDs, amounts or session tokens travel over the notification channel.
    public async Task<Guid[]> ReviewRecipientsAsync(Guid household, Guid id, CancellationToken ct)
    {
        var userId = user.UserId ?? throw new AuthenticationFailedException();
        var h = await households.GetByIdForUserAsync(household, userId, ct) ?? throw new NotFoundException("household", household);
        var member = h.Members.Single(x => x.UserId == userId && x.LeftAtUtc == null);
        var scan = await receipts.GetAsync(household, member.Id, id, ct);
        return scan?.SharedForReview == true ? h.Members.Where(x => x.LeftAtUtc == null).Select(x => x.UserId).ToArray() : [];
    }

    public async Task<ReceiptReviewState> SaveReviewAsync(Guid household, Guid id, SaveReceiptReviewRequest request, CancellationToken ct, Guid? editorToken = null)
    {
        var member = await Authorize(household, ct);
        if (request.ScanVersion == Guid.Empty || request.ExpectedVersion == Guid.Empty
            || request.Data.ValueKind != JsonValueKind.Object) throw Invalid();
        var scan = await receipts.GetAsync(household, member, id, ct) ?? throw new NotFoundException("receipt", id);
        if (request.Data.GetRawText().Length > 131072) throw Invalid();
        var validated = ReceiptReviewValidation.Validate(request.Data, scan.DraftJson);
        var selected = validated.GetProperty("accountId").GetString();
        if (!string.IsNullOrEmpty(selected) && (!Guid.TryParse(selected, out var selectedId)
            || accountAccess is null || await accountAccess.GetVisibleByIdAsync(household, member, selectedId, ct) is null))
            throw Invalid();
        var json = scan.SharedForReview ? await SharedReviewJson(household, member, validated, false, ct) : validated.GetRawText();
        if (json.Length > 131072) throw Invalid();
        var now = clock.GetUtcNow();
        var next = Guid.NewGuid();
        if (!await receipts.SaveReviewAsync(household, member, id, request.ScanVersion,
                request.ExpectedVersion, json, next, now, ct, editorToken))
        {
            var current = await receipts.GetAsync(household, member, id, ct);
            if (current is null || current.Version != request.ScanVersion || current.Status != ReceiptScanStatus.Ready
                || current.ExpiresAt <= now || !JsonNode.DeepEquals(JsonNode.Parse(current.ReviewJson ?? "null"), JsonNode.Parse(json)) || current.ReviewVersion is null
                || (current.SharedForReview && (editorToken is null || current.ReviewEditorMemberId != member
                    || current.ReviewEditorToken != editorToken || current.ReviewEditorUntil <= now))) throw Conflict();
            return new(current.ReviewVersion, JsonSerializer.Deserialize<JsonElement>(json), current.ReviewUpdatedAt);
        }
        return new(next, JsonSerializer.Deserialize<JsonElement>(json), now);
    }
    public async Task<ReceiptScanResult> SetSharingAsync(Guid household, Guid id, SetReceiptSharingRequest request, CancellationToken ct)
    {
        await using var tx = await uow.BeginTransactionAsync(ct);
        var member = await Authorize(household, ct);
        var scan = await receipts.GetAsync(household, member, id, ct) ?? throw new NotFoundException("receipt", id);
        if (scan.HouseholdMemberId != member || scan.Version != request.ExpectedVersion
            || scan.Status != ReceiptScanStatus.Ready && (request.Shared || scan.Status != ReceiptScanStatus.Posted))
            throw Conflict();
        var reviewJson = scan.ReviewJson;
        var revision = scan.ReviewVersion;
        if (request.Shared && !scan.SharedForReview && reviewJson is not null)
        {
            reviewJson = await SharedReviewJson(household, member, JsonSerializer.Deserialize<JsonElement>(reviewJson), true, ct);
            revision = Guid.NewGuid();
        }
        if (!await receipts.SetSharingAsync(household, member, id, request.ExpectedVersion, scan.ReviewVersion,
                request.Shared, reviewJson, revision, clock.GetUtcNow(), ct)) throw Conflict();
        await tx.CommitAsync(ct);
        return await GetAsync(household, id, ct);
    }
    private async Task<string> SharedReviewJson(Guid household, Guid member, JsonElement data, bool enabling, CancellationToken ct)
    {
        var node = JsonNode.Parse(data.GetRawText()) as JsonObject;
        if (node is null || node["items"] is not JsonArray items || items.Count is < 1 or > 100) throw Invalid();
        var allowed = new HashSet<string> { "schemaVersion", "accountId", "merchant", "note", "activityId", "occurredOn", "receiptCurrency", "reviewedTotal", "visibility", "items", "selectedLabelIds", "checkedItems", "discountTargets", "discountEligibleItems" };
        foreach (var key in node.Select(x => x.Key).Where(key => !allowed.Contains(key)).ToArray()) node.Remove(key);
        foreach (var item in items)
        {
            if (item is not JsonObject row) throw Invalid();
            var itemAllowed = new HashSet<string> { "key", "description", "categoryId", "amount", "personalAmount", "receiptLineIndex", "canRememberCategory", "rememberCategory", "suggestedCategoryId", "categorySuggestionSource", "originalDescription", "originalAmount", "reviewedGrossAmount", "discountAmount", "receiptDiscountIndices", "receiptLevelDiscountIndices", "receiptDiscountAmount", "productDiscountAmount", "isReceiptDeposit" };
            foreach (var key in row.Select(x => x.Key).Where(key => !itemAllowed.Contains(key)).ToArray()) row.Remove(key);
            row["personalAmount"] = null;
        }
        // Keep the selected household account when handing off a review. Never
        // expose a personal or inaccessible account ID to the other reviewer.
        var accountId = node["accountId"] is JsonValue accountValue && accountValue.TryGetValue<string>(out var value)
            ? value ?? "" : "";
        if (accountId.Length > 0)
        {
            var account = Guid.TryParse(accountId, out var accountGuid) && accountAccess is not null
                ? await accountAccess.GetVisibleByIdAsync(household, member, accountGuid, ct) : null;
            if (account is not { Scope: AccountScope.Household })
            {
                if (!enabling) throw Invalid();
                accountId = "";
            }
            else if (enabling && account.Status != AccountStatus.Active)
                accountId = "";
        }
        node["accountId"] = accountId;
        node["visibility"] = "Household";
        node["activityId"] = "";
        IReadOnlyList<Averio.Domain.Labels.Label> applicable = labelAccess is null ? [] : await labelAccess.GetApplicableAsync(household,
            Guid.TryParse(accountId, out var selectedAccount) ? selectedAccount : null, ct);
        var allowedLabels = applicable.Select(label => label.Id).ToHashSet();
        if (node["selectedLabelIds"] is JsonArray labels)
            node["selectedLabelIds"] = new JsonArray(labels.Where(label => Guid.TryParse(label?.GetValue<string>(), out var id)
                && allowedLabels.Contains(id)).Select(label => label!.DeepClone()).ToArray());
        else node["selectedLabelIds"] = new JsonArray();
        return node.ToJsonString();
    }
    public async Task<byte[]> ImageAsync(Guid household, Guid id, CancellationToken ct)
    {
        var scan = await Find(household, id, ct);
        if (scan.DocumentDeletedAt is not null || scan.Status is ReceiptScanStatus.Discarded or ReceiptScanStatus.Uploading
            || scan.ExpiresAt <= clock.GetUtcNow()) throw new NotFoundException("receipt", id);
        byte[] bytes;
        try { bytes = await documents.GetAsync(scan.ObjectKey, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { throw new BusinessRuleException("receipt_storage_unavailable", "Error_ReceiptStorage"); }
        var current = await Find(household, id, ct);
        if (current.Status == ReceiptScanStatus.Discarded || current.ExpiresAt <= clock.GetUtcNow())
            throw new NotFoundException("receipt", id);
        return bytes;
    }
    public async Task DeleteImageAsync(Guid household, Guid id, Guid version, CancellationToken ct)
    {
        await using var tx = await uow.BeginTransactionAsync(ct);
        var scan = await Find(household, id, ct);
        if (scan.HouseholdMemberId != await Authorize(household, ct)) throw new NotFoundException("receipt", id);
        if (scan.Status != ReceiptScanStatus.Posted) throw Conflict();
        // A retry after expiry/deletion is already satisfied, independent of the old version.
        if (scan.DocumentDeletedAt is not null || scan.ExpiresAt <= clock.GetUtcNow()) return;
        if (!await receipts.DeletePostedImageAsync(scan.Id, version, clock.GetUtcNow(), ct)) throw Conflict();
        await tx.CommitAsync(ct);
    }
    public async Task DiscardAsync(Guid household, Guid id, Guid version, CancellationToken ct)
    {
        await using var tx = await uow.BeginTransactionAsync(ct);
        var scan = await Find(household, id, ct);
        if (scan.HouseholdMemberId != await Authorize(household, ct)) throw new NotFoundException("receipt", id);
        if (!await receipts.DiscardAsync(scan.Id, version, clock.GetUtcNow(), ct)) throw Conflict();
        await tx.CommitAsync(ct);
    }
    private async Task<ReceiptScan> Find(Guid household, Guid id, CancellationToken ct)
    {
        var member = await Authorize(household, ct);
        return await receipts.GetAsync(household, member, id, ct) ?? throw new NotFoundException("receipt", id);
    }
    private async Task<Guid> Authorize(Guid household, CancellationToken ct)
    {
        var userId = user.UserId ?? throw new AuthenticationFailedException();
        var h = await households.GetByIdForUserAsync(household, userId, ct) ?? throw new NotFoundException("household", household);
        return h.Members.Single(x => x.UserId == userId && x.LeftAtUtc == null).Id;
    }
    private ReceiptScanResult Map(ReceiptScan scan)
    {
        var now = clock.GetUtcNow();
        var expired = scan.ExpiresAt <= now;
        // Once this deadline passes QueueAsync can no longer accept the upload.
        var interrupted = !expired && scan.Status == ReceiptScanStatus.Uploading
            && scan.CreatedAt <= now - ReceiptOptions.UploadSettlementWindow;
        var status = expired && scan.Status != ReceiptScanStatus.Posted ? "Expired"
            : interrupted ? "Failed" : scan.Status.ToString();
        return new(scan.Id, status, scan.Version, scan.Attempts,
            scan.CreatedAt, scan.ExpiresAt, interrupted ? "upload_interrupted" : scan.FailureCode,
            !expired && scan.Status == ReceiptScanStatus.Ready && scan.DraftJson is not null
                ? JsonSerializer.Deserialize<ReceiptDraft>(scan.DraftJson) : null, scan.PostedTransactionId,
            !expired && scan.DocumentDeletedAt is null && scan.Status is not (ReceiptScanStatus.Discarded or ReceiptScanStatus.Uploading),
            SharedForReview: scan.SharedForReview);
    }
    private static BusinessRuleException Invalid() => new("receipt_invalid", "Error_ReceiptInvalid");
    private static ConflictException Conflict() => new("receipt_changed", "Error_ReceiptChanged");
}


