using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Averio.Application.Receipts;

namespace Averio.Infrastructure.Receipts;

public sealed partial class GeminiReceiptExtractor
{
    private sealed record Route(string Provider, ReceiptModelSettings Settings, string Model, string Pass);

    private Route Select(string provider, string pass)
    {
        ReceiptModelSettings settings = provider == "OpenAI" ? routing.OpenAI : routing.Gemini;
        var model = pass == "verification"
            ? provider == "OpenAI" ? settings.VerificationModel : routing.Gemini.FallbackModel
            : null;
        return new(provider, settings, string.IsNullOrWhiteSpace(model) ? settings.Model : model, pass);
    }

    private static HttpRequestMessage CreateRequest(Route route, List<byte[]> images, string instruction, JsonElement schema, string? catalogue)
    {
        if (route.Provider == "OpenAI")
        {
            var request = new HttpRequestMessage(HttpMethod.Post, "https://api.openai.com/v1/responses");
            request.Headers.Authorization = new("Bearer", route.Settings.ApiKey);
            request.Content = JsonContent.Create(new {
                model = route.Model, store = false, max_output_tokens = 16000,
                instructions = instruction,
                input = new[] { new { role = "user", content = images.Select(image =>
                    new { type = "input_image", detail = "high", image_url = "data:image/jpeg;base64," + Convert.ToBase64String(image) }).Cast<object>()
                        .Concat(catalogue == null ? [] : new object[] { new { type = "input_text", text = catalogue } }) } },
                text = new { format = new { type = "json_schema", name = "receipt", strict = true, schema } }
            });
            return request;
        }
        var gemini = new HttpRequestMessage(HttpMethod.Post,
            $"https://generativelanguage.googleapis.com/v1beta/models/{Uri.EscapeDataString(route.Model)}:generateContent");
        gemini.Headers.Add("x-goog-api-key", route.Settings.ApiKey);
        gemini.Content = JsonContent.Create(new {
            systemInstruction = new { parts = new[] { new { text = instruction } } },
            contents = new[] { new { role = "user", parts = images.Select(bytes =>
                new { inlineData = new { mimeType = "image/jpeg", data = Convert.ToBase64String(bytes) } }).Cast<object>()
                    .Concat(catalogue == null ? [] : new object[] { new { text = catalogue } }) } },
            generationConfig = new { temperature = 0, maxOutputTokens = 16000,
                responseMimeType = "application/json", responseJsonSchema = schema }
        });
        return gemini;
    }

    private static string ReadOpenAI(JsonElement root)
    {
        try
        {
            if (root.GetProperty("status").GetString() != "completed") throw Invalid("provider_incomplete");
            var messages = root.GetProperty("output").EnumerateArray()
                .Where(x => x.GetProperty("type").GetString() == "message").ToArray();
            if (messages.Length != 1 || messages[0].GetProperty("role").GetString() != "assistant")
                throw Invalid("provider_message_invalid");
            var parts = messages[0].GetProperty("content");
            if (parts.GetArrayLength() != 1 || parts[0].GetProperty("type").GetString() != "output_text")
                throw Invalid("provider_content_unavailable");
            return parts[0].GetProperty("text").GetString() ?? throw Invalid("provider_candidate_text_empty");
        }
        catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException)
        { throw Invalid("provider_content_shape_invalid"); }
    }

    private static string ReadGemini(JsonDocument json)
    {
        JsonElement candidate;
        try
        {
            var candidates = json.RootElement.GetProperty("candidates");
            if (candidates.ValueKind != JsonValueKind.Array || candidates.GetArrayLength() == 0)
                throw Invalid("provider_candidates_missing");
            candidate = candidates[0];
        }
        catch (ReceiptExtractionException) { throw; }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
        { throw Invalid("provider_candidate_shape_invalid"); }

        string? finishReason;
        try { finishReason = candidate.GetProperty("finishReason").GetString(); }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
        { throw Invalid("provider_finish_reason_missing"); }
        if (finishReason != "STOP") throw Invalid("provider_finish_reason_not_stop");

        string text;
        try
        {
            text = string.Concat(candidate.GetProperty("content").GetProperty("parts").EnumerateArray()
                .Where(x => !x.TryGetProperty("thought", out var thought) || !thought.GetBoolean())
                .Select(x => x.TryGetProperty("text", out var t) ? t.GetString() : ""));
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
        { throw Invalid("provider_content_shape_invalid"); }
        if (string.IsNullOrWhiteSpace(text)) throw Invalid("provider_candidate_text_empty");

        return text;
    }

    private void RecordUsage(Route route, JsonElement root)
    {
        var openAI = route.Provider == "OpenAI";
        if (!root.TryGetProperty(openAI ? "usage" : "usageMetadata", out var usage)
            || usage.ValueKind != JsonValueKind.Object) return;
        long? ReadCount(string name) => usage.TryGetProperty(name, out var value)
            && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var n)
            && n is >= 0 and <= 100000000 ? n : null;
        var input = ReadCount(openAI ? "input_tokens" : "promptTokenCount");
        var output = ReadCount(openAI ? "output_tokens" : "candidatesTokenCount");
        var thoughts = openAI ? 0 : ReadCount("thoughtsTokenCount") ?? 0;
        var tags = new System.Diagnostics.TagList { { "provider", route.Provider }, { "model", route.Model }, { "pass", route.Pass } };
        decimal? cost = null;
        if (input.HasValue && output.HasValue && route.Settings.Rates.TryGetValue(route.Model, out var rate))
        {
            cost = (input.Value * rate.Input + (output.Value + thoughts) * rate.Output) / 1000000m;
            ReceiptMetrics.EstimatedCost.Add((double)cost.Value, tags);
        }
        foreach (var (kind, count) in new[] { ("input", input), ("output", output), ("thinking", thoughts) })
        {
            if (count is not > 0) continue;
            var tagged = tags;
            tagged.Add("kind", kind);
            ReceiptMetrics.Tokens.Add(count.Value, tagged);
        }
        log.LogInformation("Receipt usage: InputTokens={InputTokens}, OutputTokens={OutputTokens}, AdditionalThinking={Thinking}, EstimatedUsd={EstimatedUsd}",
            input, output, thoughts, cost);
    }
}
