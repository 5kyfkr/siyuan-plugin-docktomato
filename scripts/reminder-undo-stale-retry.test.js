'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '../tomato.js'), 'utf8');

function between(from, to) {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start + from.length);
    assert.ok(start >= 0 && end > start, from);
    return source.slice(start, end);
}

function binding(reminder) {
    return JSON.stringify([
        reminder.blockId, reminder.reminderGeneration || reminder.createdAt || '',
        reminder.repeatMode, reminder.reminderScheduleRevision || reminder.scheduleUpdatedAt || '',
        reminder.taskId || '', Array.from(new Set(reminder.times || [])).sort(),
    ]);
}

function makeUiHarness(latest, decide) {
    const calls = [];
    const notices = [];
    let refreshes = 0;
    const context = vm.createContext({
        __tt: key => key,
        showMiniToast: message => notices.push(message),
        getBlockReminder: async () => latest,
        __reminderBinding: binding,
        __getReminderActionContext: reminder => ({
            reminderBinding: binding(reminder),
            scheduleSignature: reminder.signature,
            taskOccurrenceId: reminder.taskRepeatState?.occurrenceId || '',
        }),
        __unmarkReminderOccurrenceCompleted: async (_id, date, time, options) => {
            calls.push({ date, time, options: { ...options } });
            return decide(options, calls.length);
        },
        __invalidateReminderDockCache: () => {},
        refreshReminderDockPanel: () => { refreshes += 1; },
    });
    vm.runInContext(
        between('    const __parseReminderBinding =', '    const __getReminderActionContext =')
        + between('    async function __unmarkReminderOccurrenceFromUi(', '    const isRemindersGloballyEnabled =')
        + '\nthis.undoUi = __unmarkReminderOccurrenceFromUi;',
        context);
    return { context, calls, notices, refreshes: () => refreshes };
}

const oldReminder = {
    blockId: 'task-1', taskId: 'task-1', repeatMode: 'followTaskRepeat', enabled: true,
    times: ['22:00'], reminderGeneration: 'generation-1', reminderScheduleRevision: 'revision-1',
    signature: 'old-signature', taskRepeatState: { occurrenceId: 'round-2' },
};
const freshReminder = {
    ...oldReminder, reminderScheduleRevision: 'revision-2', signature: 'fresh-signature',
};
const oldOptions = {
    reminderBinding: binding(oldReminder), scheduleSignature: oldReminder.signature,
    occurrenceNumber: null, taskOccurrenceId: 'round-1', completionId: 'completion-1',
    doneAt: '2026-12-31T01:42:34.603+08:00',
};

test('stale reminder context retries undo once without losing the completed occurrence identity', async () => {
    const h = makeUiHarness(freshReminder, (options, count) => count === 2
        && options.scheduleSignature === freshReminder.signature);
    const ok = await h.context.undoUi('task-1', '2026-12-30', '22:00', oldOptions);
    assert.equal(ok, true);
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].options.reminderBinding, binding(freshReminder));
    assert.equal(h.calls[1].options.scheduleSignature, freshReminder.signature);
    assert.equal(h.calls[1].options.taskOccurrenceId, 'round-1', 'undo must target the selected historical round');
    assert.equal(h.calls[1].options.completionId, 'completion-1');
    assert.equal(h.calls[1].options.doneAt, oldOptions.doneAt);
    assert.equal(h.notices.at(-1), 'timer.undone');
});

test('a restored task is shown as successful while its reminder receipt is cleaned in the background', async () => {
    const h = makeUiHarness(freshReminder, options => {
        options.onTaskCompletionRestored?.();
        return false;
    });
    const ok = await h.context.undoUi('task-1', '2026-12-30', '22:00', oldOptions);
    assert.equal(ok, true);
    assert.equal(h.calls.length, 1, 'a committed restore must not run the undo transaction a second time');
    assert.equal(h.notices.at(-1), 'timer.undone');
    assert.equal(h.refreshes(), 1);
});

test('undo does not retry against a recreated reminder', async () => {
    const recreated = { ...freshReminder, reminderGeneration: 'generation-2' };
    const h = makeUiHarness(recreated, () => false);
    const ok = await h.context.undoUi('task-1', '2026-12-30', '22:00', oldOptions);
    assert.equal(ok, false);
    assert.equal(h.calls.length, 1);
    assert.equal(h.notices.at(-1), 'timer.undofailed');
});

test('undo waits for Task Horizon restore capability while its runtime loads', async () => {
    let restores = 0;
    const bridge = {
        capabilities: { restoreCompletion: true },
        restoreCompletion: async payload => {
            restores += 1;
            assert.equal(payload.owner.completionId, 'completion-1');
            return { ok: true };
        },
    };
    const apiSequence = [{}, {}, { reminderBridge: bridge }];
    const context = vm.createContext({
        REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat',
        getTaskHorizonSharedApi: () => apiSequence.shift() || { reminderBridge: bridge },
        __normalizeReminderTaskCompletionOwner: value => value,
        __getReminderRepeatMode: reminder => reminder.repeatMode,
        setTimeout,
    });
    context.__taskHorizonPluginInstance = {};
    vm.runInContext(
        between('    const __waitForTaskHorizonReminderBridge =', '    const __completeFollowReminderThroughTask =')
        + between('    const __restoreFollowTaskReminderCompletion =', '    const __canUndoReminderCompletionEntry =')
        + '\nthis.restore = __restoreFollowTaskReminderCompletion;',
        context);
    const startedAt = Date.now();
    const ok = await context.restore('task-1', { repeatMode: 'followTaskRepeat', taskId: 'task-1' }, {
        taskId: 'task-1', completionId: 'completion-1',
    });
    assert.equal(ok, true);
    assert.ok(Date.now() - startedAt >= 80, 'undo should wait for the newly loaded bridge');
    assert.equal(restores, 1);
});
