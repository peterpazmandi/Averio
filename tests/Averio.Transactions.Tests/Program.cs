using Averio.Application.Transactions.Common;
using Averio.Domain.Accounts;
using Averio.Domain.Categories;
using Averio.Domain.Common;
using Averio.Domain.Labels;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;

// Optional local fixture: never commit personal exports to the repository.
if (args.Length == 2 && args[0] == "--import-workbook")
{
    using var file = File.OpenRead(args[1]);
    var rows = new Averio.Infrastructure.Imports.MoneyManagerXlsxReader().Read(file);
    foreach (var group in rows.GroupBy(r => (r.Kind, r.Currency)))
        Console.WriteLine($"{group.Key}: {group.Count()} rows, {group.Sum(r => r.Amount)}");
    Console.WriteLine($"Repeated rows: {rows.GroupBy(r => r with { Sheet = "", RowNumber = 0 }).Sum(g => g.Count() - 1)}");
    return 0;
}

var checks = new (string Name, Action Run)[]
{
    ("Money manager XLSX import validation", ImportChecks.Run),
    ("YNAB register import validation", YnabImportChecks.Run),
    ("receipt quotas, UTC resets, retention and metrics", ReceiptRolloutChecks.Run),
    ("development-only receipt storage and path isolation", () => LocalReceiptStorageChecks.RunAsync().GetAwaiter().GetResult()),
    ("household entitlements and unlimited receipt grants", HouseholdEntitlementChecks.Run),
    ("subscription lifecycle, payer and billing consent", SubscriptionLifecycleChecks.Run),
    ("Stripe signatures, environment isolation and CSRF boundary", StripeBillingChecks.Run),
    ("receipt benchmark and production timeout parity", () => ReceiptTimeoutChecks.RunAsync().GetAwaiter().GetResult()),
    ("Budapest nightly schedule through clock changes", NightlyScheduleChecks.Run),
    ("Nightly jobs retry transient failures within the window", () => NightlyScheduleChecks.RetryAsync().GetAwaiter().GetResult()),
    ("receipt images, amounts and provider contract", () => ReceiptChecks.RunAsync().GetAwaiter().GetResult()),
    ("receipt request MVC record validation", ReceiptRequestValidationChecks.Run),
    ("receipt confirmation request identity and canonical values", ReceiptConfirmationChecks.Run),
    ("receipt category suggestions and household rules", () => ReceiptCategoryChecks.RunAsync().GetAwaiter().GetResult()),
    ("allowance migration metadata and snapshot", AllowanceSchemaChecks.Models),
    ("allowance schema errors produce scoped Problem Details", () => AllowanceSchemaChecks.ErrorsAsync().GetAwaiter().GetResult()),
    ("reimbursement estimates, consent, snapshots, history and constraints", ReimbursementChecks.Run),
    ("money-back overview query translates for PostgreSQL", () => MoneyBackQueryChecks.RunAsync().GetAwaiter().GetResult()),
    ("merchant item refunds and net receipt costs", MerchantRefundChecks.Run),
    ("recurring calendar anchors", RecurringChecks.Calendar),
    ("statistics comparable six-month baseline", StatisticsChecks.Baseline),
    ("recurring lifecycle", RecurringChecks.Lifecycle),
    ("category lifecycle and hierarchy invariants", CategoryChecks.Invariants),
    ("transfer domain invariants and lifecycle", TransferChecks.Invariants),
    ("personal money ledger and rollover", PersonalMoneyChecks.Ledger),
    ("personal money shared, refunds and reconciliation", PersonalMoneyChecks.SharedAndReconciliation),
    ("personal money item attribution lifecycle", PersonalMoneyChecks.ItemLifecycle),
    ("personal money monthly recurring entitlements", PersonalMoneyChecks.MonthlyRecurring),
    ("transfer EF constraints and migration snapshot", TransferChecks.PersistenceModel),
    ("itemized income derives total", ItemizedIncomeDerivesTotal),
    ("reject invalid item amount", RejectInvalidItemAmount),
    ("category snapshot and reusable labels", CategorySnapshotAndReusableLabels),
    ("update recalculates total and advances version", UpdateRecalculatesTotal),
    ("void removes cash-flow contribution", VoidRemovesContribution),
    ("account visibility constrains transaction visibility", VisibilityRules),
    ("year aggregate period exists", YearAggregatePeriodExists),
    ("EF category and icon catalogs", CategoryAndIconModels),
    ("EF reusable label model", ReusableLabelModel),
    ("EF transaction detail model", TransactionDetailModel),
    ("EF dimension aggregate model", DimensionAggregateModel),
};

foreach (var check in checks)
{
    try
    {
        check.Run();
        Console.WriteLine($"PASS {check.Name}");
    }
    catch (Exception exception)
    {
        Console.Error.WriteLine($"FAIL {check.Name}: {exception}");
        return 1;
    }
}

Console.WriteLine($"PASS {checks.Length} transaction regression checks");
return 0;

static Guid GroceriesId()
    => Guid.Parse("00000000-0000-4000-8000-000000000011");

static Guid SalaryId()
    => Guid.Parse("00000000-0000-4000-8000-000000000092");

static Transaction NewTransaction(
    TransactionKind kind = TransactionKind.Expense,
    TransactionVisibility visibility = TransactionVisibility.Household,
    IReadOnlyCollection<TransactionItemDraft>? items = null,
    IReadOnlyCollection<Guid>? labelIds = null,
    string? merchant = null,
    DateTimeOffset? now = null)
    => Transaction.Create(
        Guid.NewGuid(),
        Guid.NewGuid(),
        Guid.NewGuid(),
        kind,
        visibility,
        CurrencyCode.Eur,
        merchant,
        null,
        new DateOnly(2026, 9, 21),
        items ??
        [
            new TransactionItemDraft(
                "Regression check",
                GroceriesId(),
                "groceries",
                "🛒",
                12.34m)
        ],
        labelIds ?? [],
        now ?? new DateTimeOffset(2026, 9, 21, 6, 0, 0, TimeSpan.Zero));

static void ItemizedIncomeDerivesTotal()
{
    var transaction = NewTransaction(
        kind: TransactionKind.Income,
        items:
        [
            new TransactionItemDraft("Salary", SalaryId(), "income-salary", "💼", 1234.5678m),
            new TransactionItemDraft("Bonus", SalaryId(), "income-salary", "💼", 65.4322m),
        ]);

    Equal(TransactionKind.Income, transaction.Kind);
    Equal(1300.0000m, transaction.Amount);
    Equal(2, transaction.Items.Count);
    Equal(CurrencyCode.Eur, transaction.Currency);
    Equal(TransactionStatus.Posted, transaction.Status);
    True(TransactionAccess.ContributesToHouseholdCashFlow(transaction));
}

static void RejectInvalidItemAmount()
{
    Throws<ArgumentOutOfRangeException>(() => NewTransaction(
        items:
        [
            new TransactionItemDraft("Zero", GroceriesId(), "groceries", "🛒", 0m)
        ]));

    Throws<ArgumentOutOfRangeException>(() => NewTransaction(
        items:
        [
            new TransactionItemDraft("Negative", GroceriesId(), "groceries", "🛒", -1m)
        ]));

    Throws<ArgumentOutOfRangeException>(() => NewTransaction(
        items:
        [
            new TransactionItemDraft("Too precise", GroceriesId(), "groceries", "🛒", 1.00001m)
        ]));
}

static void CategorySnapshotAndReusableLabels()
{
    var householdLabelId = Guid.NewGuid();
    var accountLabelId = Guid.NewGuid();

    var transaction = NewTransaction(
        merchant: "Tesco",
        items:
        [
            new TransactionItemDraft("Milk", GroceriesId(), "groceries", "🛒", 3.25m),
            new TransactionItemDraft("Bread", GroceriesId(), "groceries", "🛒", 2.10m),
        ],
        labelIds: [householdLabelId, accountLabelId]);

    Equal("Tesco", transaction.Merchant);
    Equal("Tesco", transaction.Description);
    Equal(5.35m, transaction.Amount);
    Equal(2, transaction.Items.Count);
    Equal(2, transaction.Labels.Count);
    Equal(
        GroceriesId(),
        transaction.Items.OrderBy(item => item.Position).First().CategoryId);
    Equal(
        "groceries",
        transaction.Items.OrderBy(item => item.Position).First().CategoryName);
    Equal(
        "🛒",
        transaction.Items.OrderBy(item => item.Position).First().CategoryIcon);
    True(transaction.Labels.Any(label => label.LabelId == householdLabelId));
    True(transaction.Labels.Any(label => label.LabelId == accountLabelId));
}

static void UpdateRecalculatesTotal()
{
    var now = new DateTimeOffset(2026, 9, 21, 6, 0, 0, TimeSpan.Zero);
    var transaction = NewTransaction(now: now);
    var original = transaction.UpdatedAt;

    transaction.Update(
        transaction.AccountId,
        TransactionKind.Expense,
        TransactionVisibility.Household,
        CurrencyCode.Eur,
        "Updated merchant",
        "note",
        new DateOnly(2026, 9, 20),
        [
            new TransactionItemDraft("One", GroceriesId(), "groceries", "🛒", 10m),
            new TransactionItemDraft("Two", GroceriesId(), "groceries", "🛒", 12.50m),
        ],
        [Guid.NewGuid()],
        now);

    True(transaction.UpdatedAt > original);
    Equal(22.50m, transaction.Amount);
    Equal("Updated merchant", transaction.Description);
    Equal(2, transaction.Items.Count);
    Equal(1, transaction.Labels.Count);
}

static void VoidRemovesContribution()
{
    var transaction = NewTransaction();
    True(TransactionAccess.ContributesToHouseholdCashFlow(transaction));
    transaction.Void(new DateTimeOffset(2026, 9, 21, 7, 0, 0, TimeSpan.Zero));
    Equal(TransactionStatus.Voided, transaction.Status);
    True(!TransactionAccess.ContributesToHouseholdCashFlow(transaction));
}

static void VisibilityRules()
{
    var memberId = Guid.NewGuid();
    var now = new DateTimeOffset(2026, 9, 21, 6, 0, 0, TimeSpan.Zero);

    var household = Account.Create(
        Guid.NewGuid(),
        [],
        "Household",
        AccountType.Checking,
        AccountScope.Household,
        AccountVisibility.Household,
        true,
        CurrencyCode.Eur,
        0m,
        new DateOnly(2026, 9, 20),
        now);

    True(TransactionAccess.IsVisibilityAllowed(
        household,
        TransactionVisibility.Household));
    True(!TransactionAccess.IsVisibilityAllowed(
        household,
        TransactionVisibility.Private));

    var personalPrivate = Account.Create(
        Guid.NewGuid(),
        [memberId],
        "Private",
        AccountType.Checking,
        AccountScope.Personal,
        AccountVisibility.Private,
        false,
        CurrencyCode.Eur,
        0m,
        new DateOnly(2026, 9, 20),
        now);

    True(TransactionAccess.IsVisibilityAllowed(
        personalPrivate,
        TransactionVisibility.Private));
    True(!TransactionAccess.IsVisibilityAllowed(
        personalPrivate,
        TransactionVisibility.Household));
}

static void YearAggregatePeriodExists()
{
    True(Enum.IsDefined(TransactionAggregatePeriod.Year));
}

static void CategoryAndIconModels()
{
    using var context = NewContext();

    var category = context.Model.FindEntityType(typeof(Category))
        ?? throw new Exception("Category entity is missing.");
    Equal("categories", category.GetTableName());
    True(category.FindProperty(nameof(Category.ParentId)) is not null);
    True(category.FindProperty(nameof(Category.SystemKey)) is not null);
    True(category.FindProperty(nameof(Category.Name)) is not null);
    True(category.FindProperty("Code") is null);
    True(category.FindProperty(nameof(Category.Icon)) is not null);
    True(category.GetForeignKeys().All(foreignKey =>
        foreignKey.PrincipalEntityType.ClrType != typeof(IconCatalogEntry)));

    var icon = context.Model.FindEntityType(typeof(IconCatalogEntry))
        ?? throw new Exception("Icon catalog entity is missing.");
    Equal("icons", icon.GetTableName());
}

static void ReusableLabelModel()
{
    using var context = NewContext();

    var label = context.Model.FindEntityType(typeof(Label))
        ?? throw new Exception("Label entity is missing.");
    Equal("labels", label.GetTableName());

    var link = context.Model.FindEntityType(typeof(TransactionLabel))
        ?? throw new Exception("TransactionLabel entity is missing.");
    Equal("transaction_labels", link.GetTableName());
    Equal(2, link.FindPrimaryKey()?.Properties.Count ?? 0);
    True(link.FindProperty(nameof(TransactionLabel.LabelId)) is not null);
}

static void TransactionDetailModel()
{
    using var context = NewContext();

    var item = context.Model.FindEntityType(typeof(TransactionItem))
        ?? throw new Exception("TransactionItem entity is missing.");
    Equal("transaction_items", item.GetTableName());
    Equal(
        ValueGenerated.Never,
        item.FindProperty(nameof(TransactionItem.Id))?.ValueGenerated);
    True(item.FindProperty(nameof(TransactionItem.CategoryId)) is not null);
    True(item.FindProperty(nameof(TransactionItem.CategoryIcon)) is not null);
    True(item.GetIndexes().Any(index =>
        index.GetDatabaseName() == "ux_transaction_items_transaction_position"
        && index.IsUnique));
}

static void DimensionAggregateModel()
{
    using var context = NewContext();
    var entity = context.Model.FindEntityType(typeof(TransactionAggregate))
        ?? throw new Exception("TransactionAggregate entity is missing.");

    Equal("transaction_aggregates", entity.GetTableName());
    Equal(7, entity.FindPrimaryKey()?.Properties.Count ?? 0);
    True(entity.FindProperty(nameof(TransactionAggregate.DimensionType)) is not null);
    True(entity.FindProperty(nameof(TransactionAggregate.DimensionId)) is not null);
    True(entity.FindProperty(nameof(TransactionAggregate.EntryCount)) is not null);
    True(entity.GetIndexes().Any(index =>
        index.GetDatabaseName() ==
            "ix_transaction_aggregates_household_dimension_period"));
}

static AverioDbContext NewContext()
{
    var options = new DbContextOptionsBuilder<AverioDbContext>()
        .UseNpgsql(
            "Host=localhost;Database=averio_model_only;Username=unused;Password=unused")
        .Options;

    return new AverioDbContext(options);
}

static void True(bool condition)
{
    if (!condition) throw new Exception("Expected condition to be true.");
}

static void Equal<T>(T expected, T actual)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
        throw new Exception($"Expected '{expected}', got '{actual}'.");
}

static void Throws<TException>(Action action)
    where TException : Exception
{
    try
    {
        action();
    }
    catch (TException)
    {
        return;
    }

    throw new Exception($"Expected {typeof(TException).Name}.");
}



