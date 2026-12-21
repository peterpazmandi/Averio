import { useTranslation } from 'react-i18next';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioField, AverioSelect } from '../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { formatDecimalAmount, negateDecimalAmount, subtractDecimalAmounts, sumDecimalAmounts } from '../../shared/money/decimalAmount';
import { normalizeReceiptAmount } from './receiptReview';

export const receiptDiscountScope = '__receipt__';

interface Item {
    key: string;
    description: string;
    categoryId: string;
    amount: string;
    receiptDiscountAmount?: string;
    discountAmount?: string;
}

interface Props {
    items: readonly Item[];
    discounts: readonly { description: string; amount: string | null }[];
    targets: readonly string[];
    eligible: readonly (readonly string[])[];
    proposal: readonly Item[] | null;
    reviewedTotal: string;
    assigned: boolean;
    pending: boolean;
    busy: boolean;
    currency: string;
    language: string;
    mobile?: boolean;
    categoryName: (id: string) => string;
    onTarget: (index: number, target: string) => void;
    onEligible: (index: number, keys: string[]) => void;
    onApply: () => void;
}

export function ReceiptDiscountEditor({ items, discounts, targets, eligible, proposal, reviewedTotal, assigned, pending, busy, mobile = false,
    currency, language, categoryName, onTarget, onEligible, onApply }: Props) {
    const { t } = useTranslation();
    const receiptLevel = targets.some(target => target === receiptDiscountScope);
    const money = (value: string) => currency ? formatDecimalAmount(value, currency, language) : value;
    const before = proposal ? sumDecimalAmounts(proposal.map(item => subtractDecimalAmounts(item.amount, item.receiptDiscountAmount || '0'))) : '0';
    const savings = proposal ? negateDecimalAmount(sumDecimalAmounts(proposal.map(item => item.receiptDiscountAmount || '0'))) : '0';
    const gross = sumDecimalAmounts(items.map(item => subtractDecimalAmounts(
        normalizeReceiptAmount(item.amount) || '0', normalizeReceiptAmount(item.discountAmount || '0') || '0')));
    const expected = sumDecimalAmounts([gross, ...discounts.map(discount => normalizeReceiptAmount(discount.amount ?? '') || '0')]);
    const reviewed = normalizeReceiptAmount(reviewedTotal);
    const gap = reviewed ? subtractDecimalAmounts(expected, reviewed) : null;
    const assignedTo = (key: string, except: number) => targets.flatMap((target, index) => target === key && index !== except ? [index + 1] : []);
    const missing = targets.some(target => !target) || targets.some((target, index) => target === receiptDiscountScope && !eligible[index]?.length);
    const discountControls = (discount: { description: string; amount: string | null }, index: number) => <>
        <AverioField>{t('receipts.ux.discountTarget', { description: discount.description, amount: discount.amount })}
            <AverioSelect aria-label={t('receipts.ux.discountTarget', { description: discount.description, amount: discount.amount })}
                value={targets[index]} onChange={event => onTarget(index, event.target.value)}>
                <option value="">{t('receipts.ux.chooseDiscountTarget')}</option>
                <option value={receiptDiscountScope}>{t('receipts.ux.wholeReceipt')}</option>
                {items.map((item, itemIndex) => <option key={item.key} value={item.key}>{itemIndex + 1}. {item.description} · {item.amount}{assignedTo(item.key, index).length ? ` · ${t('receipts.ux.alreadyDiscounted', { numbers: assignedTo(item.key, index).join(', ') })}` : ''}</option>)}
            </AverioSelect>
            {targets[index] && targets[index] !== receiptDiscountScope && assignedTo(targets[index], index).length > 0 &&
                <span className="text-xs font-semibold text-amber-800 dark:text-amber-200">{t('receipts.ux.alreadyDiscounted', { numbers: assignedTo(targets[index], index).join(', ') })}</span>}
        </AverioField>
        {targets[index] === receiptDiscountScope && <>
            <div className="flex items-center gap-1">
                <span className="text-sm font-semibold">{t('receipts.ux.wholeReceipt')}</span>
                <InfoPopover label={t('receipts.ux.wholeReceipt')}>{t('receipts.ux.wholeReceiptHelp')}</InfoPopover>
            </div>
            <details>
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{t('receipts.ux.eligibleItems', { count: eligible[index].length })}</summary>
                <fieldset className="grid min-w-0 gap-1">
                    <legend className="sr-only">{t('receipts.ux.eligibilityFor', { description: discount.description, amount: discount.amount })}</legend>
                    {items.map(item => <label key={item.key} className="flex min-h-11 items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4 shrink-0 accent-emerald-500" checked={eligible[index].includes(item.key)}
                            onChange={event => onEligible(index, event.target.checked
                                ? [...eligible[index], item.key] : eligible[index].filter(key => key !== item.key))} />
                        <span className="min-w-0 break-words">{item.description}</span>
                    </label>)}
                </fieldset>
            </details>
        </>}
    </>;
    return <fieldset className="grid min-w-0 gap-3 rounded-xl border border-emerald-300 p-3 dark:border-emerald-800" disabled={busy}>
        <legend className="px-1 font-semibold">{t('receipts.kinds.Discount')}</legend>
        <div className="flex items-center gap-1">
            <p>{t(assigned ? 'receipts.ux.discountsAssigned' : 'receipts.ux.discountsUnassigned', {
                amount: sumDecimalAmounts(discounts.map(discount => normalizeReceiptAmount(discount.amount ?? '') || '0')),
            })}</p>
            <InfoPopover label={t('receipts.kinds.Discount')}>{t('receipts.ux.discountAssignmentHelp')}</InfoPopover>
        </div>
        {discounts.map((discount, index) => mobile ? <details key={index} open={!targets[index] || undefined}
            className="min-w-0 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
            <summary className="min-h-11 cursor-pointer list-item break-words font-semibold">
                <span className="mr-2 text-slate-500 dark:text-slate-400">{index + 1}.</span>{discount.description}
                <span className="ml-2 whitespace-nowrap text-emerald-700 dark:text-emerald-300">{discount.amount}</span>
                <span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300">
                    {targets[index] === receiptDiscountScope ? t('receipts.ux.wholeReceipt')
                        : items.find(item => item.key === targets[index])?.description || t('receipts.ux.chooseDiscountTarget')}
                </span>
            </summary>
            <div className="mt-2 grid gap-2">{discountControls(discount, index)}</div>
        </details> : <div key={index} className="grid min-w-0 gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
            {discountControls(discount, index)}
        </div>)}
        {receiptLevel && proposal && <section className="grid min-w-0 gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 dark:border-emerald-900 dark:bg-emerald-950/20"
            aria-label={t('receipts.ux.voucherPreview')}>
            <div className="flex items-center gap-1">
                <h4 className="font-semibold">{t('receipts.ux.voucherPreview')}</h4>
                <InfoPopover label={t('receipts.ux.voucherPreview')}>{t('receipts.ux.voucherPreviewHelp')}</InfoPopover>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt>{t('receipts.ux.beforeVouchers')}</dt><dd className="font-semibold">{money(before)}</dd></div>
                <div><dt>{t('receipts.ux.voucherSavings')}</dt><dd className="font-semibold text-emerald-800 dark:text-emerald-200">{money(savings)}</dd></div>
                <div><dt>{t('receipts.ux.netExpense')}</dt><dd className="font-semibold">{money(sumDecimalAmounts(proposal.map(item => item.amount)))}</dd></div>
            </dl>
            <div className="min-w-0 max-w-full overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-primary-500" tabIndex={0} role="region" aria-label={t('receipts.ux.voucherAllocation')}>
                <table className="w-full min-w-[420px] text-left text-xs">
                    <caption className="sr-only">{t('receipts.ux.voucherAllocation')}</caption>
                    <thead><tr className="border-b border-emerald-200 dark:border-emerald-900">
                        <th scope="col" className="p-2">{t('transactionManagement.itemDescription')}</th>
                        <th scope="col" className="p-2 text-right">{t('receipts.ux.beforeVouchers')}</th>
                        <th scope="col" className="p-2 text-right">{t('receipts.ux.voucherShare')}</th>
                        <th scope="col" className="p-2 text-right">{t('receipts.ux.netExpense')}</th>
                    </tr></thead>
                    <tbody>{proposal.map(item => <tr key={item.key} className="border-b border-emerald-100 last:border-0 dark:border-emerald-900">
                        <th scope="row" className="p-2 font-medium"><span className="block">{item.description}</span><span className="block text-slate-600 dark:text-slate-300">{categoryName(item.categoryId)}</span></th>
                        <td className="p-2 text-right whitespace-nowrap">{money(subtractDecimalAmounts(item.amount, item.receiptDiscountAmount || '0'))}</td>
                        <td className="p-2 text-right whitespace-nowrap">{money(item.receiptDiscountAmount || '0')}</td>
                        <td className="p-2 text-right font-semibold whitespace-nowrap">{money(item.amount)}</td>
                    </tr>)}</tbody>
                </table>
            </div>
        </section>}
        {!proposal && <div role="status" id="receipt-discount-blocker" className="grid gap-1 text-sm text-amber-900 dark:text-amber-200">
            {missing && <p>{t('receipts.ux.missingDiscountTarget')}</p>}
            {gap !== null && gap !== '0' && <p>{t(gap.startsWith('-') ? 'receipts.ux.discountGapBelow' : 'receipts.ux.discountGapAbove',
                { amount: money(gap.replace(/^-/, '')), expected: money(expected), total: money(reviewed!) })}</p>}
            {!missing && (gap === null || gap === '0') && <p>{t('receipts.ux.discountInvalidAmounts')}</p>}
        </div>}
        <AverioButton disabled={busy || !proposal} aria-describedby={!proposal ? 'receipt-discount-blocker' : undefined} onClick={onApply}>{t(assigned ? 'receipts.ux.reassignDiscounts' : 'receipts.ux.applyDiscounts')}</AverioButton>
        {pending && <p role="status" className="text-sm text-amber-900 dark:text-amber-200">{t('receipts.ux.discountsPending')}</p>}
    </fieldset>;
}
