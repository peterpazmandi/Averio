import { format } from 'date-fns';
import type { CategoryReportSearch } from '../features/dashboard/categoryReportSearch';
import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { CategoryReportPage } from '../features/dashboard/components/CategoryReportPage';
import { categoryReportSearch } from '../features/dashboard/categoryReportSearch';
import { StatisticsPage, type StatisticsFilters } from '../features/transactions/components/StatisticsPage';

export const Route = createFileRoute('/_authenticated/app/statistics')({
    validateSearch: (search: Record<string, unknown>) =>
        ({
            ...categoryReportSearch(search),
            month:
                typeof search.month === 'string' &&
                /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month) &&
                search.month >= '0002-01' &&
                search.month <= format(new Date(), 'yyyy-MM')
                    ? search.month
                    : undefined,
            reportCurrency:
                typeof search.reportCurrency === 'string' && ['EUR', 'HUF', 'USD'].includes(search.reportCurrency)
                    ? search.reportCurrency
                    : undefined,
            personal: search.personal === true || search.personal === 'true' ? true : undefined,
        }) as CategoryReportSearch & StatisticsFilters,
    component: StatisticsRoute,
});

function StatisticsRoute() {
    const navigate = Route.useNavigate();
    const auth = useAuth();
    const search = Route.useSearch();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) {
        return null;
    }

    const { from, to, currency, kind, category } = search;
    if (from && to && currency && kind) {
        return (
            <CategoryReportPage
                key={`${auth.user.userId}:${auth.user.household.householdId}:${JSON.stringify(search)}`}
                userId={auth.user.userId}
                householdId={auth.user.household.householdId}
                report={{ from, to, currency, kind, category }}
            />
        );
    }

    return (
        <StatisticsPage
            key={auth.user.userId + auth.user.household.householdId}
            filters={search}
            onFilter={(next) => void navigate({ search: next })}
            userId={auth.user.userId}
            householdId={auth.user.household.householdId}
        />
    );
}
