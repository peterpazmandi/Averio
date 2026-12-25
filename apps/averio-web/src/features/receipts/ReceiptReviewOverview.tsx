import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ReceiptScanResult } from '../../shared/api/generated';
import { accountsQueries } from '../accounts/api/accountsQueries';
import { receiptReviewApi } from './receiptReviewApi';
import { receiptItemChecked, receiptItems } from './receiptReview';

export function ReceiptReviewOverview({ userId, householdId, scan }: { userId: string; householdId: string; scan: ReceiptScanResult }) {
    const { t, i18n } = useTranslation();
    const review = useQuery({
        queryKey: ['receipts', userId, householdId, 'overview', scan.id, scan.version],
        queryFn: async ({ signal }) => {
            const presence = scan.sharedForReview ? await receiptReviewApi.presence(householdId, scan.id, '', signal, true) : null;
            const state = presence?.review ?? await receiptReviewApi.get(householdId, scan.id, signal);
            return { state, presence };
        },
        retry: false, refetchInterval: 30_000,
    });
    const owners = useQuery({ ...accountsQueries.ownerOptions(userId, householdId), enabled: scan.sharedForReview });
    const data = review.data?.state.data;
    const items = data?.items ?? [];
    const total = data ? items.length : scan.draft ? receiptItems(scan.draft).length : 0;
    const checked = data ? items.filter(item => receiptItemChecked(item, data.receiptCurrency, data.checkedItems)).length : 0;
    const presence = review.data?.presence;
    const name = owners.data?.members.find(member => member.householdMemberId === presence?.reviewerMemberId)?.displayName;
    if (!review.isSuccess || !total) return null;
    return <div className="grid gap-1 text-xs">
        <progress className="h-1.5 w-full accent-emerald-500" max={total} value={checked}
            aria-label={t('receipts.reviewLease.progress', { checked, total })} />
        <p>{t('receipts.reviewLease.progress', { checked, total })}
            {review.data.state.updatedAt && ' · ' + t('receipts.reviewLease.lastSaved', {
                time: new Date(review.data.state.updatedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language, { dateStyle: 'short', timeStyle: 'short' }),
            })}</p>
        {data && <p>{t('receipts.reviewLease.categoriesProgress', { checked: items.filter(item => !!item.categoryId).length, total })}</p>}
        {data && scan.draft && scan.draft.lines.some(line => line.kind === 'Discount') && items.some(item => !!item.discountAmount)
            && <p>{t('receipts.reviewLease.discountsProgress', {
                checked: scan.draft.lines.filter(line => line.kind === 'Discount').filter((_, index) => items.some(item => item.receiptDiscountIndices?.includes(index))).length,
                total: scan.draft.lines.filter(line => line.kind === 'Discount').length,
            })}</p>}
        {presence?.reviewerMemberId && <p className="font-semibold text-emerald-700 dark:text-emerald-300">
            {name ? t('receipts.reviewLease.watching', { name }) : t('receipts.reviewLease.watchingUnknown')}
        </p>}
    </div>;
}
