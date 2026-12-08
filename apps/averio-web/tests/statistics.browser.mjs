import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = 'http://localhost:5293';
const server = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', 'localhost', '--port', '5293', '--strictPort'],
    { stdio: 'ignore' },
);
const householdId = '22222222-2222-4222-8222-222222222222';
const categoryId = '33333333-3333-4333-8333-333333333333';
function period(month, amount) {
    return {
        from: month + '-01',
        to: month + (month === '2026-09' ? '-30' : '-31'),
        income: '1000',
        expenses: amount,
        contributions: '0',
        categories: [{ id: categoryId, name: 'Groceries', icon: 'basket', systemKey: null, amount }],
    };
}
const current = period('2026-09', '60'),
    previous = period('2026-08', '40');
let browser;
try {
    for (let i = 0; i < 100; i++) {
        try {
            if ((await fetch(origin)).ok) break;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    browser = await chromium.launch(process.argv[2] ? { executablePath: process.argv[2] } : { channel: 'chrome' });
    for (const [width, premium] of [
        [375, false],
        [1440, true],
    ]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = [],
            requests = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
        await page.route('**/api/v1/**', async (route) => {
            const url = new URL(route.request().url()),
                path = url.pathname;
            requests.push(url);
            let json = [];
            if (path.endsWith('/auth/me'))
                json = {
                    userId: '11111111-1111-4111-8111-111111111111',
                    email: 'statistician@example.test',
                    displayName: 'Alex',
                    emailVerified: true,
                    onboardingRequired: false,
                    household: { householdId, role: 'Owner' },
                };
            else if (path.endsWith('/' + householdId))
                json = { id: householdId, name: 'Home', preferredCurrency: 'EUR', role: 'owner', members: [] };
            else if (path.endsWith('/statistics/overview'))
                json = {
                    premium,
                    reviewReminder: false,
                    current,
                    previous,
                    trend: [previous, current],
                    goals: [],
                    received: '350',
                    outstanding: '100',
                    wallet: null,
                };
            else if (path.endsWith('/entries'))
                json = [
                    {
                        transactionId: '44444444-4444-4444-8444-444444444444',
                        day: '2026-09-10',
                        transaction: 'Market receipt',
                        item: 'Weekly groceries',
                        amount: '60',
                    },
                ];
            else if (path.endsWith('/statistics/review'))
                json = {
                    typical: previous,
                    recoveries: [
                        {
                            transactionId: '44444444-4444-4444-8444-444444444444',
                            description: 'Clinic visit',
                            paid: '600',
                            received: '350',
                            outstanding: '100',
                        },
                    ],
                };
            else if (path.endsWith('/statistics/forecast'))
                json = [{ id: 'one', name: 'Checking', balance: '500', entries: [] }];
            await route.fulfill({ json });
        });
        await page.goto(origin + '/app/statistics?month=2026-09');
        await page.getByRole('heading', { name: 'Cash flow', exact: true }).waitFor();
        await page
            .getByRole('button', { name: /Groceries/ })
            .last()
            .click();
        await page.getByRole('dialog').getByRole('link', { name: 'Market receipt' }).waitFor();
        await page.keyboard.press('Escape');
        await page
            .getByRole('button', { name: /Explain this month/ })
            .first()
            .click();
        const dialog = page.getByRole('dialog');
        if (premium) {
            await dialog.getByText('Spending rose by €20.00.').waitFor();
            await dialog.getByRole('combobox').selectOption('avg');
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'True cost after money back' }).click();
            await dialog.getByText('€250.00', { exact: true }).waitFor();
            await dialog.getByText('€150.00', { exact: true }).waitFor();
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Cash-flow forecast' }).click();
            await dialog.getByRole('combobox').last().selectOption('90');
            await dialog.getByText('No scheduled entries in this window.').waitFor();
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Exports and reminders' }).click();
            const file = page.waitForEvent('download');
            await dialog.getByRole('button', { name: 'Download CSV' }).click();
            const download = await file;
            const csv = await readFile(await download.path(), 'utf8');
            assert.ok(csv.includes('"Groceries","60"'));
        } else {
            await dialog.getByRole('heading', { name: 'Premium household statistics' }).waitFor();
            assert.ok(!requests.some((r) => r.pathname.endsWith('/statistics/review')));
        }
        await page.keyboard.press('Escape');
        await Promise.all([
            page.waitForResponse(
                (r) =>
                    r.url().includes('/statistics/overview') &&
                    new URL(r.url()).searchParams.get('personal') === 'true',
            ),
            page.getByRole('combobox', { name: 'Report scope' }).selectOption('me'),
        ]);
        assert.ok(requests.some((r) => r.searchParams.get('personal') === 'true'));
        await page.getByRole('combobox', { name: 'Currency' }).selectOption('HUF');
        await page.waitForURL(/reportCurrency=HUF/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.deepEqual(errors, []);
        await page.close();
    }
    console.log('PASS Free and Premium statistics flows on mobile and desktop.');
} finally {
    await browser?.close();
    server.kill();
}
