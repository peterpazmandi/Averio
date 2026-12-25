import { apiFetch } from '../../shared/api/apiFetch';
import type { ReceiptScanResult } from '../../shared/api/generated';

// Editor state is a view model, never a trusted transaction or ledger input.
export interface SavedReceiptReview {
    schemaVersion?: 1;
    accountId: string;
    merchant: string;
    note: string;
    activityId: string;
    occurredOn: string;
    receiptCurrency: string;
    reviewedTotal: string;
    visibility: 'Household' | 'Private';
    items: Array<{
        key: string; description: string; categoryId: string; amount: string; personalAmount: string | null;
        receiptLineIndex?: number; canRememberCategory?: boolean; rememberCategory?: boolean;
        suggestedCategoryId?: string; categorySuggestionSource?: string; originalDescription?: string;
        originalAmount?: string; discountAmount?: string; receiptDiscountIndices?: number[];
        receiptLevelDiscountIndices?: number[]; receiptDiscountAmount?: string;
        productDiscountAmount?: string; isReceiptDeposit?: boolean;
    }>;
    selectedLabelIds: string[];
    checkedItems: Record<string, string>;
    discountTargets: Record<number, string>;
    discountEligibleItems: Record<number, string[]>;
}

export interface ReceiptReviewState {
    version: string | null;
    data: SavedReceiptReview | null;
    updatedAt: string | null;
}

export interface ReceiptReviewPresence {
    reviewerMemberId: string | null;
    expiresAt: string | null;
    requestedByMemberId: string | null;
    canEdit: boolean;
    reservedForMemberId?: string | null;
    review?: ReceiptReviewState | null;
}

export type ReceiptReviewLeaseAction = 'acquire' | 'renew' | 'release' | 'request' | 'handover';

function path(householdId: string, scanId: string) {
    return `/api/v1/households/${encodeURIComponent(householdId)}/receipt-scans/${encodeURIComponent(scanId)}/review`;
}

export const receiptReviewApi = {
    get: (householdId: string, scanId: string, signal?: AbortSignal) => apiFetch<ReceiptReviewState>(path(householdId, scanId), { cache: 'no-store', signal }),
    save: (householdId: string, scanId: string, scanVersion: string, expectedVersion: string | null, data: SavedReceiptReview, token?: string | null) =>
        apiFetch<ReceiptReviewState>(path(householdId, scanId), {
            method: 'PUT', body: JSON.stringify({ scanVersion, expectedVersion, data }),
            headers: token ? { 'X-Receipt-Editor': token } : undefined,
        }),
    presence: (householdId: string, scanId: string, token: string, signal?: AbortSignal, includeReview = false) =>
        apiFetch<ReceiptReviewPresence>(path(householdId, scanId) + '-presence' + (includeReview ? '?includeReview=true' : ''), {
            cache: 'no-store', signal, headers: token ? { 'X-Receipt-Editor': token } : undefined,
        }),
    changePresence: (householdId: string, scanId: string, token: string, action: ReceiptReviewLeaseAction) =>
        apiFetch<ReceiptReviewPresence>(path(householdId, scanId) + '-presence', {
            method: 'PUT', body: JSON.stringify({ action }), headers: { 'X-Receipt-Editor': token },
        }),
    setSharing: (householdId: string, scanId: string, expectedVersion: string, shared: boolean) =>
        apiFetch<ReceiptScanResult>(path(householdId, scanId).replace(/\/review$/, '/sharing'), {
            method: 'PUT', body: JSON.stringify({ expectedVersion, shared }),
        }),
};
