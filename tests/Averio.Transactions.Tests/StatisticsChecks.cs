using Averio.Application.Statistics.Reports;

internal static class StatisticsChecks
{
    public static void Baseline()
    {
        var category = Guid.NewGuid();
        var rows = new List<StatisticsAmount>();
        var start = new DateOnly(2024, 3, 1);
        for (var n = -6; n < 0; n++)
        {
            var month = start.AddMonths(n);
            rows.Add(new(month.AddDays(19), category, null, "Test", "test", 0m, 60m, 0m));
            rows.Add(new(month.AddDays(24), category, null, "Test", "test", 0m, 120m, 0m));
        }
        var partial = StatisticsReports.Typical(rows, new DateOnly(2024, 3, 20));
        if (partial.Expenses != "60" || partial.Categories.Single().Amount != "60")
            throw new Exception("Partial months must compare the same elapsed days.");
        var complete = StatisticsReports.Typical(rows, new DateOnly(2024, 3, 31));
        if (complete.Expenses != "180") throw new Exception("Completed months must compare full months.");

        rows.Add(new(new DateOnly(2024, 2, 29), category, null, "Test", "test", 0m, 60m, 0m));
        var leap = StatisticsReports.Typical(rows, new DateOnly(2024, 3, 30));
        if (leap.Expenses != "190") throw new Exception("The comparison must include the last day of shorter leap months.");
        var beforeLeapDay = StatisticsReports.Typical(rows, new DateOnly(2024, 3, 28));
        if (beforeLeapDay.Expenses != "180") throw new Exception("Days after the selected cutoff must be excluded.");
    }
}
