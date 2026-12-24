using Averio.Application.Billing;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Averio.Api.Controllers;

[Authorize, ApiController, Route("api/v1/households/{householdId:guid}/billing/checkouts")]
public sealed class HouseholdCheckoutsController(StripeCheckoutHandler handler) : ControllerBase
{
    /// <summary>Reserve or recover one environment-scoped subscription checkout for the accepted billing manager.</summary>
    [HttpPost, ProducesResponseType(StatusCodes.Status200OK)]
    public Task<BillingCheckoutView> Create(Guid householdId, CancellationToken ct) => handler.CreateAsync(householdId, ct);
}

[Authorize, ApiController, Route("api/v1/billing/checkouts")]
public sealed class StripeCheckoutsController(StripeCheckoutHandler handler) : ControllerBase
{
    /// <summary>Read the original payer's checkout; a return redirect never activates Premium.</summary>
    [HttpGet("{id:guid}")]
    public Task<BillingCheckoutView> Get(Guid id, CancellationToken ct) => handler.GetAsync(id, ct);
    [HttpPost("{id:guid}/cancellation-requests"), ProducesResponseType(StatusCodes.Status202Accepted)]
    public async Task<IActionResult> Cancel(Guid id, CancellationToken ct) { await handler.CancelAsync(id, ct); return Accepted(); }
}

[Authorize, ApiController, Route("api/v1/billing/purchases/{id:guid}/portal-sessions")]
public sealed class StripePortalController(StripeCheckoutHandler handler) : ControllerBase
{
    /// <summary>Create a hosted portal session for the original payer, including after household departure.</summary>
    [HttpPost]
    public Task<BillingPortalView> Create(Guid id, CancellationToken ct) => handler.PortalAsync(id, ct);
}

[AllowAnonymous, ApiController, ApiExplorerSettings(IgnoreApi = true), Route("api/v1/billing/stripe/events")]
public sealed class StripeEventsController(IStripeBilling stripe) : ControllerBase
{
    /// <summary>Accept raw, signed Stripe test events for durable asynchronous processing.</summary>
    [HttpPost, RequestSizeLimit(262144), ProducesResponseType(StatusCodes.Status200OK), ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Receive(CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[8192];
        int read;
        while ((read = await Request.Body.ReadAsync(chunk, ct)) > 0)
        {
            if (buffer.Length + read > 262144) return StatusCode(StatusCodes.Status413PayloadTooLarge);
            await buffer.WriteAsync(chunk.AsMemory(0, read), ct);
        }
        return await stripe.ReceiveAsync(buffer.ToArray(), Request.Headers["Stripe-Signature"].ToString(), ct) ? Ok() : BadRequest();
    }
}
