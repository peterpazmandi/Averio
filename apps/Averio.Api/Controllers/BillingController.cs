using Averio.Application.Billing;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Averio.Api.Controllers;

public sealed record BillingNominationRequest(Guid MemberId, Guid ExpectedVersion);
public sealed record BillingAcceptanceRequest(Guid ExpectedVersion);
public sealed record BillingCancellationRequest(Guid SubscriptionId);
public sealed record BillingEngagementRequest(string Stage)
{
    public Guid? RequestId { get; init; }
}

[Authorize, ApiController, Route("api/v1/households/{householdId:guid}/billing")]
public sealed class BillingController(BillingHandler billing) : ControllerBase
{
    [HttpGet]
    public Task<HouseholdBillingView> Get(Guid householdId, CancellationToken ct) => billing.GetAsync(householdId, ct);
    [HttpPost("engagement"), ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Engagement(Guid householdId, BillingEngagementRequest request, CancellationToken ct)
    {
        await billing.RecordEngagementAsync(householdId, request.Stage, ct, request.RequestId);
        return NoContent();
    }
    [HttpPut("manager-nomination"), ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Nominate(Guid householdId, BillingNominationRequest request, CancellationToken ct)
    {
        await billing.NominateAsync(householdId, request.MemberId, request.ExpectedVersion, ct);
        return NoContent();
    }
    [HttpPut("manager"), ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Accept(Guid householdId, BillingAcceptanceRequest request, CancellationToken ct)
    {
        await billing.AcceptAsync(householdId, request.ExpectedVersion, ct);
        return NoContent();
    }
    [HttpPost("cancellation-requests"), ProducesResponseType(StatusCodes.Status202Accepted)]
    public async Task<IActionResult> RequestCancellation(Guid householdId, BillingCancellationRequest request, CancellationToken ct)
    {
        await billing.RequestCancellationAsync(householdId, request.SubscriptionId, ct);
        return Accepted();
    }
}

[Authorize, ApiController, Route("api/v1/billing/purchases")]
public sealed class PayerBillingController(PayerBillingHandler billing) : ControllerBase
{
    [HttpGet]
    public Task<IReadOnlyList<PayerPurchaseView>> List([FromQuery] int skip, CancellationToken ct)
        => billing.ListAsync(skip, ct);
    [HttpPost("{id:guid}/cancellation-requests"), ProducesResponseType(StatusCodes.Status202Accepted)]
    public async Task<IActionResult> RequestCancellation(Guid id, CancellationToken ct)
    {
        await billing.RequestCancellationAsync(id, ct);
        return Accepted();
    }
}
