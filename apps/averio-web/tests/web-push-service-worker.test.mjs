import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/service-worker.js', import.meta.url), 'utf8');

function createWorker() {
    const listeners = new Map();
    const shown = [];
    const opened = [];
    const self = {
        location: { href: 'https://averioapp.com/service-worker.js?api=https%3A%2F%2Fapi.averioapp.com', origin: 'https://averioapp.com' },
        registration: { showNotification: async (...args) => shown.push(args) },
        clients: { openWindow: async url => opened.push(url) },
        addEventListener: (name, callback) => listeners.set(name, callback),
    };
    vm.runInNewContext(source, { self, URL, encodeURIComponent, atob });
    return { listeners, shown, opened };
}

test('push lock-screen content ignores financial data in payload and stays localized/generic', async () => {
    const worker = createWorker();
    let delivery;
    worker.listeners.get('push')({
        data: { json: () => ({ notificationId: '01234567-89ab-cdef-0123-456789abcdef', culture: 'hu-HU',
            amount: '?245.00', merchant: 'Private merchant', note: 'Sensitive note', accountName: 'Private account' }) },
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

