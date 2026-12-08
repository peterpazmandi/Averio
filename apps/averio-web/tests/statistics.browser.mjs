import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

await mkdir('../../test-results/statistics', { recursive: true });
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
        to: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10),
        income: '1000',
        expenses: amount,
        contributions: '0',
        categories: [{ id: categoryId, name: 'Groceries', icon: 'basket', systemKey: null, amount }],
    };
}
const previous = period('2026-08', '40');
function shiftMonth(month, offset) {
    const date = new Date(month + '-01T12:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
}
function snapshot(month) {
    return period(month, month === '2026-09' ? '60' : '40');
}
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
        await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
        const errors = [],
            requests = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
        let failMonth = '';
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
            else if (path.endsWith('/statistics/overview')) {
                const month = url.searchParams.get('to').slice(0, 7);
                if (month === failMonth) return route.fulfill({ status: 500, json: {} });
                json = {
                    premium,
                    reviewReminder: false,
                    current: snapshot(month),
                    previous: snapshot(shiftMonth(month, -1)),
                    trend: Array.from({ length: 12 }, (_, i) => snapshot(shiftMonth(month, i - 11))),
                    goals: [],
                    received: '350',
                    outstanding: '100',
                    wallet: null,
                };
            } else if (path.endsWith('/entries'))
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
        const timeline = page.getByRole('region', { name: 'Cash-flow timeline', exact: true });
        await timeline.getByRole('button').last().waitFor();
        assert.equal(await timeline.getByRole('button').count(), 12);
        const months = await timeline.locator('[data-month]').evaluateAll((nodes) => nodes.map((n) => n.dataset.month));
        await timeline.locator('[data-month="2026-08"]').click();
        await page.waitForURL(/month=2026-08/);
        assert.deepEqual(
            await timeline.locator('[data-month]').evaluateAll((nodes) => nodes.map((n) => n.dataset.month)),
            months,
        );
        await timeline.locator('[data-month="2026-09"]').click();
        await page.waitForURL(/month=2026-09/);
        await timeline.focus();
        await page.keyboard.press('End');
        await page.getByRole('button', { name: 'Newer month', exact: true }).click();
        await timeline.locator('[data-month="2026-10"]').waitFor();
        assert.equal(await timeline.getByRole('button').count(), 13);
        assert.ok(page.url().includes('month=2026-09'));
        await page.getByRole('button', { name: 'Newer month', exact: true }).click();
        await timeline.locator('[data-month="2026-11"]').waitFor();
        await page.getByRole('button', { name: 'Newer month', exact: true }).click();
        await timeline.locator('[data-month="2026-12"]').waitFor();
        assert.equal(await page.getByRole('button', { name: 'Newer month', exact: true }).count(), 0);
        await timeline.scrollIntoViewIfNeeded();
        const bounds = await timeline.boundingBox();
        const beforeDrag = await timeline.evaluate((el) => el.scrollLeft);
        await page.mouse.move(bounds.x + 25, bounds.y + 60);
        await page.mouse.down();
        await page.mouse.move(bounds.x + bounds.width - 25, bounds.y + 60, { steps: 12 });
        await page.mouse.up();
        assert.ok(
            (await timeline.evaluate((el) => el.scrollLeft)) < beforeDrag - 30,
            'Mouse drag scrolls toward older months',
        );
        assert.ok(page.url().includes('month=2026-09'), 'Dragging does not select a bar');
        if (width === 375) {
            const touch = await page.context().newCDPSession(page);
            const beforeSwipe = await timeline.evaluate((el) => el.scrollLeft);
            const x = bounds.x + 30,
                y = bounds.y + 70;
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            for (let distance = 25; distance <= 200; distance += 25) {
                await touch.send('Input.dispatchTouchEvent', {
                    type: 'touchMove',
                    touchPoints: [{ x: x + distance, y }],
                });
            }
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await page.waitForTimeout(350);
            assert.ok(
                (await timeline.evaluate((el) => el.scrollLeft)) < beforeSwipe,
                'Touch swipe scrolls the timeline',
            );
            assert.ok(page.url().includes('month=2026-09'), 'Swiping does not select a bar');
            await touch.detach();
        }

        await timeline.focus();
        await page.keyboard.press('Home');
        failMonth = '2025-09';
        await page.getByRole('button', { name: 'Older month', exact: true }).click();
        await page
            .getByRole('alert')
            .getByText(/month could not be loaded/)
            .waitFor();
        assert.equal(await timeline.getByRole('button').count(), 15);
        failMonth = '';
        await page.getByRole('button', { name: 'Older month', exact: true }).click();
        await timeline.locator('[data-month="2025-09"]').waitFor();
        assert.equal(await timeline.getByRole('button').count(), 16);
        await timeline.focus();
        await page.keyboard.press('End');
        await page.getByRole('button', { name: 'Cash-flow figures', exact: true }).click();
        await page.getByRole('dialog').getByText('Dec 2026', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await page.locator('dialog[data-closing="true"]').waitFor();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.getByRole('button', { name: 'Cash-flow figures', exact: true }).click();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' });
        const metric = page.getByRole('img', { name: /^Income from/ });
        assert.ok((await metric.boundingBox()).width > 100, 'Metric trend spans the card');
        await page.evaluate(() => {
            document.activeElement?.blur();
            window.scrollTo(0, 0);
        });
        await page.screenshot({ path: '../../test-results/statistics/reports-' + width + '.png', fullPage: true });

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
        if (width < 640) await page.getByRole('button', { name: 'Filters', exact: true }).click();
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
