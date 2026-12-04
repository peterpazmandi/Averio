const genericCopy = {
    en: { title: 'Averio', body: 'Open Averio to review something.' },
    de: { title: 'Averio', body: 'Öffne Averio, um etwas zu prüfen.' },
    hu: { title: 'Averio', body: 'Nyisd meg az Averiót egy teendő áttekintéséhez.' },
};
const apiBase = new URL(self.location.href).searchParams.get('api');

async function renewSubscription(oldSubscription) {
    if (!apiBase || !/^https?:\/\//.test(apiBase)) return;
    const keyResponse = await fetch(`${apiBase}/api/v1/notifications/web-push/public-key`, { credentials: 'include' });
    if (!keyResponse.ok) return;
    const keyResult = await keyResponse.json();
    const key = keyResult.publicKey;
    const padding = '='.repeat((4 - key.length % 4) % 4);
    const raw = atob((key + padding).replace(/-/g, '+').replace(/_/g, '/'));
    const applicationServerKey = Uint8Array.from(raw, c => c.charCodeAt(0));
    const subscription = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    const csrfResponse = await fetch(`${apiBase}/api/v1/security/csrf`, { credentials: 'include' });
    if (!csrfResponse.ok) return;
    const csrf = await csrfResponse.json();
    if (oldSubscription?.endpoint) {
        await fetch(`${apiBase}/api/v1/notifications/web-push/subscriptions`, {
            method: 'DELETE', credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf.token },
            body: JSON.stringify({ endpoint: oldSubscription.endpoint }),
        });
    }
    const serialized = subscription.toJSON();
    await fetch(`${apiBase}/api/v1/notifications/web-push/subscriptions`, {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf.token },
        body: JSON.stringify({ endpoint: serialized.endpoint, p256dh: serialized.keys?.p256dh, auth: serialized.keys?.auth }),
    });
}

self.addEventListener('pushsubscriptionchange', event => { event.waitUntil(renewSubscription(event.oldSubscription)); });

const activityCopy = {
    en: { someone: 'Someone', HouseholdTransactionCreated: 'added a household transaction', HouseholdTransactionUpdated: 'updated a household transaction',
        HouseholdTransferCreated: 'created a transfer', HouseholdTransferUpdated: 'updated a transfer', review: 'Open Averio to review it.' },
    de: { someone: 'Jemand', HouseholdTransactionCreated: 'hat eine Haushaltstransaktion erstellt', HouseholdTransactionUpdated: 'hat eine Haushaltstransaktion geändert',
        HouseholdTransferCreated: 'hat eine Umbuchung erstellt', HouseholdTransferUpdated: 'hat eine Umbuchung geändert', review: 'Öffne Averio für die Details.' },
    hu: { someone: 'Valaki', HouseholdTransactionCreated: 'új háztartási tranzakciót rögzített', HouseholdTransactionUpdated: 'módosított egy háztartási tranzakciót',
        HouseholdTransferCreated: 'új átvezetést rögzített', HouseholdTransferUpdated: 'módosított egy átvezetést', review: 'Nézd meg az Averióban!' },
};

async function activityBody(id, language) {
    if (!apiBase || !id) return;
    try {
        const cache = await caches.open('averio-lock-screen-previews-v1');
        const key = '/.averio/lock-screen-previews';
        const userId = await (await cache.match(key))?.text();
        if (!userId) return;
        const response = await fetch(`${apiBase}/api/v1/notifications/${id}/preview`, {
            credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) return;
        const preview = await response.json();
        if (preview.recipientUserId !== userId || (await (await cache.match(key))?.text()) !== userId) return;
        const copy = activityCopy[language] ?? activityCopy.en;
        if (!['HouseholdTransactionCreated', 'HouseholdTransactionUpdated', 'HouseholdTransferCreated', 'HouseholdTransferUpdated'].includes(preview.type)) return;
        const name = typeof preview.actorName === 'string'
            ? preview.actorName.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 80) : '';
        return `${name || copy.someone} ${copy[preview.type]}. ${copy.review}`;
    } catch { /* Offline, signed out, or unavailable: show the private notification. */ }
}

self.addEventListener('push', event => { event.waitUntil(showPush(event)); });

async function showPush(event) {
    let data = {};
    try { data = event.data?.json() ?? {}; } catch { /* Still show generic copy. */ }
    const language = typeof data.culture === 'string' ? data.culture.split('-')[0] : 'en';
    const copy = genericCopy[language] ?? genericCopy.en;
    const id = typeof data.notificationId === 'string' && /^[0-9a-f-]{36}$/i.test(data.notificationId)
        ? data.notificationId : '';
    const target = id ? `/app/notifications?notificationId=${encodeURIComponent(id)}` : '/app/notifications';
    await self.registration.showNotification(copy.title, {
        body: await activityBody(id, language) ?? copy.body,
        icon: '/branding/averio-email-logo.png',
        badge: '/favicon.svg',
        tag: id ? `averio-${id}` : 'averio-notification',
        data: { target },
    });
}

self.addEventListener('notificationclick', event => {
    event.notification.close();
    const target = typeof event.notification.data?.target === 'string'
        && event.notification.data.target.startsWith('/app/notifications')
        ? event.notification.data.target : '/app/notifications';
    event.waitUntil(self.clients.openWindow(new URL(target, self.location.origin).href));
});
