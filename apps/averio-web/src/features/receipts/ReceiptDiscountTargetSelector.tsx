import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { AverioInput } from '../../shared/components/ui/AverioFormControls';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { formatDecimalAmount, subtractDecimalAmounts, sumDecimalAmounts } from '../../shared/money/decimalAmount';
import { assignReceiptDiscounts, normalizeReceiptAmount } from './receiptReview';

export const receiptDiscountScope = '__receipt__';

interface TargetItem {
    key: string;
    description: string;
    originalDescription?: string;
    amount: string;
    discountAmount?: string;
}

interface Props {
    items: readonly TargetItem[];
    discounts: readonly { description: string; amount: string | null }[];
    targets: readonly string[];
    eligible: readonly (readonly string[])[];
    index: number;
    reviewedTotal: string;
    currency: string;
    language: string;
    busy: boolean;
    onTarget: (target: string) => void;
}

const searchable = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
type Filter = 'all' | 'none' | 'discounted';

export function ReceiptDiscountTargetSelector(props: Props) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const { items, discounts, targets, index, busy } = props;
    const discount = discounts[index];
    const current = targets[index] ?? '';
    const label = t('receipts.ux.discountTarget', { description: discount.description, amount: discount.amount });
    const currentItem = items.find(item => item.key === current);
    const selectedName = current === receiptDiscountScope ? t('receipts.ux.wholeReceipt')
        : currentItem ? (items.indexOf(currentItem) + 1) + '. ' + currentItem.description : t('receipts.ux.chooseDiscountTarget');
    const otherCount = currentItem ? targets.filter((target, i) => i !== index && target === currentItem.key).length : 0;
    return <div className="grid min-w-0 gap-1">
        <span className="text-[13px] font-semibold">{label}</span>
        <AverioButton className="w-full min-w-0 justify-between! text-left!" disabled={busy} aria-label={label}
            aria-haspopup="dialog" aria-expanded={open} data-selected-discount-target={current} onClick={() => setOpen(true)}>
            <span className="min-w-0 wrap-anywhere">{selectedName}</span><ConceptIcon name="chevronDown" />
        </AverioButton>
        {otherCount > 0 && <span className="text-xs font-semibold text-amber-800 dark:text-amber-200">
            {t(otherCount === 1 ? 'receipts.ux.oneOtherDiscount' : 'receipts.ux.otherDiscounts', { count: otherCount })}
        </span>}
        {open && <TargetDialog {...props} onDismiss={() => setOpen(false)} />}
    </div>;
}

function TargetDialog({ items, discounts, targets, eligible, index, reviewedTotal, currency, language, busy, onTarget, onDismiss }: Props & { onDismiss: () => void }) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [selected, setSelected] = useState(targets[index] ?? '');
    const discount = discounts[index];
    const money = (value: string | null) => {
        const normalized = normalizeReceiptAmount(value ?? '');
        return normalized === null ? t('receipts.unknownAmount') : currency ? formatDecimalAmount(normalized, currency, language) : normalized;
    };
    const assignments = (key: string) => discounts.filter((_, i) => i !== index && targets[i] === key);
    const rows = items.map((item, i) => ({ item, i, others: assignments(item.key) }));
    const query = searchable(search.trim());
    const visible = rows.filter(({ item, i, others }) =>
        (!query || searchable((i + 1) + ' ' + item.description + ' ' + (item.originalDescription ?? '')).includes(query))
        && (filter === 'all' || (filter === 'none' ? !others.length : !!others.length)));
    const chosen = items.find(item => item.key === selected);
    let net: string | null = null;
    let beforeVouchers = false;
    let exceedsPrice = false;
    if (chosen) {
        const amount = normalizeReceiptAmount(chosen.amount);
        const tracked = normalizeReceiptAmount(chosen.discountAmount || '0');
        const productDiscounts = [...assignments(chosen.key), discount].map(d => normalizeReceiptAmount(d.amount ?? ''));
        if (amount !== null && tracked !== null && productDiscounts.every(d => d?.startsWith('-'))) {
            net = sumDecimalAmounts([subtractDecimalAmounts(amount, tracked), ...productDiscounts as string[]]);
            exceedsPrice = net.startsWith('-');
            beforeVouchers = true;
            if (!exceedsPrice) {
                const candidate = targets.map((target, i) => i === index ? selected : target);
                const proposal = assignReceiptDiscounts(items, discounts, candidate.map((target, i) => target === receiptDiscountScope
                    ? { kind: 'receipt' as const, eligibleItems: (eligible[i] ?? []).map(key => items.findIndex(item => item.key === key)) }
                    : items.findIndex(item => item.key === target)), reviewedTotal, currency);
                if (proposal) {
                    net = proposal.find(item => item.key === selected)?.amount ?? net;
                    beforeVouchers = false;
                }
            }
        }
    }
    const validSelection = selected === '' || selected === receiptDiscountScope || !!chosen;
    const choiceClass = (active: boolean) => 'flex w-full min-w-0 items-center justify-between gap-3 rounded-xl border p-3 text-left text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:text-slate-100 '
        + (active ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40' : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800');
    return <AverioDialog open animated dismissOnBackdrop title={t('receipts.ux.discountPickerTitle')} closeLabel={t('common.actions.close')}
        onDismiss={onDismiss} busy={busy} compactActions actions={<>
            {chosen && net !== null && <div role="status" className="grid w-full min-w-0 gap-1 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                <strong className="wrap-anywhere">{chosen.description}</strong>
                <div className="flex flex-wrap justify-between gap-2">
                    <span>{t(beforeVouchers ? 'receipts.ux.productNetPreview' : 'receipts.ux.discountNetPreview')}</span>
                    <strong className={exceedsPrice ? 'text-red-700 dark:text-red-300' : 'text-emerald-800 dark:text-emerald-200'}>{money(net)}</strong>
                </div>
                {exceedsPrice && <p className="text-red-700 dark:text-red-300">{t('receipts.ux.discountExceedsPrice')}</p>}
            </div>}
            <AverioButton onClick={onDismiss}>{t('common.actions.close')}</AverioButton>
            <AverioButton variant="primary" disabled={!validSelection || busy || exceedsPrice} onClick={() => { onTarget(selected); onDismiss(); }}>
                {t('receipts.ux.confirmDiscountTarget')}
            </AverioButton>
        </>}>
        <div className="grid min-w-0 gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                <strong className="min-w-0 wrap-anywhere text-slate-900 dark:text-slate-100">{discount.description}</strong>
                <strong className="text-emerald-800 dark:text-emerald-200">{money(discount.amount)}</strong>
            </div>
            <AverioInput type="search" disabled={busy} aria-label={t('receipts.ux.searchItems')} placeholder={t('receipts.ux.searchItemsPlaceholder')}
                value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
            <div role="group" aria-label={t('receipts.ux.discountFilter')} className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                {(['all', 'none', 'discounted'] as const).map(value => <button key={value} type="button" disabled={busy} aria-pressed={filter === value}
                    onClick={() => setFilter(value)} className={'min-h-11 min-w-0 rounded-lg px-1 py-1 text-xs font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-primary-500 '
                    + (filter === value ? 'bg-white text-emerald-800 shadow-sm dark:bg-slate-950 dark:text-emerald-200' : 'text-slate-600 dark:text-slate-300')}>
                    {t(value === 'all' ? 'receipts.ux.allItemsTab' : value === 'none' ? 'receipts.ux.noOtherDiscounts' : 'receipts.ux.discountedItems')}
                </button>)}
            </div>
            <button type="button" disabled={busy} data-discount-target={receiptDiscountScope} aria-pressed={selected === receiptDiscountScope}
                className={choiceClass(selected === receiptDiscountScope)} onClick={() => setSelected(receiptDiscountScope)}>
                <span className="flex min-w-0 items-center gap-2 font-semibold"><ConceptIcon name="receipt" />{t('receipts.ux.wholeReceipt')}</span>
                {selected === receiptDiscountScope && <ConceptIcon name="check" />}
            </button>
            {selected !== '' && <AverioButton disabled={busy} onClick={() => setSelected('')}>{t('receipts.ux.clearDiscountTarget')}</AverioButton>}
            <div className="grid min-w-0 gap-2">
                {visible.map(({ item, i, others }) => {
                    const amount = normalizeReceiptAmount(item.amount);
                    const tracked = normalizeReceiptAmount(item.discountAmount || '0');
                    const gross = amount !== null && tracked !== null ? subtractDecimalAmounts(amount, tracked) : null;
                    const active = selected === item.key;
                    return <div key={item.key} className={'min-w-0 rounded-xl border ' + (active ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40' : 'border-slate-200 dark:border-slate-700')}>
                        <button type="button" disabled={busy} data-discount-item-index={i} data-discount-target={item.key} aria-pressed={active}
                            onClick={() => setSelected(item.key)} className="flex w-full min-w-0 items-start gap-2 rounded-xl p-3 text-left text-slate-900 focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-slate-100">
                            <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{i + 1}.</span>
                            <span className="grid min-w-0 flex-1 gap-1">
                                <span className="font-semibold wrap-anywhere">{item.description || t('transactionManagement.itemDescription')}</span>
                                {others.length > 0 && <span className="w-fit rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                                    {t(others.length === 1 ? 'receipts.ux.oneOtherDiscount' : 'receipts.ux.otherDiscounts', { count: others.length })}
                                </span>}
                            </span>
                            <span className="grid max-w-[42%] shrink-0 justify-items-end gap-1 text-right">
                                <span className="font-semibold wrap-anywhere">{money(gross)}</span>{active && <ConceptIcon name="check" />}
                            </span>
                        </button>
                        {others.length > 0 && <details className="border-t border-slate-200 px-3 dark:border-slate-700">
                            <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold">{t('receipts.ux.discountDetails')}</summary>
                            <ul className="grid gap-1 pb-3 text-xs">{others.map((other, otherIndex) => <li key={otherIndex} className="flex items-start justify-between gap-2">
                                <span className="min-w-0 wrap-anywhere">{other.description}</span><span className="shrink-0 text-emerald-800 dark:text-emerald-200">{money(other.amount)}</span>
                            </li>)}</ul>
                        </details>}
                    </div>;
                })}
                {!visible.length && <p role="status" className="py-2 text-sm">{t('receipts.ux.noSearchResults')}</p>}
            </div>
        </div>
    </AverioDialog>;
}
