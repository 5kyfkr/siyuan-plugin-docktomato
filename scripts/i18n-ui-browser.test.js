'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const runtime = read('i18n/runtime.js');
let source = read('tomato.js');
// Defer application startup; exercise production renderers with an isolated host.
source = source.replace('injectInitTimeout = setTimeout(inject, 1000);', 'injectInitTimeout = null;');
const end = source.lastIndexOf('})();');
assert.ok(end > 0);
source = source.slice(0, end) + `
    addNeonStyles();
    globalThis.__tomatoI18nTest = { showSettingsDialog, renderFocusTimeSettings, buildDesktopFloatWindowHtml,
        createReminderPanelContent, getDistractionToastText, settings: () => userSettings,
        focusSettings: () => focusTimeSettings, showReminderDialog, showReminderSettingsDialog, showHistoryDialog,
        async openHistoryFixture() {
            const rows = [];
            loadUserSettings = async () => userSettings;
            loadFocusTimeSettings = async () => focusTimeSettings;
            saveUserSettings = async () => true;
            loadHistoryRecords = async () => structuredClone(rows);
            mutateHistoryRecords = async mutate => {
                const next = structuredClone(rows);
                if (await mutate(next) === false) return false;
                rows.splice(0, rows.length, ...next);
                return true;
            };
            userSettings.historyEditor = { enabled: false, fillMinutes: 25 };
            userSettings.dailyFocusTargetMinutes = 180;
            userSettings.routineButtons = [{ id: 'work', name: 'Work', timerType: 'pomodoro', tomatoDuration: 25 }];
            globalThis.historyRows = rows;
            await showHistoryDialog('today');
        } };
` + source.slice(end);
source = '(function(){const MutationObserver = class { observe() {} disconnect() {} };\n' + source + '\n})();';
const html = '<html><head><style>:root{--b3-theme-primary:#3574bd;--b3-theme-background:#fff;--b3-theme-surface:#f3f4f6;--b3-theme-surface-light:#e7e9ed;--b3-theme-on-background:#222;--b3-theme-on-surface:#333;--b3-theme-on-surface-light:#666;--b3-border-color:#ddd;--b3-theme-error:#c33}body{font:14px Arial;margin:0}</style></head><body></body></html>';

(async () => {
    const browser = await chromium.launch({ headless: true });
    const errors = [], missing = [];
    fs.mkdirSync(path.join(root, 'output/playwright'), { recursive: true });
    try {
        for (const locale of ['en', 'zh-CN']) for (const width of [1100, 390, 320]) {
            const page = await browser.newPage({ viewport: { width, height: 850 } });
            page.on('pageerror', error => errors.push(locale + ': ' + error.message));
            page.on('console', message => { if (message.text().includes('Missing translation')) missing.push(message.text()); });
            await page.setContent(html);
            // The host owns switch geometry, paint and pseudo-elements, including custom theme colors.
            await page.addStyleTag({ content: `.b3-switch { appearance:none; width:26px; height:16px; background:#ccc; flex-shrink:0; border-radius:10px }
                .b3-switch::after { display:block; content:''; width:12px; height:12px; margin:2px; border-radius:50%; background:white }
                .b3-switch:checked { background:#00816b }
                .b3-switch:checked::after { margin-left:12px }` });
            await page.addStyleTag({ content: read('index.css') });
            await page.addScriptTag({ content: runtime });
            await page.evaluate(({ messages, locale }) => {
                globalThis.__dockTomatoI18n = __dockTomatoI18nRuntime.createI18n(messages, { preference: locale });
                globalThis.__dockTomatoMainSettings = { remindersEnabled: true, uiLanguage: locale };
                globalThis.__dockTomatoSetLanguage = async value => {
                    if (globalThis.__failLanguageSave) throw new Error(__dockTomatoI18n.t('settings.languageSaveFailed'));
                    __dockTomatoMainSettings.uiLanguage = value;
                    return value;
                };
                globalThis.siyuan = { config: { appearance: { lang: locale }, system: { container: 'windows' } } };
                globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, data: [] }) });
            }, { messages: JSON.parse(read('i18n/' + locale + '.json')), locale });
            await page.addScriptTag({ content: source });
            await page.evaluate(() => __tomatoI18nTest.showSettingsDialog());
            const general = page.locator('#tomato-settings-dialog [data-panel=main]');
            assert.equal(await general.locator('[data-page]').count(), 5);
            assert.ok(await general.locator('[data-section=timing]').isVisible());
            await general.locator('[data-page=system]').click();
            assert.equal(await page.locator('#tomato-ui-language').inputValue(), locale);
            const reload = page.getByRole('button', { name: locale === 'en' ? 'Reload interface' : '重新加载界面', exact: true });
            assert.equal(await reload.isDisabled(), true);
            await page.locator('#tomato-ui-language').selectOption('system');
            await page.waitForFunction(() => __dockTomatoMainSettings.uiLanguage === 'system');
            assert.equal(await reload.isDisabled(), false);
            await page.evaluate(() => { globalThis.__failLanguageSave = true; });
            await page.locator('#tomato-ui-language').selectOption(locale);
            await page.waitForFunction(() => !document.getElementById('tomato-ui-language').disabled);
            assert.equal(await page.locator('#tomato-ui-language').inputValue(), 'system', 'failed writes restore the saved selection');
            assert.equal(await page.evaluate(() => __dockTomatoMainSettings.uiLanguage), 'system');
            await page.evaluate(() => { globalThis.__failLanguageSave = false; });

            for (const tab of ['main', 'timeline', 'audio', 'appearance', 'taskblock', 'sync']) {
                await page.locator('#tomato-settings-dialog [data-tab="' + tab + '"]').click();
                const toggles = page.locator('[data-panel="' + tab + '"] input[type=checkbox]');
                assert.ok(await toggles.count() > 0);
                assert.ok(await toggles.evaluateAll(inputs => inputs.every(input => {
                    const style = getComputedStyle(input);
                    return input.classList.contains('b3-switch') && style.width === '26px' && style.height === '16px'
                        && style.backgroundColor === (input.checked ? 'rgb(0, 129, 107)' : 'rgb(204, 204, 204)')
                        && getComputedStyle(input, '::before').content === 'none';
                })), tab + ' preserves the host switch theme');
                if (tab === 'main') {
                    for (const [key, count] of [['system', 2], ['mobile', 3], ['desktop', 2], ['focus', 3], ['timing', 2]]) {
                        await general.locator('[data-page="' + key + '"]').click();
                        const active = general.locator('[data-section]:visible');
                        assert.equal(await active.getAttribute('data-section'), key);
                        assert.equal(await active.locator('input[type=checkbox]').count(), count);
                        assert.ok(await general.evaluate(el => el.scrollWidth <= el.clientWidth), key + ' fits the page');
                        if (locale === 'en') assert.doesNotMatch((await active.innerText()).replaceAll('简体中文', ''), /\p{Script=Han}/u);
                    }
                }
                if (tab === 'timeline') {
                    for (const name of ['style', 'layout', 'lumina', 'basic']) {
                        await page.locator('#tomato-timeline-settings-dialog [data-page="' + name + '"]').click();
                        const section = page.locator('#tomato-timeline-settings-dialog');
                        assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth), name + ' fits the page');
                        if (name === 'layout') {
                            assert.ok(await section.locator('.tcs-pair').evaluateAll(pairs => pairs.length === 2 && pairs.every(pair => {
                                const [collapsed, expanded] = pair.querySelectorAll('input');
                                return collapsed.offsetTop === expanded.offsetTop && collapsed.offsetLeft < expanded.offsetLeft;
                            })), 'collapsed and expanded values stay side by side');
                        }
                        if (locale === 'en') assert.doesNotMatch(await section.innerText(), /\p{Script=Han}/u);
                    }
                }
                const text = await page.locator('#tomato-settings-dialog').innerText();
                if (locale === 'en') assert.doesNotMatch(text.replaceAll('简体中文', ''), /\p{Script=Han}/u, tab + ' must display English');
                const bounds = await page.locator('#tomato-settings-dialog').boundingBox();
                assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= width + 1, 'dialog stays within the viewport');
                assert.ok(Math.abs(2 * bounds.y + bounds.height - 850) < 1 && Math.abs(2 * bounds.x + bounds.width - width) < 1, 'settings centered');
                await page.screenshot({ path: path.join(root, `output/playwright/i18n-${locale}-${width}-${tab}.png`) });
            }
            if (width === 1100) {
                const floatHtml = await page.evaluate(() => __tomatoI18nTest.buildDesktopFloatWindowHtml());
                const floating = await browser.newPage({ viewport: { width: 300, height: 180 } });
                floating.on('pageerror', error => errors.push('floating: ' + error.message));
                await floating.setContent(floatHtml);
                await floating.evaluate(() => __setTomatoFloatState({ running: true, timeText: '24:59', durationSeconds: 1500, timerStyle: 'square' }));
                assert.equal(await floating.locator('html').getAttribute('lang'), locale);
                assert.equal(await floating.locator('#toggle-run').getAttribute('title'), locale === 'en' ? 'Pause' : '暂停');
                await floating.evaluate(() => __setTomatoFloatState({ paused: true, timeText: '24:59', taskText: '我的自定义任务', timerStyle: 'square' }));
                assert.equal(await floating.locator('#task').innerText(), '我的自定义任务');
                await floating.screenshot({ path: path.join(root, `output/playwright/i18n-${locale}-floating.png`) });
                await floating.close();

                await page.evaluate(() => {
                    document.body.innerHTML = '<div id="focus-settings"></div>';
                    __tomatoI18nTest.renderFocusTimeSettings(document.getElementById('focus-settings'));
                });
                const groupName = page.locator('#focus-settings input[type="text"]').first();
                assert.equal(await groupName.inputValue(), locale === 'en' ? 'Weekday focus periods' : '工作日专注时间');
                await groupName.focus();
                await groupName.blur();
                assert.equal(await page.evaluate(() => __tomatoI18nTest.focusSettings().groups[0].name), '工作日专注时间');
                await page.evaluate(() => {
                    document.body.innerHTML = '';
                    document.body.appendChild(__tomatoI18nTest.createReminderPanelContent());
                });
                await page.locator('.tomato-reminder-panel').waitFor();
                if (locale === 'en') assert.doesNotMatch(await page.locator('.tomato-reminder-panel').innerText(), /\p{Script=Han}/u);
                await page.screenshot({ path: path.join(root, `output/playwright/i18n-${locale}-reminders.png`) });
                await page.evaluate(() => {
                    __tomatoI18nTest.showReminderSettingsDialog();
                });
                if (locale === 'en') assert.doesNotMatch(await page.locator('#tomato-reminder-settings-dialog').innerText(), /\p{Script=Han}/u);
                await page.evaluate(() => {
                    document.getElementById('tomato-reminder-settings-backdrop')?.remove();
                    __tomatoI18nTest.showReminderDialog('20261030120000-testabc', 'Example task', {
                        enabled: true, interval: 'monthly', times: ['09:00'], startDate: '2026-10-30',
                        calendarMode: 'lunar', repeatMode: 'manual',
                    }, null, { draftMode: true });
                });
                if (locale === 'en') assert.doesNotMatch(await page.locator('#tomato-reminder-dialog').innerText(), /\p{Script=Han}/u);
                await page.screenshot({ path: path.join(root, `output/playwright/i18n-${locale}-reminder-editor.png`) });
            }
            await page.evaluate(() => {
                document.body.innerHTML = '';
                globalThis['siyuan-plugin-task-horizon'] = { reminderBridge: {
                    previewFollowDateChange: async ({ taskDraft, completionTime, nextDates }) => {
                        if (nextDates || taskDraft.repeatRule.weekdays.join(',') !== '1,3,5') throw new Error('Expected scope validation without next dates');
                        return { baseline: `preview:${completionTime}` };
                    },
                } };
                globalThis.postponeResult = __tomatoI18nTest.showReminderDialog('', 'Example task', {
                    enabled: true, interval: 'weekly', times: ['09:00'], repeatMode: 'followTaskRepeat',
                }, { taskStartDate: '2026-11-28', taskCompletionTime: '2026-11-30',
                    taskRepeatRule: { enabled: true, type: 'weekly', trigger: 'due', weekdays: [1, 3, 5] } }, { draft: true, taskOwned: true });
            });
            const translations = JSON.parse(read('i18n/' + locale + '.json'));
            const editor = page.locator('#tomato-reminder-dialog');
            const dueDate = editor.locator('input[type="date"]').first();
            const popup = page.getByRole('dialog', { name: translations['timer.followDateScope'] });
            await dueDate.dispatchEvent('change');
            assert.equal(await popup.count(), 0, 'an unchanged due date does not prompt');
            await dueDate.fill('2026-12-17');
            await popup.waitFor();
            const previewText = await popup.locator('.tomy-mobile-confirm-message').innerText();
            assert.equal(previewText, translations['timer.followDatePostponedDueDate'].replace('{date}', '2026-12-17'));
            assert.deepEqual(await popup.getByRole('button').allTextContents(), [
                translations['timer.followDateScopeCurrent'],
                translations['timer.followDateScopeFuture'],
                translations['common.cancel'],
            ]);
            const bounds = await popup.boundingBox();
            assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'postponement popup fits the viewport');
            await popup.screenshot({ path: path.join(root, `output/playwright/i18n-${locale}-${width}-postpone.png`), animations: 'disabled' });
            await popup.getByRole('button', { name: translations['common.cancel'] }).click();
            await popup.waitFor({ state: 'hidden' });
            assert.equal(await dueDate.inputValue(), '2026-11-30', 'cancel restores the previous due date');
            await dueDate.fill('2026-12-02');
            await popup.waitFor();
            assert.equal(await popup.locator('.tomy-mobile-confirm-message').innerText(), translations['timer.followDatePostponedDueDate'].replace('{date}', '2026-12-02'));
            const scope = width === 320 ? 'one' : 'future';
            const scopeLabel = scope === 'one' ? 'timer.followDateScopeCurrent' : 'timer.followDateScopeFuture';
            await popup.getByRole('button', { name: translations[scopeLabel], exact: true }).click();
            await popup.waitFor({ state: 'hidden' });
            assert.equal(await dueDate.inputValue(), '2026-12-02', 'the selected due date stays in the draft');
            await dueDate.fill('2026-12-03');
            await popup.getByRole('button', { name: translations['common.cancel'] }).click();
            await popup.waitFor({ state: 'hidden' });
            assert.equal(await dueDate.inputValue(), '2026-12-02', 'cancel keeps the last confirmed date and scope');
            await editor.getByRole('button', { name: translations['timer.saveChanges'], exact: true }).click();
            const result = await page.evaluate(() => globalThis.postponeResult);
            assert.equal(result.draft.completionTime, '2026-12-02');
            assert.equal(result.draft.repeatScope, scope);
            assert.equal(result.draft.repeatDateBaseline, scope === 'future' ? 'preview:2026-12-02' : '');
            assert.equal(result.draft.taskStartDate, '2026-11-28');
            assert.notEqual(result.draft.shiftStartDate, true, 'neither option requests a start-date shift');
            await page.evaluate(() => {
                document.body.innerHTML = '';
                __tomatoI18nTest.showReminderDialog('', 'Independent reminder', {
                    enabled: true, interval: 'daily', startDate: '2026-11-30', times: ['09:00'], repeatMode: 'manual',
                }, null, { draft: true });
            });
            const independentDate = page.locator('#tomato-reminder-dialog input[type="date"]').first();
            await independentDate.fill('2026-12-04');
            assert.equal(await popup.count(), 0, 'independent reminders do not show task postponement scope');
            const mobile = width < 500;
            await page.evaluate(async mobile => {
                document.body.replaceChildren();
                globalThis.siyuan.config.isMobile = mobile;
                await __tomatoI18nTest.openHistoryFixture();
            }, mobile);
            const history = page.locator('#tomy-tomato-history-dialog');
            const frame = await history.boundingBox();
            if (mobile) {
                assert.deepEqual(frame, { x: 0, y: 0, width, height: 850 });
            } else {
                assert.ok(frame.x > 0 && frame.y > 0, 'desktop history leaves the backdrop accessible');
                assert.ok(Math.abs(2 * frame.x + frame.width - width) < 1);
                assert.ok(Math.abs(2 * frame.y + frame.height - 850) < 1);
            }
            assert.equal(await history.locator('.tdh-nav button').count(), 3);
            const settingsButton = history.locator('.tdh-setting');
            assert.equal(await settingsButton.count(), 1);
            assert.equal(await settingsButton.getAttribute('aria-label'), translations['plugin.pomodorosettings']);
            await settingsButton.click();
            const center = page.locator('#tomato-settings-dialog');
            assert.equal(await history.isVisible(), false);
            assert.equal(await page.locator('#tomy-tomato-history-backdrop').isVisible(), false);
            assert.equal(await center.locator('[data-tab=main]').getAttribute('aria-pressed'), 'true');
            await center.locator('[data-tab=timeline]').click();
            assert.ok(await center.locator('.tcs-preview').isVisible());
            await center.locator('.tcs-close').click();
            assert.ok(await history.isVisible());
            await history.locator('.tdh-primary').click();
            assert.ok(await history.locator('.tdh-edit-switch input').isChecked());
            await history.locator('.tdh-outline').click();
            const precise = history.locator('dialog');
            await precise.locator('select').selectOption('0');
            await precise.locator('input[type=time]').first().fill('09:00');
            await precise.locator('input[type=time]').last().fill('09:25');
            await precise.locator('[type=submit]').click();
            await precise.waitFor({ state: 'detached' });
            assert.equal(await history.locator('.tdh-editor-seg').count(), 1);
            assert.deepEqual(await page.evaluate(() => historyRows.map(r => [r.mode, r.durationMin, r.routineButtonId])), [['countdown', 25, 'work']]);
            await history.locator('.tdh-outline').click();
            await precise.locator('input[type=time]').first().fill('09:10');
            await precise.locator('input[type=time]').last().fill('09:30');
            await precise.locator('[type=submit]').click();
            assert.equal(await precise.locator('[role=alert]').innerText(), translations['history.busy']);
            assert.equal(await page.evaluate(() => historyRows.length), 1);
            await page.keyboard.press('Escape');
            await precise.waitFor({ state: 'detached' });
            await history.locator('.tdh-primary').click();
            assert.equal(await history.locator('.tdh-record').count(), 1);
            await history.locator('.tdh-nav button').first().click();
            assert.equal(await history.locator('.tdh-chart button').count(), 30);
            await history.locator('.tdh-tools select').last().selectOption('7');
            assert.equal(await history.locator('.tdh-chart button').count(), 7);
            const tables = history.locator('.tdh-stats-table');
            const headers = tables.first().locator('th');
            assert.equal(await headers.count(), 9);
            assert.equal(await headers.nth(1).textContent(), translations['history.goalRate']);
            assert.equal(await headers.nth(2).textContent(), translations['history.focus']);
            assert.equal(await headers.nth(4).textContent(), translations['history.tomatoTime']);
            assert.equal(await tables.first().locator('tbody td:nth-child(2)').textContent(), '14%', '25 min toward a 3 h goal');
            const days = await page.evaluate(async () => {
                const date = historyRows[0].date;
                historyRows.push({ date, mode: 'stopwatch', start: date + 'T10:00:00', end: date + 'T10:55:00', durationMin: 55 });
                __tomatoI18nTest.settings().dailyFocusTargetMinutes = 60;
                await __tomatoI18nTest.showHistoryDialog('summary');
                const now = new Date();
                return [1, now.getDay() || 7, now.getDate()];
            });
            await history.locator('.tdh-section .tdh-segments button').last().click();
            assert.equal(await tables.count(), 3);
            assert.deepEqual(await tables.locator('tbody td:nth-child(2)').allTextContents(),
                days.map(count => Math.round(100 * 80 / (60 * count)) + '%'), 'combined focus, with no future days in this week or month');
            assert.equal(await tables.first().locator('progress').evaluate(el => el.value), 100);
            await history.locator('.tdh-nav button').nth(1).click();
            await history.locator('.tdh-section .tdh-segments button').last().click();
            assert.equal(await history.locator('.tdh-ring').count(), 3);
            assert.ok(await history.locator('.tdh-rail').evaluate(el => el.scrollWidth <= el.clientWidth));
            if (!mobile) {
                await page.mouse.click(8, 8);
                assert.equal(await history.count(), 0, 'backdrop click closes desktop history');
            }
            await page.close();
        }
        assert.deepEqual(missing, [], 'No missing messages');
        assert.deepEqual(errors, [], 'No runtime errors');
        console.log('English/Chinese settings, synchronized language selection, save rollback, custom names, reminder panel, desktop floating window and history pages passed at 1100/390/320px');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
