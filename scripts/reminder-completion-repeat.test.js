'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');
const source = fs.readFileSync(path.resolve(__dirname, '..', 'tomato.js'), 'utf8');
const between = (first, last) => {
    const start = source.indexOf(first);
    const end = source.indexOf(last, start + first.length);
    assert.ok(start >= 0 && end > start, first);
    return source.slice(start, end);
};
const clone = (value) => JSON.parse(JSON.stringify(value));
const dateKey = (value) => value instanceof Date
    ? [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-')
    : String(value || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0] || '';
let clock = new Date('2026-09-11T12:00:00').getTime();
class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
}
const base = { blockId: 'reminder-1', enabled: true, repeatMode: 'manual', trigger: 'complete', interval: 'monthly', every: 1,
    startDate: '2026-06-08', times: ['09:00', '18:00'], completedOccurrences: [], excludedOccurrences: [] };
const harness = (initial = base) => {
    let stored = clone(initial);
    let saves = 0;
    let failSave = false;
    let sync = async () => {};
    const context = vm.createContext({ Date: ClockDate, Intl, Math, Number, String, JSON, Set, Map, Array, Object, Promise,
        REMINDER_REPEAT_MODE_MANUAL: 'manual', REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat',
        formatDateKey: dateKey, __normalizeReminderDateKey: dateKey,
        toDateSafe: (value) => new ClockDate(value),
        __getStartDateKey: (value) => dateKey(value.startDate),
        __normalizeReminderInterval: (value) => String(value || 'once'),
        __normalizeReminderCalendarMode: (value) => String(value || 'solar'),
        __normalizeReminderMonthlyMode: (value) => String(value || 'date'),
        __getReminderMonthlyMode: (value) => value.monthlyMode || 'date',
        __getReminderEvery: (value) => Math.max(1, Number(value.every) || 1),
        __getReminderRepeatMode: (value) => value.repeatMode || 'manual',
        __doesReminderFollowTaskSchedule: (value) => value.repeatMode === 'followTaskRepeat',
        __getReminderFollowTaskAnchorKey: (value) => value.taskCompletionTime || value.startDate,
        __getReminderTaskOwnTitle: () => '',
        __normalizeReminderRepeatMode: (value) => value || 'manual',
        __sanitizeReminderNotificationSchedules: (value) => value || {},
        __isReminderOccurrenceBeforeScheduleEffectiveAt: () => false,
        __getReminderExcludedSet: () => new Set(),
        __reminderOccurrenceKey: (date, time) => date + ' ' + time,
        getBlockReminder: async () => clone(stored),
        saveBlockReminder: async (_blockId, next) => { if (failSave) return false; saves += 1; stored = clone(context.sanitize(next)); return true; },
        __cancelReminderOccurrenceNotifications: async () => {}, __syncReminderDeviceSchedule: async () => {},
        refreshReminderDockPanel: () => {}, updateReminderBadge: () => {},
        __syncTaskCompletionFromReminder: (...args) => sync(...args),
    });
    for (const [first, last] of [
        ['function __createMonthRepeatCore', '\n    const __monthRepeatCore ='],
        ['const __parseTime =', 'const __getReminderScheduleSignature ='],
        ['const __normalizeReminderMaxOccurrences =', 'const __normalizeReminderRepeatMode ='],
        ['const __normalizeReminderWeekdays =', 'const __getReminderWeekdaysLabel ='],
        ['const __normalizeReminderTaskRepeatTrigger =', 'const __hasReminderIndependentLoop ='],
        ['const __normalizeReminderTaskRepeatState =', 'const __resolveReminderDialogRepeatMode ='],
        ['const __isFollowTaskCheckinReminder =', 'const __getReminderEvery ='],
        ['const __buildReminderMonthlyDate =', 'const __getReminderIntervalLabel ='],
        ['const __getReminderCompletionDateKey =', 'const __getReminderMondayStart ='],
        ['const __getReminderMondayStart =', 'const __collectReminderOccurrencesInRange ='],
        ['const __getLastDueReminderDateTime =', 'const __getSessionNotifiedSet ='],
        ['const __sanitizeReminderData =', 'const __getReminderDeviceScheduleRegistry ='],
        ['const __reminderOccurrenceMutations =', 'const __recordFollowTaskReminderCompletionOwner ='],
        ['const __canUndoReminderCompletionEntry =', 'const isRemindersGloballyEnabled ='],
    ]) vm.runInContext(between(first, last), context);
    vm.runInContext('const __monthRepeatCore = __createMonthRepeatCore(); this.sanitize = __sanitizeReminderData; this.api = { mark: __markReminderOccurrenceCompleted, undo: __unmarkReminderOccurrenceCompleted, remove: __deleteReminderOccurrence, next: getNextReminderDateTime, last: __getLastDueReminderDateTime, current: __getReminderCompletionDateKey, parse: __parseReminderTaskRepeatRule, countEnd: __getReminderCountEndDate, reconcileDraft: __reconcileReminderCompletionDraft };', context);
    return { context, api: context.api, get record() { return stored; }, get saves() { return saves; }, set failSave(value) { failSave = value; }, set sync(value) { sync = value; }, sanitize: context.sanitize };
};

function journalDevice(files, initial = base, { encrypted = false, followUps = {} } = {}) {
    let raw = clone(initial);
    let attrWrites = 0;
    let scans = 0;
    let failWrite = false;
    const cached = new Map();
    const ctx = harness().context;
    const attrs = () => ({ 'custom-tomato-reminder': JSON.stringify(raw) });
    Object.assign(ctx, {
        PLUGIN_STORAGE_DIR: '/test', SYNC_DEVICE_ID: 'test-device', __tomatoFileTextCache: cached,
        Logger: { warn() {}, error() {} }, __tt: key => key,
        __tomatoReadDir: async dir => {
            scans++;
            return [...files.keys()].filter(path => path.startsWith(`${dir}/`)).map(path => ({ name: path.slice(dir.length + 1) }));
        },
        __tomatoGetFileText: async path => ({ exists: files.has(path), missing: !files.has(path), text: files.get(path) }),
        __tomatoPutFileText: async (path, text) => { if (failWrite) return false; files.set(path, text); return true; },
        __tomatoDestroyed: false, flushReminderTransaction: async () => true,
        __getReminderTaskContext: async () => ({}),
        resolveReminderBlockAttrContext: async id => ({ reminderBlockId: id, attrs: attrs() }),
        withTomatoAttrWriteLock: (_id, run) => run(),
        getReminderAttrsForWrite: async () => attrs(),
        persistReminderAttrsAndVerify: async (_resolved, data) => { attrWrites++; raw = JSON.parse(data['custom-tomato-reminder']); return true; },
        queryTomatoKernelRows: async () => [{ box: 'notebook' }],
        escapeSqlString: value => value, __getTaskCompletionTimeAttrKeys: () => ['due'],
        TASK_START_DATE_ATTR: 'start', TASK_REPEAT_RULE_ATTR: 'rule', TASK_REPEAT_STATE_ATTR: 'state',
        postJSON: async url => ({ ok: true, data: { code: 0, data: url === '/api/notebook/lsNotebooks'
            ? { notebooks: [{ id: 'notebook', encrypted }] }
            : url === '/api/query/sql' ? [{ id: base.blockId, type: 'p', reminder_data: JSON.stringify(raw) }] : null } }),
        dispatchTomatoTaskAttrUpdated() {}, __scheduleReminderSiyuanSync() {}, __invalidateReminderDockCache() {},
        AbortSignal,
        ...followUps,
    });
    for (const [first, last] of [
        ['const REMINDER_HISTORY_CLEANUP_FILE =', 'const __getReminderNotificationTitle ='],
        ['function stableWechatReminderHash(', 'function formatWechatReminderTimed('],
        ['const __getReminderScheduleSignature =', 'const __normalizeSemanticText ='],
        ['async function readReminderFromResolvedContext(', 'globalThis.__tomatoTimer ='],
        ['async function saveBlockReminder(', 'const __getReminderDockMeta ='],
    ]) vm.runInContext(between(first, last), ctx);
    return {
        action: vm.runInContext('__getReminderActionContext', ctx),
        history: vm.runInContext(between('    async function __getReminderDockHistory(', '    async function __renderReminderDockListNow(') + '\n__getReminderDockHistory', ctx),
        ...ctx.api, raw: () => clone(raw), replace: value => { raw = clone(value); }, writes: () => attrWrites,
        scans: () => scans, cleanup: () => ctx.__cleanupReminderHistory(),
        refreshIndex: () => ctx.__loadReminderOccurrenceIndex(true),
        fail: () => { failWrite = true; },
        allowWrites: () => { failWrite = false; },
        read: () => ctx.getBlockReminder(base.blockId),
        list: () => ctx.queryAllReminderBlocks(false, { requireSnapshot: true, refreshDeletions: true }),
        save: value => ctx.saveBlockReminder(base.blockId, value),
    };
}

async function testFollowDeviceRead() {
    const { context } = harness();
    const due = '2026-09-14';
    const raw = { ...base, repeatMode: 'followTaskRepeat', trigger: 'due', interval: 'once', startDate: due, times: ['09:00'] };
    const attrs = { 'custom-tomato-reminder': JSON.stringify(raw), due };
    let marker = 'x';
    const sqlRow = { id: raw.blockId, type: 'i', markdown: '- [>] SQL task', task_completion_time: due,
        reminder_data: attrs['custom-tomato-reminder'] };
    let kernelCode = 0;
    const reads = [];
    const calls = [];
    const registry = new Map();
    Object.assign(context, {
        localStorage: { getItem: key => registry.get(key), setItem: (key, value) => registry.set(key, value) },
        REMINDER_DEVICE_SCHEDULE_REGISTRY_KEY: 'registry', SYNC_DEVICE_ID: 'test', DEVICE_NOTIFICATION_CHANNEL: 'timer',
        resolveTomatoTaskTarget: async id => ({ kind: 'task', context: { attrHostId: id } }),
        isMobileDevice: () => true, isRemindersGloballyEnabled: () => true,
        shouldPreferDeviceNotificationBackend: () => true, reminderSettings: { enabled: true, systemNotificationEnabled: true },
        __getReminderScheduleSignature: () => 'same', __getReminderNotificationTitle: () => '', __getReminderNotificationBody: () => '',
        normalizeNotificationId: n => Number.isInteger(n) ? n : null,
        cancelDeviceNotificationCompat: async id => { calls.push('cancel:' + id); return true; },
        sendDeviceNotificationCompat: async () => { calls.push('send'); return 71; },
        TASK_START_DATE_ATTR: 'start', TASK_REPEAT_RULE_ATTR: 'rule', TASK_REPEAT_STATE_ATTR: 'state',
        REMINDER_DEVICE_SCHEDULE_WINDOW_DAYS: 7, REMINDER_DEVICE_SCHEDULE_MAX_OCCURRENCES: 5,
        __getTaskCompletionTimeAttrKeys: () => ['due'],
        __getTaskCompletionTimeAttrValue: row => row.due, getReminderAttrsForWrite: async () => attrs,
        __loadReminderDeleteIndex: async () => new Set(), __reminderDeleteKey: () => 'task',
        __readReminderOccurrenceProjection: async reminder => reminder,
        escapeSqlString: id => id,
        fetch: async (url, init) => {
            reads.push(url);
            const { id } = JSON.parse(init.body);
            const response = url === '/api/block/getBlockKramdown'
                ? { code: kernelCode, msg: '', data: { id, kramdown: '- [' + marker + '] Future task' } }
                : { code: 0, msg: '', data: [sqlRow] };
            return { ok: true, status: 200, text: async () => JSON.stringify(response) };
        },
    });
    vm.runInContext([
        between('function safeJsonParse(', 'function openTomatoColorPickerDialog('),
        between('async function queryTomatoKernelRows(', 'async function resolveTomatoTaskTargetFromKernel('),
        between('const __getReminderFollowTaskAnchorKey =', 'const __isFollowTaskCheckinReminder ='),
        between('const __isCompletedReminderTaskBlockRow =', 'const __sanitizeReminderData ='),
        between('async function __getReminderTaskContext', 'async function resolveReminderTaskAttrContext'),
        between('async function readReminderFromResolvedContext(', 'globalThis.__tomatoTimer ='),
        between('async function queryAllReminderBlocks(', 'async function __readReminderForDevice('),
        between('async function __readReminderForDevice', 'const __getReminderDockMeta ='),
        between('const __buildReminderOccurrenceEntry =', 'function stableWechatReminderHash'),
        between('const __getReminderDeviceScheduleRegistry =', 'const __getReminderNotificationClientLabel ='),
        between('const __buildReminderSchedulePlanKey =', 'let __allReminderDeviceSchedulesFlight'),
        between('async function __refreshReminderAfterTaskContextChanged', 'async function manualCheckReminders'),
        'this.targets = __collectReminderScheduleTargets;',
    ].join('\n'), context);
    const read = () => context.__readReminderForDevice(raw.blockId);
    const ended = await read();
    assert.deepEqual(reads, ['/api/block/getBlockKramdown'], 'a valid native checkbox read needs no SQL fallback');
    assert.equal(ended.taskEnded, true);
    assert.equal(context.targets(ended).length, 0, 'no future device alarm after early one-off completion');
    marker = '>';
    const single = await context.readReminderFromResolvedContext({ reminderBlockId: raw.blockId, attrs });
    assert.equal(single.taskEnded, true, 'a custom completion must also end single-block follow reminders');
    assert.equal(context.targets(single).length, 0);
    assert.deepEqual(reads, ['/api/block/getBlockKramdown', '/api/block/getBlockKramdown']);
    const [listed] = await context.queryAllReminderBlocks(false, { throwOnError: true });
    assert.equal(listed.taskEnded, true, 'the SQL list and single-block read agree');
    assert.equal(context.targets(listed).length, 0);
    sqlRow.reminder_data = 'invalid';
    assert.equal((await context.queryAllReminderBlocks(false, { throwOnError: true, excludeCompletedTaskBlocks: true })).length, 0,
        'subscription must exclude custom-completed rows before parsing damaged reminder JSON');
    sqlRow.reminder_data = attrs['custom-tomato-reminder'];
    marker = ' ';
    assert.equal(context.targets(await read()).length, 1, 'reopening should allow the current alarm');
    kernelCode = -1;
    assert.equal((await read()).taskEnded, true, 'kernel failure must use the SQL marker');
    assert.deepEqual(reads.slice(-2), ['/api/block/getBlockKramdown', '/api/query/sql']);
    kernelCode = 0;
    await context.__refreshReminderAfterTaskContextChanged(raw.blockId);
    assert.deepEqual(calls, ['send']);
    marker = '>';
    await context.__refreshReminderAfterTaskContextChanged(raw.blockId);
    assert.deepEqual(calls, ['send', 'cancel:71'], 'a task callback must withdraw the old alarm without a receipt');
    marker = '/';
    await context.__refreshReminderAfterTaskContextChanged(raw.blockId);
    assert.deepEqual(calls, ['send', 'cancel:71', 'send'], 'returning to in progress should restore the alarm');
    marker = '>';
    attrs.rule = { enabled: true, type: 'daily', trigger: 'due', anchorDate: due };
    attrs.state = { pendingNativeDoneReset: true, occurrenceId: 'next', occurrenceCount: 2 };
    const pending = await read();
    assert.equal(context.targets(pending).length, 1, 'pending native checkbox reset is not an ended task');
    pending.excludedOccurrences = [{ date: due, time: '09:00' }];
    assert.equal(context.targets(pending).length, 1, 'legacy exclusion cannot hide a new same-day round');
    pending.taskRepeatState.lastAdvancedAt = '2026-09-11T12:00:00.000+08:00';
    const legacy = pending.excludedOccurrences[0];
    legacy.excludedAt = '2026-09-11T04:00:01.000Z';
    assert.equal(context.targets(pending).length, 0, 'a deletion made after the advance stays in force');
    legacy.excludedAt = '2026-09-11T04:00:00.000Z';
    assert.equal(context.targets(pending).length, 0, 'inclusive start of the current round');
    legacy.excludedAt = '2026-09-11T03:59:59.999Z';
    assert.equal(context.targets(pending).length, 1, 'a deletion before the advance belongs to the previous round');
    pending.excludedOccurrences[0].taskOccurrenceId = 'next';
    assert.equal(context.targets(pending).length, 0, 'the current round exclusion is honored');
}

async function run() {
    await testFollowDeviceRead();
    let test = harness();
    assert.equal(test.api.next(test.record, new ClockDate('2026-09-11T12:00:00')), null, 'overdue completion recurrence must not silently skip to another cycle');
    assert.equal(dateKey(test.api.last(test.record, new ClockDate('2026-09-11T12:00:00'))), '2026-06-08');
    assert.equal(test.api.countEnd({ ...base, maxOccurrences: 3 }, 3), '', 'completion count cannot predict an end date');
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00', { occurrenceNumber: 1 }), true);
    assert.equal(test.api.current(test.record), base.startDate, 'partial completion must retain the current cycle');
    assert.equal(test.record.repeatState.occurrenceCount, 1);
    assert.equal(await test.api.mark(base.blockId, base.startDate, '18:00', { occurrenceNumber: 1 }), true);
    assert.equal(test.record.repeatState.lastInstanceDue, '2026-10-11');
    assert.equal(test.record.repeatState.occurrenceCount, 2);
    assert.equal(dateKey(test.api.next(test.record, new ClockDate('2026-09-11T12:00:00'))), '2026-10-11');
    assert.equal(test.api.next(test.record, new ClockDate('2026-11-01')), null, 'reloads must only project the committed current date');
    const saves = test.saves;
    assert.equal(await test.api.mark(base.blockId, base.startDate, '18:00', { occurrenceNumber: 1 }), true);
    assert.equal(test.saves, saves, 'old cycle retries must not write');
    assert.equal(await test.api.undo(base.blockId, base.startDate, '09:00', { occurrenceNumber: 1 }), true);
    assert.equal(test.record.repeatState.occurrenceCount, 1);
    assert.equal(test.api.current(test.record), base.startDate);
    clock = new ClockDate('2026-09-13T12:00:00').getTime();
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00', { occurrenceNumber: 1 }), true);
    assert.equal(test.record.repeatState.lastInstanceDue, '2026-10-13', 're-completion must use the new completion date');
    test = harness();
    assert.deepEqual(await Promise.all(base.times.map(time => test.api.mark(base.blockId, base.startDate, time, { occurrenceNumber: 1 }))), [true, true]);
    assert.equal(test.record.completedOccurrences.length, 2, 'concurrent time completions must not overwrite each other');
    assert.equal(test.record.repeatState.occurrenceCount, 2);
    test = harness({ ...base, interval: 'daily', startDate: '2026-09-14', times: ['09:00'] });
    assert.deepEqual(await Promise.all([1, 2].map(() => test.api.mark(base.blockId, '2026-09-14', '09:00', { occurrenceNumber: 1 }))), [true, true]);
    assert.equal(test.record.repeatState.occurrenceCount, 2, 'early same-date retry must not complete a second cycle');
    assert.equal(test.api.current(test.record), '2026-09-14');
    assert.equal(dateKey(test.api.next(test.record, new ClockDate('2026-09-13'))), '2026-09-14', 'previous cycle completion must not suppress the new same-date cycle');
    const sameDaySaves = test.saves;
    let duplicate = false;
    assert.equal(await test.api.mark(base.blockId, '2026-09-14', '09:00', {
        occurrenceNumber: 2, onDuplicateCompletion: () => { duplicate = true; },
    }), true);
    assert.equal(duplicate, true, 'a new cycle with the same scheduled time and completion day is already recorded');
    assert.equal(test.saves, sameDaySaves, 'a same-day duplicate must not save another completion');
    assert.equal(test.record.repeatState.occurrenceCount, 2, 'a same-day duplicate must not consume a cycle');
    clock = new ClockDate('2026-09-14T12:00:00').getTime();
    assert.equal(await test.api.mark(base.blockId, '2026-09-14', '09:00', { occurrenceNumber: 2 }), true);
    assert.equal(test.record.repeatState.lastInstanceDue, '2026-09-15');
    assert.equal(test.record.completedOccurrences.length, 2, 'a later day can complete the pending cycle');
    clock = new ClockDate('2026-09-13T12:00:00').getTime();
    test = harness({ ...base, times: ['09:00'], maxOccurrences: 200, repeatState: { occurrenceCount: 200 } });
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00', { occurrenceNumber: 200 }), true);
    assert.equal(test.record.repeatState.occurrenceCount, 201);
    assert.equal(test.api.current(test.record), '', 'the final allowed occurrence must stop');
    assert.equal(await test.api.undo(base.blockId, base.startDate, '09:00', { occurrenceNumber: 200 }), true);
    assert.equal(test.record.repeatState.occurrenceCount, 200);
    assert.equal(test.api.current(test.record), base.startDate);
    test = harness({ ...base, times: ['09:00'], endDate: '2026-09-30' });
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00'), true);
    assert.equal(test.api.current(test.record), '', 'a completion past the interval cutoff must finish the series');
    test = harness();
    test.failSave = true;
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00'), false);
    assert.equal(test.record.completedOccurrences.length, 0);
    test.failSave = false;
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00'), true, 'failed writes must release the mutation queue');
    assert.equal(await test.api.remove(base.blockId, base.startDate, '18:00'), true);
    assert.equal(test.record.repeatState.occurrenceCount, 2, 'excluded times do not prevent an actually completed cycle from advancing');
    test = harness({ ...base, trigger: 'due', times: ['09:00'] });
    assert.equal(await test.api.mark(base.blockId, base.startDate, '09:00'), true);
    assert.equal(test.record.repeatState.occurrenceCount, 1, 'due repetition must retain its old date-led scheduling');
    test = harness({ ...base, repeatMode: 'followTaskRepeat', interval: 'once', trigger: 'due', times: ['09:00'] });
    test.sync = async () => test.api.mark(base.blockId, base.startDate, '09:00', { skipTaskSync: true });
    let timeout;
    try {
        await Promise.race([test.api.mark(base.blockId, base.startDate, '09:00'), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('nested follow completion deadlocked')), 1000); })]);
    } finally { clearTimeout(timeout); }
    test = harness({ ...base, repeatState: { occurrenceCount: 8, lastCompletedAt: '2026-09-01', lastInstanceDue: '2026-10-01' }, scheduleUpdatedAt: '2026-10-02T12:00:00' });
    const timeEdit = clone(test.record);
    timeEdit.times = ['10:00'];
    test.api.reconcileDraft(test.record, timeEdit);
    assert.equal(timeEdit.repeatState.occurrenceCount, 8, 'editing reminder times must retain the occurrence count');
    assert.equal(timeEdit.repeatState.lastInstanceDue, '2026-10-01', 'editing times must not rewind to the original start');
    const due = { ...clone(base), trigger: 'due', interval: 'weekly', weekdays: [1, 3],
        completedOccurrences: [{ date: base.startDate, time: '09:00' }], excludedOccurrences: [{ date: base.startDate, time: '18:00' }] };
    for (const change of [{ every: 2 }, { interval: 'daily' }, { startDate: '2026-06-10' }, { weekdays: [1, 4] }]) {
        const changed = { ...clone(due), ...change };
        test.api.reconcileDraft(due, changed);
        assert.equal(changed.completedOccurrences.length, 0);
        assert.equal(changed.excludedOccurrences.length, 0);
        assert.equal(changed.archivedCompletions[0].date, base.startDate);
    }
    const editedTime = { ...clone(due), times: ['09:00', '19:00'] };
    test.api.reconcileDraft(due, editedTime);
    assert.equal(editedTime.completedOccurrences.length, 1);
    const follow = { ...clone(due), repeatMode: 'followTaskRepeat', interval: 'once', taskRepeatRule: { enabled: true, trigger: 'complete' } };
    const moved = { ...clone(follow), startDate: '2026-10-01' };
    test.api.reconcileDraft(follow, moved);
    assert.equal(moved.completedOccurrences.length, 1, 'a task-owned advance preserves old receipts');
    const detached = { ...clone(follow), repeatMode: 'manual' };
    test.api.reconcileDraft(follow, detached, [{ dateKey: base.startDate, times: ['09:00', '18:00'], completionId: 'receipt' }]);
    assert.equal(detached.archivedCompletions[0].completionId, 'receipt');
    assert.equal(detached.completedOccurrences.length, 0);
    const intervalEdit = { ...clone(test.record), every: 2 };
    test.api.reconcileDraft(test.record, intervalEdit);
    assert.equal(intervalEdit.repeatState.occurrenceCount, 1);
    assert.equal(intervalEdit.repeatState.lastInstanceDue, '2026-10-01', 'changing the interval resets counting without resurrecting the original overdue date');
    const dateEdit = { ...clone(test.record), startDate: '2026-12-01' };
    test.api.reconcileDraft(test.record, dateEdit);
    assert.equal(test.api.current(dateEdit), '2026-12-01');
    assert.equal(dateKey(test.api.last(test.record, new ClockDate('2026-10-03'))), '2026-10-01', 'schedule edits must not hide the incomplete current cycle');
    assert.equal(test.sanitize({ ...base, maxOccurrences: 3, endDate: '2026-06-09' }).endDate, '', 'count mode must ignore a stale due-based cutoff');
    test = harness({ ...base, interval: 'daily', startDate: '2026-09-14', excludedOccurrences: [{ date: '2026-09-14', time: '18:00', occurrenceNumber: 1 }], repeatState: { occurrenceCount: 2, lastInstanceDue: '2026-09-14' } });
    assert.equal(await test.api.mark(base.blockId, '2026-09-14', '09:00', { occurrenceNumber: 2 }), true);
    assert.equal(test.record.repeatState.occurrenceCount, 2, 'an earlier cycle exclusion must not satisfy the new cycle');
    assert.equal(await test.api.mark(base.blockId, '2026-09-14', '18:00', { occurrenceNumber: 2 }), true);
    assert.equal(test.record.repeatState.occurrenceCount, 3);
    clock = new ClockDate('2026-09-14T12:00:00').getTime();
    assert.equal(await test.api.mark(base.blockId, '2026-09-14', '09:00', { occurrenceNumber: 3 }), true);
    const beforeUndo = clone(test.record);
    assert.equal(await test.api.undo(base.blockId, '2026-09-14', '18:00', { occurrenceNumber: 2 }), false, 'must not rewind a cycle once its successor has completion records');
    assert.deepEqual(test.record, beforeUndo);
    assert.equal(await test.api.mark(base.blockId, '2026-09-14', '01:00', { occurrenceNumber: 3 }), false, 'arbitrary times must not enter completion history');
    for (const type of ['weekly', 'monthly', 'yearly']) {
        const invalid = { trigger: 'complete', enabled: true, type, interval: type, weekdays: [1, 5], monthDays: [10, 20], monthlyMode: 'weekday', monthWeek: { ordinal: 1, weekday: 5 }, calendarMode: 'lunar' };
        for (const value of [test.api.parse(invalid), test.sanitize(invalid)]) {
            assert.deepEqual(Array.from(value.weekdays), []);
            assert.equal(value.monthDays, undefined);
            assert.equal(value.monthWeek, undefined);
            assert.equal(value.monthlyMode, 'date');
            assert.equal(value.calendarMode, 'solar');
        }
    }
    console.log('standalone reminder completion repeat tests passed');
}

async function runJournalTests() {
    clock = new ClockDate('2026-09-11T12:00:00').getTime();
    const earlyFiles = new Map();
    const early = { ...base, interval: 'daily', every: 2, startDate: '2026-09-12', times: ['09:00'] };
    const earlyDevice = journalDevice(earlyFiles, early);
    assert.equal(await earlyDevice.mark(early.blockId, '2026-09-12', '09:00', { occurrenceNumber: 1 }), true);
    assert.equal(await earlyDevice.mark(early.blockId, '2026-09-13', '09:00', { occurrenceNumber: 2 }), true);
    const earlyReloaded = journalDevice(earlyFiles, early);
    assert.equal(await earlyReloaded.mark(early.blockId, '2026-09-13', '09:00', { occurrenceNumber: 3 }), true);
    assert.equal(earlyFiles.size, 2, 'a same-day duplicate must not write another journal entry after reloading');
    assert.equal((await earlyReloaded.read()).repeatState.occurrenceCount, 3);
    assert.equal(await earlyReloaded.undo(early.blockId, '2026-09-13', '09:00', { occurrenceNumber: 2 }), true);
    assert.equal(await earlyReloaded.mark(early.blockId, '2026-09-13', '09:00', { occurrenceNumber: 2 }), true);
    assert.equal((await earlyReloaded.read()).completedOccurrences.length, 2, 'a completion can be recorded again after undo');
    const firstFiles = new Map(), secondFiles = new Map();
    const first = journalDevice(firstFiles), second = journalDevice(secondFiles);
    const { blockId: id, startDate: day } = base;
    assert.equal(await first.mark(id, day, '09:00'), true);
    assert.equal(await second.mark(id, day, '18:00'), true);
    for (const [key, value] of firstFiles) secondFiles.set(key, value);
    for (const [key, value] of secondFiles) firstFiles.set(key, value);
    for (const device of [first, second]) {
        const [reminder] = await device.list();
        assert.equal(reminder.completedOccurrences.length, 2);
        assert.equal(reminder.repeatState.occurrenceCount, 2);
        assert.equal(reminder.repeatState.lastInstanceDue, '2026-10-11');
        assert.equal((await device.read()).repeatState.occurrenceCount, 2);
        assert.deepEqual(device.raw(), base, 'local mutations and sync replay must not write the document');
        assert.equal(device.writes(), 0);
    }
    assert.equal(await first.undo(id, day, '09:00', { occurrenceNumber: 1 }), true);
    const [undone] = await journalDevice(firstFiles).list();
    assert.equal(undone.completedOccurrences.length, 1);
    assert.equal(undone.repeatState.occurrenceCount, 1);
    assert.equal(first.current(undone), day);
    assert.equal(await first.save({ note: 'renamed' }), true);
    assert.equal(first.raw().completedOccurrences.length, 0, 'a note edit must not fold journaled changes into the baseline');
    assert.equal((await first.read()).completedOccurrences.length, 1);

    const calendar = { ...base, trigger: 'due', interval: 'daily' };
    const calendarFiles = new Map(), calendarDevice = journalDevice(calendarFiles, calendar);
    assert.equal(await calendarDevice.mark(id, day, '09:00'), true);
    assert.equal(await calendarDevice.remove(id, day, '18:00'), true);
    assert.equal(await calendarDevice.undo(id, day, '09:00'), true);
    const reduced = (await journalDevice(calendarFiles, calendar).list())[0];
    assert.equal(reduced.completedOccurrences.length, 0);
    assert.equal(reduced.excludedOccurrences[0].time, '18:00');
    assert.equal((await journalDevice(calendarFiles, { ...calendar, reminderGeneration: 'replacement' }).list())[0].excludedOccurrences.length, 0);
    assert.equal(await calendarDevice.save({ times: ['10:00'] }), true);
    const revised = { ...calendarDevice.raw(), excludedOccurrences: [] };
    assert.equal((await journalDevice(calendarFiles, revised).list())[0].excludedOccurrences.length, 0);
    calendarFiles.set(`/test/reminder-deletions-v1/${id}--legacy.json`, '{"deleted":true}');
    assert.equal((await journalDevice(calendarFiles, calendar).list()).length, 0);

    const skip = journalDevice(new Map());
    assert.equal(await skip.remove(id, day, '09:00'), true);
    assert.equal(await skip.remove(id, day, '18:00'), true);
    assert.equal(skip.current(await skip.read()), '2026-07-08', 'skipping all times advances from the scheduled day without crediting a completion');
    const once = { ...calendar, interval: 'once', times: ['09:00'] };
    const onceFiles = new Map(), onceDevice = journalDevice(onceFiles, once);
    assert.equal(await onceDevice.mark(id, day, '09:00'), true);
    assert.equal((await journalDevice(onceFiles, once).list())[0].completedOccurrences.length, 1);
    const oldFile = [...onceFiles.keys()][0];
    const oldMarker = `/test/reminder-deletions-v1/${id}--older.json`;
    onceFiles.set(oldMarker, JSON.stringify({ deleted: true, at: clock }));
    const retention = '/test/reminder-history-retention-v1.json';
    const cutoffMarker = `/test/reminder-deletions-v1/${id}--at-cutoff.json`;
    onceFiles.set(cutoffMarker, JSON.stringify({ deleted: true, at: Date.parse('2027-01-01T00:00:00+08:00') }));
    const nextCleanup = Date.parse('2028-01-01T00:00:00+08:00');
    clock = nextCleanup - 1;
    await onceDevice.cleanup();
    assert.equal((await onceDevice.list())[0].completedOccurrences.length, 1);
    assert.equal(JSON.parse(onceFiles.get(retention)).year, 2027);
    assert.equal(JSON.parse(onceFiles.get(oldMarker)).deleted, true, 'the January window has not opened');
    clock = nextCleanup;
    assert.equal((await onceDevice.list())[0].completedOccurrences.length, 1, 'normal reads never perform annual maintenance');
    onceDevice.fail();
    await onceDevice.cleanup();
    assert.equal((await onceDevice.list())[0].completedOccurrences.length, 1, 'a failed checkpoint write preserves the old replay data');
    assert.notEqual(onceFiles.get(oldFile), '{}');
    assert.equal(JSON.parse(onceFiles.get(retention)).year, 2027, 'failed cleanup does not complete the new year');
    onceDevice.allowWrites();
    await onceDevice.cleanup();
    assert.equal((await onceDevice.list())[0].completedOccurrences.length, 0);
    assert.equal(onceFiles.get(oldFile), '{}', 'the old operation is cleared in place');
    assert.equal(onceFiles.get(oldMarker), '{}', 'an expired deletion marker is cleared in place');
    assert.equal(JSON.parse(onceFiles.get(cutoffMarker)).deleted, true, 'a marker dated exactly at the cutoff is retained');
    assert.equal(JSON.parse(onceFiles.get(retention)).year, 2028);
    const restarted = journalDevice(onceFiles, once);
    await restarted.cleanup();
    assert.equal(restarted.scans(), 0, 'the persisted completion marker skips subsequent scans');
    const [stillDone] = await restarted.list();
    assert.equal(stillDone.excludedOccurrences[0].time, '09:00', 'the old one-off reminder cannot be scheduled again');
    const latestShow = journalDevice(secondFiles);
    await latestShow.cleanup();
    const [nextCycle] = await latestShow.list();
    assert.equal(nextCycle.repeatState.occurrenceCount, 2, 'pruning old operations preserves the current cycle');
    assert.equal(nextCycle.completedOccurrences.length, 0);
    assert.equal((await journalDevice(secondFiles).read()).repeatState.lastInstanceDue, '2026-10-11');
    assert.equal(latestShow.writes(), 0, 'retention does not edit the note');
    assert.equal(await latestShow.mark(id, '2026-10-11', '09:00'), true, 'new operations remain usable after retention');
    assert.equal((await journalDevice(secondFiles).read()).completedOccurrences.length, 1);
    for (const followUp of ['__syncReminderDeviceSchedule', 'updateReminderBadge', '__cancelReminderOccurrenceNotifications']) {
        const files = new Map();
        const pending = new Promise(() => {});
        let calls = 0;
        const device = journalDevice(files, once, { followUps: { [followUp]: () => { calls++; return pending; } } });
        const marked = await Promise.race([
            device.mark(once.blockId, once.startDate, '09:00'),
            new Promise(resolve => setImmediate(() => resolve('pending'))),
        ]);
        assert.equal(marked, true, `a committed completion must return while ${followUp} is pending`);
        assert.ok(calls > 0, `${followUp} must still run`);
        assert.equal((await journalDevice(files, once).list())[0].completedOccurrences.length, 1);
    }
    const concurrentFiles = new Map();
    let concurrentDevice, refresh, finishRefresh;
    let holdScan = false;
    const concurrentRefresh = new Promise(resolve => { finishRefresh = resolve; });
    concurrentDevice = journalDevice(concurrentFiles, once, { followUps: {
        __tomatoReadDir: async dir => holdScan ? concurrentRefresh
            : [...concurrentFiles.keys()].map(path => ({ name: path.slice(dir.length + 1) })),
        __tomatoPutFileText: async (path, text) => {
            holdScan = true;
            refresh = concurrentDevice.refreshIndex();
            holdScan = false;
            concurrentFiles.set(path, text);
            return true;
        },
    } });
    const completedDuringRefresh = concurrentDevice.mark(once.blockId, once.startDate, '09:00');
    const result = await Promise.race([completedDuringRefresh, new Promise(resolve => setImmediate(() => resolve('pending')))]);
    finishRefresh([]);
    await refresh;
    await completedDuringRefresh;
    assert.equal(result, true, 'an in-progress directory scan must not hold up a saved completion');
    assert.equal((await concurrentDevice.read()).completedOccurrences.length, 1,
        'a scan started before the write must retain the newly committed operation');

    for (const persisted of [true, false]) {
        const files = new Map();
        let writes = 0;
        const deadline = new AbortController();
        const device = journalDevice(files, once, { followUps: {
            AbortSignal: { timeout: () => deadline.signal },
            __tomatoPutFileText: async (path, text, _type, { signal }) => {
                writes++;
                if (persisted) files.set(path, text);
                await new Promise((_, reject) => {
                    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                    setImmediate(() => deadline.abort());
                });
            },
        } });
        assert.equal(await device.mark(once.blockId, once.startDate, '09:00'), persisted,
            'a timed-out response succeeds only when the original operation can be read back');
        assert.equal(writes, 1, 'confirmation must not send a duplicate write');
        assert.equal((await device.read()).completedOccurrences.length, persisted ? 1 : 0);
    }

    const failed = journalDevice(new Map(), once);
    failed.fail();
    assert.equal(await failed.mark(id, day, '09:00'), false);
    assert.equal(failed.writes(), 0, 'a failed journal must not quietly fall back to a competing document write');
    const privateFiles = new Map(), privateDevice = journalDevice(privateFiles, once, { encrypted: true });
    assert.equal(await privateDevice.mark(id, day, '09:00'), true);
    assert.equal(privateDevice.writes(), 1);
    assert.equal(privateFiles.size, 0);
    console.log('standalone reminder sync, skip, retention and privacy tests passed');
}

async function staleActionsAndArchives() {
    for (const encrypted of [false, true]) {
        for (const trigger of ['due', 'complete']) {
            const data = { ...base, interval: 'daily', trigger, reminderGeneration: 'original' };
            const files = new Map();
            const device = journalDevice(files, data, { encrypted });
            const initial = await device.read();
            const args = [data.blockId, data.startDate, '09:00', device.action(initial)];
            assert.equal(await device.mark(...args), true);
            assert.equal(await device.save({ every: 7 }), true);
            const before = await device.read();
            assert.equal(await device.mark(...args), false, 'a stale completion must not modify a new rule');
            assert.equal(await device.remove(...args), false);
            assert.equal(await device.undo(...args), false);
            assert.deepEqual(await device.read(), before);
            const recent = device.action(before);
            device.replace({ ...device.raw(), reminderGeneration: 'new' });
            assert.equal(await device.mark(data.blockId, data.startDate, '18:00', recent), false, 'recreated reminder');
            device.replace({ ...device.raw(), times: ['10:00'] });
            assert.equal(await device.mark(data.blockId, data.startDate, '09:00'), false, 'removed time');
        }
        const files = new Map();
        const data = { ...base, interval: 'daily', reminderGeneration: 'first' };
        const device = journalDevice(files, data, { encrypted });
        for (const time of data.times) assert.equal(await device.mark(data.blockId, data.startDate, time), true);
        const due = device.current(await device.read());
        assert.equal(await device.save({ every: 2 }), true);
        assert.equal(await device.save({ note: 'a' }), true);
        const second = journalDevice(files, device.raw(), { encrypted });
        const read = await second.read();
        assert.equal(second.current(read), due);
        assert.equal(read.completedOccurrences.length, 0);
        const archived = await second.history([read]);
        assert.equal(archived.length, 2, 'old slots stay visible once after reloading and replaying');
        assert.ok(archived.every(it => it.archived));
        assert.equal(await second.mark(data.blockId, due, '09:00', second.action(read)), true);
        assert.equal((await second.history([await second.read()])).length, 3);
    }
}
run().then(runJournalTests).then(staleActionsAndArchives).catch(error => { console.error(error); process.exitCode = 1; });
