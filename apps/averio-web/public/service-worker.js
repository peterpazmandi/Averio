const genericCopy = {
    en: { title: 'Averio', body: 'Open Averio to review something.' },
    de: { title: 'Averio', body: '�ffne Averio, um etwas zu pr�fen.' },
    hu: { title: 'Averio', body: 'Nyisd meg az Averi�t egy teend� �ttekint�s�hez.' },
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

self.addEventListener('push', event => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { /* Still show generic copy. */ }
    const language = typeof data.culture === 'string' ? data.culture.split('-')[0] : 'en';
    const copy = genericCopy[language] ?? genericCopy.en;
    const id = typeof data.notificationId === 'string' && /^[0-9a-f-]{36}$/i.test(data.notificationId)
        ? data.notificationId : '';
    const target = id ? `/app/notifications?notificationId=${encodeURIComponent(id)}` : '/app/notifications';
    event.waitUntil(self.registration.showNotification(copy.title, {
        body: copy.body,
        icon: '/favicon.svg',
        badge: '/favicon.svg',
        tag: id ? `averio-${id}` : 'averio-notification',
        data: { target },
    }));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    const target = typeof event.notification.data?.target === 'string'
        && event.notification.data.target.startsWith('/app/notifications')
        ? event.notification.data.target : '/app/notifications';
    event.waitUntil(self.clients.openWindow(new URL(target, self.location.origin).href));
});

