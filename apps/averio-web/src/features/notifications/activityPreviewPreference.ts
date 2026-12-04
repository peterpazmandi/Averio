// Shared with public/service-worker.js. Store only the opted-in Averio account ID.
const cacheName = 'averio-lock-screen-previews-v1';
const preferenceKey = '/.averio/lock-screen-previews';

export async function hasActivityPreviews(userId: string): Promise<boolean> {
    const cache = await caches.open(cacheName);
    const preference = await cache.match(preferenceKey);
    return (await preference?.text()) === userId;
}

export async function setActivityPreviews(userId: string, enabled: boolean): Promise<void> {
    const cache = await caches.open(cacheName);
    if (enabled) await cache.put(preferenceKey, new Response(userId));
    else await cache.delete(preferenceKey);
}

export async function clearActivityPreviews(): Promise<void> {
    const cache = await caches.open(cacheName);
    await cache.delete(preferenceKey);
}
