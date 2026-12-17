'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const messages = require('../i18n/zh-CN.json');
const source = fs.readFileSync(require.resolve('../tomato.js'), 'utf8')
    .replace('injectInitTimeout = setTimeout(inject, 1000);', 'injectInitTimeout = null;');
const end = source.lastIndexOf('})();');
const fixture = source.slice(0, end) + `
    injectObserver.disconnect();
    __tomatoTimerReady = true;
    delete userSettings.main.statusBarGoalDisplay; // Existing configuration before the feature was added.
    ensureUserSettings();
    const today = formatDateKey(new Date());
    const rows = [
        {date:today, mode:'stopwatch', durationMin:90},
        {date:today, mode:'countdown', durationMin:40, disposition:'pending'},
        {date:today, mode:'break', durationMin:15},
        {date:'2001-01-01', mode:'countdown', durationMin:30},
    ];
    loadUserSettings = async () => userSettings;
    loadFocusTimeSettings = async () => focusTimeSettings;
    loadHistoryRecords = async () => [];
    loadHistoryRangeRecords = async () => {
        goalTest.reads++;
        const records = structuredClone(rows);
        if (goalTest.delay) await new Promise(resolve => goalTest.release = resolve);
        return records;
    };
    __tomatoEnsureDir = async () => true;
    __tomatoPutFileText = async (path, text) => { goalTest.saved = JSON.parse(text); return true; };
    globalThis.goalTest = {
        reads: 0, updateDisplay, showSettingsDialog, showHistoryDialog,
        change(minutes, delay) {
            rows[0].durationMin = minutes;
            this.delay = delay;
            notifyHistoryRecordsChanged('file');
        },
    };
    createWidget(document.querySelector('.status'));
` + source.slice(end);

(async () => {
    const browser = await chromium.launch({headless: true, executablePath: chromium.executablePath()});
    try {
        const page = await browser.newPage({viewport: {width: 1100, height: 800}});
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.setDefaultTimeout(4000);
        await page.route('https://goal.test/', route => route.fulfill({contentType: 'text/html', body:
            '<html data-theme-mode="light"><style>body{font:14px system-ui;--b3-theme-on-surface:#586578;--b3-theme-background:#fff;--b3-theme-surface:#f3f4f6;--b3-theme-primary:#3574bd;--b3-border-color:#ddd}</style><div class="status" style="position:fixed;bottom:0;right:0;overflow:hidden;background:#f2f3f5;padding:3px 8px"></div></html>'}));
        await page.goto('https://goal.test/');
        await page.addStyleTag({path: require.resolve('../index.css')});
        await page.addScriptTag({path: require.resolve('../i18n/runtime.js')});
        await page.evaluate(messages => {
            window.__dockTomatoI18n = __dockTomatoI18nRuntime.createI18n(messages, {preference:'zh-CN'});
            window.siyuan = {config: {appearance: {lang:'zh-CN'}, system:{container:'windows'}}};
            window.fetch = async () => ({ok:true, text: async () => '', json: async () => ({code:0,data:[]})});
        }, messages);
        await page.addScriptTag({content: fixture});
        const ring = page.locator('.tomato-goal-ring');
        const time = page.locator('[data-tomato-role=time]');
        const tip = page.locator('#tomy-tomato-tooltip');
        const arc = ring.locator('.tomato-goal-arc');
        assert.deepEqual(errors, []);
        assert.equal(await arc.getAttribute('stroke-dasharray'), '50 100');
        const width = (await time.boundingBox()).width;
        const digits = time.locator('.tomato-ui-time-value');
        assert.equal(await digits.evaluate(el => getComputedStyle(el).fontStyle), 'normal');
        assert.ok((await ring.boundingBox()).x > (await digits.boundingBox()).x);
        await ring.hover();
        assert.equal(await tip.locator('.tomato-goal-summary span').textContent(), '已专注 1.5小时 / 目标 3小时');
        const rect = await tip.boundingBox();
        assert.ok(rect.x + rect.width <= 1100, 'tooltip stays on screen at the right edge');
        const checkProgress = async (percent, bar) => {
            assert.equal(await tip.locator('b').textContent(), percent);
            assert.equal(await tip.locator('.tomato-goal-bar span').evaluate(el => el.style.width), bar);
        };
        await checkProgress('50%', '50%');
        await page.evaluate(() => { for (let i = 0; i < 5; i++) goalTest.updateDisplay(); });
        assert.equal(await page.evaluate(() => goalTest.reads), 1);
        await page.evaluate(() => { goalTest.change(30, true); goalTest.change(180); goalTest.release(); });
        await checkProgress('100%', '100%');
        assert.equal(await arc.getAttribute('stroke-dasharray'), 'none');
        assert.ok(await ring.locator('path').isVisible());
        await page.evaluate(() => goalTest.change(225));
        await checkProgress('125%', '100%');
        await page.evaluate(() => goalTest.change(179.9));
        await checkProgress('99%', '99.9444%');
        assert.ok(!await ring.locator('path').isVisible());
        await page.mouse.move(10, 10);
        assert.ok(!await tip.isVisible());
        await page.evaluate(() => goalTest.showSettingsDialog());
        const settings = page.locator('#tomato-settings-dialog');
        await settings.locator('[data-page=desktop]').click();
        const select = settings.getByRole('combobox', {name: messages['timer.statusBarGoalDisplay']});
        assert.equal(await select.inputValue(), 'ring');
        assert.equal(await select.locator('option').count(), 2);
        await select.selectOption('hover');
        assert.equal(await page.evaluate(() => goalTest.saved.main.statusBarGoalDisplay), 'hover');
        assert.ok(!await ring.isVisible());
        assert.equal(width - (await time.boundingBox()).width, 20);
        const before = await page.evaluate(() => goalTest.reads);
        await page.evaluate(() => goalTest.change(0));
        assert.equal(await page.evaluate(() => goalTest.reads), before, 'do not load hidden progress');
        await time.hover();
        await checkProgress('0%', '0%');
        await select.selectOption('ring');
        assert.ok(await ring.isVisible());
        await settings.locator('.tcs-close').click();
        await page.evaluate(() => { goalTest.change(90); return goalTest.showHistoryDialog(); });
        await page.getByRole('button', {name: messages['history.preferences']}).click();
        const goal = page.getByLabel(messages['history.goalHours']);
        await goal.fill('1.5');
        await goal.press('Enter');
        assert.equal(await arc.getAttribute('stroke-dasharray'), 'none');
        assert.equal(await ring.getAttribute('aria-label'), '已专注 1.5小时 / 目标 1.5小时 100%');
        assert.deepEqual(errors, []);
        console.log('Status bar goal, hover, settings and history changes passed');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
