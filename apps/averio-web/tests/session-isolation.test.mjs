import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import { QueryClient, QueryObserver, queryOptions } from '@tanstack/react-query';

function load(path, imports, globals = {}) {
    const code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const context = { exports: {}, ...globals, require: name => {
        if (name in imports) return imports[name];
        throw new Error(`Unexpected import: ${name}`);
    } };
    vm.runInNewContext(code, context);
    return context.exports;
}
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

for (const knownIdentity of [false, true]) {
    test(`route guard 401 leaves an enabled auth observer anonymous (${knownIdentity ? 'expired session' : 'initial visit'})`, async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const { authQueryKeys } = load('../src/features/authentication/api/authQueryKeys.ts', {});
        const { ApiError } = load('../src/shared/api/ApiError.ts', {});
        const unauthorized = new ApiError('Unauthorized', 401);
        let identity;
        let requests = 0;
        const authQueries = { currentUser: () => ({ queryKey: authQueryKeys.currentUser(), retry: false,
            staleTime: 60_000, queryFn: async () => {
                requests++;
                if (!identity) throw unauthorized;
                return identity;
            } }) };
        if (knownIdentity) client.setQueryData(authQueryKeys.currentUser(), { userId: 'previous-member' });
        client.setQueryData(['private-finances'], { note: 'SECRET' });
        await client.getMutationCache().build(client, {
            mutationFn: async () => ({ note: 'SECRET' }),
        }).execute();
        const authCache = load('../src/features/authentication/api/authCache.ts', {
            '../../../shared/receipts/receiptEmergencyStorage': { clearReceiptEmergencyCopies() {} },
            './authQueryKeys': { authQueryKeys }, '../../../shared/api/csrf': { clearCsrfToken() {} },
        });
        const { getAuthenticatedUser } = load('../src/features/authentication/api/authGuard.ts', {
            '@tanstack/react-router': { redirect: options => ({ redirect: options }) },
            '../../../shared/api/ApiError': { ApiError }, './authQueries': { authQueries }, './authCache': authCache,
        });
        const observer = new QueryObserver(client, { ...authQueries.currentUser(), enabled: true });
        const unsubscribe = observer.subscribe(() => {});
        const attached = client.getQueryCache().find({ queryKey: authQueryKeys.currentUser(), exact: true });
        let rejected = false;
        const scheduled = [];
        const { AuthProvider } = load('../src/features/authentication/context/AuthProvider.tsx', {
            react: { createContext: () => ({ Provider: 'provider' }), useCallback: fn => fn,
                useEffect: fn => fn(), useState: () => [rejected, value => { rejected = value; }] },
            'react/jsx-runtime': jsxRuntime,
            '@tanstack/react-query': { useQueryClient: () => client, useQuery: () => observer.getCurrentResult() },
            '../../../shared/api/ApiError': { ApiError }, '../api/authQueries': { authQueries }, '../api/authCache': authCache,
        }, { window: { setTimeout: fn => { scheduled.push(fn); return 1; }, clearTimeout() {} } });
        const render = () => AuthProvider({ children: null }).props.value;
        try {
            await assert.rejects(getAuthenticatedUser(client, '/app/accounts'), error =>
                error.redirect?.to === '/login' && error.redirect.search.redirect === '/app/accounts');
            // Model batched React delivery: the provider first renders after guard cleanup.
            assert.equal(render().status, 'anonymous', 'A guard/preload must not leave the app loading with no request');
            assert.equal(observer.getCurrentResult().error, unauthorized);
            assert.equal(observer.getCurrentResult().data, undefined);
            assert.equal(observer.getCurrentResult().fetchStatus, 'idle');
            assert.equal(requests, 1, 'Cleanup must not refetch the expired session');
            assert.equal(client.getQueryData(['private-finances']), undefined);
            assert.equal(client.getMutationCache().getAll().length, 0);
            assert.equal(client.getQueryCache().find({ queryKey: authQueryKeys.currentUser(), exact: true }), attached);
            scheduled.splice(0).forEach(fn => fn());
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(render().status, 'anonymous', 'Provider cleanup keeps the signed-out state');
            identity = { userId: 'next-member' };
            await render().refresh();
            assert.equal(render().status, 'authenticated');
            assert.equal(render().user.userId, 'next-member');
        } finally {
            unsubscribe(); client.clear();
        }
    });
}

test('logout clears all financial queries and mutation payloads while retaining the live auth observer', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const authKey = ['authentication', 'current-user'];
    let identity = { userId: 'owner', household: 'old' };
    const observer = new QueryObserver(client, { queryKey: authKey, queryFn: async () => identity, enabled: false });
    const unsubscribe = observer.subscribe(() => {});
    client.setQueryData(authKey, identity);
    client.setQueryData(['authentication', 'other-sensitive-result'], { privateNote: 'SECRET auth result' });
    const attached = client.getQueryCache().find({ queryKey: authKey });
    for (const root of ['transactions', 'transfers', 'activities', 'categories', 'labels', 'statistics', 'history', 'future-feature']) {
        client.setQueryData([root, 'old-household'], { privateNote: 'SECRET old identity' });
    }
    await client.getMutationCache().build(client, {
        mutationFn: async () => ({ privateNote: 'SECRET response' }),
    }).execute({ privateNote: 'SECRET request' });
    const late = deferred(); let requestSignal;
    const request = client.fetchQuery({ queryKey: ['private-in-flight'], queryFn: ({ signal }) => {
        requestSignal = signal;
        return late.promise;
    } }).catch(error => error);
    let csrfCleared = 0;
    let emergencyCleared = 0;
    const { clearCachedAuthState } = load('../src/features/authentication/api/authCache.ts', {
        '../../../shared/receipts/receiptEmergencyStorage': { clearReceiptEmergencyCopies: () => { emergencyCleared++; } },
        './authQueryKeys': { authQueryKeys: { all: ['authentication'], currentUser: () => authKey } },
        '../../../shared/api/csrf': { clearCsrfToken: () => { csrfCleared++; } },
    });
    await clearCachedAuthState(client);
    assert.equal(requestSignal.aborted, true);
    assert.equal(csrfCleared, 1);
    assert.equal(emergencyCleared, 1, 'Logout clears receipt recovery data');
    assert.equal(client.getQueryCache().getAll().length, 1);
    assert.equal(client.getQueryCache().find({ queryKey: authKey }), attached);
    assert.equal(observer.getCurrentResult().data, undefined);
    assert.equal(client.getMutationCache().getAll().length, 0);
    late.resolve({ privateNote: 'SECRET delayed response' }); await request;
    assert.equal(client.getQueryData(['private-in-flight']), undefined);
    identity = { userId: 'partner', household: 'new' };
    await client.fetchQuery({ queryKey: authKey, queryFn: async () => identity, staleTime: 0 });
    assert.equal(observer.getCurrentResult().data.userId, 'partner');
    assert.equal(JSON.stringify(client.getQueryCache().getAll().map(q => q.state.data)).includes('SECRET'), false);
    unsubscribe(); client.clear();
});

for (const knownIdentity of [false, true]) {
    test(`unauthorized ${knownIdentity ? 'expired session cancels' : 'initial anonymous check preserves'} pending public CSRF actions`, async () => {
        const client = new QueryClient();
        const authKey = ['authentication', 'current-user'];
        const identity = knownIdentity ? { userId: 'previous-member' } : undefined;
        if (identity) client.setQueryData(authKey, identity);
        client.setQueryData(['private-finances'], { note: 'SECRET' });
        const request = deferred();
        const csrf = load('../src/shared/api/csrf.ts', {
            './apiConfiguration': { API_BASE_URL: 'http://api.test' },
        }, { DOMException, fetch: () => request.promise });
        const authCache = load('../src/features/authentication/api/authCache.ts', {
            '../../../shared/receipts/receiptEmergencyStorage': { clearReceiptEmergencyCopies() {} },
            './authQueryKeys': { authQueryKeys: { currentUser: () => authKey } },
            '../../../shared/api/csrf': csrf,
        });
        const scheduled = [];
        class ApiError extends Error { status = 401; }
        const { AuthProvider } = load('../src/features/authentication/context/AuthProvider.tsx', {
            react: { createContext: () => ({ Provider: 'provider' }), useCallback: fn => fn,
                useEffect: fn => fn(), useState: () => [false, () => {}] },
            'react/jsx-runtime': jsxRuntime,
            '@tanstack/react-query': { useQueryClient: () => client,
                useQuery: () => ({ data: identity, error: new ApiError(), isPending: false }) },
            '../../../shared/api/ApiError': { ApiError },
            '../api/authQueries': { authQueries: { currentUser: () => ({ queryKey: authKey }) } },
            '../api/authCache': authCache,
        }, { window: { setTimeout: fn => { scheduled.push(fn); return 1; }, clearTimeout() {} } });
        AuthProvider({ children: null });
        const pending = csrf.getCsrfToken().catch(error => error);
        scheduled.forEach(fn => fn());
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(client.getQueryData(['private-finances']), undefined, 'Unauthorized cache cleanup always runs');
        request.resolve({ ok: true, json: async () => ({ token: 'anonymous-token' }) });
        const result = await pending;
        if (knownIdentity) assert.equal(result.name, 'AbortError');
        else assert.equal(result, 'anonymous-token', 'The initial anonymous check cannot cancel email verification');
        client.clear();
    });
}

for (const order of ['old-first', 'new-first', 'old-error']) {
    test(`CSRF identity switch cancels old actions and shares the replacement (${order})`, async () => {
        const requests = [];
        const { getCsrfToken, clearCsrfToken } = load('../src/shared/api/csrf.ts', {
            './apiConfiguration': { API_BASE_URL: 'http://api.test' },
        }, { DOMException, fetch: () => { const request = deferred(); requests.push(request); return request.promise; } });
        const old = getCsrfToken().catch(error => error);
        const oldWaiter = getCsrfToken().catch(error => error);
        assert.equal(requests.length, 1);
        clearCsrfToken();
        const current = getCsrfToken();
        assert.equal(requests.length, 2);
        const reply = token => ({ ok: true, json: async () => ({ token }) });
        if (order === 'new-first') requests[1].resolve(reply('new-identity'));
        if (order === 'old-error') requests[0].reject(new Error('Old session failed'));
        else requests[0].resolve(reply('old-identity'));
        // Let the obsolete request's finally run while the new request is pending.
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const currentWaiter = getCsrfToken();
        assert.equal(requests.length, 2, 'The old finally cannot evict the new in-flight request');
        requests[1].resolve(reply('new-identity'));
        assert.deepEqual(await Promise.all([current, currentWaiter]), Array(2).fill('new-identity'));
        for (const result of await Promise.all([old, oldWaiter])) {
            assert.equal(result.name, 'AbortError', 'An old action must not resume under the new identity');
        }
        assert.equal(await getCsrfToken(), 'new-identity');
        assert.equal(requests.length, 2);
        clearCsrfToken();
        const next = getCsrfToken(); requests[2].resolve(reply('third-identity'));
        assert.equal(await next, 'third-identity');
    });
}

for (const authenticated of [true, false]) {
    test(`cold-start guard survives auth observer remount (${authenticated ? 'signed in' : 'anonymous'})`, async () => {
        const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
        const response = deferred();
        const { authQueryKeys } = load('../src/features/authentication/api/authQueryKeys.ts', {});
        const { ApiError } = load('../src/shared/api/ApiError.ts', {});
        let requests = 0;
        const { authQueries } = load('../src/features/authentication/api/authQueries.ts', {
            '@tanstack/react-query': { queryOptions }, './authQueryKeys': { authQueryKeys },
            './authApi': { getCurrentUser: () => { requests++; return response.promise; } },
        });
        const authCache = load('../src/features/authentication/api/authCache.ts', {
            '../../../shared/receipts/receiptEmergencyStorage': { clearReceiptEmergencyCopies() {} },
            './authQueryKeys': { authQueryKeys }, '../../../shared/api/csrf': { clearCsrfToken() {} },
        });
        const { getAuthenticatedUser } = load('../src/features/authentication/api/authGuard.ts', {
            '@tanstack/react-router': { redirect: options => ({ redirect: options }) },
            '../../../shared/api/ApiError': { ApiError }, './authQueries': { authQueries }, './authCache': authCache,
        });
        const observer = new QueryObserver(client, authQueries.currentUser());
        let unsubscribe = observer.subscribe(() => {});
        const pending = getAuthenticatedUser(client, '/app').then(user => ({ user }), error => ({ error }));
        // React development StrictMode temporarily removes the last auth observer.
        // The route guard is still awaiting this same session request.
        unsubscribe();
        unsubscribe = observer.subscribe(() => {});
        try {
            if (authenticated) response.resolve({ userId: 'owner' });
            else response.reject(new ApiError('Unauthorized', 401));
            const result = await pending;
            if (authenticated) assert.equal(result.user?.userId, 'owner', String(result.error));
            else assert.equal(result.error?.redirect?.to, '/login', String(result.error));
            assert.equal(requests, 1, 'Observer replay must retain the request shared with the guard');
        } finally { unsubscribe(); client.clear(); }
    });
}

test('explicit logout cancels an in-flight shared session and discards its late response', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const response = deferred();
    const { authQueryKeys } = load('../src/features/authentication/api/authQueryKeys.ts', {});
    const { authQueries } = load('../src/features/authentication/api/authQueries.ts', {
        '@tanstack/react-query': { queryOptions }, './authQueryKeys': { authQueryKeys },
        './authApi': { getCurrentUser: () => response.promise },
    });
    const { clearCachedAuthState } = load('../src/features/authentication/api/authCache.ts', {
        '../../../shared/receipts/receiptEmergencyStorage': { clearReceiptEmergencyCopies() {} },
        './authQueryKeys': { authQueryKeys }, '../../../shared/api/csrf': { clearCsrfToken() {} },
    });
    const pending = client.fetchQuery(authQueries.currentUser()).catch(error => error);
    await clearCachedAuthState(client);
    response.resolve({ userId: 'old-session' });
    assert.equal((await pending).constructor.name, 'CancelledError');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(client.getQueryData(authQueryKeys.currentUser()), undefined);
    client.clear();
});
