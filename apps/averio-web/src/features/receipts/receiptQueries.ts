import { ReceiptsApi } from '../../shared/api/generated';
import { generatedApiConfiguration } from '../../shared/api/generatedApiConfiguration';
import { receiptLog, receiptRequest } from './receiptDiagnostics';
import { queryOptions } from '@tanstack/react-query';
import { apiFetch } from '../../shared/api/apiFetch';
import { ApiError } from '../../shared/api/ApiError';

export const receiptsApi = new ReceiptsApi(generatedApiConfiguration);
export const receiptKeys = {
    all: (userId: string, householdId: string) => ['receipts', userId, householdId] as const,
    presence: (userId: string, householdId: string, scanId: string, token: string) =>
        ['receipts', userId, householdId, 'presence', scanId, token] as const,
    watch: (userId: string, householdId: string, scanId: string, token: string) =>
        ['receipts', userId, householdId, 'watch', scanId, token] as const,
};
export const receiptQueries = {
    reviewCount: (userId: string, householdId: string) => queryOptions({
        queryKey: [...receiptKeys.all(userId, householdId), 'review-count'],
        queryFn: async ({ signal }) => {
            try {
                return await apiFetch<number>(`/api/v1/households/${encodeURIComponent(householdId)}/receipt-scans/review-count`, { signal });
            } catch (error) {
                // During a rolling deployment the web app may reach an API without
                // the dedicated count endpoint. The existing inbox still works.
                if (!(error instanceof ApiError) || error.status !== 404) throw error;
                let count = 0;
                for (let skip = 0; skip <= 10000; skip += 50) {
                    const scans = await receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansGet({ householdId, skip }, { signal });
                    count += scans.filter(scan => scan.status === 'Ready').length;
                    if (scans.length < 50) return count;
                }
                return count;
            }
        },
    }),
    capabilities: (userId: string, householdId: string) => queryOptions({
        queryKey: [...receiptKeys.all(userId, householdId), 'capabilities'],
        queryFn: async ({ signal }) => {
            const result = await receiptRequest('capabilities', {}, () => receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansCapabilitiesGet({ householdId }, { signal }), true);
            receiptLog('capabilities.state', { enabled: result.enabled }, 'debug');
            return result;
        },
    }),
};
