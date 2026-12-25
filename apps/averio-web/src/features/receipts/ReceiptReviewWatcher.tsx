import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../shared/api/ApiError';
import type { ReceiptScanResult } from '../../shared/api/generated';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { formatDecimalAmount } from '../../shared/money/decimalAmount';
import { accountsQueries } from '../accounts/api/accountsQueries';
import { transactionQueries } from '../transactions/api/transactionQueries';
import { getCategoryDisplayName } from '../transactions/categoryLocalization';
import { receiptKeys } from './receiptQueries';
import { receiptReviewApi } from './receiptReviewApi';
import type { SavedReceiptReview } from './receiptReviewApi';
import { normalizeReceiptAmount, receiptItems, receiptItemChecked } from './receiptReview';
import { receiptDiscountScope } from './ReceiptDiscountTargetSelector';

interface Props {
    userId: string;
    householdId: string;
    scan: ReceiptScanResult;
    token: string;
    loading: boolean;
    loadError: string;
    onStart: () => void;
    onClose: () => void;
    photoAction?: ReactNode;
}

/** A separate, non-mutating view: no transaction form, autosave or posting
 * controls exist in this session until the server grants the editing lease. */
export function ReceiptReviewWatcher({ userId, householdId, scan, token, loading, loadError, onStart, onClose, photoAction }: Props) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const key = receiptKeys.watch(userId, householdId, scan.id, token);
    const realtime = useQuery({ queryKey: ['receipt-realtime', userId], queryFn: () => Promise.resolve(false), enabled: false });
    const review = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => {
            const presence = await receiptReviewApi.presence(householdId, scan.id, token, signal, true);
            const state = presence.review ?? await receiptReviewApi.get(householdId, scan.id, signal);
            return { presence, state };
        },
        retry: false,
        refetchInterval: realtime.data ? 15_000 : 5_000,
    });
    const owners = useQuery(accountsQueries.ownerOptions(userId, householdId));
    const accounts = useQuery(accountsQueries.list(userId, householdId));
    const categories = useQuery(transactionQueries.categories(userId, householdId, 'Expense'));
    const request = useMutation({
        mutationFn: () => receiptReviewApi.changePresence(householdId, scan.id, token, 'request'),
        onSuccess: () => cache.invalidateQueries({ queryKey: key }),
    });
    const presence = review.data?.presence;
    const [now, setNow] = useState(() => Date.now());
    const [autoStart, setAutoStart] = useState(false);
    const expiry = presence?.expiresAt ? Date.parse(presence.expiresAt) : NaN;
    const remaining = Number.isFinite(expiry) ? Math.max(0, Math.ceil((expiry - now) / 1000)) : null;
    const possiblyDisconnected = !!presence?.reviewerMemberId && remaining !== null && remaining <= 45;
    const checkedExpiry = useRef<string | null>(null);
    useEffect(() => {
        if (!presence?.expiresAt) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [presence?.expiresAt]);
    useEffect(() => {
        if (remaining !== 0 || !presence?.expiresAt || checkedExpiry.current === presence.expiresAt) return;
        checkedExpiry.current = presence.expiresAt;
        // A countdown is only an estimate. Ask the server instead of granting
        // access based on the browser clock, which may be skewed.
        void cache.invalidateQueries({ queryKey: key, exact: true });
    }, [remaining, presence?.expiresAt, cache, key]);
    const saved = review.data?.state.data;
    const memberId = owners.data?.currentMemberId;
    const reviewerName = presence?.reviewerMemberId === memberId && memberId
        ? t('receipts.reviewLease.reviewerYou')
        : owners.data?.members.find(member => member.householdMemberId === presence?.reviewerMemberId)?.displayName;
    const isRequested = !!memberId && presence?.requestedByMemberId === memberId;
    const reservedForMe = !!memberId && presence?.reservedForMemberId === memberId;
    const reservedForOther = !!presence?.reservedForMemberId && !reservedForMe;
    const draft = scan.draft;
    const currency = saved?.receiptCurrency ?? draft?.currency ?? '';
    const language = i18n.resolvedLanguage ?? i18n.language;
    const money = (value: string | null | undefined) => {
        const amount = normalizeReceiptAmount(value ?? '');
        return amount === null ? '—' : currency ? formatDecimalAmount(amount, currency, language) : amount;
    };
    const items: SavedReceiptReview['items'] = saved?.items
        ?? (draft ? receiptItems(draft).map((item, index) => ({ ...item, key: 'initial-' + index, personalAmount: null })) : []);
    const checked = (item: SavedReceiptReview['items'][number]) => !!saved && receiptItemChecked(item, currency, saved.checkedItems);
    const checkedCount = items.filter(checked).length;
    const accountName = accounts.data?.find(account => account.id === saved?.accountId)?.name;
    const discounts = draft?.lines.filter(line => line.kind === 'Discount') ?? [];
    const available = review.isSuccess && !review.isError && !!presence;
    const terminalError = review.error instanceof ApiError && [401, 403, 404, 409].includes(review.error.status);
    const showSaved = !!presence && !terminalError;
    const canStart = available && !presence.reviewerMemberId && !reservedForOther;
    const autoAttempted = useRef(false);
    useEffect(() => {
        if (!autoStart || !canStart || loading || autoAttempted.current) return;
        autoAttempted.current = true;
        setAutoStart(false);
        onStart();
    }, [autoStart, canStart, loading, onStart]);
    return <AverioDialog open wide compactActions title={t('receipts.review')} closeLabel={t('common.actions.close')}
        onDismiss={onClose} busy={loading} actions={<>
            <AverioButton disabled={loading} onClick={onClose}>{t('common.actions.close')}</AverioButton>
            {canStart && <AverioButton variant="primary" disabled={loading} onClick={onStart}>
                {t('receipts.reviewLease.start')}
            </AverioButton>}
            {available && presence.reviewerMemberId && <AverioButton disabled={loading || request.isPending || isRequested || !!presence.requestedByMemberId}
                onClick={() => request.mutate()}>{t(isRequested ? 'receipts.reviewLease.requested' : 'receipts.reviewLease.request')}</AverioButton>}
        </>}>
        {review.isPending && <p role="status">{t('receipts.reviewLease.waiting')}</p>}
        {review.isError && <p role="alert" className={terminalError ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-200"}>{t(terminalError ? 'receipts.reviewLease.unavailable' : 'receipts.reviewLease.reconnecting')}</p>}
        {loadError && <p role="alert" className="mb-2 text-red-700 dark:text-red-300">{loadError}</p>}
        {request.isError && <p role="alert" className="mb-2 text-red-700 dark:text-red-300">{t('receipts.reviewLease.requestFailed')}</p>}
        {showSaved && presence && <div className="grid gap-3">
            <AverioCard className="grid gap-2">
                <div role="status" className="grid gap-1">
                    <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                        <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                        {presence.reviewerMemberId
                            ? reviewerName ? t('receipts.reviewLease.watching', { name: reviewerName }) : t('receipts.reviewLease.watchingUnknown')
                            : t(reservedForMe ? 'receipts.reviewLease.reservedForYou' : reservedForOther ? 'receipts.reviewLease.reservedForOther' : 'receipts.reviewLease.free')}
                    </div>
                    <p className="text-xs">{t('receipts.reviewLease.readOnly')}</p>
                </div>
                {presence.reviewerMemberId && remaining !== null && <div className="grid gap-1 rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700">
                    {possiblyDisconnected && <p role="status" className="font-medium text-amber-800 dark:text-amber-200">{t('receipts.reviewLease.mayBeDisconnected')}</p>}
                    <p className="flex flex-wrap items-baseline justify-between gap-1">
                        <span>{t('receipts.reviewLease.leaseCountdown')}</span>
                        <strong data-receipt-lease-countdown role="timer" aria-live="off" className="tabular-nums">
                            {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
                        </strong>
                    </p>
                    <progress aria-label={t('receipts.reviewLease.leaseCountdown')} className="h-1.5 w-full accent-amber-500" max={90} value={Math.min(90, remaining)} />
                    {remaining === 0 && <p role="status">{t('receipts.reviewLease.checkingAvailability')}</p>}
                    <label className="flex min-h-11 items-center gap-2">
                        <input type="checkbox" className="size-4 accent-emerald-500" checked={autoStart} disabled={!available || loading}
                            onChange={event => { autoAttempted.current = false; setAutoStart(event.target.checked); }} />
                        {t('receipts.reviewLease.autoContinue')}
                    </label>
                </div>}
                {presence.reservedForMemberId && remaining !== null && <p className="text-xs">{t('receipts.reviewLease.reservationCountdown', { seconds: remaining })}</p>}
                <div className="flex flex-wrap justify-between gap-2 font-semibold text-slate-900 dark:text-slate-100">
                    <span className="min-w-0 wrap-anywhere">{saved?.merchant || draft?.merchant || t('receipts.receipt')}</span>
                    <span>{money(saved?.reviewedTotal ?? draft?.total)}</span>
                </div>
                <p className="text-xs">{saved?.occurredOn ?? draft?.date} · {accountName || t('receipts.reviewLease.noAccount')}</p>
                <progress className="h-2 w-full accent-emerald-500" max={Math.max(items.length, 1)} value={checkedCount}
                    aria-label={t('receipts.reviewLease.progress', { checked: checkedCount, total: items.length })} />
                <p className="text-xs">{t('receipts.reviewLease.progress', { checked: checkedCount, total: items.length })}</p>
                <p className="text-xs">{t('receipts.reviewLease.categoriesProgress', { checked: items.filter(item => !!item.categoryId).length, total: items.length })}</p>
                {discounts.length > 0 && <p className="text-xs">{t('receipts.reviewLease.discountsProgress', { checked: discounts.filter((_, i) => items.some(item => item.receiptDiscountIndices?.includes(i))).length, total: discounts.length })}</p>}
                {photoAction}
            </AverioCard>
            <ul className="grid gap-2">
                {items.map(item => <li key={item.key} data-watched-receipt-item={item.key} data-receipt-checked={checked(item)}
                    className="flex min-w-0 items-start justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                    <div className="min-w-0">
                        <p className="font-semibold wrap-anywhere">{item.description}</p>
                        <p className="text-xs">{getCategoryDisplayName(categories.data?.find(c => c.id === item.categoryId)
                            ?? { name: '', systemKey: null }, t) || t('receipts.ux.checkCategory')}</p>
                        <p className={'text-xs ' + (checked(item) ? 'font-semibold text-emerald-700 dark:text-emerald-300' : '')}>
                            {t(checked(item) ? 'receipts.ux.checked' : 'receipts.ux.notChecked')}
                        </p>
                    </div>
                    <span className="max-w-[42%] shrink-0 text-right font-semibold wrap-anywhere">{money(item.amount)}</span>
                </li>)}
            </ul>
            {discounts.length > 0 && <AverioCard className="grid gap-2">
                <h3 className="font-bold">{t('receipts.reviewLease.discounts')}</h3>
                {discounts.map((discount, index) => {
                    const target = saved?.discountTargets[index]
                        ?? (items.some(item => item.receiptLevelDiscountIndices?.includes(index)) ? receiptDiscountScope
                            : items.find(item => item.receiptDiscountIndices?.includes(index))?.key);
                    return <div key={index} className="grid gap-1 border-b border-slate-200 pb-2 last:border-b-0 dark:border-slate-700">
                        <div className="flex justify-between gap-2"><strong className="wrap-anywhere">{discount.description}</strong><span>{money(discount.amount)}</span></div>
                        <p className="text-xs">{target === receiptDiscountScope ? t('receipts.ux.wholeReceipt')
                            : items.find(item => item.key === target)?.description || t('receipts.ux.chooseDiscountTarget')}</p>
                    </div>;
                })}
            </AverioCard>}
        </div>}
    </AverioDialog>;
}
