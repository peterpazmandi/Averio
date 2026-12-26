import { useEffect, useId, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';

interface ReceiptAccountOption {
    id: string;
    name: string;
    currency: string;
    visibility: string;
}

interface Props {
    accounts: ReceiptAccountOption[];
    value: string;
    premium: boolean;
    disabled: boolean;
    onChange: (id: string) => void;
}

export function ReceiptAccountSelect({ accounts, value, premium, disabled, onChange }: Props) {
    const { t } = useTranslation();
    const id = useId();
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const options = useRef<(HTMLButtonElement | null)[]>([]);
    const selected = accounts.find(account => account.id === value);
    const hasLockedAccounts = !premium && accounts.some(account => account.visibility === 'Private');

    useEffect(() => {
        if (!open) return;
        function closeOutside(event: PointerEvent) {
            if (!root.current?.contains(event.target as Node)) setOpen(false);
        }
        document.addEventListener('pointerdown', closeOutside);
        return () => document.removeEventListener('pointerdown', closeOutside);
    }, [open]);

    function focusOption(direction: 1 | -1, from: number) {
        if (!accounts.length) return;
        for (let step = 1; step <= accounts.length; step++) {
            const index = (from + step * direction + accounts.length * 2) % accounts.length;
            if (!options.current[index]?.disabled) { options.current[index]?.focus(); return; }
        }
    }

    return <div className="relative grid min-w-0 gap-[7px] text-[13px] font-semibold" ref={root}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
        <span id={id + '-label'}>{t('transactionManagement.account')}</span>
        <button ref={trigger} type="button" data-testid="receipt-account-select" className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-slate-400 bg-white px-3 text-left text-sm dark:border-slate-600 dark:bg-slate-900"
            disabled={disabled} aria-labelledby={id + '-label ' + id + '-selection'} aria-haspopup="listbox"
            aria-describedby={hasLockedAccounts ? id + '-premium-help' : undefined}
            aria-expanded={open} aria-controls={id + '-options'}
            onClick={() => setOpen(current => !current)}
            onKeyDown={event => {
                if (event.key === 'Escape') setOpen(false);
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault(); setOpen(true);
                    requestAnimationFrame(() => {
                        const selectedIndex = accounts.findIndex(account => account.id === value);
                        focusOption(event.key === 'ArrowDown' ? 1 : -1,
                            selectedIndex < 0 && event.key === 'ArrowUp' ? 0 : selectedIndex);
                    });
                }
            }}>
            <span id={id + '-selection'} className="min-w-0 flex-1 truncate">{selected ? `${selected.name} · ${selected.currency}` : t('receipts.ux.chooseAccount')}</span>
            {selected?.visibility === 'Private' && <span className="text-amber-600 dark:text-amber-300"><ConceptIcon name="crown" /></span>}
            <ConceptIcon name="chevronDown" />
        </button>
        {open && <div className="absolute inset-x-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div id={id + '-options'} role="listbox" aria-labelledby={id + '-label'} className="max-h-60 overflow-y-auto">
                {accounts.map((account, index) => {
                    const locked = account.visibility === 'Private' && !premium;
                    return <button key={account.id} data-account-id={account.id} ref={element => { options.current[index] = element; }}
                        type="button" role="option" aria-selected={account.id === value} aria-disabled={locked}
                        aria-describedby={locked ? id + '-premium-help' : undefined}
                        aria-label={locked ? t('receipts.privateAccountPremiumOption', { name: account.name }) : undefined}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 dark:hover:bg-slate-800"
                        onKeyDown={event => {
                            if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
                            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                                event.preventDefault(); focusOption(event.key === 'ArrowDown' ? 1 : -1, index);
                            }
                        }}
                        onClick={() => { if (locked) return; onChange(account.id); setOpen(false); trigger.current?.focus(); }}>
                        <span className="min-w-0 flex-1 truncate">{account.name} · {account.currency}</span>
                        {account.visibility === 'Private' && <span className="text-amber-600 dark:text-amber-300"><ConceptIcon name="crown" /></span>}
                    </button>;
                })}
            </div>
            {hasLockedAccounts && <div className="border-t border-slate-200 px-3 py-2 text-xs font-normal dark:border-slate-700">
                <Link to="/app/premium" target="_blank" rel="noopener noreferrer" className="mt-1 flex min-h-10 items-center gap-2 font-semibold text-emerald-700 underline dark:text-emerald-300">
                    <ConceptIcon name="crown" />{t('receipts.privateAccountPremiumAction')}
                </Link>
            </div>}
        </div>}
        {hasLockedAccounts && <p id={id + '-premium-help'} className="text-xs font-normal text-amber-800 dark:text-amber-200">{t('receipts.privateAccountPremiumHelp')}</p>}
    </div>;
}
