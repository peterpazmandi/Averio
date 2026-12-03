using Microsoft.Extensions.Configuration;

namespace Averio.Infrastructure;

public static class WebPushConfiguration
{
    private static readonly string[] Keys =
    [
        "Notifications:WebPush:VapidSubject",
        "Notifications:WebPush:PublicKey",
        "Notifications:WebPush:PrivateKey",
    ];

    public static bool Validate(IConfiguration configuration, bool requirePrivateKey = false)
    {
        var values = Keys.Select(key => configuration[key]).ToArray();
        if (values.All(string.IsNullOrWhiteSpace)) return false;
        if (string.IsNullOrWhiteSpace(values[0]) || string.IsNullOrWhiteSpace(values[1])
            || requirePrivateKey && string.IsNullOrWhiteSpace(values[2]))
            throw new InvalidOperationException(requirePrivateKey
                ? "Configure Notifications:WebPush:VapidSubject, PublicKey and PrivateKey together, or leave all three unset."
                : "Configure Notifications:WebPush:VapidSubject and PublicKey together; keep the private key in the Worker only.");
        if (!(values[0]!.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)
            || Uri.TryCreate(values[0], UriKind.Absolute, out var subject) && subject.Scheme == Uri.UriSchemeHttps))
            throw new InvalidOperationException("Notifications:WebPush:VapidSubject must be a mailto: or HTTPS URL.");
        if (values[1]!.Length < 80 || values[2] is { Length: < 40 })
            throw new InvalidOperationException("Notifications:WebPush VAPID keys do not appear to be valid URL-safe base64 values.");
        return true;
    }
}

