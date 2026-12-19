import { InfoPopover } from '../../../shared/components/ui/InfoPopover';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../../shared/api/ApiError';
import { formatDecimalAmount, toScaledDecimal } from '../../../shared/money/decimalAmount';
import {
    ConceptIcon,
    type ConceptIconName,
} from '../../../shared/components/concept/ConceptIcon';
import type { AccountData } from '../api/accountsApi';
import type { GoalAccountAvailability } from '../../goals/goalQueries';
import { AccountOwnershipSummary } from './AccountOwnershipSummary';

interface Props {
    account: AccountData;
    currentMemberId?: string;
    busy: boolean;
    onArchive: () => Promise<unknown>;
    onRestore: () => Promise<unknown>;
    goalAvailability?: GoalAccountAvailability;
}

export function AccountCard({
    account,
    currentMemberId,
    busy,
    onArchive,
    onRestore,
    goalAvailability,
}: Props) {
    const { t, i18n } = useTranslation();
    const [confirm, setConfirm] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const archived = account.status === 'Archived';
    const canModify = !account.cutoverAtUtc && !!currentMemberId && (
        account.scope === 'Household'
        || account.owners.some(owner =>
            owner.householdMemberId === currentMemberId)
    );
    const canViewHistory = !!currentMemberId && (account.scope === 'Household'
        || account.owners.some(owner => owner.householdMemberId === currentMemberId));
    const language = i18n.resolvedLanguage ?? i18n.language;
    const balance = formatDecimalAmount(
        account.currentBalanceAmount,
        account.currency,
        language,
    );
    const openingBalance = formatDecimalAmount(
        account.balanceAnchorAmount,
        account.currency,
        language,
    );
    const date = new Intl.DateTimeFormat(language, {
        dateStyle: 'medium',
        timeZone: 'UTC',
    }).format(new Date(account.balanceAnchorDate + 'T00:00:00Z'));

    async function changeStatus() {
        setError(null);
        try {
            await (archived ? onRestore() : onArchive());
            setConfirm(false);
        } catch (cause) {
            setError(
                cause instanceof ApiError
                    ? cause.message
                    : t('errors.genericDescription'),
            );
        }
    }

    const types: Record<string, {
        key: string;
        icon: ConceptIconName;
        tone: string;
    }> = {
        Checking: { key: 'checking', icon: 'bank', tone: 'blue' },
        Savings: { key: 'savings', icon: 'savings', tone: 'teal' },
        Cash: { key: 'cash', icon: 'cash', tone: 'amber' },
        CreditCard: { key: 'creditCard', icon: 'accounts', tone: 'purple' },
    };
    const accountType = types[account.type];

    return (
        <article className="av-card av-account-card" aria-label={account.name}>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="break-words font-semibold">{account.name}</h3>
                <span className={
                    'av-badge av-account-status'
                    + (archived ? '' : ' av-account-status-active')
                }>
                    {t(archived
                        ? 'accountManagement.archived'
                        : 'accountManagement.active')}
                </span>
            </div>

            <div className="av-account-type-row">
                <span className="av-account-type" data-tone={accountType.tone}>
                    <ConceptIcon name={accountType.icon} />
                    {t('onboarding.account.' + accountType.key)}
                </span>
                <span className="av-account-currency">{account.currency}</span>
            </div>

            <div className="av-account-balance-block">
                <span className="av-label">
                    {t('accountManagement.currentBalance')} <InfoPopover label={t('accountManagement.currentBalance')}>{t('accountManagement.trackedBalanceHelp')}</InfoPopover>
                </span>
                <p className={
                    'av-kpi break-words'
                    + (balance.length > 20 ? ' av-long-amount' : '')
                }>
                    {balance}
                </p>
                <p className="av-subtle">
                    {t('accountManagement.openingBalance')}: {openingBalance}
                    {' · '}
                    <time dateTime={account.balanceAnchorDate}>{date}</time>
                </p>
                {goalAvailability && <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30">
                    <span>{t('goals.accountReserved')}<b className="block tabular-nums">{formatDecimalAmount(goalAvailability.reserved, account.currency, language)}</b></span>
                    <span>{t('goals.accountFree')}<b className="block tabular-nums">{formatDecimalAmount(goalAvailability.available, account.currency, language)}</b></span>
                    {toScaledDecimal(goalAvailability.committed) > 0n && <span className="col-span-2 text-amber-800 dark:text-amber-200">{t('goals.pendingCover', {
                        amount: formatDecimalAmount(goalAvailability.committed, account.currency, language),
                    })}</span>}
                    {toScaledDecimal(goalAvailability.reserved) > toScaledDecimal(goalAvailability.balance) && <span className="col-span-2 text-amber-800 dark:text-amber-200">{t('goals.underfunded')}</span>}
                </div>}
            </div>

            <AccountOwnershipSummary account={account} />

            <Link to="/app/transactions" search={{ account: account.id, dates: 'all' }}
                className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold text-emerald-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-emerald-400">
                {t('transactionLinks.viewTransactions')}
            </Link>
            {canViewHistory && (
                <div className="av-account-actions">
                    {(!archived && canModify || archived || !!account.cutoverAtUtc) && (
                        <Link
                            className="av-btn"
                            to="/app/accounts/$accountId/edit"
                            params={{ accountId: account.id }}
                            disabled={busy}
                        >
                            {t(archived || account.cutoverAtUtc ? 'accountManagement.viewHistory' : 'accountManagement.edit')}
                        </Link>
                    )}
                    {canModify && <button
                        type="button"
                        className="av-btn"
                        disabled={busy}
                        onClick={() => setConfirm(true)}
                    >
                        {t(archived
                            ? 'accountManagement.restore'
                            : 'accountManagement.archive')}
                    </button>}
                </div>
            )}

            {confirm && (
                <div
                    className="space-y-3"
                    role="group"
                    aria-label={t('accountManagement.confirm')}
                >
                    <p>
                        {t(archived
                            ? 'accountManagement.restoreHelp'
                            : 'accountManagement.archiveHelp')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className="av-btn av-primary"
                            disabled={busy}
                            onClick={() => {
                                void changeStatus();
                            }}
                        >
                            {t('accountManagement.confirm')}
                        </button>
                        <button
                            type="button"
                            className="av-btn"
                            disabled={busy}
                            onClick={() => setConfirm(false)}
                        >
                            {t('accountManagement.cancel')}
                        </button>
                    </div>
                </div>
            )}

            {error && <p role="alert" className="av-error">{error}</p>}
        </article>
    );
}

