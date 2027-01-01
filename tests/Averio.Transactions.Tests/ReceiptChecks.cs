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
    private static async Task CheckLongTesco(byte[] jpeg)
    {
        // Visible rows are taken from the report. Hidden products and reductions
        // are synthetic. Counts in the API log exclude the PET deposit.
        var products = Enumerable.Range(1, 64).Select(i => new ReceiptLine($"Product {i}", "800", "Item")).ToArray();
        products[0] = new("Produce", "750", "Item", Quantity: "0.75", UnitPrice: "1000");
        products[24] = new("Cola", "3116", "Item", Quantity: "4", UnitPrice: "779");
        products[25] = new("PET", "600", "Deposit", Quantity: "12", UnitPrice: "50");
        products[26] = new("Fanta", "1558", "Item", Quantity: "2", UnitPrice: "779");
        products[27] = new("MARK.SARK.GY.L.2 LVV", "499", "Item");
        products[28] = new("PÖLÖSKEI XXL ALMA", "3198", "Item", Quantity: "2", UnitPrice: "1599");
        products[29] = new("Syrup", "1599", "Item");
        for (var i = 1; i <= 22; i++) products[i] = products[i] with { Quantity = "2", UnitPrice = "400" };
        products[59] = new("Cheese", "4770", "Item", Quantity: "1.562", UnitPrice: "3054");
        products[60] = new("Service fee", "399", "Item");
        products[61] = new("Minimum basket fee", "750", "Item");
        products[63] = products[63] with { Amount = (65000 - products.Take(63).Sum(l => int.Parse(l.Amount!))).ToString() };
        var reductions = Enumerable.Range(1, 16).Select(i => new ReceiptLine($"CC {i}", i == 16 ? "-750" : i == 15 ? "-215" : "-280", "Discount")).ToArray();
        var rows = new List<TescoRow>();
        foreach (var line in products)
        {
            if (line.Quantity != null) rows.Add(new("Multiplier", "DB", line.UnitPrice, line.Quantity));
            rows.Add(new(line.Kind, line.Description, line.Amount, null));
        }
        rows[0] = new("Multiplier", "KG", "1 000 Ft/kg", "0,750 kg *");
        rows.Add(new("Subtotal", "Subtotal", "65000", null));
        rows.AddRange(reductions.Select(l => new TescoRow(l.Kind, l.Description, l.Amount, null)));
        var transcript = new TescoReceiptTranscript("2026.12.29", "60115", rows.ToArray());
        var firstRows = products.Where((_, i) => i != 45 && i != 46).ToArray();
        firstRows[27] = firstRows[27] with { Amount = "3198", Quantity = "2", UnitPrice = "1599" };
        firstRows[28] = firstRows[28] with { Amount = "1599", Quantity = null, UnitPrice = null };
        firstRows[61] = firstRows[61] with { Amount = (68386 - firstRows.Take(61).Sum(l => int.Parse(l.Amount!))).ToString() };
        var draft = new ReceiptDraft("TESCO", "2026-12-29", "HUF", "60115",
            [..firstRows, new("Subtotal", "65000", "Subtotal"), ..reductions], []);
        var handler = new StubHttp(draft) { Second = JsonSerializer.Serialize(transcript) };
        var result = await new GeminiReceiptExtractor(new HttpClient(handler),
            Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "primary" })).ExtractAsync(jpeg, default);
        Check(handler.Calls == 2 && result.Lines.Count(l => l.Kind == "Item") == 63
            && result.Lines[25] is { Kind: "Deposit", Amount: "600.00", Quantity: "12" }
            && result.Lines[59].Amount == "4770.00" && result.Lines[60].Amount == "399.00"
            && result.Lines[61].Amount == "750.00" && result.Lines.Last().Amount == "-750.00"
            && result.Lines[27] is { Amount: "499.00", Quantity: null }
            && result.Lines[28] is { Amount: "3198.00", Quantity: "2", UnitPrice: "1599.00" }
            && !ReceiptReconciliation.Suspicious(ReceiptDraftValidation.Validate(result)), "long Tesco drink and syrup prices");
        var first = ReceiptDraftValidation.Validate(draft);
        var physical = transcript.Rows!;
        physical[0] = new("Multiplier", "Quantity", "1000", "?");
        Check(transcript.Recover(first)?.Lines[0].Quantity == "0.75", "reuse independently verified quantity");
        physical[0] = physical[0] with { Amount = "1100" };
        Check(transcript.Recover(first) == null, "never replace conflicting unit price");
        physical[0] = new("Multiplier", "DB", "1000", "0.75");
        Check(transcript.Recover(first) != null, "deposit multipliers are separate from product multipliers");
    }

    private sealed class ScriptedProvider(Func<HttpRequestMessage, int, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public int Calls { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            return Task.FromResult(respond(request, ++Calls));
        }
    }

    private static async Task CheckRouting()
    {
        var config = new ReceiptRouting {
            Gemini = new() { Model = "first", ApiKey = "google-key" },
            OpenAI = new() { Model = "second", ApiKey = "open-key", VerificationModel = "verify" },
            Extraction = new() { TranscriptionFirst = false, FallbackProvider = "OpenAI" }
        };
        Check(config.Valid() && !new ReceiptRouting().Valid(), "explicit credentials for selected providers");
        config.Extraction.FallbackProvider = "unknown";
        Check(!config.Valid(), "reject unknown destination");
        config.Extraction.FallbackProvider = "OpenAI";
        var sample = new ReceiptDraft("shop", "2026-12-20", "HUF", "4770",
            [new("Cheese", "4770", "Item", Quantity: "1.562", UnitPrice: "3054")], []);
        var draftJson = JsonSerializer.Serialize(sample);
        Check(ReceiptMetrics.PriceChanges(draftJson, """{"items":[{"receiptLineIndex":0,"amount":"4670","discountAmount":"-100"}]}""") == 0
            && ReceiptMetrics.PriceChanges(draftJson, """{"items":[{"receiptLineIndex":0,"amount":"500"}]}""") == 1
            && ReceiptMetrics.PriceChanges(draftJson, "{}") == null, "saved gross corrections only");
        var wrong = sample with { Lines = [sample.Lines[0] with { Amount = "499" }] };
        Check(ReceiptDraftValidation.Validate(wrong).Lines[0].SuggestedAmount == "4770.00", "whole HUF weight");
        Check(ReceiptReconciliation.Extension(1.562m, 3054, "EUR", 4770) == 4770.348m
            && ReceiptReconciliation.Extension(2, 1.25m, "HUF", 2) == 2.50m, "preserve non-weight precision");
        var now = DateTimeOffset.UtcNow;
        Check((ReceiptTimeouts.RetryAt(now, 1) - now).TotalSeconds is >= 5 and <= 8
            && (ReceiptTimeouts.RetryAt(now, 2) - now).TotalSeconds is >= 10 and <= 13, "bounded exponential retry");
        static HttpResponseMessage Response(ReceiptDraft draft, string status = "completed") =>
            new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new {
                status, usage = new { input_tokens = 20, output_tokens = 10 },
                output = new[] { new { type = "message", role = "assistant",
                    content = new[] { new { type = "output_text", text = JsonSerializer.Serialize(draft) } } } }
            })) };
        GeminiReceiptExtractor Create(ScriptedProvider handler) => new(new HttpClient(handler),
            Options.Create(config.Gemini), configuration: Options.Create(config));
        config.OpenAI.Model = "bad/path";
        Check(!config.Valid(), "reject unsafe model names");
        config.OpenAI.Model = "second";
        var transport = new ScriptedProvider((request, call) => {
            if (call == 1)
            {
                Check(request.RequestUri!.Host == "generativelanguage.googleapis.com"
                    && request.Headers.Authorization == null, "isolate primary credentials");
                return new(HttpStatusCode.ServiceUnavailable);
            }
            Check(request.RequestUri!.AbsoluteUri == "https://api.openai.com/v1/responses"
                && request.Headers.Authorization?.Parameter == "open-key"
                && !request.Headers.Contains("x-goog-api-key"), "isolate failover credentials");
            using var body = JsonDocument.Parse(request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            var json = body.RootElement;
            Check(!json.GetProperty("store").GetBoolean() && json.GetProperty("model").GetString() == "second"
                && json.GetProperty("text").GetProperty("format").GetProperty("strict").GetBoolean()
                && json.GetProperty("input")[0].GetProperty("content")[0].GetProperty("type").GetString() == "input_image",
                "structured vision request");
            return Response(wrong);
        });
        var result = ReceiptDraftValidation.Validate(await Create(transport).ExtractAsync([1], default));
        Check(transport.Calls == 2 && result.Warnings.Contains("verification_incomplete"), "failover has no third call");
        var rejected = new ScriptedProvider((_, _) => new(HttpStatusCode.Unauthorized));
        await Reject<ReceiptExtractionException>(() => Create(rejected).ExtractAsync([1], default));
        Check(rejected.Calls == 1, "no cross-provider retry on authorization error");
        config.Extraction.PrimaryProvider = "OpenAI";
        config.Extraction.FallbackProvider = null;
        var incomplete = new ScriptedProvider((_, _) => Response(sample, "incomplete"));
        await Reject<ReceiptExtractionException>(() => Create(incomplete).ExtractAsync([1], default));
        using var bitmap = new SKBitmap(300, 2400);
        bitmap.Erase(SKColors.White);
        using var encoded = bitmap.Encode(SKEncodedImageFormat.Jpeg, 90);
        Check(GeminiReceiptExtractor.DetailViews([1]).Count == 1, "invalid image has no detail views");
        var verified = new ScriptedProvider((_, call) => Response(call == 1 ? wrong : sample));
        var fixedPrice = await Create(verified).ExtractAsync(encoded.ToArray(), default);
        Check(verified.Calls == 2 && fixedPrice.Lines[0].Amount == "4770" && !fixedPrice.VerificationIncomplete,
            "OpenAI reread must agree with the arithmetic");
        var stopped = new ScriptedProvider((_, _) => new(HttpStatusCode.ServiceUnavailable));
        await Reject<ReceiptExtractionException>(() => Create(stopped).ExtractAsync([1], default));
        Check(stopped.Calls == 1, "disabled failover");
        Check(GeminiReceiptExtractor.DetailViews(encoded.ToArray()).Count == 5, "long receipt includes four details");
    }

    private static async Task CheckAccuracy()
    {
        static ReceiptLine Row(int value, int i) => new($"Row {i}", value.ToString(), value < 0 ? "Discount" : "Item");
        static ReceiptDraft Basket(int[] values, int subtotal, int[] reductions, int total) =>
            new("Shop", "2026-12-01", "HUF", total.ToString(),
                [..values.Select(Row), new("RÉSZÖSSZEG:", subtotal.ToString(), "Subtotal"),
                    ..reductions.Select(Row), new("Card", total.ToString(), "Payment")], []);
        var side = Basket([16990,1602,1602,1602,998,3299,1499,999,3690,718,1598,3196,2798,551,607,607,2216,459,459,414,19],
            45923, [-700,-200,-400,-1400,-1000,-60,-60,-32,-24,-544], 41503);
        side.Lines[2] = side.Lines[3] = side.Lines[1];
        var folded = Basket([519,519,1038,369,8997,1436,2787,6998,3499,2889,1258,638,153,749,150,2716,1838,360,2200],
            39113, [-460,-540,-2100,-120,-540], 35353);
        folded.Lines[2] = folded.Lines[2] with { Quantity = "2,000", UnitPrice = "519" };
        folded.Lines[4] = folded.Lines[4] with { Quantity = "3", UnitPrice = "2999" };
        folded.Lines[19] = folded.Lines[19] with { Kind = "Item" };
        var coupon = Basket([399,-100,50,929], 1278, [-123], 1155);
        coupon.Lines[2] = coupon.Lines[2] with { Kind = "Deposit" };
        foreach (var draft in new[] { side, folded, coupon })
            Check(!ReceiptReconciliation.Suspicious(ReceiptDraftValidation.Validate(draft)), "running subtotal and payable reconcile");
        var bad = folded with { Lines = [..folded.Lines] };
        bad.Lines[1] = bad.Lines[1] with { Amount = "1038" };
        bad.Lines[2] = bad.Lines[2] with { Amount = "519" };
        var shifted = ReceiptDraftValidation.Validate(bad);
        Check(shifted.Lines[2].PriceCheck == "shiftedPrice" && shifted.Lines[2].SuggestedAmount == "1038.00"
            && shifted.Lines[2].Amount == "519.00" && !shifted.Warnings.Contains("items_total_mismatch"), "shift despite matching sum");
        var repeated = ReceiptDraftValidation.Validate(side with { Lines = [..side.Lines.Take(5), ..side.Lines] });
        Check(repeated.Lines[5].PriceCheck == "repeatedBlock" && repeated.Lines.Length == side.Lines.Length + 5, "flag without deleting");
        coupon.Lines[4] = coupon.Lines[4] with { Amount = "1378" };
        Check(ReceiptDraftValidation.Validate(coupon).Warnings.Contains("subtotal_mismatch"), "running subtotal includes earlier reductions");
        using var bitmap = new SKBitmap(400, 1400);
        bitmap.Erase(SKColors.White);
        using var bytes = bitmap.Encode(SKEncodedImageFormat.Jpeg, 90);
        // Reproduce the visible prefix and basket sum. The hidden rows are
        // synthetic, not a claim about the unseen provider response.
        var complete = folded with { Merchant = "TESCO", Date = "2026-12-22", Lines = [..folded.Lines] };
        complete.Lines[0] = complete.Lines[0] with { Description = "Pastry A" };
        complete.Lines[1] = complete.Lines[1] with { Description = "Pastry B" };
        complete.Lines[2] = complete.Lines[2] with { Description = "Chips" };
        complete.Lines[3] = complete.Lines[3] with { Description = "Toast" };
        var incomplete = complete with { Lines = complete.Lines.Where((_, i) => i != 3).ToArray() };
        incomplete.Lines[1] = incomplete.Lines[1] with { Amount = "1038" };
        incomplete.Lines[2] = incomplete.Lines[2] with { Amount = "369", Quantity = null, UnitPrice = null };
        incomplete.Lines[3] = incomplete.Lines[3] with { Amount = "6147", Quantity = null, UnitPrice = null };
        var observed = ReceiptDraftValidation.Validate(incomplete);
        Check(observed.Lines.Where(l => l.Kind == "Item").Sum(l => decimal.Parse(l.Amount!, System.Globalization.CultureInfo.InvariantCulture))
            == 35744, "reported subtotal");
        // Physical rows read from the photographed slip. Keep provider category
        // suggestions out of this pass and test the parser on real multipliers.
        var quantities = new Dictionary<int, (int Count, int Unit)> {
            [2] = (2,519), [4] = (3,2999), [5] = (4,359), [6] = (3,929), [7] = (2,3499),
            [10] = (2,629), [14] = (2,75), [15] = (4,679), [16] = (2,919), [17] = (2,180)
        };
        var rows = new List<TescoRow>();
        for (var i = 0; i < 25; i++)
        {
            if (quantities.TryGetValue(i, out var q))
                rows.Add(new("Multiplier", "DB * Ft/DB", q.Unit.ToString(), q.Count + ",000"));
            var product = complete.Lines[i];
            rows.Add(new(i == 19 ? "Subtotal" : product.Kind, product.Description, product.Amount, null));
        }
        var transcript = new TescoReceiptTranscript("2026.12.22.", "35 353", rows.ToArray());
        // Recreate the 77,707 Ft screenshot by skipping the second equal
        // price and moving the subtotal into the last product's price slot.
        var drift = complete with { Lines = complete.Lines.Where((_, i) => i != 19).ToArray() };
        for (var i = 1; i < 19; i++)
            drift.Lines[i] = drift.Lines[i] with { Amount = complete.Lines[i+1].Amount };
        var firstPass = ReceiptDraftValidation.Validate(drift);
        Check(firstPass.Lines.Where(l => l.Kind == "Item").Sum(l => decimal.Parse(l.Amount!,
            System.Globalization.CultureInfo.InvariantCulture)) == 77707, "reproduce full shifted column");
        var unreadable = rows.ToArray();
        Check(unreadable[29].Kind == "Subtotal", "physical row 30");
        unreadable[29] = unreadable[29] with { Amount = null };
        var noSubtotal = transcript with { Rows = unreadable };
        var driftRetry = new StubHttp(drift) { Second = JsonSerializer.Serialize(noSubtotal) };
        var resolved = await new GeminiReceiptExtractor(new HttpClient(driftRetry),
            Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "primary" })).ExtractAsync(bytes.ToArray(), default);
        Check(driftRetry.Calls == 2 && resolved.Lines.Select(l => (l.Description, l.Amount, l.Kind))
            .SequenceEqual(ReceiptDraftValidation.Validate(complete).Lines.Select(l => (l.Description, l.Amount, l.Kind))),
            "recover shifted product column with unreadable subtotal");
        Check(!ReceiptReconciliation.Suspicious(ReceiptDraftValidation.Validate(resolved)), "recovered draft reconciles");
        // 18 products, 74,818 Ft. One transcription omits a middle row
        // and spells the second description differently. All visible end
        // prices, including the subtotal on the book, match the report.
        var shorter = drift with { Lines = drift.Lines.Where((_, i) => i != 8).ToArray() };
        shorter.Lines[1] = shorter.Lines[1] with { Description = "Pastry B 200g",
            SuggestedDescription = "Old name", SuggestedCategoryId = Guid.NewGuid() };
        shorter.Lines[14] = shorter.Lines[14] with { SuggestedDescription = "Pasta" };
        var snapshot = ReceiptDraftValidation.Validate(shorter);
        Check(snapshot.Lines.Where(l => l.Kind == "Item").Sum(l => decimal.Parse(l.Amount!,
            System.Globalization.CultureInfo.InvariantCulture)) == 74818
            && snapshot.Lines[17].Amount == "39113.00", "reproduce 18-row subtotal on last product");
        var shorterRetry = new StubHttp(shorter) { Second = JsonSerializer.Serialize(transcript) };
        var restored = await new GeminiReceiptExtractor(new HttpClient(shorterRetry),
            Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "primary" })).ExtractAsync(bytes.ToArray(), default);
        Check(shorterRetry.Calls == 2 && restored.Lines.Select(l => (l.Description, l.Amount, l.Kind))
            .SequenceEqual(ReceiptDraftValidation.Validate(complete).Lines.Select(l => (l.Description, l.Amount, l.Kind))),
            "accept verified prices despite second product label variation");
        Check(restored.Lines[1].SuggestedCategoryId == null && restored.Lines[1].SuggestedDescription == null
            && restored.Lines[15].SuggestedDescription == "Pasta", "only copy suggestions on exact matches after gaps");
        var inconsistent = snapshot with { Lines = [..snapshot.Lines] };
        inconsistent.Lines[17] = inconsistent.Lines[17] with { Amount = "39114.00" };
        Check(transcript.Recover(inconsistent) == null, "label mismatch with conflicting final price");
        inconsistent.Lines[17] = snapshot.Lines[17];
        inconsistent.Lines[7] = inconsistent.Lines[7] with { Amount = "0.01" };
        Check(transcript.Recover(inconsistent) == null, "label mismatch without ordered price evidence");
        var unrelated = snapshot with { Lines = snapshot.Lines.Select(l => l.Kind == "Item"
            ? l with { Description = "Unrelated" } : l).ToArray() };
        Check(transcript.Recover(unrelated) == null, "prices alone cannot establish product identity");
        var unverified = firstPass with { Lines = [..firstPass.Lines] };
        unverified.Lines[18] = unverified.Lines[18] with { Amount = "39112.00" };
        Check(noSubtotal.Recover(unverified) == null, "never invent a missing subtotal");
        unverified.Lines[18] = firstPass.Lines[18];
        unverified.Lines[8] = unverified.Lines[8] with { Amount = "1.00" };
        Check(noSubtotal.Recover(unverified) == null, "reject broken shift despite matching last amount");
        unreadable[29] = unreadable[29] with { Amount = "39114" };
        Check(noSubtotal.Recover(firstPass) == null, "never replace conflicting printed subtotal");
        unreadable[29] = unreadable[29] with { Amount = "?" };
        Check(noSubtotal.Recover(observed)?.Lines[19].Amount == "39113.00", "reuse independently read subtotal");
        var retry = new StubHttp(incomplete) { Second = JsonSerializer.Serialize(transcript) };
        var scanner = new GeminiReceiptExtractor(new HttpClient(retry),
            Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "primary" }));
        var recovered = await scanner.ExtractAsync(bytes.ToArray(), default);
        Check(retry.Calls == 2 && recovered.Lines.Select(l => l.Amount).SequenceEqual(ReceiptDraftValidation.Validate(complete).Lines.Select(l => l.Amount))
            && ReceiptDraftValidation.Validate(recovered).Lines.Count(l => l.Kind == "Item") == 19, "recover missing product and shifted prices");
        var verified = ReceiptDraftValidation.Validate(complete);
        var seventeen = incomplete with { Date = "2022-12-26", Lines = incomplete.Lines.Where((_, i) => i != 11).ToArray() };
        // The screenshot exposes only three prices. Simulate the unseen excess
        // without relying on any particular cause of the wrong total.
        seventeen.Lines[3] = seventeen.Lines[3] with { Amount = "44625" };
        var wrong = ReceiptDraftValidation.Validate(seventeen);
        Check(wrong.Lines.Count(l => l.Kind == "Item") == 17
            && wrong.Lines.Where(l => l.Kind == "Item").Sum(l => decimal.Parse(l.Amount!, System.Globalization.CultureInfo.InvariantCulture)) == 74069,
            "17-item screenshot sum");
        var secondRetry = new StubHttp(seventeen) { Second = JsonSerializer.Serialize(transcript) };
        var corrected = await new GeminiReceiptExtractor(new HttpClient(secondRetry),
            Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "primary" })).ExtractAsync(bytes.ToArray(), default);
        Check(secondRetry.Calls == 2 && secondRetry.Request!.Contains("Multiplier")
            && !secondRetry.Request.Contains("suggestedCategoryId") && corrected.Date == "2026-12-22"
            && corrected.Lines.Select(l => l.Amount).SequenceEqual(verified.Lines.Select(l => l.Amount))
            && corrected.Lines[2].Quantity == "2" && corrected.Lines[2].UnitPrice == "519.00"
            && corrected.Lines[1].Quantity == null, "physical rows restore all prices and receipt footer date");
        // The first pass has 19 products and five discounts. A multiplier
        // without a description must not invalidate an otherwise good reread.
        var nineteen = verified with { Lines = [..verified.Lines] };
        nineteen.Lines[1] = nineteen.Lines[1] with { Amount = "1038.00" };
        nineteen.Lines[2] = nineteen.Lines[2] with { Amount = "369.00" };
        nineteen = ReceiptDraftValidation.Validate(nineteen);
        var numericRows = rows.Select(r => r.Kind == "Multiplier" ? r with { Description = "" } : r).ToArray();
        var numeric = transcript with { Rows = numericRows };
        Check(numeric.Recover(nineteen)?.Lines[1].Amount == "519.00", "numeric-only multiplier");
        var bacon = Array.FindIndex(numericRows, r => r.Description == "Row 4");
        Check(bacon + 1 == 7, "second multiplier is physical row six, its product is row seven");
        foreach (var price in new[] { "2 999", "2 999,00", "2 999,00 Ft /DB", "2\u00a0999.00 Ft/DB",
            "2\u202f999,00 Ft / DB", "2.999,00", "2,999.00", "2999.00" })
        {
            var printed = rows.ToArray();
            printed[bacon-1] = printed[bacon-1] with { Quantity = "3,000 DB", Amount = price };
            printed[bacon] = printed[bacon] with { Amount = "8 997" };
            var parsed = (transcript with { Rows = printed }).Recover(nineteen);
            Check(parsed?.Lines[4] is { Quantity: "3", UnitPrice: "2999.00", Amount: "8997.00" }
                && parsed.Lines.Select(l => l.Amount).SequenceEqual(verified.Lines.Select(l => l.Amount)),
                "grouped Hungarian unit price and piece count must survive transcript validation");
        }
        numericRows[bacon] = numericRows[bacon] with { Amount = null };
        Check(numeric.Recover(nineteen)?.Lines[4].Amount == "8997.00", "extension confirmed by first reading");
        string? reason = null;
        var position = 0;
        void Rejected(string code, int row) => (reason, position) = (code, row);
        var malformed = rows.ToArray();
        var invalid = transcript with { Rows = malformed };
        malformed[bacon-1] = rows[bacon-1] with { Quantity = "3 DB x 4" };
        Check(invalid.Recover(nineteen, Rejected) == null && reason == "invalid_quantity" && position == 6,
            "invalid quantity points to the multiplier");
        foreach (var price in new[] { "2 99", "2 999 EUR", "2999 Ft /KG", "2999 x 3", "1000000000000 Ft" })
        {
            malformed[bacon-1] = rows[bacon-1] with { Amount = price };
            Check(invalid.Recover(nineteen, Rejected) == null && reason == "invalid_unit_price" && position == 6,
                "malformed unit price points to the multiplier");
        }
        numericRows[bacon-1] = numericRows[bacon-1] with { Quantity = "2" };
        Check(numeric.Recover(nineteen, Rejected) == null && reason == "quantity_price_mismatch"
            && position == bacon + 1, "reject unsupported amount with physical row diagnostic");
        Check((transcript with { Total = "1" }).Recover(nineteen, Rejected) == null
            && reason == "payable_changed" && position == 0, "identify changed payable");
        var moved = rows.ToArray();
        moved[1] = moved[1] with { Amount = "1038" };
        Check((transcript with { Rows = moved }).Recover(nineteen, Rejected) == null
            && reason == "subtotal_math", "report subtotal failure without forcing a balance");
        Check((transcript with { FooterDate = "2025.10.11." }).Recover(wrong) == null, "unrelated footer date");
        Check((transcript with { Rows = rows.Where((_, i) => i != 3).ToArray() }).Recover(wrong) == null,
            "reject shifted multiplier");
        Check((transcript with { Total = "74069" }).Recover(wrong) == null, "reject changed payable");
        Check((transcript with { Rows = [..rows, rows[^1]] }).Recover(wrong) == null, "reject duplicated discount");
        Check(ReceiptReconciliation.RecoversProductRows(observed with {
            Lines = observed.Lines.Where(l => l.Kind != "Subtotal").ToArray() }, verified),
            "allow newly read subtotal");
        foreach (var index in new[] { 0, 19, 20, 25 })
        {
            var conflict = complete with { Lines = [..complete.Lines] };
            conflict.Lines[index] = index == 19 ? conflict.Lines[index] with { Amount = "39000" }
                : conflict.Lines[index] with { Description = "Unrelated" };
            Check(!ReceiptReconciliation.RecoversProductRows(observed, ReceiptDraftValidation.Validate(conflict)),
                "reject unrelated product, wrong subtotal or changed discount/payment");
        }
        await CheckLongTesco(bytes.ToArray());
        var missing = folded with { Lines = [..folded.Lines] };
        missing.Lines[2] = missing.Lines[2] with { Amount = null };
        foreach (var second in new[] { JsonSerializer.Serialize(folded), "invalid", JsonSerializer.Serialize(side) })
        {
            var handler = new StubHttp(missing) { Second = second };
            var provider = new GeminiReceiptExtractor(new HttpClient(handler),
                Options.Create(new GeminiReceiptOptions { ApiKey = "test", Model = "first", FallbackModel = "stronger" }));
            var result = await provider.ExtractAsync(bytes.ToArray(), default);
            Check(handler.Calls == 2 && handler.Model!.Contains("stronger") && handler.Request!.Split("inlineData").Length == 4,
                "one recovery with two overlapping details");
            Check(result.Lines[2].Amount == (second == JsonSerializer.Serialize(folded) ? "1038" : null),
                "only accept consistent evidence and preserve a usable first reading on failure");
        }
    }

    public static async Task RunAsync()
    {
        await ReceiptWorkerChecks.RunAsync();
        ReceiptAmountChecks.Run();
        await CheckAccuracy();
        await CheckRouting();
        await PhysicalReceiptChecks.RunAsync();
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
        using var webp = bitmap.Encode(SKEncodedImageFormat.Webp, 95);
        using var normalizedWebp = SKCodec.Create(new MemoryStream(await normalizer.NormalizeAsync(new MemoryStream(webp.ToArray()), default)));
        Check(normalizedWebp.EncodedFormat == SKEncodedImageFormat.Jpeg && normalizedWebp.Info.Width == 64, "WebP normalized without resizing");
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
            Check(linesSchema.GetProperty("items").GetProperty("required").GetArrayLength() == 7,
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
        public string? Text, Request, Key, Second, Model;
        public int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Calls++;
            Model = request.RequestUri?.AbsolutePath;
            if (Calls == 2 && Second != null) Text = Second;
            Request = await request.Content!.ReadAsStringAsync(ct);
            Key = request.Headers.GetValues("x-goog-api-key").Single();
            return new(Status) { Content = new StringContent(JsonSerializer.Serialize(new { candidates = new[] {
                new { finishReason = Finish, content = new { parts = new[] { new { text = Text ?? JsonSerializer.Serialize(draft) } } } }
            } })) };
        }
    }
}

