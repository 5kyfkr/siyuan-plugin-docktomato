'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');
const source = fs.readFileSync(path.join(__dirname, '../tomato.js'), 'utf8');
const between = (a, b) => {
    const start = source.indexOf(a), end = source.indexOf(b, start + a.length);
    assert.ok(start >= 0 && end > start, a);
    return source.slice(start, end);
};
const clone = value => JSON.parse(JSON.stringify(value));
let afterCommit = () => {};
let current = 'round-1', advances = 0, taskFails = false, saveFails = false, restores = 0;
let stored = { blockId: 'task', taskId: 'task', repeatMode: 'followTaskRepeat', interval: 'once', trigger: 'due',
    startDate: '2026-09-12', taskCompletionTime: '2026-09-12', taskRepeatRule: { enabled: true, trigger: 'complete', type: 'daily' },
    times: ['09:00', '18:00'], completedOccurrences: [], taskCompletionOwner: null };
const receipts = new Map();
const bridge = {
    capabilities: { completionReceipt: true, restoreCompletion: true },
    async completeFromReminder(payload) {
        if (taskFails) return { ok: false };
        if (receipts.has(payload.taskOccurrenceId)) return { ok: true, completion: { ...receipts.get(payload.taskOccurrenceId), outcome: 'alreadyApplied' } };
        if (payload.taskOccurrenceId !== current) return { ok: false };
        advances++;
        const completion = { taskId: 'task', operationId: payload.operationId, completionId: 'completion-' + advances,
            occurrenceId: current, completedAt: '2026-09-11T01:00:00.123Z', previousDates: { completionTime: '2026-09-12' }, nextDates: { completionTime: '2026-09-12' }, outcome: 'committed' };
        receipts.set(current, completion);
        current = 'round-' + (advances + 1);
        afterCommit();
        return { ok: true, completion };
    },
    async restoreCompletion(payload) {
        restores++;
        current = 'restored-round';
        // A real task receipt calls Tomato back. This must not deadlock with
        // the reminder's own mutation lane.
        await context.restore('task', { restoredCompletionId: payload.owner.completionId });
        return { ok: true };
    },
};
const context = vm.createContext({ Date, String, Number, Array, Set, Map, Promise, Object, JSON,
    REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat', REMINDER_REPEAT_MODE_MANUAL: 'manual',
    getTaskHorizonSharedApi: () => ({ reminderBridge: bridge }),
    __normalizeReminderTaskRepeatState: value => ({ occurrenceCount: 1, lastAdvancedAt: '', lastCompletedAt: '', ...(value || {}) }),
    __normalizeReminderTaskCompletionOwner: value => value,
    __getReminderRepeatMode: value => value.repeatMode,
    __getReminderScheduleSignature: value => value.signature || 'current-schedule',
    __isFollowTaskCheckinReminder: () => false,
    __getReminderFollowTaskAnchorKey: r => r.taskCompletionTime,
    __getReminderExcludedSet: () => new Set(),
    __getReminderCompletedOccurrences: value => value.completedOccurrences || [],
    __reminderOccurrenceKey: (date, time) => date + ' ' + time,
    __parseTime: value => ({ key: value }),
    getBlockReminder: async () => ({ ...clone(stored), taskRepeatState: { occurrenceId: current } }),
    saveBlockReminder: async (_id, value) => { if (saveFails) return false; stored = clone(value); return true; },
    __syncReminderDeviceSchedule: async () => {},
    Logger: { warn() {} },
});
vm.runInContext([
    between('const __getFollowTaskOccurrenceId =', 'const __getReminderExcludedSet ='),
    between('const __reminderOccurrenceMutations =', 'const __recordFollowTaskReminderCompletionOwner ='),
    between('const __restoreFollowTaskReminderCompletion =', 'const __canUndoReminderCompletionEntry ='),
    between('const __canUndoReminderCompletionEntry =', 'const isRemindersGloballyEnabled ='),
    between('const __restoreReminderTaskCompletion =', 'const __getReminderCompletionDateKey ='),
    between('    async function __getReminderDockHistory(', '    async function __renderReminderDockListNow('),
    'this.history = __getReminderDockHistory; this.action = __getReminderActionContext;',
    'this.mark = __markReminderOccurrenceCompleted; this.undo = __unmarkReminderOccurrenceCompleted; this.restore = __restoreReminderTaskCompletion; this.completed = __getReminderCompletedSet;',
].join('\n'), context);
async function run() {
    const legacy = parts => 'legacy-' + encodeURIComponent(JSON.stringify(parts));
    const oldReminder = { ...stored, taskId: 'task', taskRepeatState: { occurrenceCount: 2 },
        completedOccurrences: [{ date: '2026-09-12', time: '09:00', taskOccurrenceId: legacy(['task', 2, '', '', '2026-09-10']) }] };
    assert.equal(context.completed(oldReminder).size, 1, 'old five-part reminder survives an anchor change');
    oldReminder.completedOccurrences[0].taskOccurrenceId = legacy(['task', 2, '', '']);
    assert.equal(context.completed(oldReminder).size, 1, 'four-part task id matches the same reminder');
    oldReminder.taskRepeatState.occurrenceCount++;
    assert.equal(context.completed(oldReminder).size, 0, 'distinct rounds stay distinct');
    const old = context.action({ ...stored, taskRepeatState: { occurrenceId: current } });
    assert.equal(await context.mark('task', '2026-09-12', '09:00', { ...old, scheduleSignature: 'stale-schedule' }), false);
    assert.equal(advances, 0, 'an old view of edited reminder times must not complete the current task round');
    taskFails = true;
    assert.equal(await context.mark('task', '2026-09-12', '09:00', old), false);
    assert.equal(stored.completedOccurrences.length, 0, 'task failure cannot be reported as a completed reminder');
    taskFails = false; saveFails = true;
    assert.equal(await context.mark('task', '2026-09-12', '09:00', old), false);
    assert.equal(advances, 1);
    saveFails = false;
    assert.equal(await context.mark('task', '2026-09-12', '09:00', old), true);
    assert.equal(advances, 1, 'retry must repair the reminder without consuming the next task round');
    assert.equal(stored.completedOccurrences.length, 2, 'the task receipt settles the old round times together');
    bridge.capabilities.getFollowCompletionHistory = true;
    bridge.getFollowCompletionHistory = async () => ({ task: [{ completionId:'completion-1', completedAt:'2026-09-11T01:00:00.123Z', canRestore:true }] });
    const entries = await context.history([stored]);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].times.join(','), '09:00,18:00');
    assert.equal(entries[0].canRestore, true);
    const taskRows = Array.from({ length: 30 }, (_, i) => {
        const date = '2026-09-' + String(30 - i).padStart(2, '0');
        return { completionId: 'id-' + i, occurrenceId: 'round-' + i, date, completedAt: date + 'T04:00:00Z', canRestore: i === 0 };
    });
    const twoSlots = { ...stored, completedOccurrences: taskRows.slice(0, 15).flatMap(row =>
        stored.times.map(time => ({ date: row.date, time, completionId: row.completionId, doneAt: row.completedAt }))) };
    bridge.getFollowCompletionHistory = async () => ({ task: taskRows });
    const grouped = await context.history([twoSlots]);
    assert.equal(grouped.length, 30, 'two slots per day must still display 30 distinct task completions');
    assert.equal(grouped[0].times.length, 2);
    assert.equal(grouped[29].times.length, 0, 'do not invent old reminder times');
    assert.equal((await context.history([{ ...twoSlots, taskRepeatRule: null }]))[0].canRestore, false);
    assert.equal((await context.history([{ ...twoSlots, completedOccurrences: [] }])).length, 30);
    const untagged = { date: taskRows[0].date, doneAt: '2026-09-30T12:00:00+08:00', time: '09:00' };
    bridge.getFollowCompletionHistory = async () => ({ task: [taskRows[0]] });
    const merged = await context.history([{ ...stored, completedOccurrences: [untagged, { ...untagged, time: '18:00' }] }]);
    assert.equal(merged.length, 1, 'legacy slots join the task ID by planned date and exact completion instant');
    assert.equal(merged[0].completionId, 'id-0');
    assert.equal(merged[0].times.join(','), '09:00,18:00');
    assert.equal(merged[0].canRestore, true);
    const mismatched = await context.history([{ ...stored, completedOccurrences: [
        { ...untagged, date: '2026-09-29' }, { ...untagged, doneAt: '2026-09-30T04:00:00.001Z' },
        { ...untagged, completionId: 'deleted' }] }]);
    assert.equal(mismatched.length, 3, 'different planned dates and completion times remain separate');
    assert.equal(mismatched[0].times.length, 0, 'a different explicit ID cannot be reassigned by timestamp');
    const other = { ...taskRows[0], completionId: 'other', canRestore: false };
    bridge.getFollowCompletionHistory = async () => ({ task: [taskRows[0], other] });
    const coincident = await context.history([{ ...stored, completedOccurrences: [untagged] }]);
    assert.equal(coincident.length, 2, 'distinct task IDs must never be merged by timestamp');
    assert.ok(coincident.every(entry => !entry.times.length), 'ambiguous times are not assigned to either completion');
    const legacyRow = { date: '2026-09-04', completedAt: '2026-09-04T09:00:00' };
    bridge.getFollowCompletionHistory = async () => ({ task: [legacyRow] });
    const noTaskId = await context.history([{ ...twoSlots, completedOccurrences: [{ date: legacyRow.date,
        time: '09:00', doneAt: legacyRow.completedAt, completionId: 'local-only' }] }]);
    assert.equal(noTaskId.length, 1);
    assert.equal(noTaskId[0].times[0], '09:00');
    assert.equal(noTaskId[0].canRestore, false, 'a local-only ID cannot authorize undo');
    const legacyRows = await context.history([{ ...twoSlots, taskRepeatRule: null,
        completedOccurrences: [{ date: legacyRow.date, doneAt: legacyRow.completedAt, time: '09:00' }] }]);
    assert.equal(legacyRows.length, 1);
    assert.equal(legacyRows[0].canRestore, false, 'no undo without a completion ID');
    assert.equal(legacyRows[0].times[0], '09:00');
    bridge.getFollowCompletionHistory = async () => ({});
    assert.equal((await context.history([twoSlots]))[0].canRestore, false, 'offline receipts are read-only');
    bridge.getFollowCompletionHistory = async () => ({task:[]});
    assert.equal((await context.history([{ ...stored, taskRepeatRule: null,
        completedOccurrences: [{ date: '2026-09-12', time: '09:00' }] }]))[0].canRestore, true, 'genuine one-off completion');
    assert.equal((await context.history([stored])).length, 0, 'removed task history cannot leave an actionable receipt');
    const nextRoundReminder = { ...stored, taskRepeatState: { occurrenceId: current } };
    assert.equal(context.completed(nextRoundReminder).size, 0, 'the same date in a new round must remain unfinished');
    const oldRoundReminder = { ...stored, taskRepeatState: { occurrenceId: old.taskOccurrenceId } };
    assert.equal(context.completed(oldRoundReminder).size, 2);
    await Promise.race([
        context.undo('task', '2026-09-12', '09:00', old).then(value => assert.equal(value, true)),
        new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('cross-lane deadlock')), 1000); timer.unref(); }),
    ]);
    assert.equal(restores, 1);
    assert.equal(stored.completedOccurrences.length, 0);
    assert.equal(stored.taskCompletionOwner, null);
    bridge.getFollowCompletionHistory = async () => ({ task: taskRows });
    const first = taskRows[0];
    const options = { ...context.action(stored), taskOccurrenceId: first.occurrenceId, completionId: first.completionId, doneAt: first.completedAt };
    assert.equal(await context.undo('task', first.date, '', { ...options, taskOccurrenceId: 'stale' }), false);
    assert.equal(await context.undo('task', first.date, '', { ...options, doneAt: 'stale' }), false);
    bridge.getFollowCompletionHistory = async () => { stored.reminderGeneration = 'rebound'; return { task: taskRows }; };
    assert.equal(await context.undo('task', first.date, '', options), false, 'rebound while reading history');
    delete stored.reminderGeneration;
    bridge.getFollowCompletionHistory = async () => ({ task: taskRows });
    assert.equal(await context.undo('task', first.date, '', options), true, 'task-owned record can be restored without a local slot');
    assert.equal(restores, 2);
    for (const change of [{times:['09:00','19:00']}, {reminderGeneration:'new'}, {repeatMode:'manual'}]) {
        const original = clone(stored);
        const options = context.action({ ...stored, taskRepeatState: { occurrenceId: current } });
        afterCommit = () => { stored = { ...stored, ...change }; };
        assert.equal(await context.mark('task', '2026-09-12', '09:00', options), false);
        assert.equal(stored.completedOccurrences.length, 0, 'an old receipt cannot be attached to an edited or recreated reminder');
        assert.equal(await context.mark('task', '2026-09-12', '09:00', options), false);
        stored = original;
    }
    console.log('follow reminder receipt, retry, same-date matching and undo behavior passed');
}
async function testTimerSession() {
    let settlements = 0, clears = 0, fail = true;
    const timer = vm.createContext({ String, Object,
        syncState: { activeTimer: { sessionId: 'new-timer' } },
        getEffectiveTaskAssociation: () => ({ taskBlockId: 'task' }),
        timerMode: 'countdown', hasActiveTimerSegment: () => true,
        currentTaskBlockId: 'task', currentTaskBlockName: 'Task', currentDatabaseBlockId: '', focusRestoreSource: '',
        isRunning: true, isTimerPaused: false, lastCompletedAssociationFocusSnapshot: null,
        completeCurrentTomato: async () => { settlements++; if (fail) throw new Error('disk failed'); },
        setTaskAssociation: async () => { clears++; },
        clearTaskBlockHighlight() {}, stopHighlightKeepAlive() {}, updateTaskBlockIcon() {}, updateTaskBlockTooltip() {}, updateDisplay() {},
        Logger: { warn() {} },
    });
    vm.runInContext(between('async function stopAssociatedTaskAfterDone(', 'function createButtonGroup('), timer);
    for (const expectedSessionId of ['old-timer', '']) {
        const stale = await timer.stopAssociatedTaskAfterDone('task', { expectedSessionId });
        assert.equal(stale.reason, 'stale-session');
    }
    assert.equal(settlements, 0, 'a late task completion cannot stop a newer focus session');
    const failed = await timer.stopAssociatedTaskAfterDone('task', { expectedSessionId: 'new-timer' });
    assert.equal(failed.reason, 'timer-settle-failed');
    assert.equal(clears, 0, 'failed accounting must retain the task association for recovery');
    fail = false;
    const completed = await timer.stopAssociatedTaskAfterDone('task', { expectedSessionId: 'new-timer' });
    assert.equal(completed.stopped, true);
    assert.equal(clears, 1);
}
Promise.all([run(), testTimerSession()]).catch(error => { console.error(error); process.exitCode = 1; });
