import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ReceiptScanResult } from '../../shared/api/generated';
import { accountsQueries } from '../accounts/api/accountsQueries';
import { receiptReviewApi } from './receiptReviewApi';
import { savedReceiptReviewSummary } from './receiptReview';
import { billingQueries } from '../billing/billingApi';
import { ReceiptReviewProgress } from './ReceiptReviewProgress';

export function ReceiptReviewOverview({ userId, householdId, scan }: { userId: string; householdId: string; scan: ReceiptScanResult }) {
    const { t, i18n } = useTranslation();
    const review = useQuery({
        queryKey: ['receipts', userId, householdId, 'overview', scan.id, scan.version],
        queryFn: async ({ signal }) => {
            const presence = scan.sharedForReview ? await receiptReviewApi.presence(householdId, scan.id, '', signal, true) : null;
            const state = presence?.review ?? await receiptReviewApi.get(householdId, scan.id, signal);
            return { state, presence };
        },
        // Inbox cards load on mount/focus and authorized refresh hints. Only an
        // opened observer/editor polls; ten cards must not create ten timers.
        retry: false, staleTime: 60_000,
    });
    const data = review.data?.state.data;
    const hasSelectedAccount = !!data?.accountId;
    // A new draft without an account cannot pass the details check. Avoid
    // unnecessary background account/billing requests (and retries) until
    // there is a saved account to validate.
    const owners = useQuery({ ...accountsQueries.ownerOptions(userId, householdId), enabled: !!scan.sharedForReview || hasSelectedAccount });
    const accounts = useQuery({ ...accountsQueries.list(userId, householdId), enabled: hasSelectedAccount });
    const selectedAccount = accounts.data?.find(account => account.id === data?.accountId);
    const billing = useQuery({ ...billingQueries.household(userId, householdId),
        enabled: !scan.sharedForReview && selectedAccount?.visibility === 'Private' });
    const currency = data?.receiptCurrency ?? scan.draft?.currency ?? '';
    const accountReady = !!accounts.data?.some(account => account.id === data?.accountId && account.status === 'Active'
        && account.currency === currency && (account.scope === 'Household' || (!scan.sharedForReview
            && account.owners.some(owner => owner.householdMemberId === owners.data?.currentMemberId)))
        && (account.visibility !== 'Private' || (!scan.sharedForReview && billing.data?.premium)));
    const presence = review.data?.presence;
    const name = owners.data?.members.find(member => member.householdMemberId === presence?.reviewerMemberId)?.displayName;
    if (!review.isSuccess || !scan.draft) return null;
    const summary = savedReceiptReviewSummary(scan.draft, data, accountReady);
    return <div className="grid gap-2 text-xs">
        <ReceiptReviewProgress summary={summary} currency={currency} compact />
        {review.data.state.updatedAt && <p className="text-slate-600 dark:text-slate-400">{t('receipts.reviewLease.lastSaved', {
            time: new Date(review.data.state.updatedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language, { dateStyle: 'short', timeStyle: 'short' }),
        })}</p>}
        {presence?.reviewerMemberId && <p className="font-semibold text-emerald-700 dark:text-emerald-300">
            {name ? t('receipts.reviewLease.watching', { name }) : t('receipts.reviewLease.watchingUnknown')}
        </p>}
    </div>;
}
