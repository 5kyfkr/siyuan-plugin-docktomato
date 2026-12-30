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

function makeHarness(initial, latest, response, saveResult = true, apiSequence = null) {
    const calls = [];
    const saves = [];
    let refreshed = 0;
    let badgeUpdates = 0;
    const bridge = {
        capabilities: { completionReceipt: true },
        completeFromReminder: async payload => {
            calls.push(payload);
            return response;
        },
    };
    const context = vm.createContext({
        REMINDER_REPEAT_MODE_MANUAL: 'manual',
        REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat',
        getTaskHorizonSharedApi: () => {
            if (Array.isArray(apiSequence) && apiSequence.length) return apiSequence.shift();
            return { reminderBridge: bridge };
        },
        __getReminderRepeatMode: reminder => reminder.repeatMode,
        __getFollowTaskOccurrenceId: reminder => reminder.taskRepeatState?.occurrenceId || '',
        __sameFollowTaskRound: (left, right) => !!left && left === right,
        __matchesReminderAction: reminder => reminder.enabled !== false,
        __isScheduledReminderSlot: (reminder, date, time) => (reminder.times || []).includes(time)
            && reminder.taskCompletionTime === date,
        __getReminderExcludedSet: () => new Set(),
        __reminderOccurrenceKey: (date, time) => `${date} ${time}`,
        __parseTime: value => ({ key: String(value || '').trim() }),
        __reminderBinding: reminder => JSON.stringify([
            reminder.blockId, reminder.reminderGeneration || reminder.createdAt || '',
            reminder.repeatMode, reminder.reminderScheduleRevision || reminder.scheduleUpdatedAt || '',
            reminder.taskId || '', Array.from(new Set(reminder.times || [])).sort(),
        ]),
        getBlockReminder: async () => latest,
        saveBlockReminder: async (_id, reminder, options) => {
            saves.push({ reminder, options });
            return saveResult;
        },
        __withReminderOccurrenceMutation: async (_id, run) => run(),
        refreshReminderDockPanel: () => { refreshed += 1; },
        updateReminderBadge: async () => { badgeUpdates += 1; },
        setTimeout,
    });
    if (Array.isArray(apiSequence)) context.__taskHorizonPluginInstance = {};
    vm.runInContext(
        between('    const __parseReminderBinding =', '    const __matchesReminderAction =')
        + between('    const __waitForTaskHorizonReminderBridge =', '    const __markReminderOccurrenceCompleted =')
        + '\nthis.completeFollow = __completeFollowReminderThroughTask;',
        context);
    context.initialBinding = JSON.stringify([
        initial.blockId, initial.reminderGeneration || initial.createdAt || '',
        initial.repeatMode, initial.reminderScheduleRevision || initial.scheduleUpdatedAt || '',
        initial.taskId || '', Array.from(new Set(initial.times || [])).sort(),
    ]);
    return { context, calls, saves, counts: () => ({ refreshed, badgeUpdates }) };
}

const initial = {
    blockId: 'task-1', taskId: 'task-1', repeatMode: 'followTaskRepeat', trigger: 'due', enabled: true,
    times: ['22:00'], taskCompletionTime: '2026-12-30', reminderGeneration: 'generation-1',
    reminderScheduleRevision: 'revision-1', signature: 'signature-1',
    taskRepeatState: { occurrenceId: 'round-1' },
    completedOccurrences: [], excludedOccurrences: [],
};

test('a completed task receipt is repaired after its reminder revision advances', async () => {
    const latest = {
        ...initial, taskCompletionTime: '2027-01-02', reminderScheduleRevision: 'revision-2',
        signature: 'signature-2', taskRepeatState: { occurrenceId: 'round-2' },
    };
    const response = {
        ok: true,
        completion: {
            outcome: 'alreadyApplied', occurrenceId: 'round-1', completionId: 'completion-1',
            completedAt: '2026-12-31T01:42:34.603+08:00', taskId: 'task-1',
            previousDates: { completionTime: '2026-12-30' },
        },
    };
    const h = makeHarness(initial, latest, response);
    const ok = await h.context.completeFollow('task-1', latest, '2026-12-30', '22:00', {
        reminderBinding: h.context.initialBinding,
        taskOccurrenceId: 'round-1',
    });
    assert.equal(ok, true);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].repairOnly, true);
    assert.equal(h.calls[0].taskOccurrenceId, 'round-1', 'receipt repair must never consume round-2');
    assert.equal(h.saves.length, 1);
});

test('a committed task still reports success when the local receipt cannot be saved', async () => {
    const response = {
        ok: true,
        completion: {
            outcome: 'created', occurrenceId: 'round-1', completionId: 'completion-1',
            completedAt: '2026-12-31T01:42:34.603+08:00', taskId: 'task-1',
            previousDates: { completionTime: '2026-12-30' },
        },
    };
    const h = makeHarness(initial, initial, response, false);
    let committed = 0;
    const ok = await h.context.completeFollow('task-1', initial, '2026-12-30', '22:00', {
        reminderBinding: h.context.initialBinding,
        taskOccurrenceId: 'round-1',
        onTaskCompletionCommitted: () => { committed += 1; },
    });
    assert.equal(ok, false, 'the low-level call remains retryable until the receipt is durable');
    assert.equal(committed, 1, 'the UI is told that the task itself was committed');
    assert.equal(h.saves.length, 1);
    assert.deepEqual(h.counts(), { refreshed: 1, badgeUpdates: 1 });
});

test('receipt repair still rejects a recreated reminder', async () => {
    const latest = {
        ...initial, reminderGeneration: 'generation-2', reminderScheduleRevision: 'revision-2',
        taskRepeatState: { occurrenceId: 'round-2' },
    };
    const h = makeHarness(initial, latest, { ok: true });
    const ok = await h.context.completeFollow('task-1', latest, '2026-12-30', '22:00', {
        reminderBinding: h.context.initialBinding,
        taskOccurrenceId: 'round-1',
    });
    assert.equal(ok, false);
    assert.equal(h.calls.length, 0, 'a different reminder instance must not receive the old receipt');
});

test('completion waits for the Task Horizon reminder bridge while its runtime loads', async () => {
    const response = {
        ok: true,
        completion: {
            outcome: 'created', occurrenceId: 'round-1', completionId: 'completion-1',
            completedAt: '2026-12-31T01:42:34.603+08:00', taskId: 'task-1',
            previousDates: { completionTime: '2026-12-30' },
        },
    };
    const h = makeHarness(initial, initial, response, true, [{}, {}]);
    const startedAt = Date.now();
    const ok = await h.context.completeFollow('task-1', initial, '2026-12-30', '22:00', {
        reminderBinding: h.context.initialBinding,
        taskOccurrenceId: 'round-1',
    });
    assert.equal(ok, true);
    assert.ok(Date.now() - startedAt >= 80, 'the click should wait for the newly loaded bridge');
    assert.equal(h.calls.length, 1);
});
