
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Threading.RateLimiting;
using Averio.Api.Authentication;
using Averio.Api.ErrorHandling;
using Averio.Api.Receipts;
using Averio.Api.Notifications;
using Averio.Api.Security;
using Averio.Application;
using Averio.Application.Common.Abstractions;
using Averio.Application.Receipts;
using Averio.Infrastructure;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Localization;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
WebPushConfiguration.Validate(builder.Configuration);
var workerSignalKey = builder.Configuration["Notifications:WorkerSignalKey"];
if (!string.IsNullOrEmpty(workerSignalKey) && workerSignalKey.Length < 32)
    throw new InvalidOperationException("Notifications:WorkerSignalKey must be at least 32 characters.");

builder.Services.AddControllers();
builder.Services.AddSignalR();
builder.Services.AddSingleton<Microsoft.AspNetCore.SignalR.IUserIdProvider, NotificationUserIdProvider>();

builder.Services.AddProblemDetails(
    options =>
    {
        options.CustomizeProblemDetails =
            context =>
            {
                context.ProblemDetails
                    .Extensions["traceId"] =
                    Activity.Current?.Id
                    ?? context.HttpContext
                        .TraceIdentifier;
            };
    });

builder.Services
    .AddExceptionHandler<
        GlobalExceptionHandler>();

builder.Services.AddLocalization(
    options =>
    {
        options.ResourcesPath = "Resources";
    });

builder.Services.Configure<RequestLocalizationOptions>(options =>
    {
        var supportedCultures =
            new[]
            {
                new CultureInfo("en-US"),
                new CultureInfo("de-DE"),
                new CultureInfo("hu-HU")
            };

        options.DefaultRequestCulture = new RequestCulture("en-US");
        options.SupportedCultures = supportedCultures;
        options.SupportedUICultures = supportedCultures;
        options.ApplyCurrentCultureToResponseHeaders = true;
        options.RequestCultureProviders =
        [
            new AcceptLanguageHeaderRequestCultureProvider()
        ];
    });

builder.Services.AddApplication();

builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.AddScoped<Averio.Application.Notifications.INotificationChangePublisher, SignalRNotificationChangePublisher>();
builder.Services.AddSingleton<ReceiptProcessingSignal>();
builder.Services.AddSingleton<IReceiptProcessingSignal>(sp => sp.GetRequiredService<ReceiptProcessingSignal>());
builder.Services.AddHostedService<ReceiptProcessingService>();

// The browser runs on the frontend origin while Identity's WebAuthn endpoints
// run on the API origin. Bind credentials to the frontend and accept only the
// origins already permitted to send authenticated API requests.
var passkeyFrontendUrl = builder.Configuration["Email:FrontendBaseUrl"];
if (!Uri.TryCreate(passkeyFrontendUrl, UriKind.Absolute, out var passkeyFrontendOrigin))
    throw new InvalidOperationException("Email:FrontendBaseUrl must be an absolute URL for passkeys.");
var passkeyAllowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins")
    .Get<string[]>() ?? [];
builder.Services.Configure<IdentityPasskeyOptions>(options =>
{
    options.ServerDomain = passkeyFrontendOrigin.Host;
    options.UserVerificationRequirement = "required";
    options.ResidentKeyRequirement = "required";
    options.ValidateOrigin = context => ValueTask.FromResult(
        !context.CrossOrigin && string.IsNullOrEmpty(context.TopOrigin) &&
        passkeyAllowedOrigins.Contains(context.Origin, StringComparer.Ordinal) &&
        string.Equals(context.HttpContext.Request.Headers.Origin.ToString(), context.Origin, StringComparison.Ordinal));
});

/*
 * Identity cookie authentication.
 */
builder.Services
    .AddAuthentication(
        options =>
        {
            options.DefaultAuthenticateScheme = IdentityConstants.ApplicationScheme;
            options.DefaultChallengeScheme = IdentityConstants.ApplicationScheme;
            options.DefaultSignInScheme = IdentityConstants.ApplicationScheme;
        })
    .AddIdentityCookies();

builder.Services.ConfigureApplicationCookie(
    options =>
    {
        options.Cookie.Name =
            builder.Environment.IsDevelopment()
                ? "averio.auth"
                : "__Host-averio.auth";

        options.Cookie.HttpOnly = true;
        options.Cookie.IsEssential = true;
        options.Cookie.Path = "/";

        /*
         * averioapp.com and api.averioapp.com
         * are different origins but the same site.
         */
        options.Cookie.SameSite = SameSiteMode.Lax;

        options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
                ? CookieSecurePolicy.SameAsRequest
                : CookieSecurePolicy.Always;

        options.ExpireTimeSpan = TimeSpan.FromDays(14);
        options.SlidingExpiration = true;
        options.Events.OnRedirectToLogin =
            context =>
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return Task.CompletedTask;
            };

        options.Events.OnRedirectToAccessDenied =
            context =>
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return Task.CompletedTask;
            };
    });

builder.Services.Configure<SecurityStampValidatorOptions>(options =>
{
    options.ValidationInterval = TimeSpan.FromMinutes(5);
});

builder.Services.AddAuthorization();

builder.Services.AddRateLimiter(options =>
    {
        options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
        options.AddPolicy("receipt-uploads", context => RateLimitPartition.GetFixedWindowLimiter(
            context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
                ?? context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 5, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

        /*
         * Anonymous, email-sending endpoints: throttled per client IP to
         * limit outbound email volume an attacker can trigger. A per-account
         * cooldown is enforced separately at the application layer.
         */
        options.AddPolicy(
            RateLimiterPolicies.PasswordResetRequests,
            httpContext => RateLimitPartition.GetSlidingWindowLimiter(
                    partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                    factory: _ => new SlidingWindowRateLimiterOptions
                    {
                        PermitLimit = 5,
                        Window = TimeSpan.FromMinutes(15),
                        SegmentsPerWindow = 3,
                        QueueLimit = 0
                    }));
        options.AddPolicy(RateLimiterPolicies.PasskeyAttempts,
            context => RateLimitPartition.GetSlidingWindowLimiter(
                context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value is { } userId
                    ? $"user:{userId}"
                    : $"ip:{context.Connection.RemoteIpAddress?.ToString() ?? "unknown"}",
                _ => new SlidingWindowRateLimiterOptions
                {
                    PermitLimit = 15,
                    Window = TimeSpan.FromMinutes(15),
                    SegmentsPerWindow = 3,
                    QueueLimit = 0
                }));
    });

builder.Services.AddAntiforgery(options =>
    {
        options.HeaderName = "X-CSRF-TOKEN";

        options.Cookie.Name = builder.Environment.IsDevelopment()
                ? "averio.csrf"
                : "__Host-averio.csrf";

        options.Cookie.HttpOnly = true;
        options.Cookie.Path = "/";
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
                ? CookieSecurePolicy.SameAsRequest
                : CookieSecurePolicy.Always;
    });

builder.Services.AddHttpContextAccessor();

builder.Services.AddScoped<ICurrentUser, CurrentUser>();

builder.Services.AddOpenApi( options =>
    {
        options.OpenApiVersion =
            Microsoft.OpenApi
                .OpenApiSpecVersion
                .OpenApi3_0;

        options.AddSchemaTransformer((schema, context, _) =>
            {
                var type = Nullable.GetUnderlyingType(context.JsonTypeInfo.Type)
                    ?? context.JsonTypeInfo.Type;

                if (type == typeof(byte)
                    || type == typeof(sbyte)
                    || type == typeof(short)
                    || type == typeof(ushort)
                    || type == typeof(int)
                    || type == typeof(uint)
                    || type == typeof(long)
                    || type == typeof(ulong))
                {
                    // ASP.NET's generated integer schemas currently include a
                    // format and pattern but can omit the JSON Schema type.
                    // Explicitly declaring it keeps generated clients strongly typed.
                    schema.Type = Microsoft.OpenApi.JsonSchemaType.Integer
                        | (Nullable.GetUnderlyingType(context.JsonTypeInfo.Type) is not null
                            ? Microsoft.OpenApi.JsonSchemaType.Null : 0);
                }

                return Task.CompletedTask;
            });
    });

var allowedOrigins = builder.Configuration
        .GetSection(
            "Cors:AllowedOrigins")
        .GetChildren()
        .Select(x => x.Value)
        .Where(x =>
            !string.IsNullOrWhiteSpace(x))
        .Cast<string>()
        .ToArray();

builder.Services.AddCors(options =>
    {
        options.AddPolicy(
            "Frontend",
            policy =>
            {
                policy
                    .WithOrigins(
                        allowedOrigins)
                    .AllowAnyHeader()
                    .AllowAnyMethod()
                    .AllowCredentials();
            });
    });

var app = builder.Build();

// Operational identity without changing the generated API contract.
var buildIdentity = typeof(Program).Assembly
    .GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false)
    .Cast<System.Reflection.AssemblyInformationalVersionAttribute>()
    .Single().InformationalVersion;
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Averio-Version"] = buildIdentity;
    await next(context);
});

/*
 * Trust HTTPS scheme forwarding only from the configured
 * immediate reverse proxy.
 *
 * This must execute before authentication, antiforgery,
 * and other HTTPS-sensitive middleware.
 */
var isProductionLike =
    app.Environment.IsProduction()
    || app.Environment.IsEnvironment("Integration");

if (isProductionLike)
{
    var proxyIpValue = app.Configuration["ReverseProxy:KnownProxyIp"];

    if (string.IsNullOrWhiteSpace(proxyIpValue)
        || !IPAddress.TryParse(proxyIpValue, out var proxyIp))
    {
        throw new InvalidOperationException(
            $"{app.Environment.EnvironmentName} requires a valid " +
            "ReverseProxy:KnownProxyIp.");
    }

    var forwardedHeadersOptions = new ForwardedHeadersOptions
    {
        // Cloudflare sets CF-Connecting-IP to the visitor address. Trust it only
        // from our configured immediate proxy; never read it in the limiter.
        ForwardedHeaders = ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedFor,
        ForwardedForHeaderName = "CF-Connecting-IP",
        ForwardLimit = 1
    };

    forwardedHeadersOptions.KnownProxies.Add(proxyIp);

    if (proxyIp.AddressFamily == AddressFamily.InterNetwork)
    {
        forwardedHeadersOptions.KnownProxies.Add(
            proxyIp.MapToIPv6());
    }

    app.UseForwardedHeaders(forwardedHeadersOptions);
}

app.UseRequestLocalization();

app.UseExceptionHandler();

app.UseStatusCodePages();

app.UseCors("Frontend");

app.UseAuthentication();

app.UseAuthorization();

app.UseRateLimiter();

app.UseMiddleware<
    CsrfProtectionMiddleware>();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();

    app.MapScalarApiReference(
        options =>
        {
            options
                .WithTitle("Averio API")
                .DisableAgent();
        });
}

app.MapControllers();
app.MapHub<NotificationHub>("/hubs/notifications", options =>
{
    options.CloseOnAuthenticationExpiration = true;
    options.Transports = Microsoft.AspNetCore.Http.Connections.HttpTransportType.WebSockets;
});

// The Worker sends a private refresh hint after a committed nightly change.
// The endpoint has no browser credential path and exposes no notification details.
app.MapPost("/internal/notifications/{recipient:guid}/changed", async (Guid recipient,
    HttpContext context, IConfiguration configuration,
    Averio.Application.Notifications.INotificationChangePublisher changes, CancellationToken ct) =>
{
    var secret = configuration["Notifications:WorkerSignalKey"];
    var supplied = context.Request.Headers["X-Averio-Notification-Key"].ToString();
    if (string.IsNullOrWhiteSpace(secret) || string.IsNullOrEmpty(supplied)) return Results.NotFound();
    var expectedBytes = System.Text.Encoding.UTF8.GetBytes(secret);
    var suppliedBytes = System.Text.Encoding.UTF8.GetBytes(supplied);
    if (expectedBytes.Length != suppliedBytes.Length ||
        !System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(expectedBytes, suppliedBytes))
        return Results.NotFound();
    await changes.ChangedAsync(recipient, ct);
    return Results.NoContent();
}).ExcludeFromDescription();

app.Run();

public partial class Program;

