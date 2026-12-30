using Averio.Domain.Receipts;
using System.Text.Json;
namespace Averio.Application.Receipts;

public sealed class ReceiptOptions
{
    public bool Enabled { get; set; }
    public int DailyUploadLimit { get; set; } = 20;
    public int FreeMonthlyLimit { get; set; } = 10;
    // Legacy configuration is still accepted; Premium no longer has a monthly cap.
    public int PaidMonthlyLimit { get; set; } = 100;
    // Server-managed, time-bounded entitlements. Never accepted from the browser.
    public Dictionary<Guid, DateTimeOffset> PaidHouseholds { get; set; } = [];
    public bool RetainPostedImages { get; set; }
    public int PostedImageRetentionDays { get; set; } = 365;
    public static DateTimeOffset MonthStart(DateTimeOffset now)
        => new(now.UtcDateTime.Year, now.UtcDateTime.Month, 1, 0, 0, 0, TimeSpan.Zero);
    public const int MaxUploadBytes = 10 * 1024 * 1024;
    public const int MaxAttempts = 3;
    public static readonly TimeSpan UploadSettlementWindow = TimeSpan.FromMinutes(5);
}
// Exact decimal strings. Observations, not trusted ledger inputs.
public sealed record ReceiptLine(string Description, string? Amount, string Kind, string? SuggestedDescription = null,
    Guid? SuggestedCategoryId = null, string? CategorySuggestionSource = null, string? Quantity = null, string? UnitPrice = null,
    string? PriceCheck = null, string? SuggestedAmount = null);
public sealed record ReceiptDraft(string? Merchant, string? Date, string? Currency,
    string? Total, ReceiptLine[] Lines, string[] Warnings)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public bool VerificationIncomplete { get; init; }
}
public sealed record ReceiptScanResult(Guid Id, string Status, Guid Version, int Attempts,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, string? FailureCode, ReceiptDraft? Draft,
    Guid? PostedTransactionId = null, bool ImageAvailable = false, bool PossibleDuplicate = false, Guid? MatchingReceiptId = null,
    bool SharedForReview = false, bool CanManage = true);
public sealed record ReceiptCapabilities(bool Enabled, int MaxUploadBytes, int? MonthlyLimit = 0,
    int MonthlyUsed = 0, DateTimeOffset? ResetsAt = null, int PostedImageRetentionDays = 0);
public sealed record ReceiptReviewState(Guid? Version, object? Data, DateTimeOffset? UpdatedAt);
public sealed record SaveReceiptReviewRequest(Guid ScanVersion, Guid? ExpectedVersion, JsonElement Data);
// UI session token is never returned to another reviewer. All times are server UTC.
public sealed record ReceiptReviewPresence(Guid? ReviewerMemberId, DateTimeOffset? ExpiresAt,
    Guid? RequestedByMemberId, bool CanEdit, Guid? ReservedForMemberId = null, ReceiptReviewState? Review = null);
public sealed record SetReceiptSharingRequest(Guid ExpectedVersion, bool Shared);
public interface IReceiptImageNormalizer { Task<byte[]> NormalizeAsync(Stream input, CancellationToken ct); }
public interface IReceiptDocumentStore
{
    Task PutAsync(string key, byte[] jpeg, CancellationToken ct);
    Task<byte[]> GetAsync(string key, CancellationToken ct);
    Task DeleteAsync(string key, CancellationToken ct);
}
public interface IReceiptExtractor
{
    Task<ReceiptDraft> ExtractAsync(byte[] jpeg, CancellationToken ct);
    Task<ReceiptDraft> ExtractAsync(byte[] jpeg, IReadOnlyList<ReceiptCategoryOption> categories, CancellationToken ct)
        => ExtractAsync(jpeg, ct);
}
public sealed class ReceiptExtractionException(string code, bool transient, string? diagnosticReason = null) : Exception(code)
{
    public string Code { get; } = code;
    public bool Transient { get; } = transient;
    // Fixed, non-sensitive operational reason; never include provider or receipt content.
    public string? DiagnosticReason { get; } = diagnosticReason;
}
public interface IReceiptProcessingSignal
{
    void Notify();
}

public interface IReceiptRepository
{
    Task<ReceiptScan?> FindOperationAsync(Guid household, Guid member, Guid operation, CancellationToken ct);
    Task<int> CountUploadsAsync(Guid household, Guid member, DateTimeOffset since, CancellationToken ct);
    Task<int> CountMonthlyQuotaUsageAsync(Guid household, DateTimeOffset start, DateTimeOffset end, DateTimeOffset now, CancellationToken ct);
    Task<IReadOnlySet<string>> DuplicateHashesAsync(Guid household, Guid member, string[] hashes, DateTimeOffset now, CancellationToken ct);
    Task<ReceiptScan?> FindDuplicateAsync(Guid household, Guid member, Guid id, string hash, DateTimeOffset now, CancellationToken ct);
    Task<bool> DeletePostedImageAsync(Guid id, Guid version, DateTimeOffset now, CancellationToken ct);
    void Add(ReceiptScan scan);
    Task<bool> QueueAsync(Guid id, DateTimeOffset now, CancellationToken ct);
    Task<IReadOnlyList<ReceiptScan>> ListAsync(Guid household, Guid member, int skip, CancellationToken ct);
    Task<int> CountReadyAsync(Guid household, Guid member, DateTimeOffset now, CancellationToken ct);
    Task<ReceiptScan?> GetAsync(Guid household, Guid member, Guid id, CancellationToken ct);
    Task<bool> DiscardAsync(Guid id, Guid version, DateTimeOffset now, CancellationToken ct);
    Task<bool> PostAsync(Guid id, Guid version, Guid transactionId, string confirmationFingerprint, DateTimeOffset now, CancellationToken ct,
        Guid? reviewer = null, Guid? editorToken = null, Guid? expectedReviewVersion = null);
    Task<bool> SaveReviewAsync(Guid household, Guid member, Guid id, Guid scanVersion, Guid? expectedVersion,
        string json, Guid nextVersion, DateTimeOffset now, CancellationToken ct, Guid? editorToken = null);
    Task<bool> ChangeReviewLeaseAsync(Guid household, Guid member, Guid id, Guid token, string action, DateTimeOffset now, CancellationToken ct);
    Task<bool> SetSharingAsync(Guid household, Guid member, Guid id, Guid expectedVersion, Guid? expectedReviewVersion, bool shared,
        string? reviewJson, Guid? reviewVersion, DateTimeOffset now, CancellationToken ct);
    Task<ReceiptScan?> ClaimAsync(DateTimeOffset now, CancellationToken ct);
    Task<DateTimeOffset?> NextProcessingAtAsync(DateTimeOffset now, CancellationToken ct);
    Task<bool> FinishAsync(Guid id, Guid token, DateTimeOffset now, string? draft, string? failure, bool transient, CancellationToken ct, DateTimeOffset? retryAt = null);
    Task<IReadOnlyList<ReceiptScan>> CleanupCandidatesAsync(DateTimeOffset now, CancellationToken ct);
    Task<bool> ExpireAsync(Guid id, DateTimeOffset now, CancellationToken ct);
    Task DeferCleanupAsync(Guid id, DateTimeOffset retryAt, CancellationToken ct);
    Task MarkDocumentDeletedAsync(Guid id, DateTimeOffset now, CancellationToken ct);
}


