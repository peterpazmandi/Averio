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
        expenses: month === '2026-10' ? '1200' : amount,
        contributions: '0',
        categories: [
            { id: categoryId, name: 'Groceries', icon: 'basket', systemKey: null, amount },
            { id: '55555555-5555-4555-8555-555555555555', name: 'A much longer category name', icon: 'basket', systemKey: null, amount: '5' },
        ],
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
async function assertTooltipLayout(page) {
    const chart = page.locator('[role="region"]:has([data-month="2026-09"])');
    const bar = chart.locator('[data-month="2026-09"]');
    await bar.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.move(0, 0);
    await bar.hover();
    const tooltip = page.getByRole('tooltip');
    await tooltip.waitFor();
    const layout = await tooltip.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return {
            left: bounds.left,
            right: bounds.right,
            viewport: innerWidth,
            clipped: element.scrollWidth > element.clientWidth,
            rows: [...element.querySelectorAll(':scope > div')].map((row) => ({
                height: row.getBoundingClientRect().height,
                lineHeight: parseFloat(getComputedStyle(row).lineHeight),
                labelLines: row.querySelector('span').getClientRects().length,
                valueLines: row.querySelector('b').getClientRects().length,
            })),
        };
    });
    assert.ok(layout.left >= 11 && layout.right <= layout.viewport - 11, 'Tooltip remains inside the viewport');
    assert.equal(layout.clipped, false, 'Typical large amounts fit without clipping');
    for (const row of layout.rows) {
        assert.ok(row.height <= row.lineHeight + 1 && row.labelLines === 1 && row.valueLines === 1,
            'Each tooltip label and amount stays on one line');
    }
    const axis = chart.locator('..').getByTestId('cash-flow-axis-maximum').locator('[aria-hidden="true"]');
    assert.equal(await axis.evaluate((el) => getComputedStyle(el.parentElement).whiteSpace), 'nowrap');
    await page.keyboard.press('Escape');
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
        [375, true],
        [1440, true],
    ]) {
        const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: width === 375 ? 'Pacific/Kiritimati' : 'America/Los_Angeles' });
        await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
        const errors = [],
            requests = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript(() => localStorage.setItem('i18nextLng', localStorage.getItem('i18nextLng') ?? 'en'));
        let failMonth = '';
        let dashboardMonths = 2;
        let categoryCount = 0;
        let emptyPremium = false;
        let delayedMonth = '';
        let releaseMonth;
        let monthGate;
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
            else if (path.endsWith('/dashboard'))
                json = {
                    displayName: 'Alex', reportingCurrency: 'EUR', householdBalances: [], accounts: [],
                    cashFlow: [
                        ...(dashboardMonths === 6 ? ['05', '06', '07', '08'].map((month) => ({
                            currency: 'EUR', periodStart: `2026-${month}-01`, incomeAmount: '1000', expenseAmount: '60', transactionCount: 1,
                        })) : []),
                        { currency: 'EUR', periodStart: '2026-09-01', incomeAmount: '1000', expenseAmount: '60', transactionCount: 1 },
                        { currency: 'EUR', periodStart: '2026-10-01', incomeAmount: '1000', expenseAmount: '1200', transactionCount: 1 },
                    ],
                    latestTransactions: [],
                };
            else if (path.endsWith('/statistics/overview')) {
                const month = url.searchParams.get('to').slice(0, 7);
                if (month === failMonth) return route.fulfill({ status: 500, json: {} });
                if (month === delayedMonth) await monthGate;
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
                json.current.to = url.searchParams.get('to');
                json.trend.at(-1).to = json.current.to;
                if (month === '2026-09') {
                    json.previous.categories.push({ id: '66666666-6666-4666-8666-666666666666', name: 'Previous only', icon: 'basket', systemKey: null, amount: '25' });
                }
                if (month === '2026-07') {
                    json.current.categories = [];
                    json.current.expenses = '0';
                }
                if (url.searchParams.get('currency') === 'HUF') {
                    json.current.income = '2279174';
                    json.current.expenses = '14684908';
                    json.current.categories[0].amount = '162731';
                    json.trend.at(-1).income = json.current.income;
                    json.trend.at(-1).expenses = json.current.expenses;
                }
                if (categoryCount) {
                    for (const report of [json.current, ...json.trend]) {
                        report.categories = Array.from({ length: categoryCount }, (_, index) => ({
                            id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
                            name: `Category ${index + 1}`, icon: 'basket', systemKey: null, amount: String(index + 1),
                        }));
                        report.expenses = String(categoryCount * (categoryCount + 1) / 2);
                    }
                }
            } else if (path.endsWith('/statistics/comparison'))
                json = snapshot(url.searchParams.get('from').slice(0, 7));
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
                    typical: url.searchParams.get('to').startsWith('2026-12')
                        ? { ...previous, categories: previous.categories.map((category, index) => index === 0 ? { ...category, amount: '20' } : category) }
                        : previous,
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
                json = emptyPremium ? [] : [{ id: 'one', name: 'Checking', balance: '500', entries: [
                    { day: '2026-12-07', name: 'Overdue bill', amount: '-40' },
                    { day: '2026-12-08', name: 'Today bill', amount: '-30' },
                    { day: '2026-12-09', name: 'Future income', amount: '10' },
                ] }];
            if (emptyPremium && path.endsWith('/statistics/review')) json.recoveries = [];
            await route.fulfill({ json });
        });
        await page.goto(origin + '/app/statistics?month=2026-09');
        await page.getByRole('heading', { name: 'Cash flow', exact: true }).waitFor();
        const pageHeader = page.locator('#statistics-title').locator('../..');
        await pageHeader.getByRole('button', { name: 'Compare periods' }).waitFor();
        assert.equal(await pageHeader.getByRole('button', { name: 'Compare periods' }).count(), 1);
        assert.equal(await pageHeader.getByRole('button', { name: 'Exports and reminders' }).count(), 1);
        assert.equal(await page.getByRole('heading', { name: 'Cash flow', exact: true }).locator('..').getByRole('button', { name: 'Cash-flow forecast' }).count(), 1);
        assert.equal(await page.getByRole('heading', { name: 'Money back', exact: true }).locator('..').getByRole('button', { name: 'True cost after money back' }).count(), 1);
        assert.equal(await page.getByRole('heading', { name: 'Planning tools', exact: true }).count(), 0);
        await page.getByRole('button', { name: 'About Spending by category' }).click();
        const help = page.getByRole('dialog', { name: 'Spending by category' });
        await help.waitFor({ state: 'visible' });
        assert.equal(await help.getByRole('paragraph').count(), 2, 'Calculation help is split into paragraphs');
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'About Cash flow' }).click();
        await page.getByRole('dialog', { name: 'Cash flow' }).getByText(/same scale across all loaded months/).waitFor();
        await page.keyboard.press('Escape');
        if (width === 375) {
            const toggle = page.getByRole('button', { name: 'Filters', exact: true });
            const panel = page.locator('#statistics-filters');
            assert.equal(await page.getByRole('combobox', { name: 'Report scope' }).count(), 0);
            assert.equal(await panel.locator('select').first().evaluate((el) => {
                el.focus();
                return document.activeElement === el;
            }), false, 'Collapsed filters cannot receive focus');
            assert.notEqual(await panel.evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
            await toggle.click();
            await page.getByRole('combobox', { name: 'Report scope' }).waitFor({ state: 'visible' });
            await toggle.click();
            await page.getByRole('combobox', { name: 'Report scope' }).waitFor({ state: 'hidden' });
            assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            assert.equal(await panel.evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
            await page.emulateMedia({ reducedMotion: 'no-preference' });
        } else {
            assert.equal(await page.getByRole('combobox', { name: 'Report scope' }).isVisible(), true);
        }
        const timeline = page.getByRole('region', { name: 'Cash-flow timeline', exact: true });
        await timeline.getByRole('button').last().waitFor();
        const axis = timeline.locator('..').getByTestId('cash-flow-axis-maximum');
        assert.equal(await axis.locator('[aria-hidden="true"]').textContent(), '≈€1K');
        assert.match(await axis.textContent(), /Chart scale: up to €1,000\.00/);
        const axisBounds = await axis.boundingBox();
        const plotBounds = await timeline.locator('[data-month="2026-09"] svg').boundingBox();
        assert.ok(axisBounds.y + axisBounds.height <= plotBounds.y + 8, 'Maximum label sits at the top of the vertical axis');
        assert.deepEqual(await timeline.evaluate((el) => ({
            width: getComputedStyle(el).scrollbarWidth,
            webkit: getComputedStyle(el, '::-webkit-scrollbar').display,
        })), { width: 'none', webkit: 'none' }, 'Chart scrollbar is hidden without disabling scrolling');
        const earlier = page.getByRole('button', { name: 'Browse earlier months' });
        const later = page.getByRole('button', { name: 'Browse later months' });
        const leftNav = await earlier.boundingBox();
        const rightNav = await later.boundingBox();
        const chartBounds = await timeline.boundingBox();
        assert.ok(leftNav.x + leftNav.width <= chartBounds.x && rightNav.x >= chartBounds.x + chartBounds.width,
            'Navigation sits in separate gutters on either side of the chart');
        for (const nav of [leftNav, rightNav]) {
            assert.ok(nav.width >= 44 && nav.height >= 44, 'Navigation has a comfortable touch target');
            assert.ok(Math.abs((nav.y + nav.height / 2) - (chartBounds.y + chartBounds.height / 2)) <= 1,
                'Navigation is vertically centered beside the chart');
        }
        assert.equal(await timeline.getByRole('button').count(), 12);
        const positive = timeline.locator('[data-month="2026-09"]');
        await positive.hover();
        const tooltip = page.getByRole('tooltip');
        await tooltip.getByText('€940.00', { exact: true }).waitFor();
        assert.ok((await tooltip.getByText('€940.00').getAttribute('class')).includes('text-primary'));
        await tooltip.hover();
        assert.equal(await tooltip.isVisible(), true, 'Tooltip remains visible while hovered');
        await page.keyboard.press('Escape');
        assert.equal(await tooltip.count(), 0, 'Escape dismisses a mouse-triggered tooltip');
        await positive.focus();
        await page.keyboard.press('ArrowLeft');
        assert.equal(await timeline.locator('[data-month="2026-08"]').evaluate((el) => document.activeElement === el), true,
            'Arrow keys move focus between months');
        assert.equal(await timeline.locator('[data-month][tabindex="0"]').count(), 1, 'Only one chart bar is in the tab order');
        await page.keyboard.press('Escape');
        assert.equal(await tooltip.count(), 0, 'Escape dismisses the keyboard tooltip');
        const barColors = await positive.locator('svg rect').evaluateAll((bars) => bars.map((bar) => getComputedStyle(bar).fill));
        assert.notEqual(barColors[0], barColors[1], 'Income and expenses use different bar colors');
        assert.equal(await page.getByRole('button', { name: 'Manage goal links' }).count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Goal scenarios' }).count(), 0);
        assert.ok(await page.getByRole('link', { name: 'Goals', exact: true }).count() >= 1);
        const categories = page.getByRole('heading', { name: 'Spending by category' }).locator('..')
            .getByRole('button', { name: /Groceries|A much longer category name/ });
        assert.equal(await page.getByRole('button', { name: 'Load more', exact: true }).count(), 0,
            'No load-more button appears for ten or fewer categories');
        const positions = await categories.evaluateAll((rows) => rows.map((row) =>
            [...row.children].map((cell) => Math.round(cell.getBoundingClientRect().left))));
        assert.deepEqual(positions[0], positions[1], 'Category columns align across rows');
        await page.getByRole('combobox', { name: 'Category period' }).selectOption('year');
        await page.getByRole('button', { name: /Groceries/ }).last().getByText('€380.00').waitFor();
        await page.getByRole('button', { name: /Groceries/ }).last().click();
        await page.getByRole('dialog').getByText('2026-01-01 – 2026-09-30 · EUR').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByRole('combobox', { name: 'Category period' }).selectOption('month');
        await page.getByRole('heading', { name: 'Last 12 months' }).locator('..').getByText('€12,000.00').waitFor();
        await page.getByRole('button', { name: /Previous only/ }).click();
        const changeDialog = page.getByRole('dialog');
        await changeDialog.getByText('2026-08-01 – 2026-08-31 · EUR').waitFor();
        await changeDialog.getByText('2026-09-01 – 2026-09-30 · EUR').waitFor();
        await page.keyboard.press('Escape');
        await changeDialog.waitFor({ state: 'hidden' });
        const months = await timeline.locator('[data-month]').evaluateAll((nodes) => nodes.map((n) => n.dataset.month));
        await timeline.locator('[data-month="2026-08"]').click();
        await page.waitForURL(/month=2026-08/);
        assert.deepEqual(
            await timeline.locator('[data-month]').evaluateAll((nodes) => nodes.map((n) => n.dataset.month)),
            months,
        );
        await timeline.locator('[data-month="2026-09"]').click();
        await page.waitForURL(/month=2026-09/);
        await timeline.locator('[data-month="2026-07"]').click();
        await page.getByText('No recorded spending in this period and currency.').waitFor();
        await timeline.locator('[data-month="2026-09"]').click();
        await page.waitForURL(/month=2026-09/);
        if (width === 375) {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await timeline.focus();
            await page.keyboard.press('End');
            const atEnd = await timeline.evaluate((el) => el.scrollLeft);
            await earlier.click();
            await page.waitForFunction(([el, end]) => el.scrollLeft < end, [await timeline.elementHandle(), atEnd]);
            await later.click();
            await page.waitForFunction(([el, end]) => el.scrollLeft >= end - 2, [await timeline.elementHandle(), atEnd]);
            assert.equal(await timeline.getByRole('button').count(), 12, 'Browsing within loaded months does not fetch another');
            await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
        await timeline.focus();
        await page.keyboard.press('End');
        if (width === 375) {
            delayedMonth = '2026-10';
            monthGate = new Promise((resolve) => { releaseMonth = resolve; });
            await page.emulateMedia({ reducedMotion: 'reduce' });
        }
        await page.getByRole('button', { name: 'Browse later months', exact: true }).click();
        if (width === 375) {
            await page.getByRole('status').getByText('Loading later months').waitFor();
            const spinner = later.locator('.animate-spin');
            assert.equal(await spinner.count(), 1);
            assert.equal(await spinner.evaluate((el) => getComputedStyle(el).animationName), 'none',
                'Loading indicator respects reduced motion');
            delayedMonth = '';
            releaseMonth();
            await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
        await timeline.locator('[data-month="2026-10"]').waitFor();
        await axis.getByText('≈€1.2K').waitFor();
        await timeline.locator('[data-month="2026-10"]').hover();
        await tooltip.getByText('-€200.00', { exact: true }).waitFor();
        assert.ok((await tooltip.getByText('-€200.00').getAttribute('class')).includes('text-red'));
        assert.equal(await timeline.getByRole('button').count(), 13);
        assert.ok(page.url().includes('month=2026-09'));
        await page.getByRole('button', { name: 'Browse later months', exact: true }).click();
        await timeline.locator('[data-month="2026-11"]').waitFor();
        await page.getByRole('button', { name: 'Browse later months', exact: true }).click();
        await timeline.locator('[data-month="2026-12"]').waitFor();
        assert.equal(await page.getByRole('button', { name: 'Browse later months', exact: true }).isDisabled(), true);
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
        const figures = page.getByRole('button', { name: 'Cash-flow figures', exact: true });
        const figuresBefore = (await figures.boundingBox()).y - (await timeline.boundingBox()).y;
        failMonth = '2025-09';
        await page.getByRole('button', { name: 'Browse earlier months', exact: true }).click();
        await page
            .getByRole('alert')
            .getByText(/months could not be loaded/)
            .waitFor();
        const retry = page.getByRole('alert').getByRole('button', { name: 'Try again' });
        assert.equal(await retry.count(), 1);
        assert.equal(await timeline.getByRole('button').count(), 15);
        failMonth = '';
        delayedMonth = '2025-09';
        monthGate = new Promise((resolve) => { releaseMonth = resolve; });
        await retry.click();
        await page.getByRole('status').getByText('Loading earlier months').waitFor();
        if (width === 375) await page.screenshot({ path: '../../test-results/statistics/loading-375.png' });
        assert.equal(await earlier.getAttribute('aria-disabled'), 'true');
        assert.equal(await earlier.evaluate((el) => document.activeElement === el), true, 'Loading preserves keyboard focus');
        assert.equal(await timeline.getByRole('button').count(), 15, 'Existing months stay usable while loading');
        assert.equal((await figures.boundingBox()).y - (await timeline.boundingBox()).y, figuresBefore, 'Loading does not shift the layout');
        assert.equal(await earlier.locator('.animate-spin').count(), 1);
        const beforeRetry = requests.filter((r) => r.pathname.endsWith('/statistics/overview') && r.searchParams.get('to')?.startsWith('2025-09')).length;
        await earlier.evaluate((el) => el.click());
        assert.equal(requests.filter((r) => r.pathname.endsWith('/statistics/overview') && r.searchParams.get('to')?.startsWith('2025-09')).length, beforeRetry);
        delayedMonth = '';
        releaseMonth();
        await timeline.locator('[data-month="2025-09"]').waitFor();
        assert.equal(await timeline.getByRole('button').count(), 27, 'Earlier months are loaded as a batch');
        const loadedMonths = await timeline.locator('[data-month]').evaluateAll((nodes) => nodes.map((n) => n.dataset.month));
        assert.equal(new Set(loadedMonths).size, loadedMonths.length, 'Loaded periods do not overlap');
        assert.equal(loadedMonths[0], '2024-10');
        assert.ok(await timeline.evaluate((el) => el.scrollLeft > 0), 'Batch loading does not jump to the earliest loaded month');
        if (width === 375) {
            await timeline.focus();
            await page.keyboard.press('Home');
            delayedMonth = '2024-09';
            monthGate = new Promise((resolve) => { releaseMonth = resolve; });
            await earlier.click();
            await page.getByRole('status').getByText('Loading earlier months').waitFor();
            await timeline.focus();
            await page.keyboard.press('End');
            delayedMonth = '';
            releaseMonth();
            await timeline.locator('[data-month="2024-09"]').waitFor();
            assert.ok(await timeline.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft < 3),
                'User navigation during loading is not overwritten by the response');
        }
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
            await dialog.getByLabel('Report context').getByText('Household', { exact: true }).waitFor();
            await dialog.getByLabel('Report context').getByText('2026-09-01 – 2026-09-30', { exact: true }).waitFor();
            const dialogSize = await dialog.boundingBox();
            if (width === 375) assert.ok(dialogSize.height >= 899 && dialogSize.width >= 374, 'Premium tools use a full-height mobile sheet');
            else assert.ok(dialogSize.width >= 890, 'Premium tools use a wider desktop dialog');
            assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Dialog fits the viewport');
            await dialog.getByRole('combobox').selectOption('avg');
            await dialog.getByRole('button', { name: /Groceries/ }).click();
            await dialog.getByText('2026-03-01 – 2026-03-31 · EUR').waitFor();
            await dialog.getByText('2026-08-01 – 2026-08-31 · EUR').waitFor();
            assert.equal(await dialog.getByRole('heading', { name: 'Comparison period' }).count(), 6,
                'Six-month average drilldown shows each contributing month');
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'True cost after money back' }).click();
            await dialog.getByText('€250.00', { exact: true }).waitFor();
            await dialog.getByText('€150.00', { exact: true }).waitFor();
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Cash-flow forecast' }).click();
            await dialog.getByRole('combobox').last().selectOption('90');
            await dialog.getByLabel('Report context').getByText('Starting today · 2026-12-08').waitFor();
            await dialog.getByText('Unconfirmed entries due today or earlier are included on the first forecast day. Their original due dates are shown below.').waitFor();
            await dialog.getByText('2026-12-07 · Overdue bill').waitFor();
            await dialog.getByText('2026-12-08 · Today bill').waitFor();
            await dialog.getByText('€440.00', { exact: true }).first().waitFor();
            await dialog.screenshot({ path: `../../test-results/statistics/forecast-${width}.png` });
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Compare periods' }).click();
            await dialog.getByRole('group', { name: 'Period A' }).getByLabel('Period A starts').waitFor();
            await dialog.getByRole('group', { name: 'Period B' }).getByLabel('Period B ends').waitFor();
            await dialog.getByText('Difference (A − B)').waitFor();
            await dialog.getByLabel('Report name').fill('My comparison');
            await dialog.getByRole('button', { name: 'Save comparison' }).click();
            await dialog.getByLabel('Saved comparisons on this device').selectOption({ label: 'My comparison' });
            assert.equal(await dialog.getByLabel('Period A starts').inputValue(), '2026-09-01');
            assert.equal(await dialog.getByLabel('Report context').getByText('2026-09-01 – 2026-09-30').count(), 0,
                'Custom comparison does not imply the selected month is its date range');
            await dialog.getByLabel('Period A ends').fill('2026-08-01');
            await dialog.getByRole('alert').getByText('Choose two valid date ranges of up to three years each.').waitFor();
            await dialog.getByRole('button', { name: 'Close', exact: true }).click();
            await dialog.waitFor({ state: 'hidden' });
            await page.getByRole('button', { name: 'Exports and reminders' }).click();
            await dialog.getByRole('heading', { name: 'Export report' }).waitFor();
            await dialog.getByRole('heading', { name: 'Reminders', exact: true }).waitFor();
            const file = page.waitForEvent('download');
            await dialog.getByRole('button', { name: 'Download CSV' }).click();
            const download = await file;
            const csv = await readFile(await download.path(), 'utf8');
            assert.ok(csv.includes('"Groceries","60"'));
        } else {
            await dialog.getByRole('heading', { name: 'Premium household statistics' }).waitFor();
            assert.ok(!requests.some((r) => r.pathname.endsWith('/statistics/review')));
            await page.keyboard.press('Escape');
            for (const name of ['Cash-flow forecast', 'True cost after money back', 'Compare periods', 'Exports and reminders']) {
                await page.getByRole('button', { name }).click();
                await dialog.getByRole('heading', { name: 'Premium household statistics' }).waitFor();
                await page.keyboard.press('Escape');
            }
            assert.ok(!requests.some((r) => /\/statistics\/(review|forecast|comparison)$/.test(r.pathname)),
                'Free household entry points do not request premium reports');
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
        await categories.first().getByText(/162,731/).waitFor();
        await assertTooltipLayout(page);
        const amount = categories.first().locator('b');
        assert.equal(await amount.evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'Currency and amount fit without wrapping or clipping');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (width === 375) {
            await page.evaluate(() => localStorage.setItem('i18nextLng', 'hu'));
            await page.reload();
            const hungarianCategories = page.getByRole('heading', { name: 'Kiadások kategóriánként' }).locator('..')
                .getByRole('button', { name: /Groceries|A much longer category name/ });
            await hungarianCategories.first().locator('b').waitFor();
            for (const mobileWidth of [375, 320]) {
                await page.setViewportSize({ width: mobileWidth, height: 900 });
                const huf = hungarianCategories.first().locator('b');
                assert.match(await huf.textContent(), /162\s*731,00\s*Ft/);
                assert.equal(await huf.evaluate((el) => el.scrollWidth <= el.clientWidth), true, `Hungarian HUF amount fits at ${mobileWidth}px`);
                const cells = await hungarianCategories.evaluateAll((rows) => rows.map((row) =>
                    [...row.children].map((cell) => Math.round(cell.getBoundingClientRect().left))));
                assert.deepEqual(cells[0], cells[1], 'Hungarian category columns remain aligned');
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
                await assertTooltipLayout(page);
            }
            if (premium) {
                await page.evaluate(() => document.documentElement.classList.add('dark'));
                await page.getByRole('button', { name: 'Pénzáramlási előrejelzés' }).click();
                const localizedDialog = page.getByRole('dialog');
                await localizedDialog.getByLabel('A jelentés adatai').getByText('Mai naptól · 2026-12-08').waitFor();
                assert.equal(await localizedDialog.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(13, 23, 38)');
                assert.equal(await localizedDialog.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Dark mobile dialog fits at 320px');
                await page.keyboard.press('Escape');
                await localizedDialog.waitFor({ state: 'hidden' });
                await page.evaluate(() => document.documentElement.classList.remove('dark'));
            }
            await page.evaluate(() => localStorage.setItem('i18nextLng', 'de'));
            await page.reload();
            await assertTooltipLayout(page);
            if (premium) {
                await page.getByRole('button', { name: 'Geldflussprognose' }).click();
                await page.getByRole('dialog').getByLabel('Berichtskontext').getByText('Ab heute · 2026-12-08').waitFor();
                await page.keyboard.press('Escape');
                await page.getByRole('dialog').waitFor({ state: 'hidden' });
            }
            await page.evaluate(() => localStorage.setItem('i18nextLng', 'en'));
        }
        if (premium) {
            await page.goto(origin + '/app/statistics?month=2026-12');
            await page.getByRole('button', { name: /Explain this month/ }).first().click();
            const partialReview = page.getByRole('dialog');
            await partialReview.getByRole('combobox').selectOption('avg');
            await partialReview.getByRole('button', { name: /Groceries/ }).click();
            await partialReview.getByText('2026-06-01 – 2026-06-08 · EUR').waitFor();
            await partialReview.getByText('2026-11-01 – 2026-11-08 · EUR').waitFor();
            await page.keyboard.press('Escape');

            await page.goto(origin + '/app/statistics?month=2024-01');
            const historyChart = page.getByRole('region', { name: 'Cash-flow timeline', exact: true });
            await historyChart.locator('[data-month="2024-01"]').waitFor();
            if (width === 375) await page.getByRole('button', { name: 'Filters', exact: true }).click();
            await page.getByLabel('Month', { exact: true }).fill('2026-12');
            await historyChart.locator('[data-month="2026-12"]').waitFor();
            await page.goBack();
            await page.waitForURL(/month=2024-01/);
            await historyChart.locator('[data-month="2024-01"]').waitFor();
        }
        await page.goto(origin + '/app');
        const dashboardChart = page.getByRole('region', { name: 'Cash-flow timeline', exact: true });
        await dashboardChart.locator('[data-month="2026-10"]').hover();
        assert.equal(await dashboardChart.locator('..').getByTestId('cash-flow-axis-maximum').locator('[aria-hidden="true"]').textContent(), '≈€1.2K');
        await page.getByRole('button', { name: 'About Income vs expenses' }).click();
        await page.getByRole('dialog', { name: 'Income vs expenses' }).getByText(/same scale across all loaded months/).waitFor();
        await page.keyboard.press('Escape');
        await dashboardChart.locator('[data-month="2026-10"]').hover();
        assert.equal(await dashboardChart.evaluate((el) => getComputedStyle(el).scrollbarWidth), 'none',
            'Dashboard chart also hides its scrollbar');
        await page.getByRole('tooltip').getByText('-€200.00', { exact: true }).waitFor();
        assert.equal(await dashboardChart.locator('[data-month]').count(), 2);
        assert.equal(await page.getByRole('button', { name: 'Browse earlier months' }).count(), 0,
            'Dashboard does not reserve gutters when all months fit');
        if (width === 1440) {
            dashboardMonths = 6;
            await page.reload();
            await dashboardChart.locator('[data-month="2026-05"]').waitFor();
            const layout = await dashboardChart.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                const bars = [...element.querySelectorAll('[data-month]')].map((bar) => bar.getBoundingClientRect());
                return {
                    left: bars[0].left - bounds.left,
                    right: bounds.right - bars.at(-1).right,
                    gaps: bars.slice(1).map((bar, index) => bar.left - bars[index].right),
                    scrollWidth: element.scrollWidth,
                    width: element.clientWidth,
                };
            });
            assert.ok(Math.abs(layout.left - layout.right) < 2, 'Months fill the chart with balanced outer spacing');
            assert.ok(Math.max(...layout.gaps) - Math.min(...layout.gaps) < 2, 'Months are evenly spaced');
            assert.ok(layout.scrollWidth <= layout.width + 2, 'A wide dashboard does not scroll');
        }
        if (width === 375) {
            dashboardMonths = 6;
            await page.reload();
            await dashboardChart.locator('[data-month="2026-05"]').waitFor();
            const dashboardEarlier = page.getByRole('button', { name: 'Browse earlier months' });
            const dashboardLater = page.getByRole('button', { name: 'Browse later months' });
            await dashboardEarlier.waitFor();
            const dashboardBounds = await dashboardChart.boundingBox();
            assert.ok((await dashboardEarlier.boundingBox()).x + 44 <= dashboardBounds.x);
            assert.ok((await dashboardLater.boundingBox()).x >= dashboardBounds.x + dashboardBounds.width);
            await page.emulateMedia({ reducedMotion: 'reduce' });
            const dashboardEnd = await dashboardChart.evaluate((el) => el.scrollLeft);
            await dashboardEarlier.click();
            await page.waitForFunction(([el, end]) => el.scrollLeft < end, [await dashboardChart.elementHandle(), dashboardEnd]);
            await page.setViewportSize({ width: 1440, height: 900 });
            await dashboardEarlier.waitFor({ state: 'hidden' });
            await page.setViewportSize({ width: 320, height: 900 });
            await dashboardEarlier.waitFor({ state: 'visible' });
        }
        if (width === 1440) {
            await page.goto(origin + '/app/statistics?month=0003-01');
            const earliestTimeline = page.getByRole('region', { name: 'Cash-flow timeline', exact: true });
            await earliestTimeline.locator('[data-month="0002-02"]').waitFor();
            await earliestTimeline.focus();
            await page.keyboard.press('Home');
            const oldest = page.getByRole('button', { name: 'Browse earlier months' });
            await oldest.click();
            await earliestTimeline.locator('[data-month="0002-01"]').waitFor();
            assert.equal(await earliestTimeline.getByRole('button').count(), 13);
            assert.equal(await oldest.isDisabled(), true, 'History stops at the supported date boundary');
        }
        categoryCount = 23;
        await page.goto(origin + '/app/statistics?month=2026-09');
        await page.reload();
        const categoryCard = page.getByRole('heading', { name: 'Spending by category' }).locator('..');
        const rows = categoryCard.locator('[data-category-entry]');
        await rows.first().waitFor();
        assert.equal(await rows.count(), 10, 'Only the ten largest categories are initially shown');
        assert.match(await rows.first().textContent(), /Category 23/);
        assert.match(await rows.nth(9).textContent(), /Category 14/);
        assert.match(await rows.first().textContent(), /8\.3%/, 'Shares use all 23 categories');
        const loadMore = categoryCard.getByRole('button', { name: 'Load more', exact: true });
        assert.equal(await loadMore.textContent(), 'Load more');
        assert.equal(await loadMore.locator('svg[aria-hidden="true"]').count(), 1, 'Load more includes a decorative icon');
        const buttonBounds = await loadMore.boundingBox();
        const categoryBounds = await rows.first().boundingBox();
        assert.ok(Math.abs((buttonBounds.x + buttonBounds.width / 2) - (categoryBounds.x + categoryBounds.width / 2)) <= 1,
            'Load more is centered under the category list');
        assert.equal(await categoryCard.getByRole('status').textContent(), 'Showing 10 of 23 categories.');
        await loadMore.click();
        assert.equal(await rows.count(), 20);
        assert.match(await rows.first().textContent(), /8\.3%/, 'Shares do not change when more categories are shown');
        assert.equal(await categoryCard.getByRole('status').textContent(), 'Showing 20 of 23 categories.');
        await loadMore.click();
        assert.equal(await rows.count(), 23);
        assert.equal(await loadMore.count(), 0, 'Load more disappears after the final batch');
        assert.equal(await rows.nth(20).evaluate((element) => document.activeElement === element), true,
            'Focus moves to newly revealed categories when the button disappears');
        await rows.last().click();
        await page.getByRole('dialog', { name: /Category 1/ }).waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await categoryCard.getByRole('combobox', { name: 'Category period' }).selectOption('year');
        assert.equal(await rows.count(), 10, 'Changing the category period resets the list');
        await loadMore.click();
        await categoryCard.getByRole('combobox', { name: 'Category period' }).selectOption('month');
        assert.equal(await rows.count(), 10, 'Returning to a previous period resets the list');
        if (width === 375) await page.getByRole('button', { name: 'Filters', exact: true }).click();
        for (const [label, value] of [['Currency', 'HUF'], ['Report scope', 'me']]) {
            await loadMore.click();
            await page.getByRole('combobox', { name: label }).selectOption(value);
            await page.waitForFunction(() => document.querySelectorAll('[data-category-entry]').length === 10);
            assert.equal(await rows.count(), 10, `${label} change resets the list`);
        }
        await loadMore.click();
        await page.getByLabel('Month', { exact: true }).fill('2026-08');
        await page.waitForFunction(() => document.querySelectorAll('[data-category-entry]').length === 10);
        assert.equal(await rows.count(), 10, 'Changing the selected month resets the list');
        await loadMore.click();
        await page.goBack();
        await page.waitForFunction(() => document.querySelectorAll('[data-category-entry]').length === 10);
        assert.equal(await rows.count(), 10, 'Browser navigation resets the list');
        for (const count of [10, 11]) {
            categoryCount = count;
            await page.reload();
            await rows.first().waitFor();
            assert.equal(await rows.count(), 10);
            assert.equal(await loadMore.count(), count === 10 ? 0 : 1, `Load more visibility with ${count} categories`);
            if (count === 11) {
                await loadMore.click();
                assert.equal(await rows.count(), 11);
                assert.equal(await loadMore.count(), 0);
                assert.equal(await rows.last().evaluate((element) => document.activeElement === element), true);
            }
        }
        if (width === 375) {
            await page.clock.setFixedTime(new Date('2026-12-31T12:30:00Z'));
            await page.goto(origin + '/app/statistics?month=2027-01');
            await page.getByLabel('Month', { exact: true }).waitFor({ state: 'attached' });
            assert.equal(await page.getByLabel('Month', { exact: true }).inputValue(), '2026-12',
                'The report month uses UTC even when the local calendar has advanced');
            await page.getByRole('heading', { name: 'Cash flow', exact: true }).waitFor();
            await page.waitForFunction(() => document.querySelectorAll('[data-month]').length > 0);
            assert.ok(requests.some(r => r.pathname.endsWith('/statistics/overview') && r.searchParams.get('to') === '2026-12-31'));
        }
        if (width === 375 && premium) {
            emptyPremium = true;
            await page.reload();
            await page.getByRole('button', { name: 'Cash-flow forecast' }).click();
            await page.getByRole('dialog').getByRole('heading', { name: 'No accounts to forecast' }).waitFor();
            await page.getByRole('dialog').getByRole('link', { name: 'Accounts', exact: true }).waitFor();
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'True cost after money back' }).click();
            await page.getByRole('dialog').getByRole('heading', { name: 'No recoveries to show' }).waitFor();
            await page.getByRole('dialog').getByRole('link', { name: 'Money back', exact: true }).waitFor();
            await page.keyboard.press('Escape');
        }
        // A named purpose is independent of the accounts; allocations do not change balances.
        const goalId = '77777777-7777-4777-8777-777777777777';
        const accountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const transferId = '88888888-8888-4888-8888-888888888888';
        const purchaseId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        let purpose = null;
        let privatePurpose = null;
        await page.route(/\/api\/v1\/households\/[^/]+\/goals(\?|$)/, route => {
            if (route.request().method() === 'POST') {
                const input = route.request().postDataJSON();
                purpose = { id: goalId, name: input.name, description: input.description,
                    currency: input.currency, targetAmount: input.targetAmount, targetDate: input.targetDate,
                    ownerHouseholdMemberId: null, saved: '0', remaining: input.targetAmount,
                    monthlyRequired: '25', version: '2026-12-01T00:00:00Z',
                    linkedTransferIds: [], allocations: [], spent: '0', available: '0', purchases: [],
                    activity: [], autoRules: [], plannedMonthlyAmount: input.plannedMonthlyAmount, underfunded: false };
                return route.fulfill({ json: goalId });
            }
            return route.fulfill({ json: purpose ? [purpose, ...(privatePurpose ? [privatePurpose] : [])] : [] });
        });
        await page.route(/\/goals\/accounts$/, route => route.fulfill({ json: [{ accountId,
            balance: '500', reserved: purpose ? purpose.saved : '0',
            available: purpose ? String(500 - Number(purpose.available)) : '500' }] }));
        await page.route(/\/goals\/[^/]+\/allocations$/, route => {
            const input = route.request().postDataJSON();
            purpose.allocations.push({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                accountId: input.accountId, accountName: 'Checking', amount: input.amount, canModify: true });
            purpose.saved = '75'; purpose.remaining = '25'; purpose.available = '75'; purpose.monthlyRequired = '6.25';
            return route.fulfill({ json: purpose.allocations[0].id });
        });
        await page.route(/\/goals\/[^/]+\/contributions\//, route => {
            purpose.linkedTransferIds = route.request().method() === 'PUT' ? [transferId] : [];
            purpose.saved = purpose.linkedTransferIds.length ? '100' : '75';
            purpose.remaining = purpose.linkedTransferIds.length ? '0' : '25';
            purpose.available = purpose.saved;
            purpose.monthlyRequired = purpose.linkedTransferIds.length ? '0' : '6.25';
            return route.fulfill({ status: 204, body: '' });
        });
        await page.route(/\/goals\/[^/]+\/auto-rules$/, route => {
            const input = route.request().postDataJSON();
            purpose.autoRules.push({ id: 'monthly-rule', ...input, active: true });
            return route.fulfill({ json: 'monthly-rule' });
        });
        await page.route(/\/goals\/[^/]+\/auto-rules\/monthly-rule$/, route => {
            purpose.autoRules[0].active = false;
            return route.fulfill({ status: 204, body: '' });
        });
        await page.route(/\/goals\/[^/]+\/purchases\//, route => {
            purpose.purchases = route.request().method() === 'PUT' ? [{ transactionId: purchaseId, description: 'Car deposit', occurredOn: '2026-12-02', amount: '20', isActive: true }] : [];
            purpose.spent = purpose.purchases.length ? '20' : '0';
            purpose.available = purpose.purchases.length ? '80' : '100';
            return route.fulfill({ status: 204, body: '' });
        });
        await page.route(/\/accounts\?/, route => route.fulfill({ json: [{ id: accountId, householdId,
            name: 'Checking', type: 'Checking', scope: 'Household', visibility: 'Household',
            status: 'Active', currency: 'EUR', owners: [], currentBalanceAmount: '500',
            balanceAnchorAmount: '500', balanceAnchorDate: '2026-12-01', includeInHouseholdReports: true,
            updatedAt: '2026-12-01T00:00:00Z' }] }));
        await page.route(/\/transfers\?/, route => route.fulfill({ json: { hasMore: false, items: [
            { id: transferId, occurredOn: '2026-12-01',
                createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
                source: { accountId: 'source', accountName: 'Checking', currency: 'EUR', amount: '25' },
                destination: { accountId, accountName: 'Checking', currency: 'EUR', amount: '25' },
                note: null, isVoided: false, canModify: true, goalAccountId: null },
            { id: '99999999-9999-4999-8999-999999999999', occurredOn: '2026-12-01',
                createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
                source: null,
                destination: { accountId, accountName: 'Checking', currency: 'EUR', amount: '1000' },
                note: null, isVoided: false, canModify: false, goalAccountId: null },
        ] } }));
        await page.route(/\/transactions\?/, route => route.fulfill({ json: { hasMore: false, items: [
            { id: purchaseId, accountId, currency: 'EUR', kind: 'Expense', status: 'Posted', canModify: true,
                amount: '20', description: 'Car deposit', occurredOn: '2026-12-02',
                createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', items: [], labels: [] },
        ] } }));
        await page.goto(origin + '/app/goals');
        await page.getByRole('button', { name: 'New goal' }).first().click();
        await page.getByRole('textbox', { name: 'Goal name' }).fill('New car');
        await page.getByRole('textbox', { name: 'Target amount' }).fill('100');
        await page.getByLabel('Target date (optional)').fill('2027-03-01');
        await page.getByRole('button', { name: 'Save goal' }).click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByRole('heading', { name: 'New car' }).waitFor();
        assert.equal(await page.getByRole('combobox', { name: 'Account', exact: true }).count(), 0,
            'The overview hides allocation and automation forms');
        await page.getByRole('button', { name: 'Set aside', exact: true }).click();
        const fundingDialog = page.getByRole('dialog');
        await fundingDialog.getByRole('heading', { name: 'Set aside for New car' }).waitFor();
        const fundingBounds = await fundingDialog.boundingBox();
        if (width === 375) assert.ok(fundingBounds.width <= 375 && fundingBounds.y + fundingBounds.height >= 899,
            'Funding uses a bottom sheet on mobile');
        else assert.ok(fundingBounds.x > 0 && fundingBounds.y > 0 && fundingBounds.width <= 900,
            'Funding uses a centered dialog on desktop');
        await page.getByRole('combobox', { name: 'Account', exact: true }).first().selectOption(accountId);
        await fundingDialog.getByText('€500.00 unallocated', { exact: true }).waitFor();
        await page.getByRole('textbox', { name: 'Amount' }).first().fill('75');
        await fundingDialog.getByRole('button', { name: 'Set aside', exact: true }).click();
        await fundingDialog.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Details', exact: true }).click();
        await page.waitForURL(/goal=/);
        await page.getByText('€25.00', { exact: true }).waitFor();
        await page.getByLabel('Actions for New car', { exact: true }).click();
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        await page.getByRole('dialog').getByRole('heading', { name: 'Edit', exact: true }).waitFor();
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByLabel('Actions for New car', { exact: true }).click();
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        assert.ok(page.url().includes('goal='), 'Cancelling deletion preserves the detail view');
        await page.getByRole('button', { name: 'Release', exact: true }).click();
        await page.getByRole('dialog').getByText(/Release €75.00 reserved in Checking/).waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByRole('tab', { name: 'Automation', exact: true }).click();
        await page.getByText('No automatic allocations set up.').waitFor();
        await page.getByRole('button', { name: 'Create rule', exact: true }).click();
        await page.getByRole('dialog').getByRole('combobox', { name: 'Account', exact: true }).selectOption(accountId);
        await page.getByRole('dialog').getByRole('textbox', { name: 'Amount', exact: true }).fill('10');
        await page.getByRole('dialog').getByRole('spinbutton').fill('5');
        await page.getByRole('dialog').getByRole('button', { name: 'Create rule', exact: true }).click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByText('€10.00 from Checking on day 5 each month', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        await page.getByText('Paused', { exact: true }).waitFor();
        await page.getByRole('tab', { name: 'Activity', exact: true }).click();
        await page.getByText('Your goal activity will appear here.').waitFor();
        await page.getByRole('tab', { name: 'Activity', exact: true }).press('Home');
        await page.getByRole('tab', { name: 'Overview', exact: true, selected: true }).waitFor();
        await page.getByRole('tab', { name: 'Activity', exact: true }).click();
        await page.reload();
        await page.getByRole('tab', { name: 'Activity', exact: true, selected: true }).waitFor();
        await page.getByRole('tab', { name: 'Overview', exact: true }).click();
        await page.getByRole('button', { name: 'Link a transfer' }).click();
        await page.getByRole('button', { name: 'Set aside transfer' }).click();
        await page.getByRole('button', { name: 'Unlink' }).waitFor();
        assert.equal(await page.getByRole('button', { name: 'Set aside transfer' }).count(), 0,
            'A private counterparty does not appear in the contribution picker');
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Link purchase' }).first().click();
        await page.getByText('Car deposit').waitFor();
        await page.getByRole('combobox', { name: 'Account holding the reserved money' }).selectOption(accountId);
        await page.getByRole('button', { name: 'Link purchase' }).last().click();
        await page.waitForFunction(() => document.querySelector('dialog[open]')?.getAttribute('aria-busy') === 'false');
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByText('€80.00 still reserved').waitFor();
        await page.getByText('€100.00', { exact: true }).first().waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
            'Goal card remains within the viewport');
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `../../test-results/statistics/goals-detail-${width}-${premium}.png`, fullPage: true });
        purpose.currency = 'HUF'; purpose.saved = '1000000'; purpose.targetAmount = '15000000';
        purpose.remaining = '14000000'; purpose.monthlyRequired = '1076923.077'; purpose.plannedMonthlyAmount = '120000';
        purpose.estimatedCompletion = '2036-08-01'; purpose.onTrack = false;
        await page.evaluate(() => localStorage.setItem('i18nextLng', 'hu'));
        await page.reload();
        await page.getByText('2036. augusztus', { exact: true }).waitFor();
        await page.getByText(/^1\s*076\s*923\s*Ft$/).waitFor();
        await page.getByRole('button', { name: 'Összes cél', exact: true }).click();
        assert.equal(await page.locator('main').getByRole('combobox').count(), 0, 'Compact overview contains no account or automation selectors');
        await page.getByRole('button', { name: 'Részletek', exact: true }).waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `../../test-results/statistics/goals-overview-${width}-${premium}.png`, fullPage: true });
        privatePurpose = { ...purpose, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Private trip', ownerHouseholdMemberId: 'private-member' };
        await page.goto(origin + '/app');
        const sharedGoals = page.getByRole('heading', { name: 'Közös célok', exact: true }).locator('..');
        await sharedGoals.getByRole('link', { name: /New car/ }).waitFor();
        assert.equal(await sharedGoals.getByText('Private trip', { exact: true }).count(), 0,
            'Shared dashboard goals exclude personal goals');
        await sharedGoals.getByRole('link', { name: /New car/ }).click();
        await page.getByRole('tab', { name: 'Áttekintés', exact: true, selected: true }).waitFor();
        assert.deepEqual(errors, []);
        await page.close();
    }
    console.log('PASS Free and Premium statistics flows on mobile and desktop.');
} finally {
    await browser?.close();
    server.kill();
}
