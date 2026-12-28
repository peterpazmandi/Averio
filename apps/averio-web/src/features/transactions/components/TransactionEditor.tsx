import { ItemRefundsPanel } from '../refunds/ItemRefundsPanel';
import { ReimbursementFields } from '../../recurring/ReimbursementFields';
import { ReimbursementsPanel } from '../../reimbursements/ReimbursementsPanel';
import type { RecurringReimbursementConfiguration } from '../../../shared/api/generated';
import type { ReceiptDraft, RememberReceiptCategoryRequest } from '../../../shared/api/generated';
import { normalizeReceiptAmount, receiptItems, receiptReconciles, receiptItemCheckSignature, receiptItemChecked, receiptDiscountReview, discountsExplainDifference, receiptCategoryHints, receiptReviewedGross, receiptCategoryMemoryUnavailable, suggestReceiptCategory } from '../../receipts/receiptReview';
import { ReceiptRecoveryChanges } from '../../receipts/ReceiptRecoveryChanges';
import { ReceiptDiscountEditor } from '../../receipts/ReceiptDiscountEditor';
import { receiptDiscountScope } from '../../receipts/ReceiptDiscountTargetSelector';
import { receiptReviewApi } from '../../receipts/receiptReviewApi';
import { ReceiptAccountSelect } from '../../receipts/ReceiptAccountSelect';
import { billingQueries } from '../../billing/billingApi';
import type { SavedReceiptReview } from '../../receipts/receiptReviewApi';
import { ApiError } from '../../../shared/api/ApiError';
import { getCategoryDisplayName } from '../categoryLocalization';
import type { ReactNode } from 'react';
import { InfoPopover } from '../../../shared/components/ui/InfoPopover';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { getIdentityGeneration } from '../../../shared/api/csrf';
import { readReceiptEmergencyCopy, writeReceiptEmergencyCopy, removeReceiptEmergencyCopy } from '../../../shared/receipts/receiptEmergencyStorage';
import { AverioDateInput } from '../../../shared/components/ui/AverioDateInput';
import { formatDateInput } from '../../../shared/date/localizedDate';
import type { RecurringRuleResponse, SaveRecurringRuleRequest } from '../../../shared/api/generated';
import { RecurringTimingFields } from '../../recurring/RecurringTimingFields';
import { AverioField, AverioInput, AverioSelect, AverioTextarea } from '../../../shared/components/ui/AverioFormControls';
import { ActivitySelect } from '../../activities/ActivitySelect';
import { activityQueries, emptyAssignmentVersion } from '../../activities/activityQueries';
import { AverioDisclosure } from '../../../shared/components/ui/AverioDisclosure';
import { personalMoneyQueries } from '../../personal-money/personalMoneyQueries';
import type { PersonalMoneyRelation } from '../../personal-money/personalMoneyRelations';
import { PersonalMoneyRelationBadge } from '../../personal-money/PersonalMoneyRelationBadge';
import { AverioCard } from '../../../shared/components/ui/AverioCard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { accountsQueries } from '../../accounts/api/accountsQueries';
import { formatDecimalAmount, subtractDecimalAmounts, sumDecimalAmounts } from '../../../shared/money/decimalAmount';
import { AverioButton } from '../../../shared/components/ui/AverioButton';
import { ConceptIcon } from '../../../shared/components/concept/ConceptIcon';
import { AverioDialog } from '../../../shared/components/ui/AverioDialog';
import { createLabel, getTransaction } from '../api/transactionApi';
import { transactionQueries, transactionQueryKeys } from '../api/transactionQueries';
import { CategoryPicker } from './CategoryPicker';
import { BufferedReceiptInput } from './BufferedReceiptInput';
import { CategoryEditor } from '../../categories/CategoryEditor';
import { useCategoryMutations } from '../../categories/categoryQueries';
import { resolveItemCategory } from '../resolveItemCategory';
import type {
    LabelScope,
    TransactionDto,
    TransactionInputDto,
    TransactionKind,
    TransactionVisibility,
} from '../api/transactionApi';

interface Props {
    userId: string;
    householdId: string;
    transaction: TransactionDto | null;
    personalRelation?: PersonalMoneyRelation;
    initialKind?: TransactionKind;
    receiptDraft?: ReceiptDraft;
    savedReceiptReview?: SavedReceiptReview;
    receiptReviewRevision?: string | null;
    receiptReviewScanId?: string;
    receiptScanVersion?: string;
    sharedReceipt?: boolean;
    onShareReceiptReview?: () => void;
    receiptReviewToken?: string | null;
    receiptReviewLeaseLost?: boolean;
    receiptReviewReconnecting?: boolean;
    onHandOverReview?: () => Promise<void>;
    receiptReviewRequestedBy?: string | null;
    receiptEvidence?: ReactNode;
    receiptPhotoAction?: ReactNode;
    receiptComparison?: ReactNode;
    onSaveReceipt?: (request: TransactionInputDto, currency: string, reviewedTotal: string, rememberCategoryRules: RememberReceiptCategoryRequest[], expectedReviewVersion: string | null) => Promise<void>;
    onCancel: () => void;
    recurringRule?: RecurringRuleResponse;
    initialRecurring?: boolean;
    initialReimbursement?: boolean;
    onSaveRecurring?: (request: SaveRecurringRuleRequest) => Promise<void>;
    onSave?: (request: TransactionInputDto, expectedUpdatedAt?: string) => Promise<void>;
    onVoid?: (expectedUpdatedAt: string) => Promise<void>;
    onArchive?: (archived: boolean, expectedUpdatedAt: string) => Promise<void>;
    busy: boolean;
}

interface EditorItem {
    receiptLineIndex?: number;
    canRememberCategory?: boolean;
    rememberCategory?: boolean;
    suggestedCategoryId?: string;
    categorySuggestionSource?: string;
    originalDescription?: string;
    originalAmount?: string;
    reviewedGrossAmount?: string;
    discountAmount?: string;
    receiptDiscountIndices?: number[];
    receiptLevelDiscountIndices?: number[];
    receiptDiscountAmount?: string;
    productDiscountAmount?: string;
    isReceiptDeposit?: boolean;
    key: string;
    description: string;
    categoryId: string;
    amount: string;
    personalAmount: string | null;
}

const mobileReceiptQuery = '(max-width: 600px)';

function subscribeToMobileReceiptLayout(callback: () => void) {
    const query = window.matchMedia(mobileReceiptQuery);
    query.addEventListener('change', callback);
    return () => query.removeEventListener('change', callback);
}

function isMobileReceiptLayout() {
    return window.matchMedia(mobileReceiptQuery).matches;
}

function itemKey() {
    return `transaction-item-${crypto.randomUUID()}`;
}

function todayIso() {
    const now = new Date();
    const offset = now.getTimezoneOffset();
    return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

function normalizeAmount(value: string) {
    return value.trim().replace(',', '.');
}

function amountToScaled(value: string): bigint | null {
    const normalized = normalizeAmount(value);
    if (!/^\d+(?:\.\d{0,4})?$/.test(normalized)) return null;

    const [whole, fraction = ''] = normalized.split('.');
    return BigInt(whole) * 10_000n
        + BigInt((fraction + '0000').slice(0, 4));
}

function scaledToAmount(value: bigint) {
    const whole = value / 10_000n;
    const fraction = (value % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : whole.toString();
}

function savedEditorItems(transaction: TransactionDto): EditorItem[] {
    return [...transaction.items].sort((a, b) => a.position - b.position).map(item => ({
        key: item.id,
        description: item.description,
        categoryId: item.categoryId,
        amount: sumDecimalAmounts([item.amount, item.refundedAmount ?? '0']),
        personalAmount: null,
    }));
}

function editorSnapshot(values: {
    accountId: string; kind: TransactionKind; merchant: string; note: string; activityId: string;
    occurredOn: string; items: EditorItem[]; selectedLabelIds: string[];
    visibility: TransactionVisibility; receiptCurrency: string; reviewedTotal: string;
}) {
    const { accountId, kind, merchant, note, activityId, occurredOn, items, selectedLabelIds,
        visibility, receiptCurrency, reviewedTotal } = values;
    return JSON.stringify({ accountId, kind, merchant, note, activityId, occurredOn, items,
        selectedLabelIds, visibility, receiptCurrency, reviewedTotal });
}

export function TransactionEditor({
    userId,
    householdId,
    transaction: initialTransaction,
    personalRelation,
    initialKind = 'Expense',
    receiptDraft, receiptEvidence, receiptPhotoAction, receiptComparison, onSaveReceipt, savedReceiptReview,
    receiptReviewRevision, receiptReviewScanId, receiptScanVersion, sharedReceipt, onShareReceiptReview,
    receiptReviewToken, receiptReviewLeaseLost, receiptReviewRequestedBy, receiptReviewReconnecting, onHandOverReview,
    recurringRule: initialRule,
    initialRecurring = false,
    initialReimbursement = false,
    onSaveRecurring,
    onCancel,
    onSave,
    onVoid,
    onArchive,
    busy: parentBusy,
}: Props) {
    // Keep the draft and all concurrency tokens from the same editing session.
    // The parent keys this component by transaction ID and unmounts it on close.
    const [transaction, setTransaction] = useState(initialTransaction);
    const [refundRefresh, setRefundRefresh] = useState<'idle' | 'pending' | 'failed'>('idle');
    const [refreshKind, setRefreshKind] = useState<'refund' | 'payment'>('refund');
    const [refreshUnknown, setRefreshUnknown] = useState(false);
    const refundLocked = refundRefresh !== 'idle';
    const paymentProtected = transaction?.paymentDetailsLocked ?? false;
    const [rule] = useState(initialRule);
    const [recurring, setRecurring] = useState(!!initialRule || initialRecurring);
    const [scheduleName, setScheduleName] = useState(initialRule?.name ?? '');
    const [timing, setTiming] = useState({ frequency: initialRule?.frequency ?? 'Monthly', endsOn: initialRule?.endsOn ?? null as string | null, automatic: initialRule?.automatic ?? false });
    const [reimbursement, setReimbursement] = useState<RecurringReimbursementConfiguration | null>(initialRule?.reimbursement ?? (initialReimbursement && !initialRule ? { provider: '', calculation: 'Fixed', value: '', maximumAmount: null, destinationAccountId: '', paymentDelayDays: 7, submissionReminderDays: 2 } : null));
    const [paused, setPaused] = useState(initialRule?.isPaused ?? false);
    const [stopped, setStopped] = useState(initialRule?.isStopped ?? false);
    const [stopConsent, setStopConsent] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [closingReview, setClosingReview] = useState(false);
    const operationBusy = parentBusy || submitting || closingReview || refundRefresh === 'pending';
    const busy = operationBusy || !!receiptReviewLeaseLost;
    const { t, i18n } = useTranslation();
    const queryClient = useQueryClient();
    const [receiptCurrency, setReceiptCurrency] = useState(savedReceiptReview?.receiptCurrency ?? receiptDraft?.currency ?? '');
    const [reviewedTotal, setReviewedTotal] = useState(savedReceiptReview?.reviewedTotal ?? receiptDraft?.total ?? '');
    const [reviewConfirmed, setReviewConfirmed] = useState(false);
    const [discountTargets, setDiscountTargets] = useState<Record<number, string>>(savedReceiptReview?.discountTargets ?? {});
    const [discountEligibleItems, setDiscountEligibleItems] = useState<Record<number, string[]>>(savedReceiptReview?.discountEligibleItems ?? {});
    const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
    const [receiptItemKey, setReceiptItemKey] = useState<string | null>(null);
    const mobileReceipt = useSyncExternalStore(subscribeToMobileReceiptLayout, isMobileReceiptLayout);
    const [checkedItems, setCheckedItems] = useState<Record<string, string>>(savedReceiptReview?.checkedItems ?? {});
    const [mobileReceiptView, setMobileReceiptView] = useState<'attention' | 'all' | 'discounts'>('all');
    const [checklistOpen, setChecklistOpen] = useState(false);
    const [receiptSearch, setReceiptSearch] = useState('');
    const dateInputId = useId();
    const receiptDetailsHeading = useRef<HTMLHeadingElement>(null);
    const receiptItemsHeading = useRef<HTMLHeadingElement>(null);
    const receiptTotalHeading = useRef<HTMLHeadingElement>(null);
    const receiptTotalDetails = useRef<HTMLDetailsElement>(null);
    const accounts = useQuery(accountsQueries.list(userId, householdId, !!rule));
    const owners = useQuery(accountsQueries.ownerOptions(userId, householdId));
    const receiptBilling = useQuery({ ...billingQueries.household(userId, householdId), enabled: !!receiptDraft });
    const writableAccounts = useMemo(() => (accounts.data ?? []).filter(account =>
        account.id === rule?.accountId || (account.status === 'Active'
        && (!transaction || account.currency === transaction.currency)
        && (!receiptDraft || account.currency === receiptCurrency)
        && (!sharedReceipt || account.scope === 'Household')
        && (
            account.scope === 'Household'
            || account.owners.some(owner =>
                owner.householdMemberId === owners.data?.currentMemberId)
        ))), [accounts.data, owners.data?.currentMemberId, transaction, rule, receiptDraft, receiptCurrency, sharedReceipt]);

    const firstAccountId = savedReceiptReview?.accountId ?? rule?.accountId ?? transaction?.accountId ?? (receiptDraft ? '' : writableAccounts[0]?.id) ?? '';
    const [accountId, setAccountId] = useState(firstAccountId);
    const [kind, setKind] = useState<TransactionKind>((rule?.kind as TransactionKind | undefined) ?? transaction?.kind ?? initialKind);
    const [visibility, setVisibility] = useState<TransactionVisibility>(
        savedReceiptReview?.visibility ?? (rule?.visibility as TransactionVisibility | undefined) ?? transaction?.visibility ?? 'Household',
    );
    const [merchant, setMerchant] = useState(savedReceiptReview?.merchant ?? rule?.merchant ?? transaction?.merchant ?? receiptDraft?.merchant ?? '');
    const [note, setNote] = useState(savedReceiptReview?.note ?? rule?.note ?? transaction?.note ?? '');
    const [activityId, setActivityId] = useState(sharedReceipt ? '' : savedReceiptReview?.activityId ?? rule?.activityId ?? transaction?.activityId ?? '');
    const activities = useQuery(activityQueries.list(userId, householdId));
    const [occurredOn, setOccurredOn] = useState(savedReceiptReview?.occurredOn ?? rule?.startsOn ?? transaction?.occurredOn ?? receiptDraft?.date ?? (receiptDraft ? '' : initialRecurring ? new Date().toISOString().slice(0, 10) : todayIso()));
    const [items, setItems] = useState<EditorItem[]>(() =>
        savedReceiptReview?.items?.length ? savedReceiptReview.items : receiptDraft && receiptItems(receiptDraft).length ? receiptItems(receiptDraft).map(item => ({ ...item, key: itemKey(), personalAmount: null })) : rule ? rule.items.map(item => ({ key: itemKey(), ...item, personalAmount: null })) : transaction?.items.length
            ? savedEditorItems(transaction)
            : [{
                key: itemKey(),
                description: '',
                categoryId: '',
                amount: '',
                personalAmount: null,
            }],
    );
    const [manualDiscounts, setManualDiscounts] = useState<{ description: string; amount: string }[]>([]);
    const [manualDiscountApplied, setManualDiscountApplied] = useState('');
    const refundProtected = transaction?.items.some(i => i.hasRefundHistory) ?? false;
    const refundedTotal = sumDecimalAmounts(transaction?.items.map(i => i.refundedAmount ?? '0') ?? []);
    const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>(
        () => savedReceiptReview?.selectedLabelIds ?? rule?.labelIds ?? transaction?.labels.map(label => label.id) ?? [],
    );
    const [newLabelName, setNewLabelName] = useState('');
    const [newLabelScope, setNewLabelScope] = useState<LabelScope>('Household');
    const [newLabelOpen, setNewLabelOpen] = useState(false);
    const [error, setError] = useState('');
    const [allowanceItemKey, setAllowanceItemKey] = useState<string | null>(null);
    const [categoryItemKey, setCategoryItemKey] = useState<string | null>(null);
    const [categoryEditorRevision, setCategoryEditorRevision] = useState(0);
    const categoryMutations = useCategoryMutations(userId, householdId);

    const resolvedAccountId = receiptDraft ? (writableAccounts.some(a => a.id === accountId
        && (a.visibility !== 'Private' || receiptBilling.data?.premium)) ? accountId : '') : accountId || writableAccounts[0]?.id || '';
    const account = writableAccounts.find(item => item.id === resolvedAccountId);
    const forcedVisibility: TransactionVisibility | undefined =
        sharedReceipt ? 'Household' : account?.visibility === 'Private'
            ? 'Private'
            : account?.scope === 'Household'
                ? 'Household'
                : undefined;
    const effectiveVisibility = paymentProtected ? transaction!.visibility : rule ? visibility : forcedVisibility ?? visibility;
    const currency = account?.currency ?? rule?.currency ?? transaction?.currency ?? '';
    const language = i18n.resolvedLanguage ?? i18n.language;

    const wallet = useQuery({ ...personalMoneyQueries.mine(userId, householdId),
        enabled: !rule && kind === 'Expense' });
    const canChargePersonalMoney = !sharedReceipt && !recurring && kind === 'Expense'
        && ((account?.scope === 'Household' && account.visibility === 'Household'
            && account.includeInHouseholdReports && effectiveVisibility === 'Household')
            || (account?.scope === 'Personal' && account.visibility === 'Private'
                && !account.includeInHouseholdReports && effectiveVisibility === 'Private'))
        && wallet.data?.currency === currency;

    function storedPersonalAmount(item: EditorItem): string {
        if (!transaction) return '0';
        const current = sumDecimalAmounts((wallet.data?.entries ?? []).filter(entry =>
            entry.transactionItemId === item.key
            && entry.transactionId === transaction.id
            && (entry.kind === 'PrivateCharge' || entry.kind === 'SharedCharge'))
            .map(entry => entry.amount));
        return current.startsWith('-') ? subtractDecimalAmounts('0', current) : '0';
    }
    function personalAmount(item: EditorItem): string {
        return item.personalAmount ?? storedPersonalAmount(item);
    }
    function hasActiveItemRefunds(item: EditorItem): boolean {
        return (amountToScaled(transaction?.items.find(i => i.id === item.key)?.refundedAmount ?? '0') ?? 0n) > 0n;
    }
    function canManagePersonalMoney(item: EditorItem): boolean {
        if (hasActiveItemRefunds(item) && (amountToScaled(storedPersonalAmount(item)) ?? 0n) === 0n) return false;
        return canChargePersonalMoney || (!recurring && kind === 'Expense'
            && (amountToScaled(storedPersonalAmount(item)) ?? 0n) > 0n);
    }
    function chargeAllItems() {
        if (receiptDraft) setReviewConfirmed(false);
        setItems(current => current.map(item => ({
            ...item, personalAmount: hasActiveItemRefunds(item) ? item.personalAmount : canChargePersonalMoney ? normalizeAmount(item.amount) : '0',
        })));
    }

    const categories = useQuery(transactionQueries.categories(userId, householdId, kind));
    const labels = useQuery(transactionQueries.labels(
        userId,
        householdId,
        resolvedAccountId || undefined,
    ));

    const uncategorizedId = useMemo(
        () => (categories.data ?? []).find(
            category => category.systemKey === 'uncategorized',
        )?.id ?? '',
        [categories.data],
    );

    const availableSuggestions = useMemo(() => (categories.data ?? []).filter(c => !c.isArchived && c.systemKey !== 'uncategorized')
        .map(c => ({ id: c.id, displayName: getCategoryDisplayName(c, t) })), [categories.data, t]);
    const rememberableCategoryIds = useMemo(() => new Set(availableSuggestions.map(category => category.id)), [availableSuggestions]);

    function categoryMemoryIssue(item: EditorItem) {
        if (receiptCategoryMemoryUnavailable(item)) return 'receipts.rememberCategoryZeroNet';
        if (!item.canRememberCategory || !item.originalDescription?.trim()) return 'receipts.rememberCategoryMissingItem';
        if (!receiptDraft?.merchant?.trim() && !merchant.trim()) return 'receipts.rememberCategoryMissingMerchant';
        if (!rememberableCategoryIds.has(item.categoryId)) return 'receipts.rememberCategoryChooseCategory';
        return null;
    }

    const categoryHints = useMemo(() => receiptCategoryHints(items, rememberableCategoryIds), [items, rememberableCategoryIds]);
    function categorySuggestion(item: EditorItem) {
        const repeated = !item.isReceiptDeposit && categoryHints.get(item.originalDescription?.trim().toLowerCase() ?? '');
        return availableSuggestions.find(c => c.id === item.suggestedCategoryId)
            ?? availableSuggestions.find(c => c.id === repeated)
            ?? suggestReceiptCategory(item.description, availableSuggestions);
    }
    const suggestibleItems = items.filter(item => (!item.categoryId || item.categoryId === uncategorizedId) && categorySuggestion(item));
    function applyCategorySuggestions() {
        setReviewConfirmed(false);
        setItems(current => current.map(item => {
            const suggestion = categorySuggestion(item);
            return suggestion && (!item.categoryId || item.categoryId === uncategorizedId)
                ? { ...item, categoryId: suggestion.id } : item;
        }));
    }

    const resolvedItems = useMemo(
        () => items.map(item => ({
            ...item, categoryId: resolveItemCategory(item.categoryId, uncategorizedId),
        })),
        [items, uncategorizedId],
    );

    const resolvedLabelIds = useMemo(() => {
        if (rule || !labels.data) return selectedLabelIds;
        const available = new Set(labels.data.map(label => label.id));
        return selectedLabelIds.filter(id => available.has(id));
    }, [labels.data, selectedLabelIds, rule]);

    const createLabelMutation = useMutation({
        mutationFn: () => createLabel(householdId, {
            name: newLabelName.trim(),
            scope: newLabelScope,
            accountId: newLabelScope === 'Account' ? resolvedAccountId : null,
        }),
        onSuccess: async result => {
            if (receiptDraft) setReviewConfirmed(false);
            setSelectedLabelIds(current =>
                current.includes(result.id) ? current : [...current, result.id]);
            setNewLabelName('');
            setNewLabelScope('Household');
            setNewLabelOpen(false);
            await queryClient.invalidateQueries({
                queryKey: transactionQueryKeys.labels(
                    userId,
                    householdId,
                    resolvedAccountId || undefined,
                ),
            });
        },
    });

    const total = useMemo(() => {
        let sum = 0n;
        for (const item of resolvedItems) {
            const value = amountToScaled(item.amount);
            if (value !== null) sum += value;
        }
        return scaledToAmount(sum);
    }, [resolvedItems]);

    const legacyPersonalTotal = transaction ? (amountToScaled(subtractDecimalAmounts('0', sumDecimalAmounts((wallet.data?.entries ?? [])
        .filter(entry => entry.transactionId === transaction.id && !entry.transactionItemId
            && (entry.kind === 'PrivateCharge' || entry.kind === 'SharedCharge'))
        .map(entry => entry.amount)))) ?? 0n) : 0n;
    const personalTotal = resolvedItems.reduce((sum, item) =>
        sum + (canManagePersonalMoney(item) ? (amountToScaled(personalAmount(item)) ?? 0n) : 0n), legacyPersonalTotal);
    const personalReturned = amountToScaled(sumDecimalAmounts((wallet.data?.entries ?? []).filter(e => e.relatedTransactionId === transaction?.id && (e.kind === 'PrivateRefund' || e.kind === 'SharedRefund')).map(e => e.amount))) ?? 0n;
    const netPersonalTotal = personalTotal > personalReturned ? personalTotal - personalReturned : 0n;
    const allowanceItem = resolvedItems.find(item => item.key === allowanceItemKey);

    function updateItem(key: string, patch: Partial<EditorItem>) {
        if (receiptDraft) setReviewConfirmed(false);
        setItems(current => current.map(item =>
            item.key === key ? {
                ...item,
                ...(patch.categoryId !== undefined && patch.categoryId !== item.categoryId ? { rememberCategory: false } : {}),
                ...patch,
                ...(patch.amount !== undefined && normalizeReceiptAmount(patch.amount) !== '0'
                    ? { reviewedGrossAmount: receiptReviewedGross({ ...item, ...patch }) ?? undefined } : {}),
            } : item));
    }

    function addItem() {
        if (receiptDraft) setReviewConfirmed(false);
        const key = itemKey();
        if (receiptDraft && mobileReceipt) { setMobileReceiptView('all'); setReceiptSearch(''); setReceiptItemKey(key); }
        setItems(current => [...current, {
            key,
            description: '',
            categoryId: receiptDraft ? '' : uncategorizedId,
            amount: '',
            personalAmount: null,
        }]);
    }

    function removeItem(key: string) {
        if (receiptDraft) setReviewConfirmed(false);
        setCheckedItems(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== key)));
        setDiscountTargets(current => Object.fromEntries(Object.entries(current).map(([index, target]) => [index, target === key ? '' : target])));
        setDiscountEligibleItems(current => Object.fromEntries(Object.entries(current).map(([index, ids]) => [index, ids.filter(id => id !== key)])));
        if (receiptItemKey === key) setReceiptItemKey(null);
        setItems(current => current.length === 1
            ? current
            : current.filter(item => item.key !== key));
    }

    function toggleLabel(id: string) {
        if (receiptDraft) setReviewConfirmed(false);
        setSelectedLabelIds(current => current.includes(id)
            ? current.filter(labelId => labelId !== id)
            : [...current, id]);
    }

    const editSnapshot = editorSnapshot({ accountId, kind, merchant, note, activityId, occurredOn, items, selectedLabelIds, visibility, receiptCurrency, reviewedTotal });
    const [initialSnapshot, setInitialSnapshot] = useState(editSnapshot);
    const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
    const [acknowledgedReview, setAcknowledgedReview] = useState(savedReceiptReview);
    const [recoveryOpen, setRecoveryOpen] = useState(false);
    const emergencyKey = sharedReceipt && receiptReviewScanId ? [userId, householdId, receiptReviewScanId].join(':') : '';
    const [identityGeneration] = useState(getIdentityGeneration);
    const [emergencyCopy, setEmergencyCopy] = useState(() => emergencyKey ? readReceiptEmergencyCopy(emergencyKey) : null);
    const [emergencyOpen, setEmergencyOpen] = useState(false);
    const [reviewSaveState, setReviewSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed' | 'conflict'>(savedReceiptReview ? 'saved' : 'idle');
    const reviewSavingDisabled = useRef(false);
    const reviewConflict = useRef(false);
    const reviewVersion = useRef(receiptReviewRevision ?? null);
    const reviewQueue = useRef<Promise<void>>(Promise.resolve());
    const pendingReviewWrites = useRef(0);
    const reviewPayload = receiptReviewScanId ? JSON.stringify({
        schemaVersion: 1, accountId, merchant, note, activityId: sharedReceipt ? '' : activityId, occurredOn, receiptCurrency, reviewedTotal, visibility: sharedReceipt ? 'Household' : visibility,
        items, selectedLabelIds: sharedReceipt ? resolvedLabelIds : selectedLabelIds, checkedItems, discountTargets, discountEligibleItems,
    }) : '';
    const lastSavedPayload = useRef(reviewPayload);
    const latestPayload = useRef(reviewPayload);
    useLayoutEffect(() => { latestPayload.current = reviewPayload; }, [reviewPayload]);
    const persistEmergency = useCallback(() => {
        if (!emergencyKey || !receiptScanVersion || emergencyCopy || identityGeneration !== getIdentityGeneration()
            || reviewSavingDisabled.current) return;
        if (latestPayload.current === lastSavedPayload.current && pendingReviewWrites.current === 0)
            removeReceiptEmergencyCopy(emergencyKey);
        else writeReceiptEmergencyCopy(emergencyKey, receiptScanVersion, reviewVersion.current, latestPayload.current);
    }, [emergencyKey, receiptScanVersion, emergencyCopy, identityGeneration]);
    useEffect(() => { persistEmergency(); }, [reviewPayload, persistEmergency]);
    useEffect(() => {
        if (!sharedReceipt || !receiptReviewScanId || !receiptReviewToken) return;
        const leaving = (event: PageTransitionEvent) => {
            if (event.persisted || identityGeneration !== getIdentityGeneration()) return;
            // Commit the active buffered input before assessing pending changes.
            flushSync(() => (document.activeElement as HTMLElement | null)?.blur());
            persistEmergency();
            // Never release ahead of an outstanding write or ledger submission.
            // If dirty, expiry is safer than making a stale review available.
            if (reviewSavingDisabled.current || operationBusy || receiptReviewLeaseLost
                || pendingReviewWrites.current !== 0 || latestPayload.current !== lastSavedPayload.current) return;
            void receiptReviewApi.changePresence(householdId, receiptReviewScanId, receiptReviewToken, 'release', true)
                .catch(() => undefined);
        };
        window.addEventListener('pagehide', leaving);
        return () => window.removeEventListener('pagehide', leaving);
    }, [sharedReceipt, receiptReviewScanId, receiptReviewToken, householdId, identityGeneration, persistEmergency, operationBusy, receiptReviewLeaseLost]);
    const saveReview = useCallback((payload: string): Promise<void> => {
        if (!receiptReviewScanId || !receiptScanVersion || reviewSavingDisabled.current)
            return reviewQueue.current;
        // A queued save may still change lastSavedPayload. Compare only after
        // earlier writes settle, including when a user reverts an edit.
        pendingReviewWrites.current++;
        const next = reviewQueue.current.then(async () => {
            if (reviewConflict.current || receiptReviewLeaseLost) throw new Error('Receipt review was changed elsewhere.');
            if (reviewSavingDisabled.current) return;
            if (payload === lastSavedPayload.current) {
                if (latestPayload.current === payload && reviewVersion.current) setReviewSaveState('saved');
                return;
            }
            setReviewSaveState('saving');
            const result = await receiptReviewApi.save(householdId, receiptReviewScanId, receiptScanVersion,
                reviewVersion.current, JSON.parse(payload) as SavedReceiptReview, receiptReviewToken);
            reviewVersion.current = result.version;
            lastSavedPayload.current = payload;
            setAcknowledgedReview(JSON.parse(payload) as SavedReceiptReview);
            setLastSavedAt(result.updatedAt);
            if (latestPayload.current === payload) setReviewSaveState('saved');
        }).catch(reason => {
            if (reviewConflict.current || receiptReviewLeaseLost || reason instanceof ApiError && (reason.status === 409 || reason.status === 404)) {
                reviewConflict.current = true;
                setReviewSaveState('conflict');
            } else setReviewSaveState('failed');
            throw reason;
        }).finally(() => {
            pendingReviewWrites.current--;
            persistEmergency();
        });
        reviewQueue.current = next.catch(() => undefined);
        return next;
    }, [householdId, receiptReviewScanId, receiptScanVersion, receiptReviewToken, receiptReviewLeaseLost, persistEmergency]);
    useEffect(() => {
        if (!receiptReviewScanId || reviewSavingDisabled.current || receiptReviewLeaseLost || receiptReviewReconnecting) return;
        const timer = window.setTimeout(() => { void saveReview(reviewPayload).catch(() => undefined); }, 600);
        return () => window.clearTimeout(timer);
    }, [receiptReviewScanId, reviewPayload, saveReview, receiptReviewLeaseLost, receiptReviewReconnecting]);
    useEffect(() => {
        if (!receiptReviewScanId || receiptReviewLeaseLost || receiptReviewReconnecting || reviewSaveState !== 'failed') return;
        const timer = window.setTimeout(() => void saveReview(latestPayload.current).catch(() => undefined), 3000);
        return () => window.clearTimeout(timer);
    }, [receiptReviewScanId, receiptReviewLeaseLost, receiptReviewReconnecting, reviewSaveState, saveReview]);
    async function dismissReview(afterSave: () => void | Promise<void> = onCancel) {
        if (closingReview) return;
        if (receiptReviewLeaseLost || reviewConflict.current) { setRecoveryOpen(true); return; }
        if (!receiptReviewScanId) { afterSave(); return; }
        (document.activeElement as HTMLElement | null)?.blur();
        setClosingReview(true);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        try { await saveReview(latestPayload.current); await afterSave(); }
        catch { setReviewSaveState(reviewConflict.current ? 'conflict' : 'failed'); }
        finally { setClosingReview(false); }
    }
    async function refreshAfterRefund(origin: 'refund' | 'payment' = 'refund', outcomeUnknown = false) {
        if (!transaction) return;
        setRefreshKind(origin);
        setRefreshUnknown(outcomeUnknown);
        setRefundRefresh('pending');
        const detailKey = transactionQueryKeys.detail(userId, householdId, transaction.id);
        const walletQuery = personalMoneyQueries.mine(userId, householdId);
        const sameKey = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((value, index) => value === b[index]);
        try {
            // A background response must not replace this explicit post-write read.
            await Promise.all([
                queryClient.cancelQueries({ queryKey: detailKey, exact: true }),
                queryClient.cancelQueries({ queryKey: walletQuery.queryKey, exact: true }),
            ]);
            const [saved] = await Promise.all([
                getTransaction(householdId, transaction.id),
                queryClient.fetchQuery({ ...walletQuery, staleTime: 0, retry: false }),
                queryClient.invalidateQueries({ predicate: query => !sameKey(query.queryKey, detailKey)
                    && !sameKey(query.queryKey, walletQuery.queryKey) }),
            ]);
            const values = {
                accountId: saved.accountId, kind: saved.kind, merchant: saved.merchant ?? '', note: saved.note ?? '',
                activityId: saved.activityId ?? '', occurredOn: saved.occurredOn, items: savedEditorItems(saved),
                selectedLabelIds: saved.labels.map(label => label.id), visibility: saved.visibility,
                receiptCurrency: '', reviewedTotal: '',
            };
            // Only our own refund action resets a clean draft. Background updates
            // retain the original revision and still fail safely on a stale save.
            setTransaction(saved);
            setAccountId(values.accountId); setKind(values.kind); setMerchant(values.merchant); setNote(values.note);
            setActivityId(values.activityId); setOccurredOn(values.occurredOn); setItems(values.items);
            setSelectedLabelIds(values.selectedLabelIds); setVisibility(values.visibility);
            setReceiptCurrency(''); setReviewedTotal(''); setAllowanceItemKey(null); setExpandedItems(new Set());
            setNewLabelOpen(false); setNewLabelName(''); setError('');
            setInitialSnapshot(editorSnapshot(values));
            queryClient.setQueryData(detailKey, saved);
            setRefundRefresh('idle');
        } catch {
            // The money write already succeeded. Retry only this read, never the refund.
            setRefundRefresh('failed');
        }
    }
    const validReceiptAmount = (value: string) => {
        const normalized = normalizeReceiptAmount(value);
        return normalized !== null && normalized !== '0' && !normalized.startsWith('-');
    };
    const validReviewedItem = (item: EditorItem) => validReceiptAmount(item.amount)
        || (normalizeReceiptAmount(item.amount) === '0' && !!(item.reviewedGrossAmount || item.originalAmount)
            && normalizeReceiptAmount(item.reviewedGrossAmount || item.originalAmount || '') !== '0'
            && normalizeReceiptAmount(item.discountAmount || '') === '-' + normalizeReceiptAmount(item.reviewedGrossAmount || item.originalAmount || ''));
    const difference = receiptDraft && validReceiptAmount(reviewedTotal) && resolvedItems.every(validReviewedItem)
        ? subtractDecimalAmounts(total, normalizeReceiptAmount(reviewedTotal)!) : null;
    const manualReceipt = !receiptDraft && !transaction && !rule && !recurring && kind === 'Expense';
    const extractedDiscounts = receiptDraft?.lines.filter(line => line.kind === 'Discount')
        ?? (manualReceipt ? manualDiscounts.map(row => ({ description: row.description, amount: row.amount.trim()
            ? '-' + row.amount.trim().replace(/^-/, '') : null })) : []);
    const manualGross = sumDecimalAmounts(items.map(item => subtractDecimalAmounts(
        normalizeReceiptAmount(item.amount) || '0', normalizeReceiptAmount(item.discountAmount || '0') || '0')));
    const manualTargetTotal = sumDecimalAmounts([manualGross, ...extractedDiscounts.map(line => normalizeReceiptAmount(line.amount ?? '') || '0')]);
    const discountReviewTotal = receiptDraft ? reviewedTotal : manualTargetTotal;
    const discountCurrency = receiptDraft ? receiptCurrency : currency;
    const discountReview = receiptDiscountReview(items, extractedDiscounts, discountTargets, discountEligibleItems,
        discountReviewTotal, discountCurrency, manualReceipt);
    const { hasAssignedDiscounts, canAssignDiscounts, discountTarget, discountEligibility, discountProposal,
        allocationOutdated, discountAssignmentsChanged } = discountReview;
    const manualDiscountSignature = JSON.stringify([manualDiscounts, extractedDiscounts.map((_, index) => discountTarget(index)),
        extractedDiscounts.map((_, index) => discountEligibility(index)), discountCurrency]);
    const manualPending = manualReceipt && manualDiscounts.length > 0
        && (manualDiscountSignature !== manualDiscountApplied || allocationOutdated);
    const invalidReviewedItems = receiptDraft ? resolvedItems.flatMap((item, index) => {
        const reasons = [
            !item.description.trim() && t('receipts.ux.missingName'),
            !items[index].categoryId && t('receipts.ux.missingCategory'),
            !validReviewedItem(item) && t('receipts.ux.invalidAmount'),
        ].filter(Boolean);
        return reasons.length ? [{ key: item.key, index, name: item.description || t('transactionManagement.itemDescription'), reasons }] : [];
    }) : [];
    const reviewCorrectionsComplete = !!receiptDraft && invalidReviewedItems.length === 0 && difference === '0'
        && !!resolvedAccountId && !!occurredOn && receiptCurrency === currency && discountReview.complete;
    const receiptValid = receiptDraft
        ? reviewConfirmed && discountReview.complete && receiptCurrency === currency && receiptReconciles(reviewedTotal, resolvedItems)
            && invalidReviewedItems.length === 0
        : !manualPending && (!manualReceipt || !manualDiscounts.length || resolvedItems.every(validReviewedItem));
    const reviewLayout = !!receiptDraft || manualReceipt;
    const pendingDiscountEdits = discountAssignmentsChanged
        && (Object.keys(discountTargets).length > 0 || Object.keys(discountEligibleItems).length > 0);
    const itemCheckSignature = (item: EditorItem) => receiptItemCheckSignature(item, receiptCurrency);
    const unresolved = new Set(invalidReviewedItems.map(item => item.key));
    const itemNeedsReview = (item: EditorItem) => unresolved.has(item.key);
    const attentionItems = receiptDraft ? resolvedItems.filter(itemNeedsReview) : [];
    const checkedCount = receiptDraft ? items.filter(item => receiptItemChecked(item, receiptCurrency, checkedItems)).length : 0;
    const explained = !!receiptDraft && !hasAssignedDiscounts && canAssignDiscounts
        && discountsExplainDifference(difference, extractedDiscounts);
    const visibleReceiptEntries = resolvedItems.map((item, index) => ({ item, index })).filter(({ item, index }) =>
        !mobileReceipt || !receiptDraft || item.key === receiptItemKey || ((mobileReceiptView !== 'attention' || itemNeedsReview(item))
        && (receiptSearch.trim() === '' || `${index + 1} ${item.description} ${item.originalDescription || ''}`
            .toLocaleLowerCase().includes(receiptSearch.trim().toLocaleLowerCase()))));
    const nextReviewItem = (key: string) => {
        const index = resolvedItems.findIndex(item => item.key === key);
        return [...resolvedItems.slice(index + 1), ...resolvedItems.slice(0, index)].find(item => itemNeedsReview(item));
    };
    const dirty = Boolean(receiptEvidence && !receiptDraft) && (editSnapshot !== initialSnapshot || pendingDiscountEdits);
    const [confirmClose, setConfirmClose] = useState(false);
    function dismiss() { if (dirty) setConfirmClose(true); else void dismissReview(); }
    useEffect(() => {
        if (!dirty && !(receiptReviewScanId && reviewPayload !== lastSavedPayload.current)) return;
        const warn = (event: BeforeUnloadEvent) => {
            if (!dirty && latestPayload.current === lastSavedPayload.current && pendingReviewWrites.current === 0) return;
            event.preventDefault(); event.returnValue = '';
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty, receiptReviewScanId, reviewPayload]);

    function submittedAmount(value: string) {
        // Keep receipt validation and all monetary request fields on the same
        // canonical representation, including item-level allowance allocations.
        return receiptDraft ? normalizeReceiptAmount(value) ?? normalizeAmount(value) : normalizeAmount(value);
    }

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        if (busy || refundLocked || receiptReviewLeaseLost || receiptReviewReconnecting || reviewConflict.current) return;
        setError('');

        if (!receiptValid) { setError(t('receipts.reconcileHelp')); return; }
        if (!resolvedAccountId || !occurredOn || resolvedItems.length === 0) {
            setError(t('transactionManagement.formInvalid'));
            return;
        }

        // Zero-net lines remain in review as evidence but are not ledger items.
        const postingItems = receiptDraft || manualReceipt
            ? resolvedItems.filter(item => !(normalizeReceiptAmount(item.amount) === '0' && validReviewedItem(item)))
            : resolvedItems;
        const mappedItems = postingItems.map(item => ({
            existingItemId: transaction?.items.some(old => old.id === item.key) ? item.key : null,
            description: item.description.trim(),
            categoryId: item.categoryId,
            amount: submittedAmount(item.amount),
            personalMoneyAmount: paymentProtected ? null : canManagePersonalMoney(item) ? item.personalAmount === null
                ? null : submittedAmount(item.personalAmount) : null,
        }));

        const invalidItem = mappedItems.some(item =>
            !item.description
            || !item.categoryId
            || !/^\d+(?:\.\d{1,4})?$/.test(item.amount)
            || Number(item.amount) <= 0);

        if (invalidItem || amountToScaled(total) === 0n ||
            mappedItems.some(item => item.personalMoneyAmount !== null &&
                (amountToScaled(item.personalMoneyAmount) === null ||
                (amountToScaled(item.personalMoneyAmount) ?? 0n) > (amountToScaled(item.amount) ?? 0n)))) {
            setError(receiptDraft && invalidReviewedItems.length
                ? t('receipts.ux.invalidItemsNumbered', { items: invalidReviewedItems.map(item => `${item.index + 1}. ${item.name}: ${item.reasons.join(', ')}`).join('; ') })
                : t('transactionManagement.itemsInvalid'));
            return;
        }

        setSubmitting(true);
        try {
            if (recurring && onSaveRecurring) {
                await onSaveRecurring({
                    accountId: resolvedAccountId, kind, visibility: effectiveVisibility,
                    name: scheduleName.trim(), categoryId: mappedItems[0].categoryId, amount: total,
                    items: mappedItems.map(({ description, categoryId, amount }) => ({ description, categoryId, amount })),
                    labelIds: resolvedLabelIds, merchant: merchant.trim() || null, note: note.trim() || null,
                    activityId: activityId || null, startsOn: occurredOn, ...timing,
                    isPaused: paused, isStopped: stopped, expectedVersion: rule?.version,
                    reimbursement: kind === 'Expense' && reimbursement ? { ...reimbursement, destinationAccountId: reimbursement.destinationAccountId || resolvedAccountId } : null,
                });
                return;
            }
            const remembered = postingItems.flatMap((item, itemIndex) => item.rememberCategory
                && item.receiptLineIndex !== undefined && !categoryMemoryIssue(item)
                ? [{ lineIndex: item.receiptLineIndex, itemIndex }] : []);
            const save = onSaveReceipt ? (request: TransactionInputDto) => onSaveReceipt(request, receiptCurrency, submittedAmount(reviewedTotal), remembered, reviewVersion.current) : onSave;
            if (onSaveReceipt) await saveReview(latestPayload.current);
            await save?.({
                accountId: resolvedAccountId,
                kind,
                visibility: effectiveVisibility,
                merchant: merchant.trim() || null,
                note: note.trim() || null,
                occurredOn,
                items: mappedItems,
                labelIds: resolvedLabelIds,
                chargePersonalMoney: false,
                reimbursement: !transaction && !receiptDraft && !receiptEvidence && kind === 'Expense' && reimbursement ? { ...reimbursement, destinationAccountId: reimbursement.destinationAccountId || resolvedAccountId } : null,
                activityAssignment: activityId !== (transaction?.activityId ?? '')
                    ? { activityId: activityId || null, expectedVersion: transaction?.activityAssignmentVersion ?? emptyAssignmentVersion }
                    : null,
            }, transaction?.updatedAt);
            if (onSaveReceipt) {
                reviewSavingDisabled.current = true;
                if (emergencyKey) removeReceiptEmergencyCopy(emergencyKey);
            }
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t('errors.genericDescription'));
        } finally { setSubmitting(false); }
    }


    const labelFields = <>
                {!resolvedAccountId && <p className="text-sm">{t('receipts.labelsChooseAccount')}</p>}
                {labels.isSuccess && !labels.data.length && <p className="text-xs">{t('transactionManagement.noLabelsYet')}</p>}
                <div className="flex flex-wrap gap-2">
                    {(labels.data ?? []).map(label => <AverioButton key={label.id} aria-pressed={resolvedLabelIds.includes(label.id)}
                        disabled={busy} onClick={() => toggleLabel(label.id)}
                        className={resolvedLabelIds.includes(label.id) ? 'border-emerald-500! bg-emerald-500/10!' : ''}>
                        {resolvedLabelIds.includes(label.id) ? '✓ ' : ''}{label.name}
                    </AverioButton>)}
                    {!newLabelOpen && <AverioButton disabled={busy || !resolvedAccountId} onClick={() => { createLabelMutation.reset(); setNewLabelOpen(true); }}>
                        + {t('transactionManagement.addNewLabel')}
                    </AverioButton>}
                </div>
                {newLabelOpen && <div className="grid gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                    <AverioField>{t('transactionManagement.newLabel')}<AverioInput value={newLabelName} maxLength={40} autoFocus
                        disabled={busy || createLabelMutation.isPending} onChange={e => setNewLabelName(e.target.value)} placeholder={t('transactionManagement.labelPlaceholder')} /></AverioField>
                    <AverioField>{t('transactionManagement.labelScope')}<AverioSelect aria-label={t('transactionManagement.labelScope')} value={newLabelScope} disabled={busy || createLabelMutation.isPending} onChange={e => setNewLabelScope(e.target.value as LabelScope)}>
                        <option value="Household">{t('transactionManagement.householdLabel')}</option><option value="Account">{t('transactionManagement.accountLabel')}</option>
                    </AverioSelect></AverioField>
                    <div className="flex flex-wrap gap-2">
                        <AverioButton disabled={busy || createLabelMutation.isPending || !newLabelName.trim() || !resolvedAccountId} onClick={() => createLabelMutation.mutate()}>
                            {t(createLabelMutation.isPending ? 'transactionManagement.creatingLabel' : 'transactionManagement.createLabel')}
                        </AverioButton>
                        <AverioButton disabled={busy || createLabelMutation.isPending} onClick={() => { createLabelMutation.reset(); setNewLabelName(''); setNewLabelScope('Household'); setNewLabelOpen(false); }}>{t('common.actions.cancel')}</AverioButton>
                    </div>
                    {createLabelMutation.isError && <p role="alert">{createLabelMutation.error.message}</p>}
                </div>}
    </>;
    const merchantField = <AverioField>{t('transactionManagement.merchant')}<AverioInput value={merchant} maxLength={160} disabled={busy}
        placeholder={t('transactionManagement.merchantPlaceholder')} onChange={e => setMerchant(e.target.value)} /></AverioField>;
    const selectedLabelNames = resolvedLabelIds.map(id => labels.data?.find(label => label.id === id)?.name);
    const notesSummary = [
        ...selectedLabelNames.filter((name): name is string => !!name),
        labels.isSuccess && selectedLabelNames.some(name => !name) ? t('transactionManagement.labelsUnavailable') : '',
        note.trim() ? note : '',
    ].filter(Boolean).join(' · ');
    const activitySummary = activityId
        ? activities.data?.find(activity => activity.id === activityId)?.name ?? t('activities.unavailable')
        : t('activities.none');

    function jumpToReceiptSection(heading: HTMLHeadingElement | null) {
        heading?.scrollIntoView({ block: 'start' });
        heading?.focus({ preventScroll: true });
    }

    function openInvalidItem(key: string) {
        if (mobileReceipt) {
            setMobileReceiptView('all'); setReceiptSearch(''); setReceiptItemKey(key);
        } else {
            setExpandedItems(current => new Set(current).add(key));
            requestAnimationFrame(() => {
                const heading = document.getElementById(key + '-heading');
                heading?.scrollIntoView({ block: 'center' }); heading?.focus({ preventScroll: true });
            });
        }
    }

    function openReviewedTotal() {
        if (receiptTotalDetails.current) receiptTotalDetails.current.open = true;
        const input = receiptTotalDetails.current?.querySelector('input');
        input?.scrollIntoView({ block: 'center' }); input?.focus({ preventScroll: true });
    }

    const receiptDiscountEditor = canAssignDiscounts && <ReceiptDiscountEditor items={items} discounts={extractedDiscounts}
        targets={extractedDiscounts.map((_, index) => discountTarget(index))}
        eligible={extractedDiscounts.map((_, index) => discountEligibility(index))}
        proposal={discountProposal} reviewedTotal={reviewedTotal} assigned={hasAssignedDiscounts} pending={discountAssignmentsChanged}
        busy={busy} currency={receiptCurrency} language={language} mobile={mobileReceipt}
        categoryName={id => getCategoryDisplayName((categories.data ?? []).find(category => category.id === id)
            ?? { name: '', systemKey: null }, t) || t('receipts.ux.checkCategory')}
        onTarget={(index, target) => { setDiscountTargets(current => ({ ...current, [index]: target })); setReviewConfirmed(false); }}
        onEligible={(index, keys) => { setDiscountEligibleItems(current => ({ ...current, [index]: keys })); setReviewConfirmed(false); }}
        onApply={() => {
            if (!discountProposal) return;
            setDiscountTargets(Object.fromEntries(extractedDiscounts.map((_, index) => [index, discountTarget(index)])));
            setDiscountEligibleItems(Object.fromEntries(extractedDiscounts.flatMap((_, index) =>
                discountTarget(index) === receiptDiscountScope ? [[index, discountEligibility(index)]] : [])));
            setItems(discountProposal.map(item => receiptCategoryMemoryUnavailable(item) ? { ...item, rememberCategory: false } : item)); setReviewConfirmed(false);
        }} />;

    const showDetails = () => jumpToReceiptSection(receiptDetailsHeading.current);
    const showTotals = () => jumpToReceiptSection(receiptTotalHeading.current);
    const showDiscounts = () => {
        if (mobileReceipt) setMobileReceiptView('discounts');
        jumpToReceiptSection(mobileReceipt ? receiptItemsHeading.current : receiptTotalHeading.current);
    };
    const showItems = () => {
        setReceiptSearch('');
        setMobileReceiptView('all');
        jumpToReceiptSection(receiptItemsHeading.current);
    };
    const tasks = [
        { label: t(resolvedAccountId ? 'receipts.guide.details' : 'receipts.ux.chooseAccount'),
            done: !!resolvedAccountId && !!occurredOn && receiptCurrency === currency, action: 'details' },
        ...(extractedDiscounts.length ? [{ label: t('receipts.guide.discounts'), done: discountReview.complete,
            action: 'discounts' }] : []),
        { label: t('receipts.guide.items'), done: !attentionItems.length,
            action: 'items' },
        ...(!explained ? [{ label: t('receipts.ux.reviewTotal'), done: difference === '0',
            action: 'total' }] : []),
    ];
    const remaining = tasks.filter(task => !task.done);
    const nextTask = remaining[0] ?? { label: t('receipts.guide.consent'), action: 'consent' };
    function navigateReview(action: string) {
        switch (action) {
            case 'details': return showDetails();
            case 'discounts': return showDiscounts();
            case 'items': return attentionItems.length ? openInvalidItem(attentionItems[0].key) : showItems();
            case 'total': if (!validReceiptAmount(reviewedTotal)) return openReviewedTotal();
        }
        showTotals();
    }
    const checklist = <div className="grid gap-1 text-sm">
        {tasks.map(task => <button key={task.label} type="button"
            className="flex min-h-11 items-center gap-2 rounded-xl px-2 text-left hover:bg-emerald-500/10"
            onClick={() => { setChecklistOpen(false); requestAnimationFrame(() => navigateReview(task.action)); }}>
            <span className="text-emerald-700 dark:text-emerald-300">{task.done ? '✓' : '○'}</span>
            {task.label}<span className="ml-auto">›</span>
        </button>)}
        <p className="text-xs">{t('receipts.reviewLease.optionalInspection', { checked: checkedCount, total: items.length })}</p>
    </div>;

    return <><AverioDialog open wide extraWide={!!receiptComparison} compactActions={reviewLayout} title={t(receiptDraft ? 'receipts.review' : rule ? 'recurring.edit' : transaction ? 'transactionManagement.edit' : initialRecurring ? 'recurring.add' : 'transactionManagement.add')}
        closeLabel={t('common.actions.close')} busy={operationBusy} onDismiss={dismiss}
        actions={<>
            {receiptDraft && <div className="flex w-full min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs min-[601px]:mr-auto min-[601px]:block min-[601px]:w-auto min-[601px]:text-sm" role="status">
                <strong className="min-[601px]:block min-[601px]:text-lg"><span className="max-[600px]:block max-[600px]:font-normal">{t('receipts.itemsTotal')} </span>{receiptCurrency ? formatDecimalAmount(total, receiptCurrency, language) : total}</strong>
                <button type="button" className="min-h-9 font-semibold text-emerald-700 dark:text-emerald-300"
                    aria-haspopup="dialog" onClick={() => setChecklistOpen(true)}>
                    {remaining.length ? t('receipts.guide.remaining') + ' · ' + remaining.length : t('receipts.guide.checklist')} ▴
                </button>
                {receiptReviewLeaseLost && <span role="alert" className="w-full text-red-700 dark:text-red-300">{t('receipts.reviewLease.lost')}</span>}
                {receiptReviewScanId && !receiptReviewLeaseLost && reviewSaveState !== 'idle' && <span className={reviewSaveState === 'failed' || reviewSaveState === 'conflict' ? 'text-red-700 dark:text-red-300' : 'text-slate-600 dark:text-slate-300'}>{t('receipts.autoSave.' + reviewSaveState)}</span>}
                {receiptReviewScanId && receiptReviewReconnecting && <span role="status" className="w-full text-amber-800 dark:text-amber-200">{t('receipts.reviewLease.reconnecting')}</span>}
                {emergencyCopy && <AverioButton disabled={operationBusy} onClick={() => setEmergencyOpen(true)}>{t('receipts.reviewLease.emergencyTitle')}</AverioButton>}
                {lastSavedAt && <span className="block text-xs">{t('receipts.reviewLease.savedAt', { time: new Date(lastSavedAt).toLocaleTimeString(language) })}</span>}
                {receiptReviewScanId && (receiptReviewLeaseLost || reviewSaveState === 'conflict') && <AverioButton disabled={operationBusy} onClick={() => setRecoveryOpen(true)}>{t('receipts.reviewLease.recover')}</AverioButton>}
            </div>}
            {!receiptDraft && <div className={reviewLayout ? 'mr-auto min-w-0 text-xs min-[601px]:text-sm' : 'mr-auto hidden min-w-0 text-sm min-[601px]:block'} role="status">
                <span className="block">{t(refundProtected ? 'itemRefunds.net' : recurring ? 'recurring.amount' : 'transactionManagement.total')}</span>
                <strong className="block text-lg">{currency ? formatDecimalAmount(subtractDecimalAmounts(total, refundedTotal), currency, language) : total}</strong>
            </div>}
            {transaction && onArchive && transaction.status === 'Posted' && <AverioButton disabled={busy || refundLocked}
                onClick={() => {
                    if (window.confirm(t(transaction.isArchived ? 'transactionManagement.restoreConfirm' : 'transactionManagement.archiveConfirm')))
                        void onArchive(!transaction.isArchived, transaction.updatedAt).catch(reason =>
                            setError(reason instanceof Error ? reason.message : t('errors.genericDescription')));
                }}>{t(transaction.isArchived ? 'transactionManagement.restore' : 'transactionManagement.archive')}</AverioButton>}
            {transaction && onVoid && transaction.status === 'Posted' && <AverioButton variant="danger" disabled={busy || refundLocked || paymentProtected || refundedTotal !== '0'} onClick={() => {
                if (window.confirm(t('transactionManagement.voidConfirm'))) {
                    void onVoid(transaction.updatedAt).catch(reason => setError(reason instanceof Error ? reason.message : t('errors.genericDescription')));
                }
            }}>{t('transactionManagement.void')}</AverioButton>}
            {(!receiptDraft || !mobileReceipt) && receiptPhotoAction}
            {(!receiptDraft || !mobileReceipt) && <AverioButton disabled={busy} onClick={dismiss}>{t('common.actions.cancel')}</AverioButton>}
            {receiptDraft && (!reviewCorrectionsComplete || !reviewConfirmed) ?
                <AverioButton variant="primary" data-review-next="" className="max-[600px]:w-full" onClick={() => navigateReview(nextTask.action)}
                    disabled={busy || receiptReviewReconnecting || reviewSaveState === 'conflict'}>
                    {nextTask.label} →
                </AverioButton> :
            <AverioButton type="submit" form="transaction-editor" variant={stopped ? 'danger' : 'primary'}
                className={reviewLayout ? 'max-[600px]:min-w-0 max-[600px]:flex-1' : ''}
                disabled={busy || refundLocked || receiptReviewLeaseLost || receiptReviewReconnecting || reviewSaveState === 'conflict' || !receiptValid || !resolvedAccountId || (!!receiptDraft && (!occurredOn || resolvedItems.some(item => !item.description.trim() || !validReviewedItem(item)))) || (Boolean(receiptDraft) && (accounts.isError || owners.isError || categories.isError || !receiptBilling.data)) || writableAccounts.length === 0 || categories.isPending || (stopped && !stopConsent)}>
                {t(busy ? 'transactionManagement.saving' : receiptDraft ? 'receipts.confirm' : recurring ? 'recurring.save' : 'transactionManagement.save')}
            </AverioButton>}
        </>}>
        <div className={receiptComparison ? 'grid items-start gap-5 lg:grid-cols-[minmax(260px,0.85fr)_minmax(0,1.6fr)]' : ''}>
        {receiptComparison && <aside aria-label={t('receipts.imageAlt')} className="hidden lg:sticky lg:top-0 lg:grid lg:max-h-[65dvh] lg:gap-3 lg:overflow-auto">
            {receiptComparison}
            {receiptDraft && <AverioCard><h3 className="font-bold">{t('receipts.guide.checklist')}</h3>{checklist}</AverioCard>}
        </aside>}
        {paymentProtected && <AverioCard role="status" className="mb-4 grid gap-2" id="payment-protection">
            <h3 className="font-semibold">{t('transactionManagement.paymentProtection.title')}</h3>
            <p className="text-sm">{t('transactionManagement.paymentProtection.locked')}</p>
            <p className="text-sm">{t('transactionManagement.paymentProtection.allowed')}</p>
        </AverioCard>}
        {transaction && <ItemRefundsPanel userId={userId} householdId={householdId} transaction={transaction} disabled={busy || refundLocked} hasUnsavedChanges={editSnapshot !== initialSnapshot} onChanged={unknown => refreshAfterRefund('refund', unknown)} />}
        {transaction && <div inert={refundLocked}><ReimbursementsPanel className="mb-4" userId={userId} householdId={householdId} transactionId={transaction.id} sourceTransaction={transaction} hasUnsavedChanges={editSnapshot !== initialSnapshot} onChanged={unknown => refreshAfterRefund('payment', unknown)} /></div>}
        {refundLocked && <div role={refundRefresh === 'failed' ? 'alert' : 'status'} className="mb-4 grid gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <p>{t((refreshKind === 'payment' ? 'transactionManagement.paymentProtection.' : 'itemRefunds.') + (refreshUnknown ? (refundRefresh === 'failed' ? 'unknownRefreshFailed' : 'unknownRefreshing') : (refundRefresh === 'failed' ? 'refreshFailed' : 'refreshing')))}</p>
            {refundRefresh === 'failed' && <div><AverioButton onClick={() => void refreshAfterRefund(refreshKind, refreshUnknown)}>{t('itemRefunds.retryRefresh')}</AverioButton></div>}
        </div>}
        <form id="transaction-editor" inert={refundLocked || !!receiptReviewLeaseLost || reviewSaveState === 'conflict'} className="grid gap-4" onSubmit={submit}
            onChangeCapture={event => {
                setError('');
                // Any edited field invalidates the reviewed intent, including
                // account changes that also change visibility or allocations.
                if (receiptDraft && !(event.target instanceof HTMLInputElement
                    && event.target.name === 'receipt-review-confirmation')) setReviewConfirmed(false);
            }}>
            {manualReceipt && <AverioCard className="grid gap-2 max-[600px]:p-3!">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <strong className="min-w-0 wrap-anywhere">{merchant || t('transactionManagement.add')}</strong>
                    <strong>{currency ? formatDecimalAmount(total, currency, language) : total}</strong>
                </div>
                <p className="text-xs">{formatDateInput(occurredOn, language) || t('receipts.ux.checkDate')} · {account?.name || t('receipts.ux.chooseAccount')}</p>
                <nav aria-label={t('receipts.review')} className="flex gap-2 overflow-x-auto pb-1">
                    <AverioButton className="shrink-0" onClick={() => jumpToReceiptSection(receiptDetailsHeading.current)}>{t('receipts.ux.jumpDetails')}</AverioButton>
                    <AverioButton className="shrink-0" onClick={() => jumpToReceiptSection(receiptItemsHeading.current)}>{t('receipts.ux.jumpItems')}</AverioButton>
                    <AverioButton className="shrink-0" onClick={() => jumpToReceiptSection(receiptTotalHeading.current)}>{t('receipts.ux.jumpTotal')}</AverioButton>
                </nav>
            </AverioCard>}
            {receiptDraft && <AverioCard className="grid gap-1 max-[600px]:order-first max-[600px]:p-2! min-[601px]:gap-2">
                <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-1">
                    {mobileReceipt && <button type="button" className="min-h-8 min-w-8 text-emerald-700 dark:text-emerald-300"
                        aria-label={t(sharedReceipt ? 'receipts.reviewShared' : 'receipts.reviewPrivate')} aria-haspopup="dialog"
                        onClick={() => setChecklistOpen(true)}>
                        <svg viewBox="0 0 24 24" className="mx-auto size-4" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="5" y="10" width="14" height="11" rx="3" /><path d={sharedReceipt ? 'M8 10V7a4 4 0 0 1 8 0' : 'M8 10V7a4 4 0 0 1 8 0v3'} />
                        </svg>
                    </button>}
                    <strong className="mr-auto min-w-0 wrap-anywhere min-[601px]:text-lg">{merchant || t('receipts.receipt')}</strong>
                    <span className="font-semibold">{receiptCurrency && validReceiptAmount(reviewedTotal)
                        ? formatDecimalAmount(normalizeReceiptAmount(reviewedTotal)!, receiptCurrency, language) : reviewedTotal || '—'}</span>
                </div>
                <p className="text-xs min-[601px]:text-sm">{formatDateInput(occurredOn, language) || t('receipts.ux.checkDate')} · {account?.name || t('receipts.ux.chooseAccount')}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                    {t('receipts.guide.categories')} {items.filter(item => item.categoryId).length}/{items.length}
                    {extractedDiscounts.length > 0 && <> · {t('receipts.guide.matched')} {discountReview.included ? extractedDiscounts.length : discountReview.appliedCount}/{extractedDiscounts.length}</>}
                </p>
                {explained && <p className="text-xs text-sky-800 dark:text-sky-200">{t('receipts.guide.explained')}</p>}
                <p className="hidden text-xs min-[601px]:block">{t(effectiveVisibility === 'Private' ? 'transactionManagement.private' : 'transactionManagement.household')}</p>

                {receiptReviewScanId && !mobileReceipt && <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className={sharedReceipt ? 'font-semibold text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-slate-300'}>
                        {t(sharedReceipt ? 'receipts.reviewShared' : 'receipts.reviewPrivate')}
                    </span>
                    {onShareReceiptReview && <AverioButton disabled={busy || reviewSaveState === 'conflict'}
                        onClick={() => void dismissReview(onShareReceiptReview)}>{t('receipts.saveAndShareReview')}</AverioButton>}
                </div>}
                {sharedReceipt && !receiptReviewLeaseLost && <div className="grid gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-2 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                        <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                        {t('receipts.reviewLease.editing')}
                    </div>
                    {receiptReviewRequestedBy && <div className="flex flex-wrap items-center justify-between gap-2" role="status">
                        <span>{owners.data?.members.find(member => member.householdMemberId === receiptReviewRequestedBy)?.displayName
                            ? t('receipts.reviewLease.requestReceived', { name: owners.data.members.find(member => member.householdMemberId === receiptReviewRequestedBy)?.displayName })
                            : t('receipts.reviewLease.requestUnknown')}</span>
                        <AverioButton disabled={busy || receiptReviewReconnecting || reviewSaveState === 'conflict'} onClick={() => void dismissReview(onHandOverReview)}>{t('receipts.reviewLease.handover')}</AverioButton>
                    </div>}
                </div>}

                <nav aria-label={t('receipts.review')} className="mt-1 hidden flex-wrap items-center gap-2 min-[601px]:flex">
                    <AverioButton onClick={() => jumpToReceiptSection(receiptDetailsHeading.current)}>{t('receipts.ux.jumpDetails')}</AverioButton>
                    <AverioButton onClick={() => jumpToReceiptSection(receiptItemsHeading.current)}>{t('receipts.ux.jumpItems')}</AverioButton>
                    <AverioButton onClick={() => jumpToReceiptSection(receiptTotalHeading.current)}>{t('receipts.ux.jumpTotal')}</AverioButton>
                    <InfoPopover label={t('receipts.review')}>{t('receipts.reviewHelp')}</InfoPopover>
                </nav>
                {mobileReceipt && <nav aria-label={t('receipts.ux.mobileSections')} className="flex justify-between gap-1 border-t border-slate-200 text-xs font-semibold dark:border-slate-700">
                    <button type="button" className="min-h-10" onClick={showItems}>{t('receipts.ux.jumpItems')} <span aria-hidden="true">({items.length})</span></button>
                    <button type="button" className="min-h-10" onClick={showDetails}>{t('receipts.ux.jumpDetails')}</button>
                    <button type="button" className="min-h-10" onClick={showTotals}>{t('receipts.ux.jumpTotal')}</button>
                    {receiptPhotoAction}
                </nav>}
            </AverioCard>}
            {receiptEvidence && <AverioCard className="grid gap-3">
                {receiptEvidence}
            </AverioCard>}
            {receiptDraft && [accounts, owners, categories, receiptBilling].map((query, index) => query.isError && <AverioCard key={index} className="grid gap-2">
                <p role="alert" className="text-sm text-red-700 dark:text-red-300">{query.error.message}</p>
                <div><AverioButton disabled={query.isFetching} onClick={() => void query.refetch()}>{t('receipts.retry')}</AverioButton></div>
            </AverioCard>)}
            {!receiptDraft && categories.isError && <AverioCard className="grid gap-2">
                <p role="alert" className="text-red-700 dark:text-red-300">{categories.error.message}</p>
                <div><AverioButton disabled={categories.isFetching} onClick={() => void categories.refetch()}>{t('common.actions.retry')}</AverioButton></div>
            </AverioCard>}
            {transaction && personalRelation && <div className="rounded-xl border border-emerald-400/30 bg-emerald-50 p-3 dark:bg-emerald-950/30">
                <p className="mb-2 text-xs font-semibold">{t('personalMoney.relationDetails')}</p>
                <PersonalMoneyRelationBadge relation={personalRelation} detail />
                <p className="mt-2 text-xs">{t('personalMoney.transactionLinkHelp')}</p>
            </div>}

            <AverioCard className="grid gap-4">
                <div><h3 ref={reviewLayout ? receiptDetailsHeading : undefined} tabIndex={reviewLayout ? -1 : undefined} className="scroll-mt-2 font-bold" aria-label={t(reviewLayout ? 'receipts.detailsStep' : 'transactionManagement.basics')}>{t(reviewLayout ? 'receipts.detailsStep' : 'transactionManagement.basics')} <InfoPopover label={t('transactionManagement.basics')}>{t('transactionManagement.basicsHelp')}</InfoPopover></h3></div>
                {!receiptDraft && <fieldset className="flex gap-3" aria-describedby={paymentProtected ? "payment-protection" : undefined} disabled={busy || !!rule || refundProtected || paymentProtected}>
                    <legend className="sr-only">{t('transactionManagement.type')}</legend>
                    {(['Income', 'Expense'] as const).map(value => <label key={value}
                        className={'flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 font-semibold ' + (kind === value ? 'border-emerald-500 bg-emerald-500/10' : 'border-slate-200 dark:border-slate-700')}>
                        <input type="radio" name="kind" value={value} disabled={refundProtected || paymentProtected || busy} checked={kind === value} className="accent-emerald-500" onChange={() => { setKind(value); setItems(current => current.map(i => ({ ...i, personalAmount: null }))); }} />
                        {t(value === 'Income' ? 'transactionManagement.income' : 'transactionManagement.expense')}
                    </label>)}
                </fieldset>}
                {!receiptDraft && merchantField}
                <div className="grid gap-4 sm:grid-cols-2">
                    {receiptDraft && <>
                    <AverioField>{t('receipts.currency')}<AverioSelect required aria-label={t('receipts.currency')} value={receiptCurrency} disabled={busy}
                        onChange={event => { setReceiptCurrency(event.target.value); setAccountId(''); setReviewConfirmed(false); setItems(current => current.map(i => ({ ...i, personalAmount: null }))); }}>
                        <option value="">{t('receipts.chooseCurrency')}</option>
                        {!['EUR', 'USD', 'HUF'].includes(receiptCurrency) && receiptCurrency && <option value={receiptCurrency} disabled>{receiptCurrency}</option>}
                        {['EUR', 'USD', 'HUF'].map(code => <option key={code}>{code}</option>)}
                    </AverioSelect></AverioField>
                    </>}
                    {receiptDraft ? <ReceiptAccountSelect accounts={writableAccounts} value={resolvedAccountId}
                        premium={receiptBilling.data?.premium ?? false} disabled={busy || receiptBilling.isPending || receiptBilling.isError}
                        onChange={id => { setAccountId(id); setReviewConfirmed(false); setItems(current => current.map(i => ({ ...i, personalAmount: null }))); }} />
                        : <AverioField>{t('transactionManagement.account')}<AverioSelect aria-label={t('transactionManagement.account')} value={resolvedAccountId} aria-describedby={paymentProtected ? "payment-protection" : undefined} disabled={busy || !!rule || refundProtected || paymentProtected} required onChange={e => { setAccountId(e.target.value); setItems(current => current.map(i => ({ ...i, personalAmount: null }))); }}>
                        <option value="" disabled>{t('transactionManagement.account')}</option>
                        {writableAccounts.map(a => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}
                    </AverioSelect></AverioField>}
                    {receiptDraft && accounts.isSuccess && owners.isSuccess && writableAccounts.length === 0 && <span className="text-sm">{t('receipts.noAccount')}</span>}
                    {receiptDraft && receiptBilling.isPending && <span role="status" className="text-sm">{t('common.status.loading')}</span>}
                    {receiptDraft ? <div className="grid min-w-0 gap-[7px]">
                        <AverioField htmlFor={dateInputId}>{t('transactionManagement.date')}</AverioField>
                        <AverioDateInput id={dateInputId} value={occurredOn} required disabled={busy}
                            calendarLabel={t('receipts.ux.openCalendar')} onChange={setOccurredOn} />
                    </div> : <AverioField>{t(recurring ? 'recurring.starts' : 'transactionManagement.date')}<AverioInput type="date" value={occurredOn} required aria-describedby={paymentProtected ? "payment-protection" : undefined} disabled={busy || !!rule || refundProtected || paymentProtected}
                        min={recurring && !rule ? new Date().toISOString().slice(0, 10) : undefined} onChange={e => setOccurredOn(e.target.value)} /></AverioField>}
                </div>
                {receiptDraft && merchantField}
            </AverioCard>
            <AverioCard className={receiptDraft && mobileReceipt ? 'order-[-1] grid min-w-0 gap-3 border-0! p-0! shadow-none!' : reviewLayout ? 'grid gap-3 min-[601px]:gap-4' : 'grid gap-4'}>
                <div className={receiptDraft && mobileReceipt ? 'sr-only' : 'flex flex-wrap items-start justify-between gap-3'}>
                    <div><h3 ref={reviewLayout ? receiptItemsHeading : undefined} tabIndex={reviewLayout ? -1 : undefined} className="scroll-mt-2 font-bold" aria-label={t(reviewLayout ? 'receipts.itemsStep' : 'transactionManagement.items')}>{t(reviewLayout ? 'receipts.itemsStep' : 'transactionManagement.items')} <InfoPopover label={t('transactionManagement.items')}>{t('transactionManagement.itemsHelp')}</InfoPopover></h3></div>
                    {(!receiptDraft || !mobileReceipt) && <div className="flex flex-wrap gap-2">
                        <AverioButton disabled={busy || paymentProtected || resolvedItems.length >= 100} onClick={addItem}>+ {t('transactionManagement.addItem')}</AverioButton>
                    </div>}
                </div>
                {!receiptDraft && kind === 'Expense' && resolvedItems.some(canManagePersonalMoney) && <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                    <ConceptIcon name="savings" /><span>{t('personalMoney.itemCharge')}</span>
                    <InfoPopover label={t('personalMoney.itemCharge')}>{t('transactionManagement.personalItemHelp')}</InfoPopover>
                </div>}
                {receiptDraft && !mobileReceipt && <div className="flex flex-wrap items-center gap-2">
                    <AverioButton disabled={busy || categories.isPending || categories.isError || suggestibleItems.length === 0} onClick={applyCategorySuggestions}>{t('receipts.ux.applyCategories', { count: suggestibleItems.length })}</AverioButton>
                    {!mobileReceipt && <AverioButton onClick={() => setExpandedItems(new Set(items.map(item => item.key)))}>{t('receipts.ux.editAll')}</AverioButton>}
                    <InfoPopover label={t('receipts.itemsStep')}>{t('receipts.ux.categoriesHelp')}</InfoPopover>
                </div>}
                {receiptDraft && receiptDraft.lines.some(line => line.kind === 'Discount') && !mobileReceipt && <p className="text-sm" role="status">{t(items.some(item => item.discountAmount) ? 'receipts.discountsSuggested' : 'receipts.discountsManual')}</p>}
                {receiptDraft && mobileReceipt && <div className="grid gap-2">
                    <div className="grid grid-flow-col auto-cols-fr gap-1" role="group" aria-label={t('receipts.ux.mobileSections')}>
                        <AverioButton aria-pressed={mobileReceiptView === 'attention'} className={'min-w-0! px-1! text-xs! whitespace-normal! wrap-anywhere ' + (mobileReceiptView === 'attention' ? 'border-emerald-500! bg-emerald-500/10!' : '')}
                            onClick={() => setMobileReceiptView('attention')}>{t('receipts.ux.attentionTab', { count: attentionItems.length })}</AverioButton>
                        <AverioButton aria-pressed={mobileReceiptView === 'all'} className={'min-w-0! px-1! text-xs! whitespace-normal! wrap-anywhere ' + (mobileReceiptView === 'all' ? 'border-emerald-500! bg-emerald-500/10!' : '')}
                            onClick={() => setMobileReceiptView('all')}>{t('receipts.ux.allItemsTab')}</AverioButton>
                        {extractedDiscounts.length > 0 && <AverioButton aria-pressed={mobileReceiptView === 'discounts'} className={'min-w-0! px-1! text-xs! whitespace-normal! wrap-anywhere ' + (mobileReceiptView === 'discounts' ? 'border-emerald-500! bg-emerald-500/10!' : '')}
                            onClick={() => setMobileReceiptView('discounts')}>{t('receipts.ux.discountsTab', { count: extractedDiscounts.length })}</AverioButton>}
                    </div>
                    <div className="flex min-w-0 items-center gap-2 empty:hidden">
                        {mobileReceiptView !== 'discounts' && <div className="min-w-0 flex-1"><AverioField><span className="sr-only">{t('receipts.ux.searchItems')}</span>
                        <AverioInput type="search" value={receiptSearch} onChange={event => setReceiptSearch(event.target.value)}
                            placeholder={t('receipts.ux.searchItems')} disabled={busy} />
                    </AverioField></div>}
                        {suggestibleItems.length > 0 && <AverioButton className="max-w-[52%] px-2! text-xs! whitespace-normal!"
                            disabled={busy || categories.isPending || categories.isError} onClick={applyCategorySuggestions}>
                            {t('receipts.ux.applyCategories', { count: suggestibleItems.length })}
                        </AverioButton>}
                    </div>
                </div>}
                {receiptDraft && mobileReceipt && mobileReceiptView === 'discounts' && (receiptDiscountEditor
                    || <p role="status" className="text-sm">{t('receipts.ux.discountsAlreadyIncluded')}</p>)}
                <div aria-hidden="true" className={(receiptDraft ? 'hidden' : 'hidden sm:grid') + " gap-3 text-[13px] font-semibold sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,.8fr)_44px]"}>
                    <span>{t('transactionManagement.itemDescription')}</span>
                    <span>{t('transactionManagement.category')}</span>
                    <span>{t('transactionManagement.amount')} · {currency}</span>
                </div>
                {(!mobileReceipt || mobileReceiptView !== 'discounts') && visibleReceiptEntries.map(({ item, index }) => {
                    const invalid = !!receiptDraft && (!validReviewedItem(item) || !item.description.trim() || !items[index].categoryId);
                    const expanded = !mobileReceipt && (expandedItems.has(item.key) || invalid);
                    const sheetOpen = !!receiptDraft && mobileReceipt && receiptItemKey === item.key;
                    const checkSignature = itemCheckSignature(item);
                    const checked = !expanded && !sheetOpen && checkedItems[item.key] === checkSignature;
                    const ItemContainer = reviewLayout ? AverioCard : 'div';
                    function markItemChecked() {
                        setCheckedItems(current => ({ ...current, [item.key]: checkSignature }));
                    }
                    const itemFields = (!receiptDraft || expanded || sheetOpen) && (
                        <div className={"grid grid-cols-[minmax(0,1fr)_44px] items-end gap-3 sm:items-start sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,.8fr)_44px] " + (receiptDraft ? "" : "border-b border-slate-200 pb-3 dark:border-slate-700")}>
                            <div className="col-span-2 sm:col-span-1"><label htmlFor={item.key + '-description'} className={receiptDraft ? "mb-[7px] block h-5 text-[13px] font-semibold" : "mb-[7px] block text-[13px] font-semibold sm:sr-only"}>{t('transactionManagement.itemDescription')}</label>{receiptDraft ? <BufferedReceiptInput id={item.key + '-description'} required value={item.description} maxLength={160} disabled={busy}
                                onCommit={description => updateItem(item.key, { description })} placeholder={t('transactionManagement.itemDescriptionPlaceholder')} /> : <AverioInput id={item.key + '-description'} required value={item.description} maxLength={160} disabled={busy}
                                onChange={e => updateItem(item.key, { description: e.target.value })} placeholder={t('transactionManagement.itemDescriptionPlaceholder')} />}
                                {item.originalDescription && <p className="mt-1 break-words text-xs text-slate-600 dark:text-slate-300">{t('receipts.originalLine', { description: item.originalDescription })}</p>}
                                {item.originalAmount && normalizeReceiptAmount(item.originalAmount) !== receiptReviewedGross(item) && <p className="text-xs text-slate-600 dark:text-slate-300">{t('receipts.printedPrice', { amount: item.originalAmount })}</p>}
                                {item.discountAmount && <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">{t('receipts.discountApplied', { gross: receiptReviewedGross(item) ?? '—', discount: item.discountAmount })}</p>}
                            </div>
                            <div className="col-span-2 min-w-0 sm:col-span-1"><span className={receiptDraft ? "mb-[7px] block h-5 text-[13px] font-semibold" : "mb-[7px] block text-[13px] font-semibold sm:hidden"}>{t('transactionManagement.category')}</span>
                                <CategoryPicker categories={categories.data ?? []} value={receiptDraft ? items[index].categoryId : item.categoryId}
                                    fallback={transaction?.items.find(old => old.id === item.key && old.categoryId === item.categoryId)}
                                    disabled={busy || categories.isPending || categories.isError} label={t('transactionManagement.category')} onChange={categoryId => updateItem(item.key, { categoryId })}
                                    onCreate={kind === 'Refund' ? undefined : () => setCategoryItemKey(item.key)} />
                                {receiptDraft && (() => {
                                    const supplied = availableSuggestions.find(c => c.id === item.suggestedCategoryId);
                                    const suggestion = categorySuggestion(item);
                                    const memoryIssue = categoryMemoryIssue(item);
                                    return <>
                                    {suggestion && suggestion.id !== item.categoryId ? <AverioButton disabled={busy} className="mt-2 text-xs"
                                        onClick={() => updateItem(item.key, { categoryId: suggestion.id })}>{t('receipts.suggestion', { category: suggestion.displayName })}</AverioButton> : null}
                                    {supplied && supplied.id !== item.categoryId && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t(item.categorySuggestionSource === 'HouseholdRule' ? 'receipts.householdRuleSuggestion' : 'receipts.modelCategorySuggestion')}</p>}
                                    <div className="mt-2 flex items-center gap-1">
                                        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm">
                                            <input type="checkbox" className="size-5 shrink-0 accent-emerald-500" aria-describedby={item.key + '-remember-help'}
                                                checked={!!item.rememberCategory && !memoryIssue}
                                                disabled={busy || !!memoryIssue}
                                                onChange={event => updateItem(item.key, { rememberCategory: event.target.checked })} />
                                            <span>{t('receipts.rememberCategory')}</span>
                                        </label>
                                        <InfoPopover label={t('receipts.rememberCategory')} id={item.key + '-remember-help'}>
                                            {t(memoryIssue ?? 'receipts.rememberCategoryHelp')}
                                        </InfoPopover>
                                    </div>
                                    {memoryIssue === 'receipts.rememberCategoryZeroNet' && <p role="status" className="text-xs text-slate-600 dark:text-slate-300">{t(memoryIssue)}</p>}
                                    </>;
                                })()}
                            </div>
                            <div className="min-w-0">
                                <label htmlFor={item.key + '-amount'} className={receiptDraft ? "mb-[7px] block h-5 text-[13px] font-semibold" : "mb-[7px] block text-[13px] font-semibold sm:sr-only"}>{t('transactionManagement.amount')} · {receiptDraft ? receiptCurrency : currency}</label>
                                <div className="flex min-w-0 gap-1">
                                    {receiptDraft ? <BufferedReceiptInput id={item.key + '-amount'} className="min-w-0" required
                                        aria-invalid={!!receiptDraft && !validReviewedItem(item)}
                                        aria-describedby={receiptDraft && !validReviewedItem(item) ? item.key + '-amount-error' : undefined} inputMode="decimal" value={item.amount} disabled={busy || paymentProtected || !!(initialTransaction ?? transaction)?.items.some(i => i.id === item.key && i.refundedAmount !== undefined && i.refundedAmount !== '0')}
                                        onCommit={amount => updateItem(item.key, { amount })} placeholder="0.00" /> : <AverioInput id={item.key + '-amount'} className="min-w-0" required inputMode="decimal" value={item.amount} disabled={busy || paymentProtected} onChange={e => updateItem(item.key, { amount: e.target.value })} placeholder="0.00" />}
                                    {canManagePersonalMoney(item) && <AverioButton size="icon" disabled={busy || paymentProtected} aria-haspopup="dialog"
                                        aria-label={t('personalMoney.itemCharge') + ' · ' + (item.description || index + 1)}
                                        aria-describedby={item.key + '-personal-amount'}
                                        className={(amountToScaled(personalAmount(item)) ?? 0n) > 0n
                                            ? 'shrink-0 border-emerald-500! bg-emerald-100! text-emerald-800! dark:bg-emerald-950! dark:text-emerald-200!'
                                            : 'shrink-0'}
                                        onClick={() => setAllowanceItemKey(item.key)}><ConceptIcon name="savings" /></AverioButton>}
                                </div>
                                {canManagePersonalMoney(item) &&
                                    <span id={item.key + '-personal-amount'} className={(amountToScaled(personalAmount(item)) ?? 0n) > 0n ? 'mt-1 block text-xs font-semibold text-emerald-800 dark:text-emerald-200' : 'sr-only'}>{t('personalMoney.itemChargeAmount')}: {formatDecimalAmount(scaledToAmount(amountToScaled(personalAmount(item)) ?? 0n), currency, language)}</span>}
                                {receiptDraft && !validReviewedItem(item) && <p id={item.key + '-amount-error'} className="mt-1 text-xs text-red-700 dark:text-red-300">{t('receipts.invalidItemAmount')}</p>}
                            </div>
                            <div className={receiptDraft ? "flex items-end justify-end sm:pt-[27px]" : "flex items-end justify-end"}><AverioButton size="icon" className="text-red-700! hover:bg-red-50! dark:text-red-400! dark:hover:bg-red-950/40!" title={t('transactionManagement.removeItem')} disabled={busy || paymentProtected || resolvedItems.length === 1 || !!transaction?.items.find(i => i.id === item.key)?.hasRefundHistory} onClick={() => removeItem(item.key)}
                                aria-label={t('transactionManagement.removeItem') + ' ' + (index + 1)}><ConceptIcon name="close" /></AverioButton></div>
                        </div>
                    );
                    return <ItemContainer key={item.key} data-receipt-item={receiptDraft ? item.key : undefined} data-receipt-checked={receiptDraft ? checked : undefined}
                        className={reviewLayout ? 'p-0! ' + (checked ? 'border-emerald-400! bg-emerald-50! dark:border-emerald-700! dark:bg-emerald-950/40!' : expanded ? 'ring-1 ring-primary-500/50' : '') : undefined}>
                    {receiptDraft && mobileReceipt && <div className="flex min-h-14 items-center gap-2 px-2 py-1">
                        <div className="min-w-0 flex-1">
                            <p id={item.key + '-heading'} tabIndex={-1} className="truncate font-semibold" title={item.description}>
                                <span className="mr-2 text-slate-500 dark:text-slate-400">{index + 1}.</span>{item.description || t('transactionManagement.itemDescription')}
                            </p>
                            <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                                {!items[index].categoryId ? t('receipts.guide.chooseCategory') : item.categoryId === uncategorizedId ? t('receipts.ux.checkCategory') : getCategoryDisplayName((categories.data ?? []).find(c => c.id === item.categoryId)
                                    ?? { name: '', systemKey: null }, t) || t('receipts.ux.checkCategory')}
                            </p>
                            {item.discountAmount && <p className="truncate text-xs text-emerald-700 dark:text-emerald-300">
                                {t('receipts.ux.discountRowSaving', { amount: receiptCurrency
                                    ? formatDecimalAmount(item.discountAmount.replace(/^-/, ''), receiptCurrency, language)
                                    : item.discountAmount.replace(/^-/, '') })}
                                {' · '}{[...new Set(item.receiptDiscountIndices ?? [])].map(discountIndex => extractedDiscounts[discountIndex]?.description).filter(Boolean).join(', ')}
                            </p>}
                            {canManagePersonalMoney(item) && (amountToScaled(personalAmount(item)) ?? 0n) > 0n &&
                                <p className="truncate text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                                    {t('personalMoney.itemChargeAmount')}: {formatDecimalAmount(scaledToAmount(amountToScaled(personalAmount(item)) ?? 0n), currency, language)}
                                </p>}
                            {checked && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">{t('receipts.ux.checked')}</p>}
                            {invalid && (!validReviewedItem(item) || !item.description.trim()) && <p className="text-xs text-amber-800 dark:text-amber-200">{t('receipts.ux.checkItem')}</p>}
                        </div>
                        <div className="flex max-w-[55%] items-center justify-end gap-2 text-right text-xs wrap-anywhere">
                            <strong>{validReviewedItem(item) && receiptCurrency ? formatDecimalAmount(normalizeReceiptAmount(item.amount)!, receiptCurrency, language) : item.amount || '—'}</strong>
                            <AverioButton disabled={busy} aria-haspopup="dialog" onClick={() => setReceiptItemKey(item.key)}>{t('receipts.ux.edit')}</AverioButton>
                        </div>
                    </div>}
                    {receiptDraft && !mobileReceipt && <div className={"flex items-start justify-between gap-3 rounded-t-[14px] p-3 sm:p-4 " + (expanded ? "border-b border-primary-500/25 bg-primary-500/10" : "")}>
                        <div className="min-w-0">
                            <p id={item.key + '-heading'} tabIndex={-1} className="break-words font-semibold"><span aria-hidden="true" className="mr-2 inline-flex size-6 items-center justify-center rounded-full bg-slate-100 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">{index + 1}</span>{item.description || t('transactionManagement.itemDescription')}</p>
                            <p className="text-xs">{item.categoryId === uncategorizedId ? t('receipts.ux.checkCategory') : getCategoryDisplayName((categories.data ?? []).find(c => c.id === item.categoryId) ?? { name: '', systemKey: null }, t) || t('receipts.ux.checkCategory')}</p>
                            {checked && <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100">
                                <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="m4 10 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                                {t('receipts.ux.checked')}
                            </span>}
                            {!expanded && canManagePersonalMoney(item) && (amountToScaled(personalAmount(item)) ?? 0n) > 0n &&
                                <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">{t('personalMoney.itemChargeAmount')}: {formatDecimalAmount(scaledToAmount(amountToScaled(personalAmount(item)) ?? 0n), currency, language)}</p>}
                            {item.discountAmount && <p className="text-xs text-emerald-700 dark:text-emerald-300">{t('receipts.ux.netCalculation', { gross: receiptReviewedGross(item) ?? '—', discount: item.discountAmount.replace(/^-/, ''), net: normalizeReceiptAmount(item.amount) ?? '—' })}</p>}
                            {item.receiptDiscountAmount && item.receiptDiscountAmount !== '0' && <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                                {t('receipts.ux.voucherShare')}: {formatDecimalAmount(item.receiptDiscountAmount, receiptCurrency || 'EUR', language)}
                            </p>}
                            {(!validReviewedItem(item) || !item.description.trim() || !items[index].categoryId) && <p className="text-sm text-amber-800 dark:text-amber-200">{t('receipts.ux.checkItem')}</p>}
                        </div>
                        <div className="max-w-[50%] text-right break-words"><strong>{validReviewedItem(item) ? (receiptCurrency ? formatDecimalAmount(normalizeReceiptAmount(item.amount)!, receiptCurrency, language) : item.amount) : '—'}</strong>
                            {mobileReceipt ? <AverioButton className="ml-2" disabled={busy} aria-haspopup="dialog"
                                onClick={() => setReceiptItemKey(item.key)}>{t('receipts.ux.edit')}</AverioButton>
                            : <AverioButton className="ml-2" disabled={busy || expanded && invalid}
                                aria-expanded={expanded} aria-controls={item.key + '-fields'} onClick={() => {
                                    if (expanded) markItemChecked();
                                    setExpandedItems(current => { const next = new Set(current); if (expanded) next.delete(item.key); else next.add(item.key); return next; });
                                }}>{t(expanded ? 'receipts.ux.done' : 'receipts.ux.edit')}</AverioButton>}
                        </div>
                    </div>}
                    {sheetOpen ? <AverioDialog open animated title={t('receipts.ux.editItem')}
                        closeLabel={t('common.actions.close')} onDismiss={() => {
                            (document.activeElement as HTMLElement | null)?.blur();
                            setReceiptItemKey(null);
                        }}
                        actions={<>
                            {receiptPhotoAction}
                            {nextReviewItem(item.key) && <AverioButton disabled={busy || invalid} onClick={() => {
                                const next = nextReviewItem(item.key);
                                if (!next) return;
                                markItemChecked();
                                setReceiptItemKey(next.key);
                            }}>{t('receipts.ux.nextReviewItem')}</AverioButton>}
                            <AverioButton variant="primary" disabled={busy || invalid} onClick={() => {
                                markItemChecked();
                                setReceiptItemKey(null);
                            }}>{t('receipts.ux.done')}</AverioButton>
                        </>}>
                        {receiptReviewLeaseLost && <p role="alert">{t('receipts.reviewLease.lost')}</p>}
                        {receiptReviewRequestedBy && !receiptReviewLeaseLost && <p role="status">{t('receipts.reviewLease.requestUnknown')}</p>}
                        <div inert={!!receiptReviewLeaseLost || reviewSaveState === 'conflict'}>{itemFields}</div>
                    </AverioDialog> : <div id={item.key + '-fields'} className={reviewLayout ? 'p-3 sm:p-4' : undefined}
                        role={receiptDraft ? 'group' : undefined} aria-labelledby={receiptDraft ? item.key + '-heading' : undefined}
                        hidden={!!receiptDraft && !expanded}>
                        {itemFields}
                    </div>}
                    </ItemContainer>;
                })}
                {receiptDraft && mobileReceipt && mobileReceiptView !== 'discounts' && visibleReceiptEntries.length === 0 &&
                    <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                        {t(receiptSearch.trim() ? 'receipts.ux.noSearchResults' : 'receipts.ux.allItemsChecked')}
                    </p>}
                {receiptDraft && mobileReceipt && mobileReceiptView !== 'discounts' && <AverioButton disabled={busy || paymentProtected || resolvedItems.length >= 100} onClick={addItem}>+ {t('transactionManagement.addItem')}</AverioButton>}
                {!recurring && kind === 'Expense' && wallet.isError && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{t('personalMoney.loadError')}</p>}
                <div ref={manualReceipt ? receiptTotalHeading : undefined} tabIndex={manualReceipt ? -1 : undefined} className={'scroll-mt-2 flex flex-wrap justify-between gap-3 font-bold ' + (kind === 'Income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400')}>
                    <span>{t(refundProtected ? 'itemRefunds.net' : recurring ? 'recurring.amount' : 'transactionManagement.total')}</span>
                    <strong>{kind === 'Income' ? '+' : '−'}{currency ? formatDecimalAmount(subtractDecimalAmounts(total, refundedTotal), currency, language) : total}</strong>
                </div>
                {!recurring && kind === 'Expense' && (legacyPersonalTotal > 0n || canChargePersonalMoney || resolvedItems.some(canManagePersonalMoney)) &&
                    <div className="flex flex-wrap justify-between gap-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                        <span>{t('personalMoney.totalMyAllocations')}</span>
                        <output aria-label={t('personalMoney.totalMyAllocations')} aria-live="polite">{formatDecimalAmount(scaledToAmount(netPersonalTotal), currency, language)}</output>
                    </div>}
            </AverioCard>
            {manualReceipt && <AverioCard className="grid gap-3">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1"><h3 className="font-bold">{t('receipts.ux.manualDiscounts')}</h3>
                        <InfoPopover label={t('receipts.ux.manualDiscounts')}>{t('receipts.ux.manualDiscountsHelp')}</InfoPopover></div>
                    <AverioButton disabled={busy || manualDiscounts.length >= 100} onClick={() => {
                        setManualDiscounts(current => [...current, { description: '', amount: '' }]);
                    }}>{t('receipts.ux.addManualDiscount')}</AverioButton>
                </div>
                {manualDiscounts.map((row, index) => <div key={index} className="grid gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-[1fr_8rem_auto]">
                    <AverioField>{t('receipts.ux.manualDiscountName')}<AverioInput value={row.description} maxLength={160} disabled={busy}
                        onChange={event => setManualDiscounts(current => current.map((entry, i) => i === index ? { ...entry, description: event.target.value } : entry))} /></AverioField>
                    <AverioField>{t('receipts.ux.manualDiscountAmount')}<AverioInput value={row.amount} inputMode="decimal" disabled={busy}
                        onChange={event => setManualDiscounts(current => current.map((entry, i) => i === index ? { ...entry, amount: event.target.value } : entry))} /></AverioField>
                    <AverioButton disabled={busy} onClick={() => {
                        setItems(current => current.map(item => ({ ...item,
                            amount: item.discountAmount ? subtractDecimalAmounts(normalizeReceiptAmount(item.amount) || '0', item.discountAmount) : item.amount,
                            discountAmount: '', productDiscountAmount: '', receiptDiscountAmount: '', receiptDiscountIndices: [], receiptLevelDiscountIndices: [],
                        })));
                        setDiscountTargets({}); setDiscountEligibleItems({}); setManualDiscountApplied('');
                        setManualDiscounts(current => current.filter((_, i) => i !== index));
                    }}>{t('receipts.ux.removeManualDiscount')}</AverioButton>
                </div>)}
                {manualDiscounts.length > 0 && (!manualDiscounts.every(row => row.description.trim() && validReceiptAmount(row.amount))
                    ? <p role="status" className="text-sm text-amber-800 dark:text-amber-200">{t('receipts.ux.manualDiscountIncomplete')}</p>
                    : <ReceiptDiscountEditor items={items} discounts={extractedDiscounts} reviewedTotal={discountReviewTotal}
                        targets={extractedDiscounts.map((_, index) => discountTarget(index))}
                        eligible={extractedDiscounts.map((_, index) => discountEligibility(index))}
                        proposal={discountProposal} assigned={hasAssignedDiscounts} pending={manualPending} busy={busy}
                        currency={currency} language={language}
                        categoryName={id => getCategoryDisplayName((categories.data ?? []).find(category => category.id === id)
                            ?? { name: '', systemKey: null }, t) || t('receipts.ux.checkCategory')}
                        onTarget={(index, target) => setDiscountTargets(current => ({ ...current, [index]: target }))}
                        onEligible={(index, keys) => setDiscountEligibleItems(current => ({ ...current, [index]: keys }))}
                        onApply={() => {
                            if (!discountProposal) return;
                            setDiscountTargets(Object.fromEntries(extractedDiscounts.map((_, index) => [index, discountTarget(index)])));
                            setDiscountEligibleItems(Object.fromEntries(extractedDiscounts.flatMap((_, index) =>
                                discountTarget(index) === receiptDiscountScope ? [[index, discountEligibility(index)]] : [])));
                            setItems(discountProposal);
                            setManualDiscountApplied(manualDiscountSignature);
                        }} />)}
            </AverioCard>}
            {!receiptDraft && <AverioCard className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <AverioField className="min-w-0 flex-1">{t('transactionManagement.visibility')}<AverioSelect aria-label={t('transactionManagement.visibility')} value={effectiveVisibility}
                        disabled={busy || refundProtected || paymentProtected || (forcedVisibility !== undefined && (!rule || visibility === forcedVisibility))} onChange={e => setVisibility(e.target.value as TransactionVisibility)}>
                        <option value="Household" disabled={forcedVisibility === 'Private'}>{t('transactionManagement.household')}</option>
                        <option value="Private" disabled={forcedVisibility === 'Household'}>{t('transactionManagement.private')}</option>
                    </AverioSelect></AverioField>
                    {paymentProtected && <InfoPopover label={t('transactionManagement.visibility')}>{t('transactionManagement.paymentProtection.visibilityHelp')}</InfoPopover>}
                </div>
                {effectiveVisibility === 'Private' && <p className="text-xs">{t('transactionManagement.privateHelp')}</p>}
                {recurring && <p className="text-xs">{t('recurring.privacyHelp')}</p>}
            </AverioCard>}
            {!receiptDraft && <h3 className="font-bold">{t('transactionManagement.additionalDetails')}</h3>}
            {labels.isLoading && <p role="status">{t('common.status.loading')}</p>}
            {labels.isError && <div role="alert"><p>{labels.error.message}</p><AverioButton disabled={busy || labels.isFetching} onClick={() => void labels.refetch()}>{t('receipts.retry')}</AverioButton></div>}
            {!receiptDraft && <AverioDisclosure title={t('transactionManagement.notesAndLabels')} summary={notesSummary}
                help={<InfoPopover label={t('transactionManagement.notesAndLabels')}>{t('transactionManagement.notesAndLabelsHelp')}</InfoPopover>}>
                <AverioField>{t('transactionManagement.note')}<AverioTextarea aria-label={t('transactionManagement.note')} value={note} maxLength={500} disabled={busy} onChange={e => setNote(e.target.value)} placeholder={t('transactionManagement.notePlaceholder')} /></AverioField>
                <div className="grid gap-3"><span className="font-semibold">{t('transactionManagement.labels')}</span>{labelFields}</div>
            </AverioDisclosure>}
            {receiptDraft && <AverioDisclosure title={t('transactionManagement.labels')} summary={t('receipts.optionalLabels')}>
                {labelFields}
            </AverioDisclosure>}
            {!sharedReceipt && <AverioDisclosure title={t('activities.activity')} defaultOpen={!!activityId} summary={activitySummary}
                help={<InfoPopover label={t('activities.activity')}>{t('activities.privateHelp')}</InfoPopover>}>
                <ActivitySelect userId={userId} householdId={householdId} value={activityId} onChange={setActivityId} disabled={busy} />
                <p className="text-xs">{t('activities.privateHelp')}</p>
            </AverioDisclosure>}
            {!transaction && onSaveRecurring && <AverioDisclosure title={t('recurring.makeRecurring')} defaultOpen={recurring} summary={recurring ? scheduleName || t('personalMoney.extraConfigured') : undefined}
                help={<InfoPopover label={t('recurring.makeRecurring')}>{t('recurring.creationHelp')}</InfoPopover>}>
                        {!rule && onSave && <label className="flex min-h-11 items-center gap-3 font-semibold">
                            <input type="checkbox" className="size-4 accent-emerald-500" checked={recurring} disabled={busy}
                                onChange={e => { setRecurring(e.target.checked); setItems(current => current.map(i => ({ ...i, personalAmount: null }))); }} />{t('recurring.makeRecurring')}
                        </label>}
                        {recurring && <>
                            <AverioField>{t('recurring.name')}<AverioInput required maxLength={100} value={scheduleName} disabled={busy} onChange={e => setScheduleName(e.target.value)} /></AverioField>
                            <RecurringTimingFields value={{ ...timing, startsOn: occurredOn }} onChange={patch => setTiming(current => ({ ...current, ...patch }))} busy={busy} anchorLocked={!!rule} showStart={false} />
                            {rule && <>
                                <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-4 accent-emerald-500" checked={paused} disabled={busy} onChange={e => setPaused(e.target.checked)} />{t('recurring.pause')}</label>
                                <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-4 accent-red-600" checked={stopped} disabled={busy} onChange={e => { setStopped(e.target.checked); setStopConsent(false); }} />{t('recurring.stop')}</label>
                                {stopped && <div className="rounded-xl border border-red-300 p-3"><p>{t('recurring.stopHelp')}</p><label className="mt-2 flex min-h-11 items-center gap-3"><input type="checkbox" required checked={stopConsent} disabled={busy} onChange={e => setStopConsent(e.target.checked)} />{t('recurring.stopConfirm')}</label></div>}
                            </>}
                        </>}
                    </AverioDisclosure>}

            {(recurring || (!transaction && !receiptDraft && !receiptEvidence)) && kind === 'Expense' && <AverioDisclosure title={t('reimbursements.settings')} defaultOpen={!!reimbursement} summary={reimbursement?.provider || (reimbursement ? t('personalMoney.extraConfigured') : undefined)}
                help={<InfoPopover label={t('reimbursements.settings')}>{t('reimbursements.externalHelp')}</InfoPopover>}>
                <ReimbursementFields embedded userId={userId} householdId={householdId} limitToPayment={!recurring} allowUnavailableDestination={!!rule && (paused || stopped) && reimbursement?.destinationAccountId === rule.reimbursement?.destinationAccountId} value={reimbursement} onChange={setReimbursement} accounts={accounts.data ?? []} currency={currency} paymentAmount={total} sourceAccountId={resolvedAccountId} busy={busy} />
            </AverioDisclosure>}
            {receiptDraft && <AverioDisclosure title={t('transactionManagement.detailsPrivacy')} defaultOpen={false} summary={t(effectiveVisibility === 'Private' ? 'transactionManagement.private' : 'transactionManagement.household') + (note ? ' · ' + note : '')}>
                <p className="text-xs">{t('transactionManagement.detailsPrivacyHelp')}</p>
                <AverioField>{t('transactionManagement.note')}<AverioTextarea aria-label={t('transactionManagement.note')} value={note} maxLength={500} disabled={busy} onChange={e => setNote(e.target.value)} placeholder={t('transactionManagement.notePlaceholder')} /></AverioField>
                <div className="flex items-start gap-2">
                    <AverioField className="min-w-0 flex-1">{t('transactionManagement.visibility')}<AverioSelect aria-label={t('transactionManagement.visibility')} value={effectiveVisibility}
                        disabled={busy || refundProtected || paymentProtected || (forcedVisibility !== undefined && (!rule || visibility === forcedVisibility))} onChange={e => setVisibility(e.target.value as TransactionVisibility)}>
                        <option value="Household" disabled={forcedVisibility === 'Private'}>{t('transactionManagement.household')}</option>
                        <option value="Private" disabled={forcedVisibility === 'Household'}>{t('transactionManagement.private')}</option>
                    </AverioSelect></AverioField>
                    {paymentProtected && <InfoPopover label={t('transactionManagement.visibility')}>{t('transactionManagement.paymentProtection.visibilityHelp')}</InfoPopover>}
                </div>
                {effectiveVisibility === 'Private' && <p className="text-xs">{t('transactionManagement.privateHelp')}</p>}
                {recurring && <p className="text-xs">{t('recurring.privacyHelp')}</p>}
                <p className="text-xs">{t('transactionManagement.currencyLocked')}</p>
            </AverioDisclosure>}
            {receiptDraft && <AverioCard className="grid gap-4">
                <h3 ref={receiptTotalHeading} tabIndex={-1} className="scroll-mt-2 font-bold">{t('receipts.confirmStep')}</h3>
                <div className="grid items-end gap-3 sm:grid-cols-2">
                    <details ref={receiptTotalDetails}><summary className="cursor-pointer py-3 font-semibold">{t('receipts.ux.correctTotal')}</summary>
                    <p className="mb-2 text-xs">{t('receipts.ux.correctTotalHelp')}</p>
                    <AverioField>{t('receipts.reviewedTotal')}<AverioInput required inputMode="decimal" aria-label={t('receipts.reviewedTotal')}
                        value={reviewedTotal} disabled={busy} onChange={event => { setReviewedTotal(event.target.value); setReviewConfirmed(false); }} /></AverioField></details>
                    <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><p className="text-sm">{t('receipts.itemsTotal')}</p><p className="text-xl font-bold">{currency ? formatDecimalAmount(total, currency, language) : total}</p></div>
                </div>
                <p className="text-sm">{t('receipts.extractedTotal', { amount: receiptDraft.total ?? '—', currency: receiptDraft.currency ?? '' })}</p>
                {reviewCorrectionsComplete && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" role="status">{t('receipts.reconciled')}</p>}
                {!reviewCorrectionsComplete && <div role="status" id="receipt-save-blocker" className="grid gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">
                    <strong className="text-base">{invalidReviewedItems.length
                        ? t(invalidReviewedItems.length === 1 ? 'receipts.ux.oneItemNeedsAttention' : 'receipts.ux.itemsNeedAttention', { count: invalidReviewedItems.length })
                        : t('receipts.ux.cannotConfirmYet')}</strong>
                    {invalidReviewedItems.length > 0 && <ul className="grid gap-2">{invalidReviewedItems.map(item => <li key={item.key}>
                        <button type="button" className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg border border-amber-300 bg-white p-3 text-left hover:border-amber-600 focus-visible:outline-2 focus-visible:outline-emerald-500 dark:border-amber-800 dark:bg-slate-900 dark:hover:border-amber-500"
                            onClick={() => openInvalidItem(item.key)}>
                            <span className="min-w-0 flex-1"><span className="block font-semibold [overflow-wrap:anywhere]">{item.index + 1}. {item.name}</span>
                                <span className="block text-xs">{item.reasons.join(', ')}</span></span>
                            <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300">{t('receipts.ux.edit')} →</span>
                        </button>
                    </li>)}</ul>}
                    {!explained && difference !== null && difference !== '0' && <button type="button" className="flex min-h-11 w-full flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-white p-3 text-left focus-visible:outline-2 focus-visible:outline-emerald-500 dark:border-amber-800 dark:bg-slate-900"
                        onClick={openReviewedTotal}>
                        <span className="min-w-0 flex-1 font-semibold">{t(difference.startsWith('-') ? 'receipts.itemsBelow' : 'receipts.itemsAbove',
                            { amount: formatDecimalAmount(difference.replace(/^-/, ''), receiptCurrency || 'EUR', language) })}</span>
                        <span className="ml-auto shrink-0 text-emerald-700 dark:text-emerald-300">{t('receipts.ux.reviewTotal')} →</span>
                    </button>}
                    {!validReceiptAmount(reviewedTotal) && <button type="button" className="min-h-11 text-left font-semibold underline" onClick={openReviewedTotal}>{t('receipts.ux.correctTotal')}</button>}
                    {!resolvedAccountId && <button type="button" className="min-h-11 text-left font-semibold underline" onClick={() => { jumpToReceiptSection(receiptDetailsHeading.current); document.querySelector<HTMLButtonElement>('[data-testid="receipt-account-select"]')?.focus(); }}>{t('receipts.ux.chooseAccount')}</button>}
                    {resolvedAccountId && receiptCurrency !== currency && <p>{t('receipts.ux.currencyMismatch')}</p>}
                    {!occurredOn && <button type="button" className="min-h-11 text-left font-semibold underline" onClick={() => {
                        document.getElementById(dateInputId)?.scrollIntoView({ block: 'center' });
                        document.getElementById(dateInputId)?.focus();
                    }}>{t('receipts.ux.checkDate')}</button>}
                    {!discountReview.complete && <button type="button" className="min-h-11 text-left font-semibold underline" onClick={() => {
                        if (mobileReceipt) setMobileReceiptView('discounts');
                        jumpToReceiptSection(mobileReceipt ? receiptItemsHeading.current : receiptTotalHeading.current);
                    }}>{t('receipts.ux.discountsPending')}</button>}
                </div>}
                {!mobileReceipt && receiptDiscountEditor}
                {reviewCorrectionsComplete && <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="receipt-review-confirmation" className="size-4 shrink-0 accent-emerald-500" checked={reviewConfirmed} disabled={busy}
                    onChange={event => setReviewConfirmed(event.target.checked)} />{t('receipts.reviewConsent')}</label>
                }
            </AverioCard>}
            {error && <div role="alert" className="grid gap-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><strong>{t('receipts.ux.cannotConfirmYet')}</strong><p>{error} {rule && t('recurring.updatedElsewhere')}</p></div>}
        </form>
        </div>
    </AverioDialog>
    {receiptDraft && checklistOpen && <AverioDialog open animated title={t('receipts.guide.checklist')}
        closeLabel={t('common.actions.close')} onDismiss={() => setChecklistOpen(false)}>
        <p>{t(sharedReceipt ? 'receipts.reviewShared' : 'receipts.reviewPrivate')}</p>
        {checklist}
        {mobileReceipt && onShareReceiptReview && <AverioButton disabled={busy || reviewSaveState === 'conflict'}
            onClick={() => { setChecklistOpen(false); void dismissReview(onShareReceiptReview); }}>{t('receipts.saveAndShareReview')}</AverioButton>}
    </AverioDialog>}
    {categoryItemKey && !receiptReviewLeaseLost && reviewSaveState !== 'conflict' && kind !== 'Refund' && <CategoryEditor key={categoryEditorRevision} category={null} categories={categories.data ?? []}
        transactionKind={kind} busy={categoryMutations.create.isPending} onClose={() => setCategoryItemKey(null)}
        onSave={async request => {
            const created = await categoryMutations.create.mutateAsync(request);
            updateItem(categoryItemKey, { categoryId: created.id });
            setCategoryItemKey(null);
        }}
        onReload={async () => {
            const result = await categories.refetch();
            if (result.isError) throw result.error;
            setCategoryEditorRevision(value => value + 1);
        }} />}
    {emergencyOpen && emergencyCopy && <AverioDialog open wide title={t('receipts.reviewLease.emergencyTitle')} closeLabel={t('common.actions.close')}
        onDismiss={() => setEmergencyOpen(false)}
        actions={<>
            <AverioButton onClick={() => setEmergencyOpen(false)}>{t('common.actions.close')}</AverioButton>
            <AverioButton variant="danger" onClick={() => {
                removeReceiptEmergencyCopy(emergencyKey); setEmergencyCopy(null); setEmergencyOpen(false);
            }}>{t('receipts.reviewLease.discardEmergency')}</AverioButton>
            <AverioButton variant="primary" disabled={busy || receiptReviewReconnecting || reviewSaveState === 'conflict'
                || emergencyCopy.scanVersion !== receiptScanVersion || emergencyCopy.baseVersion !== receiptReviewRevision}
                onClick={() => {
                    // Recheck the live revision immediately before restoring; a
                    // local backup must never silently replace newer saved work.
                    if (emergencyCopy.scanVersion !== receiptScanVersion || emergencyCopy.baseVersion !== reviewVersion.current
                        || pendingReviewWrites.current !== 0 || latestPayload.current !== lastSavedPayload.current) {
                        setError(t('receipts.reviewLease.emergencyStale')); return;
                    }
                    const data = JSON.parse(emergencyCopy.payload) as SavedReceiptReview;
                    setAccountId(data.accountId); setMerchant(data.merchant); setNote(data.note); setOccurredOn(data.occurredOn);
                    setReceiptCurrency(data.receiptCurrency); setReviewedTotal(data.reviewedTotal); setItems(data.items);
                    setSelectedLabelIds(data.selectedLabelIds); setCheckedItems(data.checkedItems);
                    setDiscountTargets(data.discountTargets); setDiscountEligibleItems(data.discountEligibleItems);
                    setReviewConfirmed(false); setEmergencyCopy(null); setEmergencyOpen(false);
                }}>{t('receipts.reviewLease.restoreEmergency')}</AverioButton>
        </>}>
        <p>{t('receipts.reviewLease.emergencyHelp')}</p>
        {(emergencyCopy.scanVersion !== receiptScanVersion || emergencyCopy.baseVersion !== receiptReviewRevision) &&
            <p role="alert" className="text-amber-800 dark:text-amber-200">{t('receipts.reviewLease.emergencyStale')}</p>}
        <ReceiptRecoveryChanges userId={userId} householdId={householdId} scanId={receiptReviewScanId}
            local={JSON.parse(emergencyCopy.payload) as SavedReceiptReview} saved={acknowledgedReview} draft={receiptDraft} />
    </AverioDialog>}
    {recoveryOpen && <AverioDialog open wide title={t('receipts.reviewLease.recover')} closeLabel={t('common.actions.close')} onDismiss={() => setRecoveryOpen(false)}
        actions={<><AverioButton onClick={() => setRecoveryOpen(false)}>{t('common.actions.close')}</AverioButton><AverioButton variant="danger" onClick={onCancel}>{t('receipts.autoSave.reopen')}</AverioButton></>}>
        <p>{t('receipts.reviewLease.recoveryHelp')}</p>
        <ReceiptRecoveryChanges userId={userId} householdId={householdId} scanId={receiptReviewScanId}
            local={JSON.parse(reviewPayload || '{}') as SavedReceiptReview} saved={acknowledgedReview} draft={receiptDraft} />
    </AverioDialog>}
    {confirmClose && <AverioDialog open title={t('receipts.unsavedTitle')} closeLabel={t('common.actions.close')} onDismiss={() => setConfirmClose(false)}
        actions={<><AverioButton onClick={() => setConfirmClose(false)}>{t('receipts.keepEditing')}</AverioButton><AverioButton variant="danger" onClick={onCancel}>{t('receipts.discardEdits')}</AverioButton></>}>
        <p>{t('receipts.unsavedHelp')}</p>
    </AverioDialog>}
    {allowanceItem && canManagePersonalMoney(allowanceItem) && <AverioDialog open title={t('personalMoney.itemAllocationTitle')}
        closeLabel={t('common.actions.close')} onDismiss={() => setAllowanceItemKey(null)} busy={busy}
        actions={<AverioButton variant="primary" onClick={() => setAllowanceItemKey(null)}>{t('common.actions.close')}</AverioButton>}>
        <div className="grid gap-3">
            <p className="font-semibold">{allowanceItem.description || t('transactionManagement.itemDescription')}</p>
            {!canChargePersonalMoney ? <AverioButton disabled={busy} onClick={() => updateItem(allowanceItem.key, { personalAmount: '0' })}>
                {t('personalMoney.removeCharge')}
            </AverioButton> : <><label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-emerald-500" disabled={busy}
                    checked={(amountToScaled(personalAmount(allowanceItem)) ?? 0n) > 0n}
                    onChange={event => updateItem(allowanceItem.key, { personalAmount: event.target.checked ? (hasActiveItemRefunds(allowanceItem) ? storedPersonalAmount(allowanceItem) : normalizeAmount(allowanceItem.amount)) : '0' })} />
                {t('personalMoney.itemCharge')}
            </label>
            <AverioField>{t('personalMoney.itemChargeAmount')} · {currency}
                <AverioInput inputMode="decimal" value={personalAmount(allowanceItem)} disabled={busy || hasActiveItemRefunds(allowanceItem)}
                    onChange={event => updateItem(allowanceItem.key, { personalAmount: event.target.value })} />
            </AverioField></>}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <span>{t('personalMoney.itemSplitHousehold')} <strong>{formatDecimalAmount(subtractDecimalAmounts(total, scaledToAmount(personalTotal)), currency, language)}</strong></span>
                <span>{t('personalMoney.itemSplitPersonal')} <strong>{formatDecimalAmount(scaledToAmount(personalTotal), currency, language)}</strong></span>
            </div>
            <p className="text-xs leading-relaxed">{t('personalMoney.itemAllocationHelp')}</p>
            {hasActiveItemRefunds(allowanceItem) && <p className="text-xs">{t('itemRefunds.allocationProtected')}</p>}
            {canChargePersonalMoney && <AverioButton disabled={busy} onClick={chargeAllItems}>{t('personalMoney.chargeAllItems')}</AverioButton>}
        </div>
    </AverioDialog>}</>;
}



