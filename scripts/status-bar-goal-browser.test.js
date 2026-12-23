'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const messages = require('../i18n/zh-CN.json');
const source = fs.readFileSync(require.resolve('../tomato.js'), 'utf8')
    .replace('injectInitTimeout = setTimeout(inject, 1000);', 'injectInitTimeout = null;');
const end = source.lastIndexOf('})();');

// Exercise the component calculations with fixed time, independently of browser scheduling.
let nowMs = new Date(2026, 11, 23, 12).getTime();
class GoalDate extends Date {
    constructor(...args) { super(...(args.length ? args : [nowMs])); }
    static now() { return nowMs; }
}
const dateKey = value => new Date(value).toLocaleDateString('en-CA');
const liveContext = vm.createContext({
    Date: GoalDate, Number, Math,
    cached: {records:[], today:dateKey(nowMs)},
    syncState: null, timerMode:'stopwatch', isRunning:true, isTimerPaused:false,
    currentPauseStart:null, currentDuration:25, startTime:nowMs - 5 * 60000,
    currentStartTimeMs:nowMs - 5 * 60000, stopwatchStartTimeMs:nowMs - 5 * 60000,
    stopwatchSegmentStartTimeMs:nowMs - 5 * 60000, stopwatchSegmentBaseElapsedSeconds:0,
    getStopwatchLimitSeconds: timer => Number(timer?.hardLimitSec) || 0,
    toDateSafe: value => new Date(value), formatDateKey:dateKey,
    widget:{isConnected:true, hidden:false}, ring:{hidden:false}, tip:{isConnected:true},
    __tomatoDestroyed:false, lastLiveRenderAt:0,
});
const liveStart = source.indexOf('        function getLiveFocusMinutes(nowMs)');
const liveEnd = source.indexOf('        function render(base,', liveStart);
const updateStart = source.indexOf('        function updateLive(force = false)', liveEnd);
const updateEnd = source.indexOf('        // 只按需读取当天记录', updateStart);
assert.ok(liveStart >= 0 && liveEnd > liveStart && updateStart > liveEnd && updateEnd > updateStart);
vm.runInContext(source.slice(liveStart, liveEnd) + source.slice(updateStart, updateEnd), liveContext);
const focusTimer = overrides => ({
    phase:'focus', timerMode:'stopwatch', status:'RUNNING', openRecordId:'live-record',
    segmentStartMs:nowMs - 5 * 60000, accumulatedMs:90 * 60000, hardLimitSec:0,
    ...overrides,
});
for (const [name, timer, status, expected] of [
    ['only the open stopwatch segment', focusTimer(), 'RUNNING', 5],
    ['only the open countdown segment', focusTimer({timerMode:'countdown', accumulatedMs:10 * 60000, plannedDurationSec:1500}), 'RUNNING', 5],
    ['countdown cap after saved segments', focusTimer({timerMode:'countdown', accumulatedMs:24 * 60000, plannedDurationSec:1500}), 'RUNNING', 1],
    ['fully consumed countdown cap', focusTimer({timerMode:'countdown', accumulatedMs:25 * 60000, plannedDurationSec:1500}), 'RUNNING', 0],
    ['stopwatch cap after saved segments', focusTimer({accumulatedMs:59 * 60000, hardLimitSec:3600}), 'RUNNING', 1],
    ['fully consumed stopwatch cap', focusTimer({accumulatedMs:60 * 60000, hardLimitSec:3600}), 'RUNNING', 0],
    ['paused canonical timer', focusTimer({status:'PAUSED', segmentStartMs:null}), 'PAUSED', 0],
    ['break timer', focusTimer({phase:'break'}), 'RUNNING', 0],
    ['idle state with an old timer', focusTimer(), 'IDLE', 0],
    ['today portion of a cross-day timer', focusTimer({segmentStartMs:nowMs - 24 * 3600000}), 'RUNNING', 720],
    ['yesterday expired countdown', focusTimer({timerMode:'countdown', accumulatedMs:0, plannedDurationSec:1500, segmentStartMs:nowMs - 24 * 3600000}), 'RUNNING', 0],
]) {
    liveContext.syncState = {status, activeTimer:timer};
    assert.equal(liveContext.getLiveFocusMinutes(nowMs), expected, name);
}
liveContext.syncState = {status:'RUNNING', activeTimer:focusTimer()};
liveContext.cached.records = [{recordId:'live-record'}];
assert.equal(liveContext.getLiveFocusMinutes(nowMs), 0, 'history arriving before state must not double count');
liveContext.cached.records = [];
liveContext.isTimerPaused = true;
liveContext.currentPauseStart = nowMs - 60000;
assert.equal(liveContext.getLiveFocusMinutes(nowMs + 60000), 4, 'an optimistic local pause freezes the open segment');
liveContext.isTimerPaused = false;
liveContext.syncState = {status:'RUNNING', activeTimer:null, hardLimitSec:3600};
liveContext.stopwatchSegmentBaseElapsedSeconds = 59 * 60;
assert.equal(liveContext.getLiveFocusMinutes(nowMs), 1, 'legacy stopwatch cap uses seconds');

let renders = 0;
liveContext.render = (base, at) => { renders++; liveContext.lastLiveRenderAt = at; };
liveContext.updateLive(true);
nowMs += 59000;
liveContext.updateLive();
assert.equal(renders, 1, 'normal ticks are throttled for one minute');
nowMs += 1000;
liveContext.updateLive();
assert.equal(renders, 2, 'the next minute refreshes the ring and open hover');
liveContext.updateLive(true);
assert.equal(renders, 3, 'hover and explicit display changes refresh immediately');
liveContext.ring.hidden = true;
liveContext.tip.isConnected = false;
nowMs += 60000;
liveContext.updateLive();
assert.equal(renders, 3, 'hover-only mode does no work while closed');
liveContext.tip.isConnected = true;
liveContext.updateLive();
assert.equal(renders, 4, 'hover-only mode keeps its open popup live');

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
        setLiveFocus(minutes, phase = 'focus', status = 'RUNNING', mode = 'stopwatch') {
            const now = Date.now();
            syncState = {
                ...syncState,
                status,
                mode,
                activeTimer: {
                    phase,
                    timerMode: mode,
                    status,
                    segmentStartMs: status === 'RUNNING' ? now - minutes * 60000 : null,
                    openRecordId: 'live-record',
                    accumulatedMs: 0,
                    plannedDurationSec: 1500,
                },
            };
            timerMode = mode;
            isRunning = status === 'RUNNING';
            isTimerPaused = status === 'PAUSED';
            updateDisplay();
        },
        clearLive() {
            syncState = {...syncState, status:'IDLE', activeTimer:null};
            timerMode = 'countdown';
            isRunning = isTimerPaused = false;
            updateDisplay();
        },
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
        await page.evaluate(() => goalTest.setLiveFocus(1));
        await page.mouse.move(10, 10);
        await time.hover();
        assert.equal(await tip.locator('.tomato-goal-summary span').textContent(), '已专注 1.5小时 / 目标 3小时');
        assert.equal(await tip.locator('b').textContent(), '51%');
        const liveArc = Number((await arc.getAttribute('stroke-dasharray')).split(' ')[0]);
        const liveBar = Number.parseFloat(await tip.locator('.tomato-goal-bar span').evaluate(el => el.style.width));
        assert.ok(liveArc > 50.5 && liveArc < 50.7);
        assert.ok(liveBar > 50.5 && liveBar < 50.7);
        await page.evaluate(() => goalTest.setLiveFocus(6, 'focus', 'RUNNING', 'countdown'));
        assert.equal(await tip.locator('.tomato-goal-summary span').textContent(), '已专注 1.6小时 / 目标 3小时');
        assert.equal(await tip.locator('b').textContent(), '53%');
        assert.equal(await page.evaluate(() => goalTest.reads), 1, 'live rendering must not read history');
        await page.evaluate(() => goalTest.setLiveFocus(1, 'break'));
        await time.hover();
        assert.equal(await tip.locator('b').textContent(), '50%');
        await page.evaluate(() => goalTest.setLiveFocus(1, 'focus', 'PAUSED'));
        await time.hover();
        assert.equal(await tip.locator('b').textContent(), '50%');
        await page.evaluate(() => goalTest.clearLive());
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
        await page.evaluate(() => goalTest.setLiveFocus(1));
        await time.hover();
        assert.equal(await tip.locator('b').textContent(), '1%');
        await page.evaluate(() => goalTest.clearLive());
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
