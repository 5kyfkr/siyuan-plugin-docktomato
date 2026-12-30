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

function makeHarness(initial, latest) {
    const notices = [];
    const calls = [];
    const context = vm.createContext({
        REMINDER_REPEAT_MODE_MANUAL: 'manual',
        REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat',
        __tt: key => key,
        showMiniToast: (message, duration) => notices.push({ message, duration }),
        __getReminderRepeatMode: reminder => reminder.repeatMode,
        __normalizeReminderTaskRepeatState: state => ({ occurrenceCount: 1, ...(state || {}) }),
        __getFollowTaskOccurrenceId: reminder => reminder.taskRepeatState?.occurrenceId || '',
        __sameFollowTaskRound: (left, right) => !!left && left === right,
        __isFollowTaskCheckinReminder: () => false,
        __getReminderFollowTaskAnchorKey: reminder => reminder.taskCompletionTime || '',
        __getReminderCompletionDateKey: reminder => reminder.taskCompletionDate || '',
        __getReminderExcludedSet: () => new Set(),
        __reminderOccurrenceKey: (date, time) => `${date} ${time}`,
        __isScheduledReminderSlot: (reminder, date, time) => {
            if (!(reminder.times || []).includes(time)) return false;
            return reminder.repeatMode === 'followTaskRepeat'
                ? reminder.taskCompletionTime === date
                : reminder.taskCompletionDate === date;
        },
        __reminderBinding: reminder => JSON.stringify([
            reminder.blockId, reminder.reminderGeneration || reminder.createdAt || '',
            reminder.repeatMode, reminder.reminderScheduleRevision || reminder.scheduleUpdatedAt || '',
            reminder.taskId || '', Array.from(new Set(reminder.times || [])).sort(),
        ]),
        __sameReminderStableIdentity: (leftInput, rightInput) => {
            const parse = value => {
                if (Array.isArray(value)) return value;
                try {
                    const parsed = JSON.parse(String(value || ''));
                    return Array.isArray(parsed) ? parsed : null;
                } catch (e) {
                    return null;
                }
            };
            const left = parse(leftInput);
            const right = parse(rightInput);
            return !!left && !!right
                && [0, 1, 2, 4].every(index => String(left[index] ?? '') === String(right[index] ?? ''));
        },
        __getReminderActionContext: reminder => ({
            reminderBinding: JSON.stringify([
                reminder.blockId, reminder.reminderGeneration || reminder.createdAt || '',
                reminder.repeatMode, reminder.reminderScheduleRevision || reminder.scheduleUpdatedAt || '',
                reminder.taskId || '', Array.from(new Set(reminder.times || [])).sort(),
            ]),
            scheduleSignature: reminder.signature,
            taskOccurrenceId: reminder.repeatMode === 'followTaskRepeat'
                ? (reminder.taskRepeatState?.occurrenceId || '') : '',
            occurrenceNumber: reminder.trigger === 'complete'
                ? (reminder.repeatState?.occurrenceCount || 1) : null,
        }),
        getBlockReminder: async () => latest,
        __markReminderOccurrenceCompleted: async (blockId, dateKey, timeKey, options) => {
            calls.push({ blockId, dateKey, timeKey, options: { ...options } });
            return context.decide({ blockId, dateKey, timeKey, options: { ...options } }, calls.length);
        },
    });
    context.decide = () => false;
    vm.runInContext(
        between('    const __getReminderCompletionRetryPlan =', '    async function __completeReminderOccurrenceFromUi(')
        + between('    async function __completeReminderOccurrenceFromUi(', '    const __deleteReminderOccurrence =')
        + '\nthis.completeUi = __completeReminderOccurrenceFromUi; this.getContext = __getReminderActionContext;',
        context);
    context.initialOptions = context.getContext(initial);
    return { context, calls, notices };
}

const manualBase = {
    blockId: 'task-1', taskId: 'task-1', repeatMode: 'manual', trigger: 'due',
    times: ['09:00'], taskCompletionDate: '2026-12-22', reminderGeneration: 'generation-1',
    reminderScheduleRevision: 'revision-1', signature: 'signature-1', repeatState: { occurrenceCount: 1 },
    enabled: true,
};

test('stale schedule revision retries once with the fresh reminder context', async () => {
    const initial = { ...manualBase };
    const latest = { ...manualBase, reminderScheduleRevision: 'revision-2', signature: 'signature-2' };
    const h = makeHarness(initial, latest);
    h.context.decide = (call) => call.options.scheduleSignature === latest.signature;
    const ok = await h.context.completeUi('task-1', '2026-12-22', '09:00', h.context.initialOptions);
    assert.equal(ok, true);
    assert.equal(h.calls.length, 2, 'one stale attempt followed by one fresh retry');
    assert.equal(h.calls[1].options.scheduleSignature, latest.signature);
    assert.equal(h.calls[1].options.reminderBinding, h.context.getContext(latest).reminderBinding);
    assert.equal(h.notices.at(-1).message, 'timer.markedComplete');
});

test('a task rescheduled within the same round retries at its current reminder date', async () => {
    const initial = {
        blockId: 'task-1', taskId: 'task-1', repeatMode: 'followTaskRepeat', trigger: 'due', enabled: true,
        times: ['09:00'], taskCompletionTime: '2026-12-22', reminderGeneration: 'generation-1',
        reminderScheduleRevision: 'revision-1', signature: 'signature-1',
        taskRepeatState: { occurrenceId: 'round-1' },
    };
    const latest = { ...initial, taskCompletionTime: '2026-12-24', signature: 'signature-2' };
    const h = makeHarness(initial, latest);
    h.context.decide = call => call.dateKey === latest.taskCompletionTime
        && call.options.taskOccurrenceId === 'round-1' && call.options.scheduleSignature === latest.signature;
    const ok = await h.context.completeUi('task-1', '2026-12-22', '09:00', h.context.initialOptions);
    assert.equal(ok, true);
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].dateKey, '2026-12-24', 'the retry must use the fresh task date for the same round');
    assert.equal(h.calls[1].options.taskOccurrenceId, 'round-1');
    assert.equal(h.calls[1].options.scheduleSignature, latest.signature);
});

test('a task that advanced to another round retries only the original receipt', async () => {
    const initial = {
        blockId: 'task-1', taskId: 'task-1', repeatMode: 'followTaskRepeat', trigger: 'due', enabled: true,
        times: ['09:00'], taskCompletionTime: '2026-12-22', reminderGeneration: 'generation-1',
        reminderScheduleRevision: 'revision-1', signature: 'signature-1',
        taskRepeatState: { occurrenceId: 'round-1' },
    };
    const latest = { ...initial, taskCompletionTime: '2026-12-24', signature: 'signature-2',
        taskRepeatState: { occurrenceId: 'round-2' } };
    const h = makeHarness(initial, latest);
    let wrongRoundCalls = 0;
    h.context.decide = (call, count) => {
        if (call.options.taskOccurrenceId === 'round-2') {
            wrongRoundCalls += 1;
            return true;
        }
        return count > 1;
    };
    const ok = await h.context.completeUi('task-1', '2026-12-22', '09:00', h.context.initialOptions);
    assert.equal(ok, true);
    assert.equal(wrongRoundCalls, 0, 'a stale click must never consume the next task round');
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].options.taskOccurrenceId, 'round-1');
    assert.equal(h.calls[1].dateKey, '2026-12-22');
});

test('a committed task with a pending reminder receipt is shown as success', async () => {
    const initial = {
        blockId: 'task-1', taskId: 'task-1', repeatMode: 'followTaskRepeat', trigger: 'due', enabled: true,
        times: ['09:00'], taskCompletionTime: '2026-12-22', reminderGeneration: 'generation-1',
        reminderScheduleRevision: 'revision-1', signature: 'signature-1',
        taskRepeatState: { occurrenceId: 'round-1' },
    };
    const h = makeHarness(initial, initial);
    h.context.decide = (call) => {
        call.options.onTaskCompletionCommitted?.();
        return false;
    };
    const ok = await h.context.completeUi('task-1', '2026-12-22', '09:00', h.context.initialOptions);
    assert.equal(ok, true, 'an authoritative task completion must not be reported as a failed click');
    assert.equal(h.calls.length, 1, 'a committed task needs receipt repair, not another completion attempt');
    assert.equal(h.notices.at(-1).message, 'timer.markedComplete');
});

test('a recreated or removed-slot reminder is not retried', async () => {
    for (const latest of [
        { ...manualBase, reminderGeneration: 'generation-2' },
        { ...manualBase, times: ['18:00'] },
    ]) {
        const h = makeHarness({ ...manualBase }, latest);
        h.context.decide = () => false;
        const ok = await h.context.completeUi('task-1', '2026-12-22', '09:00', h.context.initialOptions);
        assert.equal(ok, false);
        assert.equal(h.calls.length, 1, 'identity or slot loss must not complete another occurrence');
        assert.equal(h.notices.at(-1).message, 'timer.couldNotMarkComplete');
    }
});
