import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ReceiptDraft } from '../../shared/api/generated';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioTextarea } from '../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { accountsQueries } from '../accounts/api/accountsQueries';
import { transactionQueries } from '../transactions/api/transactionQueries';
import { getCategoryDisplayName } from '../transactions/categoryLocalization';
import { receiptReviewApi, type SavedReceiptReview } from './receiptReviewApi';
import { receiptRecoveryChanges } from './receiptRecovery';

export function ReceiptRecoveryChanges({ userId, householdId, scanId, local, saved, draft }: {
    userId: string; householdId: string; scanId?: string; local: SavedReceiptReview;
    saved?: SavedReceiptReview; draft?: ReceiptDraft;
}) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const [copyFailed, setCopyFailed] = useState(false);
    const server = useQuery({
        queryKey: ['receipts', userId, householdId, 'recovery', scanId],
        queryFn: ({ signal }) => receiptReviewApi.get(householdId, scanId!, signal),
        enabled: !!scanId, retry: false, staleTime: 0,
    });
    const accounts = useQuery(accountsQueries.list(userId, householdId));
    const categories = useQuery(transactionQueries.categories(userId, householdId, 'Expense'));
    const labels = useQuery(transactionQueries.labels(userId, householdId, local.accountId || undefined));
    const changes = receiptRecoveryChanges(local, server.data?.data ?? saved);
    const value = (field: string, input: unknown): string => {
        if (input === null || input === undefined || input === '') return '—';
        if (field === 'accountId') return accounts.data?.find(account => account.id === input)?.name ?? t('receipts.recovery.unknownAccount');
        if (field === 'categoryId') {
            const category = categories.data?.find(category => category.id === input);
            return category ? getCategoryDisplayName(category, t) : t('receipts.recovery.unknownCategory');
        }
        if (field === 'selectedLabelIds' && Array.isArray(input)) return input.map(id => labels.data?.find(label => label.id === id)?.name ?? t('receipts.recovery.unknownLabel')).join(', ') || '—';
        if (input === '__receipt__') return t('receipts.ux.wholeReceipt');
        if (field === 'visibility') return t(input === 'Private' ? 'transactionManagement.private' : 'transactionManagement.household');
        if (typeof input === 'boolean') return t(input ? 'receipts.recovery.yes' : 'receipts.recovery.no');
        return Array.isArray(input) ? input.join(', ') || '—' : String(input);
    };
    const fieldName = (field: string) => t('receipts.recovery.fields.' + field);
    const text = [t('receipts.recovery.title'), [t('receipts.recovery.field'), t('receipts.recovery.saved'), t('receipts.recovery.local')].join('\t'),
        ...changes.map(change => [((change.item ? change.item + ' · ' : '') + fieldName(change.field)), value(change.field, change.saved), value(change.field, change.local)]
            .map(cell => cell.replace(/[\t\r\n]/g, ' ')).join('\t'))].join('\n');
    return <section className="grid min-w-0 gap-3" aria-label={t('receipts.recovery.title')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{t('receipts.recovery.title')}</h3>
            <AverioButton disabled={server.isFetching} onClick={async () => {
                setCopyFailed(false);
                try { await navigator.clipboard.writeText(text); setCopied(true); }
                catch { setCopyFailed(true); }
            }}>{t('receipts.recovery.copy')}</AverioButton>
        </div>
        {server.isPending && scanId && <p role="status">{t('common.status.loading')}</p>}
        {server.isError && <p role="alert" className="text-amber-800 dark:text-amber-200">{t('receipts.recovery.comparisonUnavailable')}</p>}
        {copied && <p role="status">{t('receipts.recovery.copied')}</p>}
        {copyFailed && <p role="alert">{t('receipts.recovery.copyFailed')}</p>}
        {changes.length > 0 ? <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={t('receipts.recovery.title')}>
            <table className="w-full min-w-[360px] text-left text-xs">
                <caption className="sr-only">{t('receipts.recovery.title')}</caption>
                <thead><tr>{['field', 'saved', 'local'].map(column => <th key={column} scope="col" className="p-2">{t('receipts.recovery.' + column)}</th>)}</tr></thead>
                <tbody>{changes.map((change, index) => <tr key={index} className="border-t border-slate-200 align-top dark:border-slate-700">
                    <th scope="row" className="max-w-48 p-2 font-medium wrap-anywhere">{change.item && <span className="block">{change.item}</span>}{fieldName(change.field)}</th>
                    <td className="max-w-48 p-2 wrap-anywhere whitespace-pre-wrap">{value(change.field, change.saved)}</td>
                    <td className="max-w-48 bg-emerald-50 p-2 wrap-anywhere whitespace-pre-wrap dark:bg-emerald-950/30">{value(change.field, change.local)}</td>
                </tr>)}</tbody>
            </table>
        </div> : !server.isPending && <p>{t('receipts.recovery.noChanges')}</p>}
        <details>
            <summary className="min-h-11 cursor-pointer py-3 font-semibold">{t('receipts.recovery.advanced')}</summary>
            <InfoPopover label={t('receipts.recovery.advanced')}>{t('receipts.recovery.advancedHelp')}</InfoPopover>
            <AverioTextarea aria-label={t('receipts.recovery.advanced')} readOnly value={JSON.stringify({ ...local, receiptMerchant: draft?.merchant }, null, 2)} rows={8} />
        </details>
    </section>;
}
