import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import { QueryClient } from '@tanstack/react-query';

// Exercise the real hook callbacks and editor render/event handlers without a browser.
// Native dialog layout/focus behavior remains a separate browser check.
class ApiError extends Error {
    constructor(status) { super('Account changed'); this.status = status; }
}
function load(path, mocks) {
    const code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const context = { exports: {}, require: name => {
        if (name in mocks) return mocks[name];
        throw new Error(`Unexpected dependency: ${name}`);
    } };
    vm.runInNewContext(code, context);
    return context.exports;
}

test('creation, update and void refresh account choices after conflicts or lost access', async () => {
    const invalidations = [];
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    const reportKey = ['statistics', 'user', 'household', 'boundary-flow', '2026-05-01', '2026-10-20'];
    const overviewKey = ['statistics', 'user', 'household', 'reports', 'EUR', false, 'overview', '2026-10-20'];
    const { useTransferMutations } = load('../src/features/transfers/transferQueries.ts', {
        '../../shared/api/ApiError': { ApiError },
        '@tanstack/react-query': {
            useMutation: config => config,
            useQueryClient: () => ({ invalidateQueries: async args => {
                invalidations.push(args.queryKey);
                await client.invalidateQueries(args);
            } }),
        },
        '../../shared/api/generated': { TransfersApi: class {} },
        '../../shared/api/generatedApiConfiguration': { generatedApiConfiguration: {} },
        '../accounts/api/accountsQueryKeys': { accountsQueryKeys: { household: () => ['accounts'] } },
        '../dashboard/api/dashboardQueryKeys': { dashboardQueryKeys: { household: () => ['dashboard'] } },
        '../personal-money/personalMoneyQueries': { personalMoneyKeys: { mine: () => ['personal-money'], boundary: () => ['statistics', 'user', 'household', 'boundary-flow'] } },
        '../statistics/reportQueries': { reportKeys: { household: () => ['statistics', 'user', 'household', 'reports'] } },
        '../goals/goalQueries': { goalKeys: { household: () => ['goals', 'user', 'household'] } },
    });
    const mutations = useTransferMutations('user', 'household');
    for (const operation of ['create', 'update', 'void']) {
        client.setQueryData(reportKey, 'old totals');
        client.setQueryData(overviewKey, 'old report');
        invalidations.length = 0;
        await mutations[operation].onSuccess();
        assert.ok(invalidations.some(key => key.join('/') === 'statistics/user/household/boundary-flow'));
        assert.equal(await client.fetchQuery({ queryKey: reportKey, queryFn: async () => 'updated totals' }), 'updated totals',
            `${operation} must refetch even inside the 30-second freshness window`);
        assert.equal(await client.fetchQuery({ queryKey: overviewKey, queryFn: async () => 'updated report' }), 'updated report',
            `${operation} must invalidate Statistics reports`);
        for (const status of [403, 404, 409]) {
            invalidations.length = 0;
            await mutations[operation].onError(new ApiError(status));
            assert.equal(invalidations.length, 7, `${operation}: HTTP ${status}`);
            assert.ok(invalidations.some(key => key[0] === 'accounts'));
        }
    }
    invalidations.length = 0;
    await mutations.create.onError(new ApiError(400));
    assert.equal(invalidations.length, 0, 'Validation errors must not reset account choices');
    client.clear();
});

test('linking and unlinking reimbursements invalidate cached reports', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    const key = ['statistics', 'user', 'household', 'reports', 'EUR', false, 'overview', '2026-10-20'];
    const mutations = [];
    const { PaymentDialog } = load('../src/features/reimbursements/PaymentDialog.tsx', {
        'react': { useId: () => 'payment', useState: initial => [initial, () => {}] },
        'react/jsx-runtime': jsxRuntime,
        '@tanstack/react-query': {
            useInfiniteQuery: () => ({ data: { pages: [] } }),
            useMutation: options => { mutations.push(options); return {}; },
            useQueryClient: () => client,
        },
        'react-i18next': { useTranslation: () => ({ t: key => key, i18n: { language: 'en' } }) },
        '../../shared/api/ApiError': { ApiError },
        '../../shared/components/ui/AverioButton': { AverioButton: 'button' },
        '../../shared/components/ui/AverioCard': { AverioCard: 'card' },
        '../../shared/components/ui/AverioDialog': { AverioDialog: 'dialog' },
        '../../shared/components/ui/AverioFormControls': { AverioField: 'label', AverioInput: 'input' },
        '../../shared/components/ui/InfoPopover': { InfoPopover: 'info' },
        '../../shared/components/branding/AverioLogo': { AverioLogo: 'logo' },
        '../../shared/money/decimalAmount': {
            formatDecimalAmount: value => value,
            normalizeBalanceInput: () => null,
            subtractDecimalAmounts: () => '0',
        },
        './reimbursementQueries': { reimbursementKeys: { household: () => ['reimbursements'] }, reimbursementsApi: {} },
        '../transactions/api/transactionQueries': { transactionQueryKeys: { all: () => ['transactions'] } },
        '../money-back/moneyBackQueryKeys': { moneyBackQueryKeys: { household: () => ['money-back'] } },
        '../notifications/notificationsApi': { notificationKeys: { household: () => ['notifications'] } },
        '../transactions/refunds/itemRefundQueries': { itemRefundKeys: { all: () => ['refunds'] } },
        '../statistics/reportQueries': { reportKeys: { household: () => ['statistics', 'user', 'household', 'reports'] } },
    });
    PaymentDialog({ userId: 'user', householdId: 'household', claim: { currency: 'EUR' }, onClose() {} });
    for (const mutation of mutations) {
        client.setQueryData(key, 'old');
        await mutation.onSuccess();
        assert.equal(await client.fetchQuery({ queryKey: key, queryFn: async () => 'updated' }), 'updated');
    }
    client.clear();
});

test('creation draft survives account removal and insufficient remaining accounts', async () => {
    const state = [];
    let cursor = 0;
    const { TransferEditor } = load('../src/features/transfers/TransferEditor.tsx', {
        '../../shared/api/ApiError': { ApiError },
        '../personal-money/PersonalMoneyRelationBadge': { PersonalMoneyRelationBadge: 'allowance-badge' },
        'react': { useId: () => 'editor', useState: initial => {
            const index = cursor++;
            if (!(index in state)) state[index] = initial;
            return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
        } },
        'react/jsx-runtime': jsxRuntime,
        'date-fns': { format: () => '2026-09-28' },
        'react-i18next': { useTranslation: () => ({ t: key => key }) },
        '../../shared/components/ui/AverioDialog': { AverioDialog: 'dialog' },
        '../../shared/components/ui/AverioCard': { AverioCard: 'card' },
        '../../shared/components/concept/ConceptIcon': { ConceptIcon: 'icon' },
        '../../shared/components/ui/AverioButton': { AverioButton: 'button' },
        '../../shared/components/ui/AverioFormControls': {
            AverioField: 'label', AverioInput: 'input', AverioSelect: 'select', AverioTextarea: 'textarea',
        },
    });
    let accounts = [
        { id: 'source', currency: 'EUR', status: 'Active' },
        { id: 'destination', currency: 'USD', status: 'Active' },
    ];
    let saveCalls = 0;
    let reloadCalls = 0;
    const props = { transfer: null, busy: false, onClose() {}, onVoid() {},
        onReload: async () => { reloadCalls++; },
        onSave: async () => { saveCalls++; throw new ApiError(409); },
    };
    function render() { cursor = 0; return TransferEditor({ ...props, accounts }); }
    function nodes(tree, type) {
        const result = [];
        function walk(value) {
            if (!value || typeof value !== 'object') return;
            if (Array.isArray(value)) return value.forEach(walk);
            if (value.type === type) result.push(value);
            walk(value.props?.children);
            walk(value.props?.actions);
        }
        walk(tree);
        return result;
    }
    let tree = render();
    nodes(tree, 'select')[1].props.onChange({ target: { value: 'destination' } });
    tree = render();
    nodes(tree, 'input')[0].props.onChange({ target: { value: '42' } });
    nodes(tree, 'input')[1].props.onChange({ target: { value: '48' } });
    nodes(tree, 'input')[2].props.onChange({ target: { value: '2026-09-25' } });
    nodes(tree, 'textarea')[0].props.onChange({ target: { value: 'Keep this note' } });
    tree = render();
    nodes(tree, 'form')[0].props.onSubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saveCalls, 1);
    accounts = [accounts[1]]; // refreshed list hides the unavailable source
    tree = render();
    assert.equal(nodes(tree, 'select')[0].props.value, '');
    assert.equal(nodes(tree, 'select')[1].props.value, 'destination');
    assert.deepEqual(nodes(tree, 'input').map(node => node.props.value), ['42', '48', '2026-09-25']);
    assert.equal(nodes(tree, 'textarea')[0].props.value, 'Keep this note');
    assert.ok(nodes(tree, 'p').some(node => node.props.children === 'transfers.needAccounts'));
    assert.equal(nodes(tree, 'button').find(node => node.props.type === 'submit').props.disabled, true);
    nodes(tree, 'form')[0].props.onSubmit({ preventDefault() {} });
    assert.equal(saveCalls, 1, 'Cannot retry with an unavailable account');
    nodes(tree, 'button').find(node => node.props.children === 'transfers.refreshAccounts').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reloadCalls, 1);
    assert.equal(nodes(render(), 'textarea')[0].props.value, 'Keep this note');
});
