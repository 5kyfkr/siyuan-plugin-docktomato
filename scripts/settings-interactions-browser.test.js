'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const messages = JSON.parse(read('i18n/zh-CN.json'));
const source = read('tomato.js').replace('injectInitTimeout = setTimeout(inject, 1000);', 'injectInitTimeout = null;');
const end = source.lastIndexOf('})();');
assert.ok(end > 0);
const fixture = source.slice(0, end) + `
    // DOM edits during the test must not start host injection and reminder queries.
    injectObserver.disconnect();
    loadHistoryRangeRecords = async () => [];
    globalThis.testSettings = {
        showTimelineSettingsDialog, showSettingsDialog, settings: userSettings,
        floatSize: () => [getDesktopFloatWindowCompactWidth(), getDesktopFloatWindowExpandedWidth(),
            getDesktopFloatWindowCollapsedHeight(), getDesktopFloatWindowExpandedHeight()],
        writes: [], writeOK: true, alerts: [],
        async mutedVolumes() {
            const volumes = [];
            const mockAudio = () => ({async play() { volumes.push(this.volume); }});
            workEndAudio = mockAudio();
            breakEndAudio = mockAudio();
            reminderAudio = mockAudio();
            userSettings.audioSettings = {enabled: true, volume: 0};
            reminderSettings.reminderAudioVolume = 0;
            await playEndSound('work-end');
            await playEndSound('break-end');
            playReminderAudio();
            return volumes;
        }
    };
    globalThis.alert = message => testSettings.alerts.push(message);
    __tomatoEnsureDir = async () => true;
    __tomatoPutFileText = async (path, text) => {
        testSettings.writes.push(JSON.parse(text));
        if (testSettings.hold) await testSettings.hold;
        return testSettings.writeOK;
    };
` + source.slice(end);

(async () => {
    const browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
    const errors = [];
    try {
        for (const mobile of [false, true]) {
            const page = await browser.newPage({viewport: {width: mobile ? 390 : 1100, height: 850}});
            page.setDefaultTimeout(5000);
            page.on('pageerror', e => errors.push(e.message));
            await page.route('https://settings.test/', route => route.fulfill({
                contentType: 'text/html', body: '<!doctype html><body><button id="launcher">Settings</button>'
                    + '<div id="status" class="status" style="position:fixed;inset:auto 0 0;height:34px"></div></body>'
            }));
            await page.goto('https://settings.test/');
            await page.addStyleTag({content: read('index.css')});
            await page.locator('#launcher').focus();
            await page.addScriptTag({content: read('i18n/runtime.js')});
            await page.evaluate(({messages, mobile}) => {
                window.__dockTomatoI18n = __dockTomatoI18nRuntime.createI18n(messages, {preference: 'zh-CN'});
                window.__dockTomatoMainSettings = {remindersEnabled: true, uiLanguage: 'zh-CN'};
                window.__tomatoPluginIsMobile = mobile;
                window.siyuan = {config: {appearance: {lang: 'zh-CN'}, system: {container: 'windows'}}};
                window.fetch = async () => ({ok: true, text: async () => '', json: async () => ({code: 0, data: []})});
            }, {messages, mobile});
            await page.addScriptTag({content: fixture});
            assert.deepEqual(await page.evaluate(() => testSettings.mutedVolumes()), [0, 0, 0]);
            await page.evaluate(() => {
                Object.assign(testSettings.settings.timeline, {
                    enabled: false, scaleMinutes: 30, glassIntensity: 0,
                    hiddenTimeRange: {enabled: true, start: '00:00', end: '06:00'}
                });
                testSettings.showTimelineSettingsDialog();
            });
            const dialog = page.locator('#tomato-timeline-settings-dialog');
            const main = page.locator('#tomato-settings-dialog');
            assert.equal(await main.locator('[data-tab]').count(), 6);
            assert.equal(await dialog.locator('[data-page]').count(), 4);
            const scale = dialog.locator('select:visible');
            assert.equal(await scale.inputValue(), mobile ? '60' : '30');
            assert.equal(await scale.isDisabled(), mobile);
            assert.equal(await dialog.locator('input[type=range][min="0"]').inputValue(), '0');
            assert.equal(await dialog.locator('input[max="80"]').getAttribute('min'), '10');
            const save = main.getByRole('button', {name: messages['center.apply'], exact: true});
            assert.equal(await page.evaluate(() => document.elementFromPoint(20, innerHeight - 24).id), 'status');
            assert.equal(await page.locator('#tomato-settings-backdrop, .tcs-backdrop').count(), 0);
            assert.notEqual(await main.evaluate(el => getComputedStyle(el).boxShadow), 'none');
            const centered = await main.boundingBox();
            assert.ok(Math.abs(2 * centered.y + centered.height - 850) < 1);
            await page.locator('#launcher').click();
            assert.ok(await main.isVisible(), 'outside clicks reach the host without dismissing settings');
            await dialog.getByPlaceholder('08:00').fill('8:30');
            await dialog.getByPlaceholder('24:00').fill('17:30');
            if (!mobile) await scale.selectOption('60');
            const ticks = dialog.locator('.tcs-tick');
            assert.equal(await ticks.count(), 19);
            assert.equal(await dialog.locator('.tcs-major').count(), 11);
            const track = await dialog.locator('.tcs-bar').boundingBox();
            let lastRight = -1;
            for (const [i, box] of (await ticks.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))).entries()) {
                assert.ok(Math.abs(box.x + box.width / 2 - (track.x + track.width * i / 18)) < 1, 'ticks use the same minute scale as the track');
                if (box.width) {
                    assert.ok(box.x > lastRight, 'time labels never overlap');
                    lastRight = box.right;
                }
            }
            const rest = await dialog.locator('.tcs-bar > span').nth(1).boundingBox();
            assert.ok(Math.abs(rest.x + rest.width - (track.x + track.width / 2)) < 1, 'sample break ends on the 13:00 tick');
            if (!mobile) {
                await scale.selectOption('30');
                assert.equal(await dialog.locator('.tcs-major').count(), 19);
            }
            await dialog.getByPlaceholder('24:00').fill('24:00');
            await dialog.getByPlaceholder('08:00').fill('09:15');
            assert.match(await dialog.locator('.tcs-times').innerText(), /09:15/);
            await dialog.locator('[data-page=layout]').click();
            await dialog.locator('input[max="80"]').fill('34');
            await page.evaluate(() => testSettings.showSettingsDialog());
            assert.equal(await main.locator('[data-tab=main]').getAttribute('aria-pressed'), 'true');
            assert.equal(await main.locator('.tcs-status').innerText(), messages['center.pending']);
            await page.evaluate(() => testSettings.showTimelineSettingsDialog());
            assert.equal(await main.count(), 1);
            assert.equal(await dialog.getByPlaceholder('08:00').inputValue(), '09:15');
            await page.keyboard.press('Escape');
            await main.getByRole('button', {name: messages['center.keep']}).click();
            await dialog.getByPlaceholder('00:00').fill('07:00');
            await main.locator('[data-tab=appearance]').click();
            await save.click();
            assert.equal(await dialog.isVisible(), true);
            assert.deepEqual(await page.evaluate(() => [testSettings.alerts.length, testSettings.writes.length,
                testSettings.settings.timeline.startTime]), [1, 0, '08:00']);
            await dialog.getByPlaceholder('00:00').fill('01:00');
            await page.evaluate(() => { testSettings.writeOK = false; });
            await save.click();
            assert.ok(await dialog.isVisible());
            assert.equal(await page.locator('#tomato-simple-toast').innerText(), messages['timer.siyuanApiSaveFailed']);
            assert.deepEqual(await page.evaluate(() => [testSettings.settings.timeline.startTime,
                testSettings.settings.timeline.expandedHeightPx,
                JSON.parse(localStorage.getItem('tomato-user-settings')).timeline.startTime]), ['08:00', 27, '08:00']);
            await dialog.locator('[data-page=lumina]').click();
            await dialog.getByRole('button', {name: messages['timer.saveIntegrationSettings']}).click();
            assert.equal(await page.locator('#tomato-simple-toast').innerText(), messages['timer.siyuanApiSaveFailed']);
            assert.equal(await page.evaluate(() => testSettings.writes.at(-1).timeline.startTime), '08:00');
            await dialog.locator('[data-page=basic]').click();
            await page.evaluate(() => {
                testSettings.writeOK = true;
                testSettings.hold = new Promise(resolve => { testSettings.release = resolve; });
            });
            await save.click();
            await page.waitForFunction(() => testSettings.writes.length === 3);
            assert.equal(await save.isDisabled(), true);
            await dialog.locator('[data-page=style]').click();
            await dialog.getByRole('checkbox', {name: messages['timer.timelineBreathingEffect']}).uncheck();
            assert.equal(await page.evaluate(() => testSettings.settings.timeline.startTime), '08:00');
            await page.evaluate(() => testSettings.release());
            await page.waitForFunction(() => testSettings.writes.length === 4);
            assert.equal(await dialog.isVisible(), true);
            assert.equal(await main.locator('.tcs-dirty').count(), 0);
            const timeline = await page.evaluate(() => testSettings.writes.at(-1).timeline);
            assert.equal(timeline.startTime, '09:15');
            assert.equal(timeline.expandedHeightPx, 34);
            assert.equal(timeline.scaleMinutes, 30);
            assert.equal(timeline.glassIntensity, 0);
            assert.deepEqual(timeline.hiddenTimeRange, {enabled: true, start: '01:00', end: '06:00'});

            assert.equal(timeline.enableBreathing, false);
            await dialog.locator('[data-page=layout]').click();
            await dialog.locator('select:visible').selectOption('middle');
            assert.equal(await page.evaluate(() => testSettings.writes.at(-1).timeline.axisLabelPosition), 'middle');
            await dialog.locator('[data-page=basic]').click();
            await dialog.getByPlaceholder('08:00').fill('10:00');
            await main.locator('.tcs-close').click();
            await main.getByRole('button', {name: messages['center.discard']}).click();
            assert.equal(await main.count(), 0);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'launcher');
            assert.equal(await page.evaluate(() => testSettings.settings.timeline.startTime), '09:15');
            await page.evaluate(() => testSettings.showSettingsDialog());
            const desktop = main.locator('[data-section=desktop]');
            const style = desktop.getByRole('combobox', {name: messages['timer.desktopFloatingTimerStyle']});
            const width = desktop.getByLabel(messages['timer.desktopFloatingWindowDefaultWidthPx']);
            const padding = desktop.getByLabel(messages['timer.desktopFloatingWindowTopPaddingPx']);
            await main.locator('[data-page=desktop]').click();
            await width.fill('126');
            await padding.fill('12');
            await padding.blur();
            assert.deepEqual(await page.evaluate(() => testSettings.floatSize()), [126, 151, 52, 76]);
            await style.selectOption('circular');
            assert.equal(await width.isVisible(), false);
            assert.equal(await padding.isVisible(), false);
            assert.equal(await desktop.getByRole('slider').isVisible(), true);
            assert.deepEqual(await page.evaluate(() => testSettings.floatSize()), [72, 115, 72, 72]);
            await main.locator('.tcs-close').click();
            await page.evaluate(() => testSettings.showSettingsDialog());
            await main.locator('[data-page=desktop]').click();
            assert.equal(await style.inputValue(), 'circular');
            assert.equal(await desktop.getByRole('spinbutton').count(), 0);
            await style.selectOption('classic');
            assert.equal(await desktop.getByRole('spinbutton').count(), 2);
            assert.equal(await width.inputValue(), '126');
            assert.equal(await padding.inputValue(), '12');
            assert.deepEqual(await page.evaluate(() => testSettings.floatSize()), [126, 151, 52, 76]);
            await main.locator('[data-tab=taskblock]').click();
            const task = main.locator('[data-panel=taskblock]');
            const toggles = task.locator('input[type=checkbox]');
            const fields = task.locator('input[type=text]');
            assert.equal(await toggles.count(), 5);
            const names = await fields.evaluateAll(inputs => inputs.map(field => field.value));
            const impact = task.locator('#tomato-task-write-impact');
            await toggles.first().uncheck();
            assert.equal(await impact.innerText(), messages['center.taskWriteOff'] + '\n' + messages['center.taskWriteScope']);
            assert.equal(await page.evaluate(() => testSettings.writes.at(-1).taskBlockTomatoTime.enabled), false);
            await toggles.first().check();
            assert.equal(await impact.innerText(), messages['center.taskWriteOn'] + '\n' + messages['center.taskWriteScope']);
            assert.deepEqual(await fields.evaluateAll(inputs => inputs.map(field => field.value)), names);
            for (const [i, key] of ['hourAttrName', 'minuteAttrName', 'countAttrName', 'estimateAttrName'].entries()) {
                const field = fields.nth(i);
                await field.fill('custom-test-' + i);
                await field.blur();
                await toggles.nth(i + 1).uncheck();
                assert.equal(await field.isVisible(), false);
                await toggles.nth(i + 1).check();
                assert.equal(await field.inputValue(), 'custom-test-' + i);
                assert.equal(await page.evaluate(k => testSettings.writes.at(-1).taskBlockTomatoTime[k], key), 'custom-test-' + i);
            }
            if (!mobile) {
                await main.locator('[data-tab=timeline]').click();
                await dialog.getByRole('checkbox', {name: messages['timer.enabletimelinefeature']}).check();
                const live = page.locator('#tomato-timeline-bar');
                await live.waitFor({state: 'visible'});
                await page.mouse.move(550, 848);
                await page.waitForFunction(() => document.querySelector('#tomato-timeline-bar').offsetHeight === 34);
                assert.equal(await live.getAttribute('data-expanded'), '1');
                assert.deepEqual(await main.boundingBox(), centered, 'the real timeline must not move the settings window');
                assert.ok(await main.isVisible());
            }
            await page.close();
        }
        assert.deepEqual(errors, []);
        console.log('settings interaction browser tests passed');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
