using System.ComponentModel.DataAnnotations;
using Averio.Application.Receipts;
using Averio.Api.Notifications;
using Microsoft.AspNetCore.SignalR;
using Averio.Api.Mapping;
using Averio.Contracts.Transactions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.RateLimiting;
namespace Averio.Api.Controllers;

[ApiController, Authorize]
[Route("api/v1/households/{householdId:guid}/receipt-scans")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ReceiptsController(ReceiptHandler handler, PostReceiptHandler posting,
    IHubContext<NotificationHub> hub, ILogger<ReceiptsController> logger) : ControllerBase
{
    [HttpGet("capabilities")]
    public Task<ReceiptCapabilities> Capabilities(Guid householdId, CancellationToken ct)
        => handler.CapabilitiesAsync(householdId, ct);

    [HttpGet("review-count")]
    public Task<int> ReviewCount(Guid householdId, CancellationToken ct)
        => handler.CountReadyAsync(householdId, ct);

    [HttpPost("{id:guid}/transaction")]
    public async Task<CreateTransactionResponse> Post(Guid householdId, Guid id, PostReceiptRequest request, CancellationToken ct)
    {
        if (request.RememberCategoryRules?.Any(r => r is null) == true)
            throw new Averio.Application.Common.Exceptions.BusinessRuleException("receipt_category_rule_invalid", "Error_ReceiptCategoryRuleInvalid");
        var command = TransactionMapper.ToCommand(householdId, request.Transaction);
        var transactionId = await posting.HandleAsync(householdId, id, request.ExpectedVersion,
            request.Currency, DecimalAmountMapper.ParseTransactionAmount(request.ReviewedTotal), command, ct,
            request.RememberCategoryRules?.Select(r => new RememberReceiptCategory(r.LineIndex, r.ItemIndex)).ToArray(),
            HeaderGuid("X-Receipt-Editor"), HeaderGuid("X-Receipt-Review-Version"));
        await PublishReviewChanged(householdId, id, inboxChanged: true);
        return new(transactionId);
    }
    [HttpPost, EnableRateLimiting("receipt-uploads")]
    [RequestSizeLimit(ReceiptOptions.MaxUploadBytes + 65536)]
    [RequestFormLimits(MultipartBodyLengthLimit = ReceiptOptions.MaxUploadBytes + 65536)]
    [Consumes("multipart/form-data")]
    [ProducesResponseType<ReceiptScanResult>(StatusCodes.Status202Accepted)]
    public async Task<ActionResult<ReceiptScanResult>> Upload(Guid householdId,
        [FromForm, BindRequired] Guid operationId, [Required] IFormFile file, CancellationToken ct)
    {
        await using var input = file.OpenReadStream();
        var result = await handler.UploadAsync(householdId, operationId, input, ct);
        return AcceptedAtAction(nameof(Get), new { householdId, id = result.Id }, result);
    }
    [HttpGet]
    public Task<IReadOnlyList<ReceiptScanResult>> List(Guid householdId, CancellationToken ct, [FromQuery] int skip = 0)
        => handler.ListAsync(householdId, skip, ct);
    [HttpGet("{id:guid}")]
    public Task<ReceiptScanResult> Get(Guid householdId, Guid id, CancellationToken ct) => handler.GetAsync(householdId, id, ct);
    [HttpGet("{id:guid}/review")]
    public Task<ReceiptReviewState> GetReview(Guid householdId, Guid id, CancellationToken ct) => handler.GetReviewAsync(householdId, id, ct);
    [HttpPut("{id:guid}/review")]
    public async Task<ReceiptReviewState> SaveReview(Guid householdId, Guid id, SaveReceiptReviewRequest request, CancellationToken ct)
    {
        var result = await handler.SaveReviewAsync(householdId, id, request, ct, HeaderGuid("X-Receipt-Editor"));
        if (HeaderGuid("X-Receipt-Editor") is not null) await PublishReviewChanged(householdId, id);
        return result;
    }

    // UI-session resource; consumed by the existing handwritten receipt review
    // view-model client. Does not alter the generated ledger DTO contract.
    [HttpGet("{id:guid}/review-presence"), ApiExplorerSettings(IgnoreApi = true)]
    public Task<ReceiptReviewPresence> ReviewPresence(Guid householdId, Guid id, CancellationToken ct)
        => handler.ReviewPresenceAsync(householdId, id, HeaderGuid("X-Receipt-Editor") ?? Guid.Empty, ct);

    [HttpPut("{id:guid}/review-presence"), ApiExplorerSettings(IgnoreApi = true)]
    public async Task<ReceiptReviewPresence> ChangeReviewPresence(Guid householdId, Guid id, [FromBody] ReviewPresenceRequest request, CancellationToken ct)
    {
        var result = await handler.ChangeReviewPresenceAsync(householdId, id,
            HeaderGuid("X-Receipt-Editor") ?? Guid.Empty, request.Action, ct);
        if (request.Action != "renew") await PublishReviewChanged(householdId, id);
        return result;
    }

    public sealed record ReviewPresenceRequest(string Action);
    [HttpPut("{id:guid}/sharing")]
    public async Task<ReceiptScanResult> SetSharing(Guid householdId, Guid id, SetReceiptSharingRequest request, CancellationToken ct)
    {
        var previous = request.Shared ? Array.Empty<Guid>() : await handler.ReviewRecipientsAsync(householdId, id, ct);
        var result = await handler.SetSharingAsync(householdId, id, request, ct);
        await PublishReviewChanged(householdId, id, previous, inboxChanged: true);
        return result;
    }
    [HttpGet("{id:guid}/image")]
    [ProducesResponseType(typeof(Stream), StatusCodes.Status200OK, "image/jpeg")]
    public async Task<IActionResult> Image(Guid householdId, Guid id, CancellationToken ct)
    {
        var bytes = await handler.ImageAsync(householdId, id, ct);
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(bytes, "image/jpeg");
    }
    [HttpDelete("{id:guid}/image")]
    public async Task<IActionResult> DeleteImage(Guid householdId, Guid id, [FromQuery, BindRequired] Guid expectedVersion, CancellationToken ct)
    {
        await handler.DeleteImageAsync(householdId, id, expectedVersion, ct);
        return NoContent();
    }
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Discard(Guid householdId, Guid id, [FromQuery, BindRequired] Guid expectedVersion, CancellationToken ct)
    {
        var previous = await handler.ReviewRecipientsAsync(householdId, id, ct);
        await handler.DiscardAsync(householdId, id, expectedVersion, ct);
        await PublishReviewChanged(householdId, id, previous, inboxChanged: true);
        return NoContent();
    }

    private Guid? HeaderGuid(string name) =>
        Guid.TryParse(Request.Headers[name].ToString(), out var value) && value != Guid.Empty ? value : null;

    private async Task PublishReviewChanged(Guid householdId, Guid id, Guid[]? previous = null, bool inboxChanged = false)
    {
        try
        {
            var current = await handler.ReviewRecipientsAsync(householdId, id, CancellationToken.None);
            var recipients = current.Concat(previous ?? []).Distinct().Select(x => x.ToString("D")).ToArray();
            if (recipients.Length > 0) await hub.Clients.Users(recipients).SendAsync(inboxChanged ? "ReceiptInboxChanged" : "ReceiptReviewChanged");
        }
        catch (Exception ex)
        {
            // The database mutation already committed. Realtime hints must not
            // turn a successful write into an HTTP failure.
            logger.LogWarning(ex, "Could not publish shared receipt review refresh");
        }
    }
}

