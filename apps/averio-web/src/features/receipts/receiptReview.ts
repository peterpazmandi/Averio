import type { ReceiptDraft } from '../../shared/api/generated';
import type { SavedReceiptReview } from './receiptReviewApi';
import { fromScaledDecimal, normalizeBalanceInput, subtractDecimalAmounts, sumDecimalAmounts, toScaledDecimal } from '../../shared/money/decimalAmount';

// Compare printed evidence before discarding short words. Missing or conflicting
// variant information on a promotion must never be guessed from the total.
function productVariants(value: string) {
    const words = value.normalize('NFKC').toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
    return [...words.matchAll(/\b(?:\d+(?:\.\d+)?\s*(?:kg|mg|g|ml|cl|dl|l|cm|mm|w|oz|pcs|db)|xxs|xs|s|m|l|xl|xxl|xxxl)\b/g)]
        .map(match => match[0].replace(/\s/g, ''));
}

const promotionLabels = new Set(['discount', 'kedvezmeny', 'akcio', 'rabatt', 'aktion']);
function discountWords(value: string) {
    return [...new Set(value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        .match(/[a-z0-9]+/g)?.filter(word => word.length >= 3) ?? [])];
}
function matchesDiscount(discount: string, description: string) {
    // Some stores print a single product name plus a promotion label.
    // Accept an exact, distinctive name only. The caller still rejects duplicates.
    const codes = (value: string): string[] => value.toLowerCase().match(/\b[a-z]+\d+[a-z0-9]*\b/g) ?? [];
    const productCodes = codes(description);
    if (codes(discount).some(code => !productCodes.includes(code))) return false;
    const variants = productVariants(description);
    if (productVariants(discount).some(value => !variants.includes(value))) return false;
    const name = discountWords(description);
    const words = discountWords(discount);
    const labels = promotionLabels;
    if (name.length === 1 && /^[a-z]{6,}$/.test(name[0]) && !labels.has(name[0])
        && words.includes(name[0]) && words.some(word => labels.has(word))
        && words.every(word => labels.has(word) || word === name[0])) {
        const tokens = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
        // For a single name, require the entire printed identifier, including short codes.
        return tokens(discount).filter(token => !labels.has(token)).join(' ') === tokens(description).join(' ');
    }
    const itemWords = name;
    const shared = words.filter(word => itemWords.some(item => item === word
        || (Math.min(item.length, word.length) >= 4 && (item.startsWith(word) || word.startsWith(item)))));
    if (shared.length >= 2 && shared.length / words.length >= 0.6) return true;
    // OCR can corrupt the suffix while preserving a product name and model
    // (e.g. LANDL A60). Require both exact anchors for this fallback, never
    // a price/quantity or fuzzy model prefix. The caller still requires one
    // candidate and exact reconciliation of the complete discounted receipt.
    const exact = words.filter(word => itemWords.includes(word));
    return exact.some(word => /^[a-z]{4,}$/.test(word))
        && exact.some(word => /[a-z]/.test(word) && /[0-9]/.test(word));
}

export function receiptItems(draft: ReceiptDraft) {
    const indexed = draft.lines.map((line, lineIndex) => ({ ...line, lineIndex }));
    const lines = indexed.filter(line => line.kind === 'Item' || line.kind === 'Deposit');
    // Never silently truncate a large receipt into a smaller expense.
    if (lines.length > 100) return [];
    const items = lines.map(line => ({
        receiptLineIndex: line.lineIndex, isReceiptDeposit: line.kind === 'Deposit', canRememberCategory: true, rememberCategory: false,
        suggestedCategoryId: line.suggestedCategoryId ?? undefined,
        categorySuggestionSource: line.categorySuggestionSource ?? undefined,
        description: line.suggestedDescription?.trim() || line.description,
        originalDescription: line.description, originalAmount: line.amount ?? '',
        discountAmount: '', productDiscountAmount: '', receiptDiscountAmount: '',
        receiptDiscountIndices: [] as number[], receiptLevelDiscountIndices: [] as number[], categoryId: '', amount: line.amount ?? '',
    }));
    const discounts = draft.lines.filter(line => line.kind === 'Discount');
    // A printed total that already matches must not have its discounts applied twice.
    if (!discounts.length || receiptReconciles(draft.total ?? '', items)) return items;
    const proposed = items.map(item => ({ ...item, receiptDiscountIndices: [] as number[] }));
    for (const [index, discount] of discounts.entries()) {
        const amount = normalizeReceiptAmount(discount.amount ?? '');
        if (!amount?.startsWith('-')) return items;
        const candidates = lines.flatMap((line, index) => line.kind === 'Item'
            && matchesDiscount(discount.description, line.description) ? [index] : []);
        if (candidates.length !== 1) return items;
        const target = proposed[candidates[0]];
        const gross = normalizeReceiptAmount(target.amount);
        if (gross === null) return items;
        target.amount = sumDecimalAmounts([gross, amount]);
        target.discountAmount = sumDecimalAmounts([target.discountAmount || '0', amount]);
        target.productDiscountAmount = target.discountAmount;
        target.receiptDiscountIndices.push(index);
    }
    // Suggestions must reconcile as a whole. Ambiguity, free items and unmatched
    // discounts remain manual review; do not spread an unexplained discrepancy.
    return receiptReconciles(draft.total ?? '', proposed) ? proposed : items;
}

export function normalizeReceiptAmount(value: string) {
    return normalizeBalanceInput(value);
}

export type ReceiptDiscountTarget = number | { kind: 'receipt'; eligibleItems: readonly number[] };

// Suggestions fill target controls only; unmatched vouchers still need an explicit
// scope choice. A word such as 'voucher' alone cannot distinguish payment from discount.
export function suggestReceiptDiscountItem(description: string, items: readonly {
    originalDescription?: string; description: string; isReceiptDeposit?: boolean;
}[]) {
    const candidates = items.flatMap((item, index) => !item.isReceiptDeposit
        && matchesDiscount(description, item.originalDescription || item.description) ? [index] : []);
    return candidates.length === 1 ? candidates[0] : -1;
}

interface DiscountedReceiptItem {
    amount: string;
    discountAmount?: string;
    originalAmount?: string;
    reviewedGrossAmount?: string;
    productDiscountAmount?: string;
    receiptDiscountAmount?: string;
    receiptDiscountIndices?: number[];
    receiptLevelDiscountIndices?: number[];
}

// Printed evidence stays immutable. Reconstruct the reviewed gross from the
// current net and tracked discounts, including old saved reviews.
export function receiptReviewedGross(item: DiscountedReceiptItem) {
    const net = normalizeReceiptAmount(item.amount);
    const discount = normalizeReceiptAmount(item.discountAmount || '0');
    return net !== null && discount !== null ? subtractDecimalAmounts(net, discount) : null;
}

export function receiptCategoryMemoryUnavailable(item: DiscountedReceiptItem) {
    // Category rules currently reference posted ledger items. Zero-net evidence
    // is deliberately excluded from that ledger and cannot teach a rule.
    return normalizeReceiptAmount(item.amount) === '0';
}

// Undo only tracked discounts before applying the complete new assignment.
// This preserves manual amount corrections and makes repeated application safe.
export function assignReceiptDiscounts<T extends DiscountedReceiptItem>(
    items: readonly T[], discounts: readonly { amount: string | null }[], targets: readonly ReceiptDiscountTarget[], total: string, currency = 'EUR',
): T[] | null {
    if (!discounts.length || targets.length !== discounts.length
        || (!items.some(item => item.discountAmount) && receiptReconciles(total, items))) return null;
    const proposal = [];
    for (const item of items) {
        const amount = normalizeReceiptAmount(item.amount);
        const previousDiscount = normalizeReceiptAmount(item.discountAmount || '0');
        if (amount === null || previousDiscount === null || (previousDiscount !== '0' && !previousDiscount.startsWith('-'))) return null;
        proposal.push({ ...item, reviewedGrossAmount: subtractDecimalAmounts(amount, previousDiscount),
            amount: previousDiscount === '0' ? item.amount : subtractDecimalAmounts(amount, previousDiscount),
            discountAmount: '', productDiscountAmount: '', receiptDiscountAmount: '',
            receiptDiscountIndices: [] as number[], receiptLevelDiscountIndices: [] as number[] });
    }
    // Product reductions always come first, regardless of printed discount order.
    const receiptGroups = new Map<string, { indices: number[]; eligible: number[]; amount: bigint }>();
    for (let index = 0; index < discounts.length; index++) {
        const target = targets[index];
        const discount = normalizeReceiptAmount(discounts[index].amount ?? '');
        if (!discount?.startsWith('-')) return null;
        if (typeof target !== 'number') {
            if (!target || target.kind !== 'receipt' || !target.eligibleItems.length
                || target.eligibleItems.some(item => !Number.isInteger(item) || item < 0 || item >= proposal.length)
                || new Set(target.eligibleItems).size !== target.eligibleItems.length) return null;
            const eligible = [...target.eligibleItems].sort((a, b) => a - b);
            const key = eligible.join(',');
            const group = receiptGroups.get(key) ?? { indices: [], eligible, amount: 0n };
            group.indices.push(index);
            group.amount -= toScaledDecimal(discount);
            receiptGroups.set(key, group);
            continue;
        }
        if (!Number.isInteger(target) || target < 0 || target >= proposal.length) return null;
        const item = proposal[target];
        const amount = normalizeReceiptAmount(item.amount);
        if (amount === null) return null;
        item.originalAmount = item.originalAmount || amount;
        item.amount = sumDecimalAmounts([amount, discount]);
        item.discountAmount = sumDecimalAmounts([item.discountAmount || '0', discount]);
        item.productDiscountAmount = item.discountAmount;
        item.receiptDiscountIndices.push(index);
    }
    // Group vouchers with the same eligibility so splitting/reordering voucher
    // rows cannot change the allocated net prices. All weights are after product
    // discounts and before any receipt voucher, including overlapping groups.
    const normalizedWeights = proposal.map(item => normalizeReceiptAmount(item.amount));
    if (normalizedWeights.some(amount => amount === null)) return null;
    const weights = normalizedWeights.map(amount => toScaledDecimal(amount!));
    // A product can be fully discounted. It contributes no weight to a
    // receipt-wide voucher, but remains visible as printed evidence in review.
    if (weights.some(weight => weight < 0n)) return null;
    const quantum = currency === 'HUF' ? 10000n : currency === 'EUR' || currency === 'USD' ? 100n : null;
    if (receiptGroups.size && quantum === null) return null;
    for (const group of receiptGroups.values()) {
        if (group.amount % quantum! !== 0n) return null;
        const weightTotal = group.eligible.reduce((sum, index) => sum + weights[index], 0n);
        if (group.amount > weightTotal) return null;
        const units = group.amount / quantum!;
        const shares = group.eligible.map(index => ({
            index, units: units * weights[index] / weightTotal, remainder: units * weights[index] % weightTotal,
        }));
        const leftover = units - shares.reduce((sum, share) => sum + share.units, 0n);
        const remainderOrder = [...shares].sort((a, b) =>
            a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
        for (let index = 0; BigInt(index) < leftover; index++) remainderOrder[index].units++;
        for (const share of shares) {
            const item = proposal[share.index];
            const discount = fromScaledDecimal(-share.units * quantum!);
            item.originalAmount = item.originalAmount || item.amount;
            item.amount = sumDecimalAmounts([item.amount, discount]);
            item.receiptDiscountAmount = sumDecimalAmounts([item.receiptDiscountAmount || '0', discount]);
            item.discountAmount = sumDecimalAmounts([item.discountAmount || '0', discount]);
            // Include zero-rounded shares too: eligibility remains editable.
            item.receiptDiscountIndices.push(...group.indices);
            item.receiptLevelDiscountIndices.push(...group.indices);
        }
    }
    return receiptReconciles(total, proposal) ? proposal : null;
}

export function receiptReconciles(total: string, items: readonly { amount: string }[]) {
    const reviewed = normalizeReceiptAmount(total);
    const amounts = items.map(item => normalizeReceiptAmount(item.amount));
    return reviewed !== null && !reviewed.startsWith('-') && reviewed !== '0'
        && items.length > 0 && items.length <= 100
        && amounts.every((amount, index) => {
            if (amount === null || amount.startsWith('-')) return false;
            if (amount !== '0') return true;
            const item = items[index] as DiscountedReceiptItem;
            const gross = normalizeReceiptAmount(item.reviewedGrossAmount || item.originalAmount || '');
            const discount = normalizeReceiptAmount(item.discountAmount || '');
            return gross !== null && gross !== '0' && discount === '-' + gross;
        })
        && amounts.some(amount => amount !== '0')
        && sumDecimalAmounts(amounts as string[]) === reviewed;
}

// Suggestions only use the authorized category catalogue already visible to the
// user. Exact whole-name matches, with ambiguous matches left for human review.
export function suggestReceiptCategory(description: string, categories: readonly { id: string; displayName: string }[]) {
    const words = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const text = ' ' + words(description) + ' ';
    const matches = categories.filter(category => {
        const name = words(category.displayName);
        return name.length >= 3 && text.includes(' ' + name + ' ');
    });
    return matches.length === 1 ? matches[0] : undefined;
}


type ReviewCheckItem = DiscountedReceiptItem & { receiptLineIndex?: number; key: string; description: string; categoryId: string;
    suggestedCategoryId?: string; categorySuggestionSource?: string; originalDescription?: string };

export function receiptItemCheckSignature(item: ReviewCheckItem, currency: string) {
    return JSON.stringify([item.description, item.categoryId, item.amount, currency,
        item.receiptDiscountIndices, item.receiptLevelDiscountIndices, item.receiptDiscountAmount]);
}

export function receiptItemChecked(item: ReviewCheckItem, currency: string, checked: Record<string, string>) {
    return validReviewedItem(item) && !!item.description.trim() && !!item.categoryId && checked[item.key] === receiptItemCheckSignature(item, currency);
}

export function receiptAllocationChanged(items: readonly DiscountedReceiptItem[], proposal: readonly DiscountedReceiptItem[] | null) {
    if (!proposal || items.length !== proposal.length) return true;
    const signature = (item: DiscountedReceiptItem) => [normalizeReceiptAmount(item.amount),
        normalizeReceiptAmount(item.discountAmount || '0'), normalizeReceiptAmount(item.receiptDiscountAmount || '0'),
        normalizeReceiptAmount(item.productDiscountAmount || '0')];
    return items.some((item, index) => JSON.stringify(signature(item)) !== JSON.stringify(signature(proposal[index])));
}

// Resolve the same pending discount targets and voucher eligibility for the
// editor and its observers. A selected target is not an applied discount.
export function receiptDiscountReview<T extends ReviewCheckItem & { originalDescription?: string; isReceiptDeposit?: boolean }>(
    items: readonly T[], discounts: readonly { description: string; amount: string | null }[],
    targets: Record<number, string>, eligible: Record<number, string[]>, total: string, currency: string, manual = false,
) {
    const wholeReceipt = '__receipt__';
    const hasAssignedDiscounts = items.some(item => item.discountAmount);
    const canAssignDiscounts = discounts.length > 0 && (manual || hasAssignedDiscounts || !receiptReconciles(total, items));
    const appliedDiscountTarget = (index: number) => items.some(item => item.receiptLevelDiscountIndices?.includes(index))
        ? wholeReceipt : items.find(item => item.receiptDiscountIndices?.includes(index))?.key ?? '';
    // Resolve each suggestion once. Proposal construction and UI rendering
    // both read these targets, including inside the item lookup loop.
    const resolvedTargets = discounts.map((discount, index) => targets[index] ?? (appliedDiscountTarget(index)
        || (!manual && canAssignDiscounts ? items[suggestReceiptDiscountItem(discount.description, items)]?.key : '') || ''));
    const discountTarget = (index: number) => resolvedTargets[index] ?? '';
    const itemIndices = new Map(items.map((item, index) => [item.key, index]));
    const discountEligibility = (index: number) => (eligible[index] ?? (appliedDiscountTarget(index) === wholeReceipt
        ? items.filter(item => item.receiptLevelDiscountIndices?.includes(index)).map(item => item.key)
        : items.filter(item => !item.isReceiptDeposit).map(item => item.key))).filter(key => itemIndices.has(key));
    const discountProposal = canAssignDiscounts ? assignReceiptDiscounts(items, discounts,
        discounts.map((_, index) => discountTarget(index) === wholeReceipt
            ? { kind: 'receipt' as const, eligibleItems: discountEligibility(index).map(key => itemIndices.get(key) ?? -1) }
            : itemIndices.get(discountTarget(index)) ?? -1), total, currency) : null;
    const reviewed = normalizeReceiptAmount(total);
    const amounts = canAssignDiscounts ? [...items.map(receiptReviewedGross), ...discounts.map(row => normalizeReceiptAmount(row.amount ?? ''))] : [];
    const expected = amounts.length > 0 && amounts.every(amount => amount !== null) ? sumDecimalAmounts(amounts as string[]) : null;
    const gap = reviewed && expected && canAssignDiscounts ? subtractDecimalAmounts(expected, reviewed) : null;
    const netAmounts = amounts.slice(0, items.length);
    const explained = canAssignDiscounts && !hasAssignedDiscounts && reviewed !== null && netAmounts.every(value => value !== null)
        && discountsExplainDifference(subtractDecimalAmounts(sumDecimalAmounts(netAmounts as string[]), reviewed), discounts);
    const missingTarget = canAssignDiscounts && discounts.some((_, i) => !discountTarget(i)
        || (discountTarget(i) === wholeReceipt && !discountEligibility(i).length));
    const allocationOutdated = hasAssignedDiscounts && receiptAllocationChanged(items, discountProposal);
    const targetChanged = (index: number) => {
        const applied = appliedDiscountTarget(index);
        return discountTarget(index) !== applied || (applied === wholeReceipt
            && JSON.stringify([...discountEligibility(index)].sort()) !== JSON.stringify(items
                .filter(item => item.receiptLevelDiscountIndices?.includes(index)).map(item => item.key).sort()));
    };
    const discountAssignmentsChanged = canAssignDiscounts && (allocationOutdated || discounts.some((_, index) => targetChanged(index)));
    const appliedCount = discounts.filter((_, index) => !!appliedDiscountTarget(index) && !targetChanged(index)).length;
    const included = discounts.length > 0 && !canAssignDiscounts;
    return { hasAssignedDiscounts, canAssignDiscounts, discountTarget, discountEligibility, discountProposal,
        allocationOutdated, discountAssignmentsChanged, appliedCount, included, gap, missingTarget, explained,
        canApply: !!discountProposal, count: discounts.length,
        complete: discounts.length === 0 || included || (appliedCount === discounts.length && !discountAssignmentsChanged && !!discountProposal) };
}

export type ReviewAction = 'details' | 'discounts' | 'apply' | 'items' | 'total' | 'consent';
export interface ReviewTask { action: ReviewAction; done: boolean }

export function validReviewedItem(item: DiscountedReceiptItem) {
    const amount = normalizeReceiptAmount(item.amount);
    const gross = normalizeReceiptAmount(item.reviewedGrossAmount || item.originalAmount || '');
    return amount !== null && !amount.startsWith('-') && (amount !== '0'
        || (gross !== null && gross !== '0' && !gross.startsWith('-') && normalizeReceiptAmount(item.discountAmount || '') === '-' + gross));
}

export interface ReceiptReviewSummary {
    itemCount: number;
    checkedCount: number;
    categoryCount: number;
    itemsValid: boolean;
    readyToRecord: boolean;
    detailsComplete: boolean;
    discounts: { count: number; appliedCount: number; included: boolean; complete: boolean;
        gap?: string | null; explained?: boolean; missingTarget?: boolean; canApply?: boolean };
    tasks: ReviewTask[];
    explained: boolean;
    optionalKeys: string[];
    invalidKeys: string[];
    next: ReviewAction;
    reconciled: boolean;
    difference: string | null;
    completedChecks: number;
    totalChecks: number;
}

// Progress is measured in applicable review checks, not just checked items.
// Final recording remains an explicit separate action and server validation.
export function receiptReviewSummary(items: readonly ReviewCheckItem[], checked: Record<string, string>, currency: string,
    total: string, detailsComplete: boolean, discounts: ReceiptReviewSummary['discounts'], draft?: ReceiptDraft | null): ReceiptReviewSummary {
    const itemCount = items.length;
    const checkedCount = items.filter(item => receiptItemChecked(item, currency, checked)).length;
    const categoryCount = items.filter(item => !!item.categoryId).length;
    const invalidKeys = items.filter(item => !item.description.trim() || !item.categoryId || !validReviewedItem(item)).map(item => item.key);
    const itemsValid = itemCount > 0 && invalidKeys.length === 0;
    // The scan API supplies provenance, not a numeric confidence score.
    const optionalKeys = items.filter(item => !invalidKeys.includes(item.key) && !receiptItemChecked(item, currency, checked)
        && ((item.receiptLineIndex !== undefined && draft?.lines[item.receiptLineIndex]?.priceCheck)
            || (item.categorySuggestionSource === 'Model' && item.categoryId === item.suggestedCategoryId)
            || (item.originalDescription && item.originalDescription.trim() !== item.description.trim()))).map(item => item.key);
    const reconciled = receiptReconciles(total, items);
    const amounts = items.map(item => normalizeReceiptAmount(item.amount));
    const normalizedTotal = normalizeReceiptAmount(total);
    const difference = normalizedTotal !== null && amounts.every(amount => amount !== null)
        ? subtractDecimalAmounts(sumDecimalAmounts(amounts as string[]), normalizedTotal) : null;
    // Item checkmarks are optional inspection progress, not posting blockers.
    const explained = !!discounts.explained;
    const totalInvalid = !normalizedTotal || normalizedTotal === '0' || normalizedTotal.startsWith('-');
    const tasks: ReviewTask[] = [{ action: 'details', done: detailsComplete }];
    const itemTask: ReviewTask = { action: 'items', done: itemsValid };
    const totalTask: ReviewTask = { action: 'total', done: reconciled };
    const badPrice = items.some(item => !validReviewedItem(item));
    if (badPrice) tasks.push(itemTask);
    // A price gap prevents applying even correctly targeted reductions. Resolve it first.
    const fixTotalFirst = totalInvalid || (!discounts.complete && !!discounts.gap && discounts.gap !== '0');
    if (fixTotalFirst) tasks.push(totalTask);
    if (discounts.count && !(fixTotalFirst && discounts.appliedCount === discounts.count && !discounts.missingTarget)) {
        tasks.push({ action: !discounts.complete && discounts.canApply ? 'apply' : 'discounts', done: discounts.complete });
    }
    if (!badPrice) tasks.push(itemTask);
    if (!explained && !fixTotalFirst) tasks.push(totalTask);
    const next = tasks.find(task => !task.done)?.action ?? 'consent';
    return { itemCount, checkedCount, categoryCount, itemsValid, readyToRecord: next === 'consent' && discounts.complete && reconciled,
        detailsComplete, discounts, reconciled, difference, explained, tasks, next, optionalKeys, invalidKeys,
        completedChecks: tasks.filter(task => task.done).length, totalChecks: tasks.length };
}

export function savedReceiptReviewSummary(draft: ReceiptDraft, saved: SavedReceiptReview | null | undefined, accountReady: boolean) {
    const items: SavedReceiptReview['items'] = saved?.items ?? receiptItems(draft).map((item, index) => ({ ...item, key: 'initial-' + index, personalAmount: null }));
    const total = saved?.reviewedTotal ?? draft.total ?? '';
    const currency = saved?.receiptCurrency ?? draft.currency ?? '';
    const discounts = receiptDiscountReview(items, draft.lines.filter(line => line.kind === 'Discount'),
        saved?.discountTargets ?? {}, saved?.discountEligibleItems ?? {}, total, currency);
    return receiptReviewSummary(items, saved?.checkedItems ?? {}, currency, total,
        accountReady && !!(saved?.occurredOn ?? draft.date), discounts, draft);
}

/** A pending allocation only explains the gap if every printed reduction is known. */
export function discountsExplainDifference(difference: string | null, discounts: readonly { amount: string | null }[]) {
    if (!difference || difference === '0' || !discounts.length) return false;
    const amounts = discounts.map(line => normalizeReceiptAmount(line.amount ?? ''));
    return amounts.every(amount => amount?.startsWith('-'))
        && sumDecimalAmounts([difference, ...amounts as string[]]) === '0';
}

// Only reuse a choice within this review when all categorized copies agree.
export function receiptCategoryHints(items: readonly { originalDescription?: string; categoryId: string; isReceiptDeposit?: boolean }[],
    active: ReadonlySet<string>) {
    const hints = new Map<string, string>();
    for (const item of items) {
        const name = item.originalDescription?.trim().toLowerCase();
        if (!name || item.isReceiptDeposit || !active.has(item.categoryId)) continue;
        hints.set(name, hints.has(name) && hints.get(name) !== item.categoryId ? '' : item.categoryId);
    }
    return hints;
}
