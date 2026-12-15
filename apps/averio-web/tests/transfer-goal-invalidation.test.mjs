import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { MutationObserver, QueryClient, QueryObserver, queryOptions } from '@tanstack/react-query';

function load(file, imports = {}) {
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

const { ApiError } = load('../src/shared/api/ApiError.ts');

function harness({ error } = {}) {
    const client = new QueryClient({ defaultOptions: {
        queries: { staleTime: Infinity, retry: false }, mutations: { retry: false },
    } });
    let voided = false;
    const goals = load('../src/features/goals/goalQueries.ts', {
        '@tanstack/react-query': { queryOptions },
        '../../shared/api/apiFetch': { apiFetch: async url => url.endsWith('/accounts')
            ? [{ accountId: 'savings', reserved: voided ? '100' : '150', available: '850' }]
            : [{ id: 'goal', saved: voided ? '100' : '150', remaining: voided ? '50' : '0' }] },
    });
    const { useTransferMutations } = load('../src/features/transfers/transferQueries.ts', {
        '../../shared/api/ApiError': { ApiError },
        '@tanstack/react-query': {
            useQueryClient: () => client,
            useMutation: options => new MutationObserver(client, options),
        },
        '../../shared/api/generatedApiConfiguration': { generatedApiConfiguration: {} },
        '../../shared/api/generated': { TransfersApi: class {
            async apiV1HouseholdsHouseholdIdTransfersPost() { if (error) throw error; }
            async apiV1HouseholdsHouseholdIdTransfersTransferIdPut() { if (error) throw error; }
            async apiV1HouseholdsHouseholdIdTransfersTransferIdDelete() {
                if (error) throw error;
                voided = true;
            }
        } },
        '../accounts/api/accountsQueryKeys': load('../src/features/accounts/api/accountsQueryKeys.ts'),
        '../dashboard/api/dashboardQueryKeys': load('../src/features/dashboard/api/dashboardQueryKeys.ts'),
        '../personal-money/personalMoneyQueries': { personalMoneyKeys: {
            mine: (user, household) => ['personal-money', user, household],
            boundary: (user, household) => ['boundary', user, household],
        } },
        '../statistics/reportQueries': { reportKeys: { household: (user, household) => ['reports', user, household] } },
        '../goals/goalQueries': goals,
    });
    return { client, goals, mutations: useTransferMutations('user', 'household') };
}

for (const active of [false, true]) {
    test(`voiding a linked transfer refreshes ${active ? 'visible' : 'cached'} goal funding and account reservations`, async () => {
        const { client, goals, mutations } = harness();
        const list = goals.goalApi.list('user', 'household', '2026-12-15');
        const accounts = goals.goalApi.accounts('user', 'household');
        const unsubscribe = [];
        try {
            await client.fetchQuery(list);
            await client.fetchQuery(accounts);
            assert.equal(client.getQueryData(list.queryKey)[0].saved, '150');
            if (active) {
                unsubscribe.push(new QueryObserver(client, list).subscribe(() => {}));
                unsubscribe.push(new QueryObserver(client, accounts).subscribe(() => {}));
            }
            await mutations.void.mutate({ id: 'linked-transfer', expectedUpdatedAt: '2026-12-15T12:00:00Z' });
            if (!active) {
                assert.equal(client.getQueryState(list.queryKey).isInvalidated, true);
                assert.equal(client.getQueryState(accounts.queryKey).isInvalidated, true);
                await client.fetchQuery(list);
                await client.fetchQuery(accounts);
            }
            assert.equal(client.getQueryData(list.queryKey)[0].saved, '100', 'The independent manual allocation remains');
            assert.equal(client.getQueryData(list.queryKey)[0].remaining, '50');
            assert.equal(client.getQueryData(accounts.queryKey)[0].reserved, '100');
        } finally { unsubscribe.forEach(stop => stop()); client.clear(); }
    });
}

test('all transfer mutations refresh goal queries only for the current user and household', async () => {
    const { client, goals, mutations } = harness();
    const current = [
        goals.goalApi.list('user', 'household', '2026-12-15').queryKey,
        goals.goalApi.list('user', 'household', '2026-12-16').queryKey,
        goals.goalApi.accounts('user', 'household').queryKey,
    ];
    const others = [
        goals.goalApi.list('other-user', 'household', '2026-12-15').queryKey,
        goals.goalApi.accounts('other-user', 'household').queryKey,
        goals.goalApi.list('user', 'other-household', '2026-12-15').queryKey,
        goals.goalApi.accounts('user', 'other-household').queryKey,
    ];
    try {
        for (const operation of ['create', 'update', 'void']) {
            for (const key of [...current, ...others]) client.setQueryData(key, []);
            await mutations[operation].mutate({ id: 'transfer', expectedUpdatedAt: '2026-12-15T12:00:00Z', request: {} });
            for (const key of current) assert.equal(client.getQueryState(key).isInvalidated, true, operation);
            for (const key of others) assert.equal(client.getQueryState(key).isInvalidated, false, operation);
        }
    } finally { client.clear(); }
});

for (const status of [403, 404, 409]) {
    test(`a transfer ${status} response refreshes cached goal funding before retrying`, async () => {
        const { client, goals, mutations } = harness({ error: new ApiError('Transfer changed', status) });
        const list = goals.goalApi.list('user', 'household', '2026-12-15');
        const accounts = goals.goalApi.accounts('user', 'household');
        try {
            client.setQueryData(list.queryKey, []);
            client.setQueryData(accounts.queryKey, []);
            await assert.rejects(mutations.void.mutate({ id: 'transfer', expectedUpdatedAt: 'old-version' }), /Transfer changed/);
            assert.equal(client.getQueryState(list.queryKey).isInvalidated, true);
            assert.equal(client.getQueryState(accounts.queryKey).isInvalidated, true);
        } finally { client.clear(); }
    });
}
