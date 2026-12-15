import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { MutationObserver, QueryClient, QueryObserver, queryOptions } from '@tanstack/react-query';

function load(file, imports) {
    const code = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const context = { exports: {}, require: name => {
        if (!(name in imports)) throw new Error(`Unexpected import ${name}`);
        return imports[name];
    } };
    vm.runInNewContext(code, context);
    return context.exports;
}

for (const operation of ['create', 'update', 'void']) {
    for (const active of [false, true]) {
        test(`${operation} transaction refreshes ${active ? 'visible' : 'cached'} goal totals and account reservations`, async () => {
            const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
            let changed = false;
            const goals = load('../src/features/goals/goalQueries.ts', {
                '@tanstack/react-query': { queryOptions },
                '../../shared/api/apiFetch': { apiFetch: async url => url.endsWith('/accounts')
                    ? [{ accountId: 'account', reserved: changed ? '100' : '50', available: changed ? '0' : '50' }]
                    : [{ id: 'goal', spent: changed ? '0' : '50', available: changed ? '100' : '50' }] },
            });
            const keyModule = (name, exported) => ({ [exported]: new Proxy({}, {
                get: () => (user, household) => [name, user, household],
            }) });
            const write = async () => { changed = true; };
            const { useTransactionMutations } = load('../src/features/transactions/api/useTransactionMutations.ts', {
                '@tanstack/react-query': { useQueryClient: () => client,
                    useMutation: options => new MutationObserver(client, options) },
                './transactionApi': { createTransaction: write, updateTransaction: write, voidTransaction: write },
                './transactionQueries': keyModule('transactions', 'transactionQueryKeys'),
                '../../reimbursements/reimbursementQueries': keyModule('reimbursements', 'reimbursementKeys'),
                '../../activities/activityQueries': keyModule('activities', 'activityKeys'),
                '../../dashboard/api/dashboardQueryKeys': keyModule('dashboard', 'dashboardQueryKeys'),
                '../../accounts/api/accountsQueryKeys': keyModule('accounts', 'accountsQueryKeys'),
                '../../money-back/moneyBackQueryKeys': keyModule('money-back', 'moneyBackQueryKeys'),
                '../refunds/itemRefundQueries': keyModule('item-refunds', 'itemRefundKeys'),
                '../../notifications/notificationsApi': keyModule('notifications', 'notificationKeys'),
                '../../goals/goalQueries': goals,
            });
            const list = goals.goalApi.list('user', 'household', '2026-12-15');
            const accounts = goals.goalApi.accounts('user', 'household');
            const other = goals.goalApi.list('other-user', 'household', '2026-12-15');
            const otherHousehold = goals.goalApi.accounts('user', 'other-household');
            const unsubscribe = [];
            try {
                await client.fetchQuery(list);
                await client.fetchQuery(accounts);
                client.setQueryData(other.queryKey, []);
                client.setQueryData(otherHousehold.queryKey, []);
                if (active) {
                    unsubscribe.push(new QueryObserver(client, list).subscribe(() => {}));
                    unsubscribe.push(new QueryObserver(client, accounts).subscribe(() => {}));
                }
                await useTransactionMutations('user', 'household')[operation].mutate({
                    id: 'expense', expectedUpdatedAt: '2026-12-15T12:00:00Z', request: {},
                });
                if (!active) {
                    assert.equal(client.getQueryState(list.queryKey).isInvalidated, true);
                    assert.equal(client.getQueryState(accounts.queryKey).isInvalidated, true);
                    await client.fetchQuery(list);
                    await client.fetchQuery(accounts);
                }
                assert.equal(client.getQueryData(list.queryKey)[0].spent, '0');
                assert.equal(client.getQueryData(list.queryKey)[0].available, '100');
                assert.equal(client.getQueryData(accounts.queryKey)[0].reserved, '100');
                assert.equal(client.getQueryData(accounts.queryKey)[0].available, '0');
                assert.equal(client.getQueryState(other.queryKey).isInvalidated, false);
                assert.equal(client.getQueryState(otherHousehold.queryKey).isInvalidated, false);
            } finally { unsubscribe.forEach(stop => stop()); client.clear(); }
        });
    }
}
