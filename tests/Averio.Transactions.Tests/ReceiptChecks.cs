using System.Net;
using System.Text;
using System.Text.Json;
using Averio.Application.Common.Exceptions;
using Averio.Application.Receipts;
using Averio.Domain.Receipts;
using Averio.Infrastructure.Receipts;
using Microsoft.Extensions.Options;
using SkiaSharp;

internal static class ReceiptChecks
{
    public static async Task RunAsync()
    {
        await ReceiptWorkerChecks.RunAsync();
        ReceiptAmountChecks.Run();
        var input = new ReceiptDraft("Bolt", "2026-10-26", "huf", "9000",
            [new("Élelmiszer", "10000", "Item"), new("Kedvezmény", "-1000", "Discount"), new("Kártya", "9000", "Payment")], []);
        var draft = ReceiptDraftValidation.Validate(input);
        Check(draft.Total == "9000.00" && draft.Currency == "HUF" && draft.Lines[1].Amount == "-1000.00", "exact amounts");
        Check(draft.Lines[2].Kind == "Payment" && draft.Warnings.Contains("review_required"), "payment stays separate");
        Check(!draft.Warnings.Contains("items_total_mismatch"), "discounts reconcile without counting payment twice");
        var charges = ReceiptDraftValidation.Validate(new ReceiptDraft("TESCO", "2026-12-20", "HUF", "390", [
            new("MINIMUM KOSÁR DÍJ", "750", "Other"), new("Kiszállítási díj", "390", "Other"),
            new("Min basket charge pr", "-750", "Discount")], []));
        Check(charges.Lines[0].Kind == "Item" && charges.Lines[1].Kind == "Item"
            && !charges.Warnings.Contains("items_total_mismatch"), "printed positive checkout charges stay reviewable");
        var unknownCharge = ReceiptDraftValidation.Validate(charges with { Lines = [new("MINIMUM KOSÁR DÍJ", null, "Other")] });
        Check(unknownCharge.Lines[0].Kind == "Other" && unknownCharge.Warnings.Contains("items_incomplete"),
            "never infer a missing charge amount from a promotion");
        var rowPairs = new ReceiptDraft("Shop", "2026-10-26", "HUF", "4516", [
            new("Vegyes viragmez", "1999", "Item"), new("Narancsle 100%", "599", "Item"),
            new("Visszav.dij KF 1db", "50", "Deposit"), new("Coca-Cola 0,5l", "419", "Item"),
            new("Visszav.dij BF 1db", "50", "Deposit"), new("Kap. juht. cs.mell", "1399", "Item"),
            new("Reszosszeg", "4516", "Subtotal"), new("AFA", "900", "Tax"), new("Bankkartya", "4516", "Payment")
        ], []);
        var paired = ReceiptDraftValidation.Validate(rowPairs);
        Check(paired.Lines[2].Amount == "50.00" && paired.Lines[3].Amount == "419.00"
            && !paired.Warnings.Contains("items_total_mismatch"), "row pairs retained; tax, subtotal and payment excluded");
        var shiftedLines = rowPairs.Lines.ToArray();
        shiftedLines[1] = shiftedLines[1] with { Amount = "1999" };
        var shifted = ReceiptDraftValidation.Validate(rowPairs with { Lines = shiftedLines });
        Check(shifted.Warnings.Contains("items_total_mismatch") && shifted.Lines[1].Amount == "1999.00",
            "mismatch warns without inventing corrected amounts");
        shiftedLines[1] = shiftedLines[1] with { Amount = null };
        Check(ReceiptDraftValidation.Validate(rowPairs with { Lines = shiftedLines }).Warnings.Contains("items_incomplete"),
            "uncertain row pairing stays incomplete");
        var swapped = rowPairs.Lines.ToArray();
        swapped[2] = swapped[2] with { Amount = "419" };
        swapped[3] = swapped[3] with { Amount = "50" };
        Check(ReceiptDraftValidation.Validate(rowPairs with { Lines = swapped }).Warnings.Contains("review_required"),
            "balanced swaps still require human review");
        Check(ReceiptDraftValidation.Validate(input with { Date = "10/11/26" }).Date == null, "ambiguous date");
        foreach (var amount in new[] { "1,000", "1e3", "1.234" })
        {
            var review = ReceiptDraftValidation.Validate(input with { Total = amount });
            Check(review.Total is null && review.Warnings.Contains("total_needs_review")
                && review.Warnings.Contains("amount_format_needs_review"), "ambiguous amounts stay unknown for explicit review");
        }
        await Reject<ReceiptExtractionException>(() => Task.FromResult(ReceiptDraftValidation.Validate(input with { Lines = [new("X", "1", "Account")] })));
        await Reject<ReceiptExtractionException>(() => Task.FromResult(ReceiptDraftValidation.Validate(new(null, null, null, null, [], []))));
        await Reject<ReceiptExtractionException>(() => Task.FromResult(ReceiptDraftValidation.Validate(input with { Lines = Enumerable.Repeat(new ReceiptLine("X", "1", "Item"), 301).ToArray() })));
        var named = ReceiptDraftValidation.Validate(input with { Lines = [new("TS DHUS", "100", "Item", " Darált hús ")] });
        Check(named.Lines[0].Description == "TS DHUS" && named.Lines[0].SuggestedDescription == "Darált hús", "name suggestions retain printed evidence");
        Check(ReceiptDraftValidation.Validate(input with { Lines = [new("X", "1", "Item", new string('x', 161))] }).Lines[0].SuggestedDescription is null, "oversized name suggestion ignored");
        Check(ReceiptDraftValidation.Validate(input with { Lines = [new("X", "-1", "Discount", "Wrong name")] }).Lines[0].SuggestedDescription is null, "non-item suggestions ignored");
        var normalizer = new ReceiptImageNormalizer();
        using var bitmap = new SKBitmap(64, 48);
        bitmap.Erase(SKColors.White);
        using var png = bitmap.Encode(SKEncodedImageFormat.Png, 100);
        var jpeg = await normalizer.NormalizeAsync(new MemoryStream(png.ToArray()), default);
        using var codec = SKCodec.Create(new MemoryStream(jpeg));
        Check(codec.EncodedFormat == SKEncodedImageFormat.Jpeg && codec.Info.Width == 64 && codec.Info.Height == 48, "normalized JPEG");
        Check(!Encoding.ASCII.GetString(jpeg).Contains("Exif"), "no EXIF");
        await Reject<BusinessRuleException>(() => normalizer.NormalizeAsync(new MemoryStream(Encoding.UTF8.GetBytes("<svg/>")), default));
        await Reject<BusinessRuleException>(() => normalizer.NormalizeAsync(new MemoryStream(new byte[ReceiptOptions.MaxUploadBytes + 1]), default));
        await Reject<BusinessRuleException>(() => normalizer.NormalizeAsync(new MemoryStream(jpeg[..(jpeg.Length / 2)]), default));
        var handler = new StubHttp(input);
        var extractor = new GeminiReceiptExtractor(new HttpClient(handler), Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "test-model" }));
        Check((await extractor.ExtractAsync(jpeg, default)).Total == "9000", "provider returns raw observations");
        handler.Text = JsonSerializer.Serialize(rowPairs);
        var observedPairs = await extractor.ExtractAsync(jpeg, default);
        Check(observedPairs.Lines.Select(line => (line.Description, line.Amount, line.Kind))
            .SequenceEqual(rowPairs.Lines.Select(line => (line.Description, line.Amount, line.Kind))),
            "provider adapter preserves ordered description/price pairs and deposits");
        handler.Text = null;
        var categoryId = Guid.NewGuid();
        await extractor.ExtractAsync(jpeg, [new ReceiptCategoryOption(categoryId, "Groceries > Dairy")], default);
        Check(handler.Request!.Contains(categoryId.ToString()) && handler.Request.Contains("Dairy"), "provider receives authorized category catalogue");
        foreach (var suggestion in new[] { "null", "\"\"", "\"food\"", "42", "{}", "[]", JsonSerializer.Serialize(categoryId) })
        {
            handler.Text = $$"""
                {"merchant":"Shop","date":"2026-10-30","currency":"EUR","total":"9.00",
                 "lines":[{"description":"Milk","amount":"9.00","kind":"Item","suggestedCategoryId":{{suggestion}}}]}
                """;
            var parsed = await extractor.ExtractAsync(jpeg, default);
            Check(parsed.Total == "9.00" && parsed.Lines[0].Description == "Milk"
                && parsed.Lines[0].Amount == "9.00", "invalid optional category preserves receipt evidence");
            Check(parsed.Lines[0].SuggestedCategoryId == (suggestion == JsonSerializer.Serialize(categoryId) ? categoryId : null),
                "only valid category GUIDs survive provider parsing");
        }
        handler.Text = JsonSerializer.Serialize(input with { Date = "10/11/26", Warnings = ["provider_warning"] });
        var raw = await extractor.ExtractAsync(jpeg, default);
        Check(raw.Date == "10/11/26", "adapter preserves ambiguous date until application validation");
        var normalized = ReceiptDraftValidation.Validate(raw);
        Check(normalized.Date is null && normalized.Warnings.Contains("date_uncertain")
            && !normalized.Warnings.Contains("provider_warning"), "application retains uncertainty without trusting provider warnings");
        handler.Text = null;
        Check(handler.Request!.Contains("responseJsonSchema") && handler.Request.Contains("image/jpeg") && handler.Key == "test", "provider contract");
        using (var requestJson = JsonDocument.Parse(handler.Request!))
        {
            var linesSchema = requestJson.RootElement.GetProperty("generationConfig")
                .GetProperty("responseJsonSchema").GetProperty("properties").GetProperty("lines");
            Check(linesSchema.GetProperty("type").GetString() == "array"
                && !linesSchema.TryGetProperty("maxItems", out _), "provider schema omits rejected array bound");
            Check(linesSchema.GetProperty("items").GetProperty("required").GetArrayLength() == 5,
                "provider line structure remains required");
        }
        handler.Text = JsonSerializer.Serialize(input with {
            Lines = Enumerable.Repeat(new ReceiptLine("X", "1", "Item"), 301).ToArray()
        });
        var oversized = await extractor.ExtractAsync(jpeg, default);
        await Reject<ReceiptExtractionException>(() => Task.FromResult(ReceiptDraftValidation.Validate(oversized)));
        handler.Text = null;
        handler.Status = HttpStatusCode.TooManyRequests;
        try { await extractor.ExtractAsync(jpeg, default); throw new Exception("429 accepted"); }
        catch (ReceiptExtractionException e) { Check(e.Transient, "429 retryable"); }
        handler.Status = HttpStatusCode.OK; handler.Finish = "MAX_TOKENS";
        Check(await RejectDiagnostic(() => extractor.ExtractAsync(jpeg, default)) == "provider_finish_reason_not_stop",
            "provider finish reason has a safe diagnostic");
        handler.Finish = "STOP"; handler.Text = "```json {} ```";
        Check(await RejectDiagnostic(() => extractor.ExtractAsync(jpeg, default)) == "draft_json_invalid",
            "malformed model JSON has a safe diagnostic");
        var now = DateTimeOffset.UtcNow;
        var scan = ReceiptScan.Create(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), new string('a', 64), jpeg.Length, now);
        Check(scan.Status == ReceiptScanStatus.Uploading && scan.ExpiresAt == now.AddDays(7) && scan.Attempts == 0, "initial lifecycle");
    }
    private static void Check(bool ok, string label) { if (!ok) throw new Exception(label); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    { try { await action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}"); }
    private static async Task<string?> RejectDiagnostic(Func<Task> action)
    {
        try { await action(); }
        catch (ReceiptExtractionException ex) { return ex.DiagnosticReason; }
        throw new Exception("Expected ReceiptExtractionException");
    }
    private sealed class StubHttp(ReceiptDraft draft) : HttpMessageHandler
    {
        public HttpStatusCode Status = HttpStatusCode.OK;
        public string Finish = "STOP";
        public string? Text, Request, Key;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Request = await request.Content!.ReadAsStringAsync(ct);
            Key = request.Headers.GetValues("x-goog-api-key").Single();
            return new(Status) { Content = new StringContent(JsonSerializer.Serialize(new { candidates = new[] {
                new { finishReason = Finish, content = new { parts = new[] { new { text = Text ?? JsonSerializer.Serialize(draft) } } } }
            } })) };
        }
    }
}

