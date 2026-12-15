import { queryOptions } from '@tanstack/react-query';
import { apiFetch } from '../../shared/api/apiFetch';

export type Goal = {
    id: string; name: string; description?: string | null; currency: string;
    targetAmount: string; targetDate?: string | null; ownerHouseholdMemberId?: string | null;
    saved: string; remaining: string; monthlyRequired?: string | null;
    version: string; linkedTransferIds: string[];
    allocations: { id: string; accountId: string; accountName: string; amount: string; canModify: boolean }[];
    spent: string; available: string; purchases: { transactionId: string; description: string; occurredOn: string;
        amount: string; isActive: boolean; fundingAccountId: string; settled: boolean; hasSettlement: boolean }[];
    underfunded: boolean;
    plannedMonthlyAmount?: string | null; estimatedCompletion?: string | null; onTrack?: boolean | null;
    activity: { id: string; type: string; amount: string; createdAt: string;
        accountName?: string | null; relatedGoalName?: string | null; actorName?: string | null }[];
    autoRules: { id: string; accountId: string; amount: string; dayOfMonth: number;
        active: boolean; lastSkippedAt?: string | null }[];
};
export type GoalInput = {
    name: string; description: string | null; currency: string; targetAmount: string;
    targetDate: string | null; personal: boolean; version?: string; plannedMonthlyAmount: string | null;
};
export type GoalAccountAvailability = { accountId: string; balance: string; reserved: string;
    available: string; committed: string };

const root = (householdId: string) => `/api/v1/households/${householdId}/goals`;
export const goalKeys = {
    household: (userId: string, householdId: string) => ['goals', userId, householdId] as const,
};
export const goalKey = (userId: string, householdId: string, today: string) =>
    [...goalKeys.household(userId, householdId), today] as const;
export const goalApi = {
    list: (userId: string, householdId: string, today: string) => queryOptions({
        queryKey: goalKey(userId, householdId, today),
        queryFn: ({ signal }) => apiFetch<Goal[]>(`${root(householdId)}?today=${today}`, { signal }),
    }),
    accounts: (userId: string, householdId: string) => queryOptions({
        queryKey: [...goalKeys.household(userId, householdId), 'account-availability'],
        queryFn: ({ signal }) => apiFetch<GoalAccountAvailability[]>(`${root(householdId)}/accounts`, { signal }),
    }),
    create: (householdId: string, input: GoalInput) => apiFetch<string>(root(householdId), {
        method: 'POST', body: JSON.stringify(input),
    }),
    update: (householdId: string, goalId: string, input: GoalInput) => apiFetch<void>(`${root(householdId)}/${goalId}`, {
        method: 'PUT', body: JSON.stringify(input),
    }),
    remove: (householdId: string, goal: Goal) => apiFetch<void>(
        `${root(householdId)}/${goal.id}?version=${encodeURIComponent(goal.version)}`, { method: 'DELETE' }),
    link: (householdId: string, goalId: string, transferId: string, version: string) => apiFetch<void>(
        `${root(householdId)}/${goalId}/contributions/${transferId}`, {
            method: 'PUT', body: JSON.stringify({ version }),
        }),
    unlink: (householdId: string, goalId: string, transferId: string, version: string) => apiFetch<void>(
        `${root(householdId)}/${goalId}/contributions/${transferId}?version=${encodeURIComponent(version)}`,
        { method: 'DELETE' }),
    allocate: (householdId: string, goalId: string, accountId: string, amount: string) => apiFetch<string>(
        `${root(householdId)}/${goalId}/allocations`, { method: 'POST', body: JSON.stringify({ accountId, amount }) }),
    unallocate: (householdId: string, goalId: string, allocationId: string) => apiFetch<void>(
        `${root(householdId)}/${goalId}/allocations/${allocationId}`, { method: 'DELETE' }),
    purchase: (householdId: string, goalId: string, transactionId: string, amount: string,
        version: string, fundingAccountId: string) => apiFetch<void>(
        `${root(householdId)}/${goalId}/purchases/${transactionId}`, {
            method: 'PUT', body: JSON.stringify({ amount, version, fundingAccountId }),
        }),
    unpurchase: (householdId: string, goalId: string, transactionId: string) => apiFetch<void>(
        `${root(householdId)}/${goalId}/purchases/${transactionId}`, { method: 'DELETE' }),
    move: (householdId: string, goalId: string, targetGoalId: string, allocationId: string, amount: string) =>
        apiFetch<void>(`${root(householdId)}/${goalId}/moves`, {
            method: 'POST', body: JSON.stringify({ targetGoalId, allocationId, amount }),
        }),
    autoRule: (householdId: string, goalId: string, accountId: string, amount: string, dayOfMonth: number) =>
        apiFetch<string>(`${root(householdId)}/${goalId}/auto-rules`, {
            method: 'POST', body: JSON.stringify({ accountId, amount, dayOfMonth }),
        }),
    pauseRule: (householdId: string, goalId: string, ruleId: string) =>
        apiFetch<void>(`${root(householdId)}/${goalId}/auto-rules/${ruleId}`, { method: 'DELETE' }),
    settle: (householdId: string, goalId: string, transactionId: string, transferId: string | null,
        version: string | null) => apiFetch<void>(
        `${root(householdId)}/${goalId}/purchases/${transactionId}/settlement`, {
            method: 'PUT', body: JSON.stringify({ transferId, version }),
        }),
};
