import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/service-worker.js', import.meta.url), 'utf8');

function createWorker(environment = {}) {
    const listeners = new Map();
    const shown = [];
    const opened = [];
    const self = {
        location: { href: 'https://averioapp.com/service-worker.js?api=https%3A%2F%2Fapi.averioapp.com', origin: 'https://averioapp.com' },
        registration: { showNotification: async (...args) => shown.push(args) },
        clients: { openWindow: async url => opened.push(url) },
        addEventListener: (name, callback) => listeners.set(name, callback),
    };
    vm.runInNewContext(source, { self, URL, encodeURIComponent, atob, ...environment });
    return { listeners, shown, opened };
}

test('push lock-screen content ignores financial data in payload and stays localized/generic', async () => {
    const worker = createWorker();
    let delivery;
    worker.listeners.get('push')({
        data: { json: () => ({ notificationId: '01234567-89ab-cdef-0123-456789abcdef', culture: 'hu-HU',
            amount: '€245.00', merchant: 'Private merchant', note: 'Sensitive note', accountName: 'Private account' }) },
        waitUntil: promise => { delivery = promise; },
    });
    await delivery;
    assert.equal(worker.shown.length, 1);
    assert.equal(worker.shown[0][0], 'Averio');
    assert.match(worker.shown[0][1].body, /teend\u0151/);
    assert.doesNotMatch(JSON.stringify(worker.shown[0]), /245|Private merchant|Sensitive note|Private account/);
    assert.equal(worker.shown[0][1].tag, 'averio-01234567-89ab-cdef-0123-456789abcdef');
});

test('notification click is constrained to the authenticated inbox path', async () => {
    const worker = createWorker();
    let delivery;
    worker.listeners.get('notificationclick')({
        notification: { close() {}, data: { target: '/app/notifications?notificationId=01234567-89ab-cdef-0123-456789abcdef' } },
        waitUntil: promise => { delivery = promise; },
    });
    await delivery;
    assert.deepEqual(worker.opened, ['https://averioapp.com/app/notifications?notificationId=01234567-89ab-cdef-0123-456789abcdef']);
});

const notificationId = '01234567-89ab-cdef-0123-456789abcdef';

async function deliverPreview({ consent, recipient = 'recipient', type, name, culture, offline = false }) {
    const calls = [];
    const worker = createWorker({
        AbortSignal,
        caches: { open: async () => ({ match: async () => consent && { text: async () => consent } }) },
        fetch: async (url, options) => {
            calls.push([url, options.credentials]);
            if (offline) throw new Error('Offline');
            return { ok: true, json: async () => ({ recipientUserId: recipient, type, actorName: name }) };
        },
    });
    let pending;
    worker.listeners.get('push')({
        data: { json: () => ({ notificationId, culture }) },
        waitUntil: promise => { pending = promise; },
    });
    await pending;
    return { options: worker.shown[0][1], calls };
}

test('authorized previews identify the actor and action and use Averio branding', async () => {
    const examples = [
        ['hu-HU', 'HouseholdTransactionCreated', 'Péter új háztartási tranzakciót rögzített. Nézd meg az Averióban!'],
        ['en', 'HouseholdTransactionUpdated', 'Péter updated a household transaction. Open Averio to review it.'],
        ['de', 'HouseholdTransferCreated', 'Péter hat eine Umbuchung erstellt. Öffne Averio für die Details.'],
        ['hu', 'HouseholdTransferUpdated', 'Péter módosított egy átvezetést. Nézd meg az Averióban!'],
    ];
    for (const [culture, type, body] of examples) {
        const { options, calls } = await deliverPreview({ consent: 'recipient', culture, type, name: 'Péter' });
        assert.deepEqual(calls, [[`https://api.averioapp.com/api/v1/notifications/${notificationId}/preview`, 'include']]);
        assert.equal(options.body, body);
        assert.equal(options.icon, '/branding/averio-email-logo.png');
    }
});

test('missing consent, an account switch, and an unavailable preview keep the toast private', async () => {
    for (const scenario of [{}, { consent: 'previous-user' }, { consent: 'recipient', offline: true }]) {
        const { options, calls } = await deliverPreview({
            ...scenario, culture: 'en', type: 'HouseholdTransactionCreated', name: 'Private name',
        });
        assert.equal(options.body, 'Open Averio to review something.');
        assert.equal(calls.length, scenario.consent ? 1 : 0);
    }
});
