import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';

function load(file, imports) {
    const context = { exports: {}, require: name => {
        if (name in imports) return imports[name];
        throw new Error('Unexpected import: ' + name);
    } };
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, context);
    return context.exports;
}
test('billing navigation capability expires on unmount or identity change', () => {
    let generation = 0, cleanup;
    const module = load('src/features/billing/useBillingSession.ts', {
        react: { useRef: current => ({ current }), useLayoutEffect: effect => cleanup = effect(), useCallback: fn => fn },
        '../../shared/api/csrf': { getIdentityGeneration: () => generation },
    });
    const first = module.useBillingSession(); assert.equal(first(), true);
    cleanup(); assert.equal(first(), false);
    const second = module.useBillingSession(); assert.equal(second(), true);
    generation++; assert.equal(second(), false);
});
test('My purchases separates loading, anonymous redirect and recoverable authentication errors', () => {
    let status = 'loading', retries = 0, onboardingRequired = true;
    function Navigate() {}
    function Button() {}
    function AppShell() {}
    function PurchasesPage() {}
    const module = load('src/routes/_authenticated.purchases.tsx', {
        '@tanstack/react-router': { createFileRoute: () => options => options, Navigate },
        '@tanstack/react-query': { useMutation: () => ({ isPending: false, mutate: () => retries++ }) },
        'react-i18next': { useTranslation: () => ({ t: key => key }) },
        '../features/authentication/context/AuthProvider': { useAuth: () => ({ status, refresh: async () => {}, user: { userId: 'payer', onboardingRequired, household: { householdId: onboardingRequired ? '' : 'home' } } }) },
        '../features/authentication/api/authGuard': {}, '../features/billing/PurchasesPage': { PurchasesPage },
        '../shared/components/AppShell': { AppShell },
        '../features/billing/billingApi': {}, '../shared/components/ui/AverioButton': { AverioButton: Button },
        'react/jsx-runtime': jsxRuntime,
    });
    module.Route.useSearch = () => ({});
    assert.equal(module.Route.component().type, 'p');
    status = 'anonymous'; const redirect = module.Route.component();
    assert.equal(redirect.type, Navigate); assert.equal(redirect.props.to, '/login'); assert.equal(redirect.props.search.redirect, '/purchases');
    status = 'error'; const error = module.Route.component();
    assert.equal(error.type, 'main');
    assert.equal(error.props.children[0].props.role, 'alert');
    error.props.children[1].props.onClick(); assert.equal(retries, 1);
    status = 'authenticated';
    const standalone = module.Route.component();
    assert.equal(standalone.type, PurchasesPage);
    assert.equal(standalone.props.embedded, false, 'No household is needed to manage own purchases');
    onboardingRequired = false;
    const embedded = module.Route.component();
    assert.equal(embedded.type, AppShell);
    assert.equal(embedded.props.children.type, PurchasesPage);
    assert.equal(embedded.props.children.props.embedded, true, 'An active household retains the app layout');
});
