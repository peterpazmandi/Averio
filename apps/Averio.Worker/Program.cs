using Averio.Worker;
using Averio.Application;
using Averio.Application.Common.Abstractions;
using Averio.Application.Recurring;
using Averio.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var builder = Host.CreateApplicationBuilder(args);
WebPushConfiguration.Validate(builder.Configuration, requirePrivateKey: true);
builder.Services.AddLocalization(options => options.ResourcesPath = "Resources");
builder.Services.AddAuthentication();
builder.Services.AddHttpContextAccessor();
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration, allowLocalReceiptStorage: builder.Environment.IsDevelopment());
builder.Services.AddSingleton(new HttpClient { Timeout = TimeSpan.FromSeconds(3) });
builder.Services.AddScoped<Averio.Application.Notifications.INotificationChangePublisher, WorkerNotificationChangePublisher>();
builder.Services.AddScoped<ICurrentUser, WorkerCurrentUser>();
builder.Services.AddSingleton<RecurringBatch>();
builder.Services.AddSingleton<RecurringAllowanceBatch>();
builder.Services.AddSingleton<GoalAutoAllocationBatch>();
builder.Services.AddHostedService<NightlyMaintenanceWorker>();
builder.Services.AddHostedService<MorningNotificationEmailWorker>();
builder.Services.AddHostedService<WebPushDeliveryWorker>();
builder.Services.AddHostedService<StripeBillingWorker>();
builder.ConfigureContainer(new DefaultServiceProviderFactory(new ServiceProviderOptions { ValidateOnBuild = true, ValidateScopes = true }));
using var host = builder.Build();
if (args.Contains("--verify-services"))
{
    using var scope = host.Services.CreateScope();
    _ = scope.ServiceProvider.GetRequiredService<RecurringHandler>();
    _ = scope.ServiceProvider.GetRequiredService<Averio.Application.PersonalMoney.RecurringAllowanceHandler>();
    _ = scope.ServiceProvider.GetRequiredService<Averio.Application.Receipts.ReceiptProcessor>();
    _ = scope.ServiceProvider.GetRequiredService<Averio.Application.Notifications.INotificationEmailDelivery>();
    _ = scope.ServiceProvider.GetRequiredService<Averio.Application.Notifications.IWebPushDelivery>();
    _ = scope.ServiceProvider.GetRequiredService<Averio.Application.Billing.IStripeBilling>();
    Console.WriteLine("PASS worker dependency graph");
    return;
}
await host.RunAsync();

internal sealed class WorkerCurrentUser : ICurrentUser { public Guid? UserId => null; }

