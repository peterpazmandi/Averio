using Averio.Application.Receipts;
using Averio.Domain.Receipts;
using Averio.Infrastructure.Receipts;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

internal static class LocalReceiptStorageChecks
{
    public static async Task RunAsync()
    {
        var root = Path.Combine(Path.GetTempPath(), "averio-receipts-" + Guid.NewGuid().ToString("N"));
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["Receipts:Storage:Provider"] = "Local", ["Receipts:Storage:LocalDirectory"] = root
        }).Build();
        var rejected = false;
        try { new ServiceCollection().AddReceiptServices(config); }
        catch (InvalidOperationException ex) when (ex.Message.Contains("only in Development", StringComparison.Ordinal)) { rejected = true; }
        Check(rejected, "Local storage must be rejected outside Development.");
        var services = new ServiceCollection();
        services.AddReceiptServices(config, allowLocalStorage: true);
        using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        Check(scope.ServiceProvider.GetRequiredService<IReceiptDocumentStore>() is LocalReceiptDocumentStore, "Local provider selected");
        var store = new LocalReceiptDocumentStore(Options.Create(new ReceiptStorageOptions { Provider = "Local", LocalDirectory = root }));
        var scan = ReceiptScan.Create(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), new string('a', 64), 4, DateTimeOffset.UtcNow);
        try
        {
            var initializer = new LocalReceiptStorageInitializer(Options.Create(new ReceiptStorageOptions { LocalDirectory = root }));
            await initializer.StartAsync(default);
            byte[] image = [1, 2, 3, 4];
            await store.PutAsync(scan.ObjectKey, image, default);
            Check((await store.GetAsync(scan.ObjectKey, default)).SequenceEqual(image), "Document round trip");
            var storedPath = Path.Combine(root, scan.ObjectKey.Replace('/', Path.DirectorySeparatorChar));
            if (!OperatingSystem.IsWindows())
            {
                Check(Directory.GetUnixFileMode(root) == (UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute), "Private root permissions");
                Check(File.GetUnixFileMode(storedPath) == (UnixFileMode.UserRead | UnixFileMode.UserWrite), "Private image permissions");
            }
            var abandoned = storedPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
            await File.WriteAllBytesAsync(abandoned, image);
            File.SetLastWriteTimeUtc(abandoned, DateTime.UtcNow.AddMinutes(-10));
            await initializer.StartAsync(default);
            Check(!File.Exists(abandoned), "Startup removes abandoned image writes");
            await store.PutAsync(scan.ObjectKey, [9], default);
            Check((await store.GetAsync(scan.ObjectKey, default)).SequenceEqual(new byte[] { 9 }), "Atomic replacement");
            await Reject<ArgumentException>(() => store.PutAsync("../outside.jpg", image, default));
            await Reject<ReceiptExtractionException>(() => store.PutAsync(scan.ObjectKey, [], default));
            using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
            await Reject<OperationCanceledException>(() => store.PutAsync(scan.ObjectKey, image, cancelled.Token));
            Check((await store.GetAsync(scan.ObjectKey, default)).SequenceEqual(new byte[] { 9 }), "Cancelled write preserves existing document");
            await store.DeleteAsync(scan.ObjectKey, default);
            await store.DeleteAsync(scan.ObjectKey, default);
            await Reject<FileNotFoundException>(() => store.GetAsync(scan.ObjectKey, default));
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }

    private static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    {
        try { await action(); } catch (T) { return; }
        throw new Exception("Expected " + typeof(T).Name);
    }
}
