import { NotificationsApi } from '../../shared/api/generated';
import { generatedApiConfiguration } from '../../shared/api/generatedApiConfiguration';

const api = new NotificationsApi(generatedApiConfiguration);

export const webPushApi = {
    publicKey: () => api.apiV1NotificationsWebPushPublicKeyGet(),
    saveSubscription: (subscription: PushSubscriptionJSON) => {
        if (!subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys.auth) {
            throw new Error('The browser returned an incomplete Web Push subscription.');
        }
        return api.apiV1NotificationsWebPushSubscriptionsPut({
            webPushSubscriptionRequest: {
                endpoint: subscription.endpoint,
                p256dh: subscription.keys.p256dh,
                auth: subscription.keys.auth,
            },
        });
    },
    removeSubscription: (endpoint: string) => api.apiV1NotificationsWebPushSubscriptionsDelete({
        removeWebPushSubscriptionRequest: { endpoint },
    }),
};

export function applicationServerKey(value: string): ArrayBuffer {
    const padding = '='.repeat((4 - value.length % 4) % 4);
    const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from(raw, character => character.charCodeAt(0)).buffer as ArrayBuffer;
}

