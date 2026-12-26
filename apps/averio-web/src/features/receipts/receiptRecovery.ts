import type { SavedReceiptReview } from './receiptReviewApi';

export interface ReceiptRecoveryChange {
    field: string;
    item?: string;
    saved: unknown;
    local: unknown;
}

// Compare product-facing values only. Versions, signatures and editor tokens
// belong in the optional technical view, never in the corrections table.
export function receiptRecoveryChanges(local: SavedReceiptReview, saved?: SavedReceiptReview | null): ReceiptRecoveryChange[] {
    const changes: ReceiptRecoveryChange[] = [];
    const add = (field: string, before: unknown, after: unknown, item?: string) => {
        if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) changes.push({ field, saved: before, local: after, item });
    };
    for (const field of ['merchant', 'accountId', 'occurredOn', 'receiptCurrency', 'reviewedTotal', 'note', 'visibility', 'selectedLabelIds'] as const)
        add(field, saved?.[field], local[field]);
    const previous = new Map((saved?.items ?? []).map(item => [item.key, item]));
    for (const [index, item] of local.items.entries()) {
        const before = previous.get(item.key);
        const name = `${index + 1}. ${item.description}`;
        if (!before) add('addedItem', null, item.description, name);
        for (const field of ['description', 'categoryId', 'amount', 'personalAmount', 'discountAmount', 'rememberCategory'] as const)
            add(field, before?.[field], item[field], name);
        previous.delete(item.key);
    }
    for (const item of previous.values()) add('removedItem', item.description, null, item.description);
    const targetName = (state: SavedReceiptReview | undefined | null, target?: string) =>
        target === '__receipt__' ? '__receipt__' : state?.items.find(item => item.key === target)?.description ?? '';
    for (const index of new Set([...Object.keys(saved?.discountTargets ?? {}), ...Object.keys(local.discountTargets),
        ...Object.keys(saved?.discountEligibleItems ?? {}), ...Object.keys(local.discountEligibleItems)])) {
        const i = Number(index);
        add('discountTarget', targetName(saved, saved?.discountTargets[i]), targetName(local, local.discountTargets[i]), String(i + 1));
        const eligible = (state: SavedReceiptReview | undefined | null) => (state?.discountEligibleItems[i] ?? [])
            .map(key => targetName(state, key)).sort();
        add('discountEligibleItems', eligible(saved), eligible(local), String(i + 1));
    }
    return changes;
}
