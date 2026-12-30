using Amazon;
using Amazon.S3;
using Averio.Application.Receipts;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
namespace Averio.Infrastructure.Receipts;

public static class ReceiptServices
{
    public static IServiceCollection AddReceiptServices(this IServiceCollection services, IConfiguration config)
    {
        services.AddOptions<ReceiptOptions>().Bind(config.GetSection("Receipts"))
            .Validate(x => x.FreeMonthlyLimit is >= 0 and <= 10000 && x.PostedImageRetentionDays is >= 1 and <= 365
                && x.PaidHouseholds.Keys.All(id => id != Guid.Empty), "Invalid receipt quota or retention configuration.")
            .Validate(x => x.DailyUploadLimit is >= 1 and <= 100, "Receipt upload limit must be between 1 and 100.").ValidateOnStart();
        services.AddSingleton(sp => sp.GetRequiredService<IOptions<ReceiptOptions>>().Value);
        services.AddOptions<ReceiptStorageOptions>().Bind(config.GetSection("Receipts:Storage"))
            .Validate(x => !config.GetValue<bool>("Receipts:Enabled") || (!string.IsNullOrWhiteSpace(x.Bucket)
                && !string.IsNullOrWhiteSpace(x.Region)), "Enabled receipts require a private S3 bucket and region.").ValidateOnStart();
        services.AddOptions<GeminiReceiptOptions>().Bind(config.GetSection("Receipts:Gemini"));
        services.AddOptions<ReceiptRouting>().Bind(config.GetSection("Receipts"))
            .Validate(x => !config.GetValue<bool>("Receipts:Enabled") || x.Valid(),
                "Invalid receipt provider, model, credentials, rates or stage deadlines.").ValidateOnStart();
        services.AddScoped<IReceiptRepository, ReceiptRepository>();
        services.AddScoped<IReceiptCategoryRuleStore, ReceiptCategoryRuleStore>();
        services.AddScoped<ReceiptCategorization>();
        services.AddSingleton<IReceiptImageNormalizer, ReceiptImageNormalizer>();
        if (string.IsNullOrWhiteSpace(config["Receipts:Storage:Bucket"]))
        {
            services.AddScoped<IReceiptDocumentStore, DisabledReceiptServices>();
            services.AddScoped<IReceiptExtractor, DisabledReceiptServices>();
            return services;
        }
        services.AddSingleton<IAmazonS3>(sp => new AmazonS3Client(new AmazonS3Config {
            RegionEndpoint = RegionEndpoint.GetBySystemName(sp.GetRequiredService<IOptions<ReceiptStorageOptions>>().Value.Region),
            Timeout = TimeSpan.FromSeconds(45), MaxErrorRetry = 0
        }));
        services.AddScoped<IReceiptDocumentStore, S3ReceiptDocumentStore>();
        services.AddHttpClient<IReceiptExtractor, GeminiReceiptExtractor>(ReceiptTimeouts.ConfigureProviderClient)
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
            .RedactLoggedHeaders(["x-goog-api-key", "Authorization"]);
        return services;
    }
}
