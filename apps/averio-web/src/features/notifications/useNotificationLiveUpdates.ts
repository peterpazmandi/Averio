import { HttpTransportType, HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { API_BASE_URL } from '../../shared/api/apiConfiguration';

export function useNotificationLiveUpdates(userId: string) {
    const queryClient = useQueryClient();
    useEffect(() => {
        if (!userId) return;
        const connection = new HubConnectionBuilder()
            .withUrl(`${API_BASE_URL}/hubs/notifications`, {
                withCredentials: true, transport: HttpTransportType.WebSockets,
            })
            .withAutomaticReconnect([0, 2_000, 10_000, 30_000])
            .configureLogging(LogLevel.Warning)
            .build();
        let disposed = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const refresh = () => {
            void queryClient.invalidateQueries({
                predicate: query => query.queryKey[0] === 'notifications' && query.queryKey[1] === userId
                    && query.queryKey[2] !== 'preferences',
            });
        };
        const start = () => {
            if (disposed) return;
            void connection.start().catch((error: unknown) => {
                const status = (error as { statusCode?: number })?.statusCode;
                if (!disposed && status !== 401 && status !== 403) retry = setTimeout(start, 30_000);
            });
        };
        const refreshReceipts = () => {
            void queryClient.invalidateQueries({
                predicate: query => query.queryKey[0] === 'receipts' && query.queryKey[1] === userId
                    && (query.queryKey[3] === 'presence' || query.queryKey[3] === 'watch'),
            });
        };
        const refreshReceiptInbox = () => {
            void queryClient.invalidateQueries({
                predicate: query => query.queryKey[0] === 'receipts' && query.queryKey[1] === userId,
            });
        };
        connection.on('NotificationChanged', refresh);
        connection.on('ReceiptReviewChanged', refreshReceipts);
        connection.on('ReceiptInboxChanged', refreshReceiptInbox);
        connection.onreconnected(() => { refresh(); refreshReceiptInbox(); }); // A reconnect may have missed an event.
        connection.onclose(() => {
            if (!disposed) retry = setTimeout(start, 30_000);
        });
        start();
        return () => {
            disposed = true;
            if (retry) clearTimeout(retry);
            void connection.stop();
        };
    }, [userId, queryClient]);
}
