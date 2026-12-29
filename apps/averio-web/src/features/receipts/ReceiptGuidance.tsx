import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReceiptReviewSummary, ReviewAction } from './receiptReview';
import { reviewLabel, type ReceiptView } from './useReceiptReviewNavigation';
import { formatDecimalAmount } from '../../shared/money/decimalAmount';


export function ReceiptChecklist({ summary, account, navigate }: {
    summary: ReceiptReviewSummary; account: boolean; navigate: (action: ReviewAction) => void;
}) {
    const { t } = useTranslation();
    return <div className="grid gap-1 text-sm">
        {summary.tasks.map(task => <button key={task.action} type="button"
            className="flex min-h-11 items-center gap-2 rounded-xl px-2 text-left hover:bg-emerald-500/10"
            onClick={() => navigate(task.action)}>
            <span aria-hidden="true" className="text-emerald-700 dark:text-emerald-300">{task.done ? '✓' : '○'}</span>
            <span className="sr-only">{t(task.done ? 'receipts.guide.done' : 'receipts.guide.pending')} </span>
            {t(reviewLabel(task.action, account))}<span aria-hidden="true" className="ml-auto">›</span>
        </button>)}
        <p className="text-xs">{t('receipts.reviewLease.optionalInspection', { checked: summary.checkedCount, total: summary.itemCount })}</p>
    </div>;
}

export function ReceiptFooterSummary({ summary, currency, total, itemTotal, onOpen }: {
    summary: ReceiptReviewSummary; currency: string; total: string | null; itemTotal: string; onOpen: () => void;
}) {
    const { t, i18n } = useTranslation();
    const money = (value: string) => currency ? formatDecimalAmount(value, currency, i18n.resolvedLanguage ?? i18n.language) : value;
    const remaining = summary.totalChecks - summary.completedChecks;
    return <>
        <div className="grid">
            <span>{t('receipts.guide.receiptTotal')}</span>
            <strong className="text-sm min-[601px]:text-lg">{total ? money(total) : '—'}</strong>
            {summary.explained && summary.difference ? <span className="text-sky-800 dark:text-sky-200">
                {t('receipts.guide.reductions')} {money('-' + summary.difference)}
            </span> : !summary.reconciled && <span>{t('receipts.itemsTotal')} {money(itemTotal)}</span>}
        </div>
        <button type="button" className="min-h-11 font-semibold text-emerald-700 dark:text-emerald-300"
            aria-haspopup="dialog" onClick={onOpen}>
            {remaining ? t('receipts.guide.remaining') + ' · ' + remaining : t('receipts.guide.checklist')} ▴
        </button>
    </>;
}

export function ReceiptSections({ heading, summary, view, change, navigate }: {
    heading: Ref<HTMLHeadingElement>; summary: ReceiptReviewSummary; view: ReceiptView; change: (view: ReceiptView) => void;
    navigate: (action: ReviewAction) => void;
}) {
    const { t } = useTranslation();
    const filters: [ReceiptView, string][] = [
        ['all', t('receipts.ux.allItemsTab')],
        ['attention', t('receipts.ux.attentionTab', { count: summary.invalidKeys.length })],
    ];
    if (summary.optionalKeys.length || view === 'suggested') filters.push(['suggested', t('receipts.guide.suggested') + ' (' + summary.optionalKeys.length + ')']);
    if (summary.checkedCount || view === 'inspected') filters.push(['inspected', t('receipts.guide.inspected') + ' (' + summary.checkedCount + ')']);
    return <div role="group" aria-label={t('receipts.ux.mobileSections')} className="grid min-w-0 gap-1 text-xs">
        <nav aria-label={t('receipts.ux.mobileSections')} className="flex justify-between gap-1 border-b border-slate-200 font-semibold dark:border-slate-700">
            <h3 ref={heading} tabIndex={-1} aria-label={t('receipts.itemsStep')}><button type="button" className="min-h-11" onClick={() => navigate('items')}>{t('receipts.ux.jumpItems')} <span aria-hidden="true">({summary.itemCount})</span></button></h3>
            {!!summary.discounts.count && <button type="button" className="min-h-11" aria-pressed={view === 'discounts'}
                onClick={() => navigate('discounts')}>{t('receipts.ux.discountsTab', { count: summary.discounts.count })}</button>}
            <button type="button" className="min-h-11" onClick={() => navigate('details')}>{t('receipts.ux.jumpDetails')}</button>
            <button type="button" className="min-h-11" onClick={() => navigate('total')}>{t('receipts.ux.jumpTotal')}</button>
        </nav>
        <div className="flex min-w-0 gap-1 overflow-x-auto">
            {filters.map(([id, label]) => <button type="button" key={id} aria-pressed={view === id}
                className="min-h-10 shrink-0 rounded-full border border-slate-300 px-2 font-semibold aria-pressed:border-emerald-500 aria-pressed:bg-emerald-500/10 dark:border-slate-700"
                onClick={() => change(id)}>{label}</button>)}
        </div>
    </div>;
}
