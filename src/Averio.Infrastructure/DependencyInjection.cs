using Averio.Application.Common.Abstractions;
using Averio.Application.Identity;
using Averio.Application.Identity.ResendVerification;
using Averio.Application.Identity.RequestPasswordReset;
using Averio.Infrastructure.Email;
using Averio.Infrastructure.Identity;
using Averio.Infrastructure.Persistence;
using Averio.Infrastructure.Persistence.Repositories;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Averio.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration, bool allowLocalReceiptStorage = false)
    {
        var connectionString = configuration.GetConnectionString("AverioDatabase");

        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                "Connection string 'AverioDatabase' is not configured.");
        }

        services.AddDbContextPool<AverioDbContext>(options =>
        {
            options.UseNpgsql(connectionString);
        });

        services
            .AddIdentityCore<ApplicationUser>(options =>
            {
                options.User.RequireUniqueEmail = true;
                options.SignIn.RequireConfirmedEmail = true;

                options.Password.RequiredLength = 12;
                options.Password.RequireDigit = false;
                options.Password.RequireLowercase = false;
                options.Password.RequireUppercase = false;
                options.Password.RequireNonAlphanumeric = false;
                options.Password.RequiredUniqueChars = 1;

                options.Lockout.AllowedForNewUsers = true;
                options.Lockout.MaxFailedAccessAttempts = 5;
                options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);

                options.Stores.MaxLengthForKeys = 128;
                options.Stores.SchemaVersion = IdentitySchemaVersions.Version3;

                const string passwordResetProvider = "AverioPasswordReset";

                options.Tokens.ProviderMap.Add(
                    passwordResetProvider,
                    new TokenProviderDescriptor(typeof(PasswordResetTokenProvider<ApplicationUser>)));

                options.Tokens.PasswordResetTokenProvider =
                    passwordResetProvider;
            })
            .AddEntityFrameworkStores<AverioDbContext>()
            .AddSignInManager()
            .AddDefaultTokenProviders();

        services.Configure<DataProtectionTokenProviderOptions>(options =>
        {
            options.TokenLifespan = TimeSpan.FromHours(24);
        });

        services.AddOptions<PasswordResetTokenProviderOptions>();

        services.AddTransient<PasswordResetTokenProvider<ApplicationUser>>();

        services
            .AddDataProtection()
            .SetApplicationName("Averio")
            .PersistKeysToDbContext<AverioDbContext>();

        services.AddSingleton(TimeProvider.System);
        services.AddMemoryCache();
        services.AddScoped<IUnitOfWork, UnitOfWork>();
        services.AddScoped<Averio.Application.Notifications.INotificationInbox, NotificationInbox>();
        services.AddScoped<Averio.Application.Notifications.IHouseholdActivityNotifications, HouseholdActivityNotifications>();
        services.AddScoped<Averio.Application.Notifications.INotificationChangePublisher, NoOpNotificationChangePublisher>();
        services.AddScoped<NotificationEmailDelivery>();
        services.AddScoped<Averio.Application.Notifications.INotificationEmailDelivery>(sp => sp.GetRequiredService<NotificationEmailDelivery>());
        services.AddScoped<Averio.Application.Notifications.INotificationPreferences>(sp => sp.GetRequiredService<NotificationEmailDelivery>());
        services.AddScoped<Averio.Application.Notifications.IWebPushSubscriptions, Persistence.Repositories.WebPushSubscriptions>();
        services.AddScoped<Averio.Application.Notifications.IWebPushDelivery, Persistence.Repositories.WebPushDelivery>();
        services.AddScoped<Averio.Application.PersonalMoney.IPersonalMoneyRepository, PersonalMoneyRepository>();
        services.AddScoped<Averio.Application.PersonalMoney.IRecurringAllowanceRepository, RecurringAllowanceRepository>();
        services.AddScoped<Averio.Application.Recurring.IRecurringRepository, RecurringRepository>();
        services.AddScoped<Averio.Application.Recurring.IReimbursementRepository, ReimbursementRepository>();
        services.AddScoped<Averio.Application.Recurring.IMoneyBackRepository, MoneyBackRepository>();
        services.AddScoped<Averio.Application.Households.Invitations.IInvitationRepository, InvitationRepository>();
        services.AddScoped<Averio.Application.Households.Invitations.IInvitationEmailSender, InvitationEmailSender>();
        services.AddScoped<IHouseholdRepository, HouseholdRepository>();
        services.AddScoped<Averio.Application.Households.Invitations.IHouseholdHistoryRepository, HouseholdHistoryRepository>();
        services.AddScoped<IAccountRepository, AccountRepository>();
        services.AddScoped<IAccountChangeRepository, AccountChangeRepository>();
        services.AddScoped<IAccountBalanceReader, AccountBalanceReader>();
        services.AddScoped<ICategoryRepository, CategoryRepository>();
        services.AddScoped<Averio.Application.Categories.ManageCategories.ICategoryPinRepository, CategoryPinRepository>();
        services.AddScoped<Averio.Application.Categories.ManageCategories.ICategoryManagementRepository, CategoryManagementRepository>();
        services.AddScoped<IIconCatalogRepository, IconCatalogRepository>();
        services.AddScoped<Averio.Application.Transactions.SavedViews.ISavedViewRepository, SavedViewRepository>();
        services.AddScoped<ILabelRepository, LabelRepository>();
        services.AddScoped<Averio.Application.Transfers.ITransferRepository, TransferRepository>();
        services.AddScoped<Averio.Application.Activities.IActivityRepository, ActivityRepository>();
        services.AddScoped<ITransactionRepository, TransactionRepository>();
        services.AddScoped<Averio.Application.Transactions.Refunds.IItemRefundRepository, ItemRefundRepository>();
        services.AddScoped<ITransactionAggregateRepository, TransactionAggregateRepository>();
        services.AddOptions<Averio.Application.Entitlements.HouseholdEntitlementOptions>()
            .Bind(configuration.GetSection("Entitlements"))
            .PostConfigure(options => options.LegacyStatisticsHouseholds =
                (configuration["Statistics:PremiumHouseholds"] ?? "")
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Select(Guid.Parse).ToHashSet())
            .Validate(options => options.PremiumHouseholds.Keys.All(id => id != Guid.Empty)
                && options.LegacyStatisticsHouseholds.All(id => id != Guid.Empty),
                "Entitlement grants require non-empty household IDs.")
            .ValidateOnStart();
        services.AddSingleton(sp => sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<Averio.Application.Entitlements.HouseholdEntitlementOptions>>().Value);
        services.AddScoped<Averio.Application.Entitlements.HouseholdEntitlements>();
        services.AddOptions<Averio.Application.Billing.BillingOptions>()
            .Bind(configuration.GetSection("Billing"))
            .Validate(x => x.Environment is "sandbox" or "production", "Billing environment must be sandbox or production.")
            .ValidateOnStart();
        services.AddSingleton(sp => sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<Averio.Application.Billing.BillingOptions>>().Value);
        services.AddOptions<Averio.Application.Billing.StripeOptions>()
            .Bind(configuration.GetSection("Billing:Stripe"))
            .PostConfigure(x => x.FrontendBaseUrl = configuration["Email:FrontendBaseUrl"] ?? "")
            .Validate(x => Billing.StripeClient.ValidConfiguration(x, configuration["Billing:Environment"] ?? "sandbox"),
                "Stripe billing requires sandbox environment, test-mode credentials, webhook secret, price and portal configuration.")
            .ValidateOnStart();
        services.AddSingleton(sp => sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<Averio.Application.Billing.StripeOptions>>().Value);
        services.AddHttpClient<Billing.StripeClient>(http => http.Timeout = TimeSpan.FromSeconds(15));
        services.AddScoped<Averio.Application.Billing.IStripeBilling, Billing.StripeBilling>();
        services.AddScoped<Averio.Application.Billing.IPremiumBeta, Billing.PremiumBeta>();
        services.AddScoped<Averio.Application.Billing.IHouseholdBillingRepository, Billing.HouseholdBillingRepository>();
        services.AddScoped<Averio.Application.Billing.IBillingUsageReader, Billing.BillingUsageReader>();
        services.AddScoped<Averio.Application.Entitlements.IHouseholdEntitlements, Billing.SubscriptionEntitlements>();
        services.AddScoped<Averio.Application.Statistics.Reports.IStatisticsReportReader, StatisticsReportReader>();
        services.AddScoped<Averio.Application.Goals.IGoalRepository, GoalRepository>();
        services.AddScoped<Averio.Application.Statistics.GetBoundaryCashFlow.IBoundaryFlowRepository, BoundaryFlowRepository>();
        services.AddScoped<IIdentityService, IdentityService>();
        services.AddScoped<IUserSessionService, UserSessionService>();
        services.AddSingleton<IPasswordResetRequestThrottle, PasswordResetRequestThrottle>();
        services.AddSingleton<IResendEmailVerificationThrottle, ResendEmailVerificationThrottle>();

        Receipts.ReceiptServices.AddReceiptServices(services, configuration, allowLocalReceiptStorage);
        ConfigureEmail(services, configuration);

        services.AddScoped<Averio.Application.Imports.IXlsxImportReader, Imports.MoneyManagerXlsxReader>();
        services.AddScoped<Averio.Application.Imports.IYnabImportReader, Imports.YnabRegisterReader>();
        services.AddScoped<Averio.Application.Imports.IImportRepository, Imports.ImportRepository>();
        return services;
    }

    private static void ConfigureEmail(
        IServiceCollection services,
        IConfiguration configuration)
    {
        services
            .AddOptions<EmailOptions>()
            .Bind(configuration.GetSection(EmailOptions.SectionName))
            .Validate(options => InvitationEmailTemplate.IsSupportedLogoUrl(options.LogoUrl),
                "Email:LogoUrl must use HTTPS and a public DNS host, without user info or a fragment.")
            .ValidateOnStart();

        var provider = configuration[$"{EmailOptions.SectionName}:Provider"];

        if (string.Equals(provider, "Brevo", StringComparison.OrdinalIgnoreCase))
        {
            services.AddHttpClient<ITransactionalEmailSender, BrevoTransactionalEmailSender>(
                client =>
                {
                    client.BaseAddress = new Uri("https://api.brevo.com/");
                });
        }
        else
        {
            services.AddScoped<ITransactionalEmailSender, DevelopmentTransactionalEmailSender>();
        }

        services.AddScoped<IEmailVerificationSender, EmailVerificationSender>();
        services.AddScoped<IPasswordResetSender, PasswordResetEmailSender>();

        services.AddSingleton<EmailVerificationQueue>();
        services.AddSingleton<IEmailVerificationQueue>(sp => sp.GetRequiredService<EmailVerificationQueue>());
        services.AddHostedService(sp => sp.GetRequiredService<EmailVerificationQueue>());
        services.AddSingleton<PasswordResetEmailQueue>();
        services.AddSingleton<IPasswordResetEmailQueue>(sp => sp.GetRequiredService<PasswordResetEmailQueue>());
        services.AddHostedService(sp => sp.GetRequiredService<PasswordResetEmailQueue>());
    }
}

internal sealed class NoOpNotificationChangePublisher : Averio.Application.Notifications.INotificationChangePublisher
{
    public Task ChangedAsync(Guid recipientUserId, CancellationToken ct) => Task.CompletedTask;
}




