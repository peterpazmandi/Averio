import { NotificationsApi } from '../../shared/api/generated';
import { generatedApiConfiguration } from '../../shared/api/generatedApiConfiguration';
export type { NotificationItem, NotificationPreferences } from '../../shared/api/generated';
import type { NotificationPreferences } from '../../shared/api/generated';

const api = new NotificationsApi(generatedApiConfiguration);

export const notificationKeys = {
    household: (userId: string, householdId: string) => ['notifications', userId, householdId] as const,
    list: (userId: string, householdId: string) => [...notificationKeys.household(userId, householdId), 'list'] as const,
    count: (userId: string, householdId: string) => [...notificationKeys.household(userId, householdId), 'count'] as const,
    preferences: (userId: string) => ['notifications', userId, 'preferences'] as const,
};

export const notificationsApi = {
    list: (householdId: string) => api.apiV1NotificationsGet({ householdId }),
    count: (householdId: string) => api.apiV1NotificationsUnreadCountGet({ householdId }),
    read: (id: string) => api.apiV1NotificationsIdReadPut({ id }),
    readAll: (householdId: string) => api.apiV1NotificationsReadAllPut({ householdId }),
    dismiss: (id: string) => api.apiV1NotificationsIdDismissPut({ id }),
    preferences: (signal?: AbortSignal) => api.apiV1NotificationsPreferencesGet({ signal }),
    savePreferences: (value: NotificationPreferences) => api.apiV1NotificationsPreferencesPut({ notificationPreferences: value }),
};
