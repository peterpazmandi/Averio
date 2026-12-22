import { Link, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ConceptIcon } from './concept/ConceptIcon';

export function AppNavigation({ onNavigate, receiptReviewCount = 0 }: { onNavigate?: () => void; receiptReviewCount?: number }) {
    const { t } = useTranslation();
    const purchasesOpen = useRouterState({ select: state => state.location.pathname === '/purchases' });

    return (
        <nav className="av-nav" aria-label={t('app.navigation.label')}>
            <div className="av-nav-label">{t('concept.overview')}</div>
            <Link to="/app" activeOptions={{ exact: true }} className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }}
                onClick={onNavigate}>
                <ConceptIcon name="dashboard" />{t('app.navigation.dashboard')}
            </Link>

            <div className="av-nav-label">{t('concept.money')}</div>
            <Link to="/app/accounts" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }}
                onClick={onNavigate}>
                <ConceptIcon name="accounts" />{t('app.navigation.accounts')}
            </Link>
            <Link to="/app/transactions" search={{ create: undefined }} className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }}
                onClick={onNavigate}>
                <ConceptIcon name="transactions" />{t('navigation.transactions')}
            </Link>
            <Link to="/app/receipts" className="av-nav-item relative" activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="receipt" />{t('receipts.title')}
                {receiptReviewCount > 0 && <span className="absolute -right-1 -top-1 inline-flex min-h-7 min-w-7 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-bold leading-none text-white shadow-sm" aria-label={t('receipts.pendingCount', { count: receiptReviewCount })}>{receiptReviewCount > 99 ? '99+' : receiptReviewCount}</span>}
            </Link>
            <Link to="/app/transfers" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="transfers" />{t('transfers.title')}
            </Link>
            <Link to={'/app/money-back' as never} className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="transactions" />{t('moneyBack.title')}
            </Link>
            <Link to="/app/recurring" className="av-nav-item" activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="recurring" />{t('recurring.title')}
            </Link>
            <Link to="/app/categories" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="categories" />{t('categoryManagement.title')}
            </Link>

            <div className="av-nav-label">{t('concept.planning')}</div>
            <Link to="/app/activities" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="goals" />{t('activities.title')}
            </Link>
            <Link to="/app/goals" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="goals" />{t('concept.nav.goals')}
            </Link>
            <Link to="/app/statistics" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }}
                onClick={onNavigate}>
                <ConceptIcon name="statistics" />{t('navigation.statistics')}
            </Link>

            <div className="av-nav-label">{t('concept.settings')}</div>
            <Link to="/app/household" className="av-nav-item"
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="household" />{t('householdSettings.title')}
            </Link>
            <Link to="/app/premium" className="av-nav-item" activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <span className="text-amber-400"><ConceptIcon name="crown" /></span>{t('billing.title')}
            </Link>
            <Link to="/app/profile" className={`av-nav-item${purchasesOpen ? ' active' : ''}`} aria-current={purchasesOpen ? 'location' : undefined}
                activeProps={{ className: 'active', 'aria-current': 'page' }} onClick={onNavigate}>
                <ConceptIcon name="profile" />{t('concept.nav.profile')}
            </Link>
        </nav>
    );
}


