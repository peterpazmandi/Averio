import { useTranslation } from 'react-i18next';
import { AverioProgressBar } from '../../shared/components/ui/AverioProgressBar';

export function ReceiptReviewProgress({ checked, total }: { checked: number; total: number }) {
    const { t, i18n } = useTranslation();
    const label = t('receipts.reviewLease.progress', { checked, total });
    const ratio = total > 0 ? Math.max(0, Math.min(1, checked / total)) : 0;
    // Do not display 100% until every item is actually checked.
    const percent = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language, { style: 'percent' })
        .format(Math.floor(ratio * 100) / 100);
    return <div className="grid min-w-0 gap-1.5 text-xs">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="font-medium">{label}</span>
            <span className="font-semibold tabular-nums text-primary-700 dark:text-primary-300">{percent}</span>
        </div>
        <AverioProgressBar label={label} value={checked} max={total} />
    </div>;
}
