'use strict';
// Browser behaviour of the reminder editor: draft isolation, dismissal, follow-task dates and dependent controls.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
let source = read('tomato.js').replace('injectInitTimeout = setTimeout(inject, 1000);', 'injectInitTimeout = null;');
const end = source.lastIndexOf('})();');
source = source.slice(0, end) + `
    globalThis.__t = {
        showReminderDialog, __sanitizeReminderData, getNextReminderDateTime,
        __collectReminderScheduleTargets, __collectReminderOccurrencesInRange, __getReminderDockHistory,
        async renderHistory(reminders) {
            reminderSettingsLoaded = true;
            reminderSettings.dockView = 'completed';
            Object.assign(__reminderDockDataCache, { allReminders: reminders, fetchedAtMs: Date.now() });
            await __renderReminderDockListNow('time');
        },
    };
` + source.slice(end);
source = '(function(){const MutationObserver = class { observe() {} disconnect() {} };\n' + source + '\n})();';
const t = JSON.parse(read('i18n/zh-CN.json'));
(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 700, height: 850 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.setContent('<html><head><style>:root{--b3-theme-primary:#3574bd;--b3-theme-background:#fff;--b3-theme-surface:#f3f4f6;--b3-theme-on-background:#222}</style></head><body></body></html>');
        await page.clock.install({ time: new Date('2026-11-29T10:00:00') });
        await page.addScriptTag({ content: read('i18n/runtime.js') });
        await page.evaluate(({ messages }) => {
            globalThis.__dockTomatoI18n = __dockTomatoI18nRuntime.createI18n(messages, { preference: 'zh-CN' });
            globalThis.__dockTomatoMainSettings = { remindersEnabled: true, uiLanguage: 'zh-CN' };
            globalThis.siyuan = { config: { appearance: { lang: 'zh_CN' }, system: { container: 'windows' } } };
            globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, data: [] }) });
        }, { messages: t });
        await page.addScriptTag({ content: source });
        const dialog = page.locator('#tomato-reminder-dialog');
        // An ordinary follow task can schedule only its current occurrence, even after a deletion.
        const followSchedule = await page.evaluate(() => {
            const day = '2026-12-15';
            const at = time => new Date(day + 'T' + time + ':00');
            const reminder = __t.__sanitizeReminderData({ enabled: true, repeatMode: 'followTaskRepeat', interval: 'once',
                taskId: 'task', blockId: 'task', startDate: day, taskCompletionTime: day, times: ['09:00','18:00'],
                taskRepeatState: {occurrenceId: 'first', occurrenceCount: 1},
                taskRepeatRule: {type: 'daily', every: 1, enabled: true, trigger: 'due', anchorDate: day, maxOccurrences: 2},
                excludedOccurrences: [{date: day, time: '09:00', taskOccurrenceId: 'first'}] });
            const nextRound = {...reminder, taskRepeatState: {occurrenceId: 'second', occurrenceCount: 2}};
            const project = globalThis.__tomatoReminder.projectReminderTimes;
            const ended = project({ ...reminder, taskEnded: true }, at('19:00'));
            return [project(reminder, at('08:00')).nextAt?.getHours(), ended.nextAt, ended.lastAt,
                __t.__collectReminderScheduleTargets(reminder, at('08:00')).map(row => row.occurrenceKey),
                __t.__collectReminderOccurrencesInRange(reminder, new Date('2026-12-17T08:59:00'), new Date('2026-12-17T09:01:00')).length,
                __t.getNextReminderDateTime(reminder, at('18:01')),
                __t.getNextReminderDateTime(nextRound, at('08:00')).getHours()];
        });
        assert.deepEqual(followSchedule, [18, null, null, ['2026-12-15 18:00'], 0, null, 9]);

        // A task history row without a slot cannot target the next live reminder.
        await page.evaluate(async () => {
            document.body.appendChild(Object.assign(document.createElement('div'), { id: 'tomato-reminder-dock-content' }));
            globalThis['siyuan-plugin-task-horizon'] = { reminderBridge: {
                capabilities: { getFollowCompletionHistory: true, restoreCompletion: true },
                getFollowCompletionHistory: async () => ({ task: [{ completionId: 'past', date: '2026-11-26',
                    completedAt: '2026-11-26T10:00:00Z', canRestore: true }] }),
            } };
            await __t.renderHistory([{ blockId: 'task', enabled: true, repeatMode: 'followTaskRepeat', interval: 'once',
                startDate: '2026-11-30', taskCompletionTime: '2026-11-30', times: ['09:00'],
                taskRepeatRule: { enabled: true, trigger: 'due', type: 'daily' } },
                { blockId: 'other', enabled: true, repeatMode: 'manual', interval: 'daily', startDate: '2026-11-20',
                    times: ['11:00'], completedOccurrences: [{ date: '2026-11-25', time: '11:00', doneAt: '2026-11-25T11:00:00Z' }],
                    archivedCompletions: [{ date: '2026-11-24', time: '11:00', doneAt: '2026-11-24T11:00:00Z' }] }]);
        });
        const rows = page.locator('.tomato-reminder-row.is-completed');
        assert.equal(await rows.count(), 3);
        await rows.first().locator('.tomato-reminder-task-meta').click({ timeout: 3000 });
        assert.equal(await dialog.count(), 0, 'a missing historical time must not open the live editor');
        assert.equal(await rows.first().locator('button').isVisible(), true, 'task-authorized undo is still available');
        await rows.last().locator('.tomato-reminder-task-meta').click({ timeout: 3000 });
        assert.equal(await dialog.count(), 0, 'archived slots do not target a new rule');
        await rows.nth(1).locator('.tomato-reminder-task-meta').click({ timeout: 3000 });
        assert.equal(await dialog.count(), 1, 'a known active slot still opens the editor');
        await dialog.getByRole('button', { name: t['common.close'] }).click();
        await page.evaluate(() => {
            delete globalThis['siyuan-plugin-task-horizon'];
            document.getElementById('tomato-reminder-dock-content').remove();
        });

        // 1. Cancelled edits leave the caller's reminder untouched.
        await page.evaluate(() => {
            globalThis.cached = { enabled: true, interval: 'daily', startDate: '2026-11-30', times: ['09:00'], repeatMode: 'manual' };
            __t.showReminderDialog('20261030120000-testabc', 'Cached', globalThis.cached, null, {});
        });
        assert.equal(await dialog.locator('.tomato-rd-time button').count(), 0, 'a single time has no remove button');
        await dialog.getByRole('button', { name: t['timer.addwarningstime'] }).click();
        assert.deepEqual(await dialog.locator('input[type="time"]').evaluateAll(list => list.map(i => i.value)), ['09:00', '10:00'], 'added time is the next free hour');
        assert.equal(await dialog.locator('.tomato-rd-time button').count(), 2);
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 5);
        assert.equal(await dialog.count(), 1, 'an edited dialog is not dismissed by Escape or the backdrop');
        await dialog.getByRole('button', { name: t['common.close'] }).click();
        assert.equal(await dialog.count(), 0);
        assert.deepEqual(await page.evaluate(() => globalThis.cached.times), ['09:00'], 'cancel must not mutate the cached reminder');

        // 2. Untouched dialogs dismiss with Escape and the backdrop; follow is disabled without the bridge.
        for (const dismiss of [() => page.keyboard.press('Escape'), () => page.mouse.click(5, 5)]) {
            await page.evaluate(() => __t.showReminderDialog('20261030120000-testabc', 'Cached', globalThis.cached, null, {}));
            await dialog.waitFor();
            assert.equal(await dialog.getByRole('button', { name: t['timer.followTask'], exact: true }).isDisabled(), true, 'follow needs the task bridge');
            await dismiss();
            assert.equal(await dialog.count(), 0, 'untouched dialog dismisses');
        }

        // 3. Overdue repeating task: default date is today, the hint names the old due date, and save asks for scope.
        await page.evaluate(() => {
            globalThis['siyuan-plugin-task-horizon'] = { reminderBridge: { version: 4, applyFollowDraft: async () => ({ ok: true }) } };
            globalThis.result = __t.showReminderDialog('', 'Overdue', null,
                { taskCompletionTime: '2026-11-20', taskRepeatRule: { enabled: true, type: 'daily', trigger: 'due', anchorDate: '2026-11-01' } }, { draft: true, taskOwned: true });
        });
        assert.equal(await dialog.locator('input[type="date"]').first().inputValue(), '2026-11-29');
        assert.match(await dialog.innerText(), /2026-11-20/, 'hint shows the current task due date');
        assert.match(await dialog.locator('.tomato-rd-hint').first().innerText(), /^每天 · /, 'follow hint starts with the task rule summary');
        const popup = page.getByRole('dialog', { name: t['timer.followDateScope'] });
        await dialog.getByRole('button', { name: t['timer.addReminder'], exact: true }).click();
        await popup.waitFor();
        await popup.getByRole('button', { name: t['common.cancel'] }).click();
        await popup.waitFor({ state: 'hidden' });
        assert.equal(await dialog.count(), 1, 'cancelling the scope keeps the dialog open');
        await dialog.getByRole('button', { name: t['timer.addReminder'], exact: true }).click();
        await popup.getByRole('button', { name: t['timer.followDateScopeCurrent'], exact: true }).click();
        const result = await page.evaluate(() => globalThis.result);
        assert.equal(result.action, 'save');
        assert.equal(result.draft.completionTime, '2026-11-29');
        assert.equal(result.draft.repeatScope, 'one');

        // 4. Switching a new reminder to follow uses the same default date as opening in follow mode.
        await page.evaluate(() => { __t.showReminderDialog('', 'Switch', null, { taskCompletionTime: '2026-11-20' }, { draft: true }); });
        await dialog.getByRole('button', { name: t['timer.followTask'], exact: true }).click();
        assert.equal(await dialog.locator('input[type="date"]').first().inputValue(), '2026-11-29');
        assert.equal(await dialog.locator('input[type="text"]').first().getAttribute('readonly'), '', 'task name is read-only in follow mode');
        await dialog.getByRole('button', { name: t['timer.standaloneReminderrepeat'], exact: true }).click();

        // 5. Manual interval switching shows and hides the dependent controls.
        await dialog.getByRole('button', { name: t['timer.weekly'], exact: true }).click();
        assert.equal(await dialog.getByRole('group', { name: t['timer.weekdays2'] }).isVisible(), true);
        await dialog.getByRole('button', { name: t['timer.donerepeat'], exact: true }).click();
        assert.equal(await dialog.getByRole('group', { name: t['timer.weekdays2'] }).isVisible(), false, 'completion repeats hide weekdays');
        await dialog.getByRole('button', { name: t['timer.onceOnly'], exact: true }).click();
        assert.equal(await dialog.getByRole('group', { name: t['timer.recurrence'] }).isVisible(), false);
        assert.equal(await dialog.locator('select').isVisible(), false, 'one-time reminders have no end mode');

        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
    console.log('reminder dialog draft isolation, dismissal, follow-date scope and control visibility passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
