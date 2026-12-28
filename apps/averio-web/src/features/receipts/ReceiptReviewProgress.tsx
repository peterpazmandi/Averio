import { useTranslation } from 'react-i18next';
import { AverioProgressBar } from '../../shared/components/ui/AverioProgressBar';
import { formatDecimalAmount } from '../../shared/money/decimalAmount';
import type { ReceiptReviewSummary } from './receiptReview';

export function ReceiptReviewProgress({ summary, currency, compact = false }: { summary: ReceiptReviewSummary; currency: string; compact?: boolean }) {
    const { t, i18n } = useTranslation();
    const { completedChecks, totalChecks, checkedCount, itemCount, categoryCount, itemsValid, readyToRecord, discounts, detailsComplete, reconciled, difference } = summary;
    const label = t('receipts.reviewLease.overallProgress', { checked: completedChecks, total: totalChecks });
    const allComplete = readyToRecord;
    const money = (value: string) => currency ? formatDecimalAmount(value, currency, i18n.resolvedLanguage ?? i18n.language) : value;
    const check = (done: boolean, text: string, detail?: string) => <div className="flex items-start gap-2 min-w-0">
        <span aria-hidden="true" className={'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold '
            + (done ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-200')}>{done ? '✓' : '!'}</span>
        <div className="min-w-0">
            <span className={done ? 'text-slate-700 dark:text-slate-300' : 'font-medium text-amber-800 dark:text-amber-200'}>{text}</span>
            {detail && <p className="text-slate-600 dark:text-slate-400">{detail}</p>}
        </div>
    </div>;
    const blocker = t({
        details: 'receipts.reviewLease.detailsPending', items: 'receipts.ux.checkItem',
        discounts: 'receipts.reviewLease.discountsPending', apply: 'receipts.guide.apply',
        total: 'receipts.guide.prices', consent: 'receipts.reviewLease.checksComplete',
    }[summary.next]);
    return <div className="grid min-w-0 gap-2 text-xs" data-receipt-review-progress data-review-complete={allComplete}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="font-semibold">{t('receipts.reviewLease.overallTitle')}</span>
            <span className="font-semibold tabular-nums text-primary-700 dark:text-primary-300">{label}</span>
        </div>
        <AverioProgressBar label={label} value={completedChecks} max={totalChecks} />
        {!compact && <div className="grid gap-1.5 sm:grid-cols-2 sm:gap-x-4">
            {check(itemsValid, t('receipts.reviewLease.categoriesProgress', { checked: categoryCount, total: itemCount }))}
            {check(detailsComplete, t(detailsComplete ? 'receipts.reviewLease.detailsComplete' : 'receipts.reviewLease.detailsPending'))}
            {summary.tasks.some(task => task.action === 'discounts' || task.action === 'apply') && check(discounts.complete,
                t(discounts.included ? 'receipts.reviewLease.discountsIncluded' : 'receipts.reviewLease.discountsProgress',
                    { checked: discounts.appliedCount, total: discounts.count }),
                !discounts.complete ? t('receipts.reviewLease.discountsPending') : undefined)}
            {!summary.explained && check(reconciled, t(reconciled ? 'receipts.reviewLease.totalMatched'
                : difference !== null && difference !== '0' ? 'receipts.reviewLease.totalDifference' : 'receipts.reviewLease.totalPending',
                { amount: difference === null ? '' : money(difference.replace(/^-/, '')) }))}
        </div>}
        {!compact && <p className="text-slate-600 dark:text-slate-400">{t('receipts.reviewLease.optionalInspection', { checked: checkedCount, total: itemCount })}</p>}
        <p className={allComplete ? 'font-medium text-primary-700 dark:text-primary-300' : 'font-medium text-amber-800 dark:text-amber-200'}>
            {compact ? blocker : t(allComplete ? 'receipts.reviewLease.checksComplete' : 'receipts.reviewLease.checksPending')}
        </p>
    </div>;
}
