import { queryOptions } from '@tanstack/react-query';
import { StatisticsReportsApi } from '../../shared/api/generated';
import { generatedApiConfiguration } from '../../shared/api/generatedApiConfiguration';

export const reportsApi = new StatisticsReportsApi(generatedApiConfiguration);
export type ReportScope = { userId: string; householdId: string; currency: string; personal: boolean };
export const reportKeys = {
    household: (userId: string, householdId: string) => ['statistics', userId, householdId, 'reports'] as const,
};
const root = (s: ReportScope) => [...reportKeys.household(s.userId, s.householdId), s.currency, s.personal] as const;
export const reports = {
    goals: (s: ReportScope, to: string) => queryOptions({
        queryKey: [...root(s), 'goals', to],
        queryFn: ({ signal }) => reportsApi.apiV1HouseholdsHouseholdIdStatisticsGoalsGet({ ...s, to }, { signal }),
    }),
    timelineKey: (s: ReportScope, anchor: string, today: string) => [...root(s), 'timeline', anchor, today] as const,
    overview: (s: ReportScope, to: string) =>
        queryOptions({
            queryKey: [...root(s), 'overview', to],
            queryFn: ({ signal }) =>
                reportsApi.apiV1HouseholdsHouseholdIdStatisticsOverviewGet({ ...s, to }, { signal }),
        }),
    review: (s: ReportScope, to: string) =>
        queryOptions({
            queryKey: [...root(s), 'review', to],
            queryFn: ({ signal }) => reportsApi.apiV1HouseholdsHouseholdIdStatisticsReviewGet({ ...s, to }, { signal }),
        }),
    forecast: (s: ReportScope, asOf: string, days: number) =>
        queryOptions({
            queryKey: [...root(s), 'forecast', asOf, days],
            queryFn: ({ signal }) =>
                reportsApi.apiV1HouseholdsHouseholdIdStatisticsForecastGet({ ...s, asOf, days }, { signal }),
        }),
    comparison: (s: ReportScope, from: string, to: string) =>
        queryOptions({
            queryKey: [...root(s), 'compare', from, to],
            queryFn: ({ signal }) =>
                reportsApi.apiV1HouseholdsHouseholdIdStatisticsComparisonGet({ ...s, from, to }, { signal }),
        }),
    entries: (s: ReportScope, from: string, to: string, categoryId: string, offset: number) =>
        queryOptions({
            queryKey: [...root(s), 'items', from, to, categoryId, offset],
            queryFn: ({ signal }) =>
                reportsApi.apiV1HouseholdsHouseholdIdStatisticsCategoriesCategoryIdEntriesGet(
                    { ...s, from, to, categoryId, offset },
                    { signal },
                ),
        }),
};
