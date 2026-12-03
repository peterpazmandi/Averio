import { apiFetch } from '../../shared/api/apiFetch';

export const webPushApi = {
    publicKey: () => apiFetch<{ publicKey: string }>('/api/v1/notifications/web-push/public-key'),
    saveSubscription: (subscription: PushSubscriptionJSON) => apiFetch<void>('/api/v1/notifications/web-push/subscriptions', {
        method: 'PUT',
        body: JSON.stringify({ endpoint: subscription.endpoint, p256dh: subscription.keys?.p256dh, auth: subscription.keys?.auth }),
    }),
    removeSubscription: (endpoint: string) => apiFetch<void>('/api/v1/notifications/web-push/subscriptions', {
        method: 'DELETE', body: JSON.stringify({ endpoint }),
    }),
};

export function applicationServerKey(value: string): ArrayBuffer {
    const padding = '='.repeat((4 - value.length % 4) % 4);
    const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from(raw, character => character.charCodeAt(0)).buffer as ArrayBuffer;
}

