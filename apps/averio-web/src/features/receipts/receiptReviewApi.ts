import type { ReceiptScanResult, ReceiptReviewState as ApiReviewState, ReceiptReviewPresence as ApiReviewPresence } from '../../shared/api/generated';
import { receiptsApi } from './receiptQueries';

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
        originalAmount?: string; reviewedGrossAmount?: string; discountAmount?: string; receiptDiscountIndices?: number[];
        receiptLevelDiscountIndices?: number[]; receiptDiscountAmount?: string;
        productDiscountAmount?: string; isReceiptDeposit?: boolean;
    }>;
    selectedLabelIds: string[];
    checkedItems: Record<string, string>;
    discountTargets: Record<number, string>;
    discountEligibleItems: Record<number, string[]>;
}

// The generated transport contract carries an opaque editor view model.
export type ReceiptReviewState = Omit<ApiReviewState, 'data'> & { data: SavedReceiptReview | null };
export type ReceiptReviewPresence = Omit<ApiReviewPresence, 'review'> & { review?: ReceiptReviewState | null };
export type ReceiptReviewLeaseAction = 'acquire' | 'renew' | 'release' | 'request' | 'handover';

export const receiptReviewApi = {
    get: (householdId: string, scanId: string, signal?: AbortSignal): Promise<ReceiptReviewState> =>
        receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdReviewGet({ householdId, id: scanId }, { cache: 'no-store', signal }),
    save: (householdId: string, scanId: string, scanVersion: string, expectedVersion: string | null, data: SavedReceiptReview, token?: string | null): Promise<ReceiptReviewState> =>
        receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdReviewPut({
            householdId, id: scanId, xReceiptEditor: token || undefined,
            saveReceiptReviewRequest: { scanVersion, expectedVersion, data },
        }),
    presence: (householdId: string, scanId: string, token: string, signal?: AbortSignal, includeReview = false): Promise<ReceiptReviewPresence> =>
        receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdReviewPresenceGet({
            householdId, id: scanId, xReceiptEditor: token || undefined, includeReview,
        }, { cache: 'no-store', signal }),
    changePresence: (householdId: string, scanId: string, token: string, action: ReceiptReviewLeaseAction, keepalive = false): Promise<ReceiptReviewPresence> =>
        receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdReviewPresencePut({
            householdId, id: scanId, xReceiptEditor: token, reviewPresenceRequest: { action },
        }, { keepalive }),
    setSharing: (householdId: string, scanId: string, expectedVersion: string, shared: boolean): Promise<ReceiptScanResult> =>
        receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdSharingPut({ householdId, id: scanId, setReceiptSharingRequest: { expectedVersion, shared } }),
};
