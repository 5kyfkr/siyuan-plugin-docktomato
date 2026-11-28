'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'tomato.js'), 'utf8');
const between = (a, b) => {
    const start = source.indexOf(a), end = source.indexOf(b, start + a.length);
    assert.ok(start >= 0 && end > start, a);
    return source.slice(start, end);
};
function fixture() {
    const calls = [], storage = new Map();
    const target = { occurrenceKey: 'round-a', atMs: Date.now() + 3600000 };
    const reminder = { blockId: 'task-1', enabled: true, blockName: 'test' };
    let nextId = 300;
    const h = vm.createContext({
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        REMINDER_DEVICE_SCHEDULE_REGISTRY_KEY: 'registry', REMINDER_DEVICE_SCHEDULE_RECORD_RETENTION_MS: 30 * 86400000,
        REMINDER_DEVICE_SCHEDULE_WINDOW_DAYS: 7, DEVICE_NOTIFICATION_CHANNEL: 'timer', SYNC_DEVICE_ID: 'device-a',
        REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat', __getReminderRepeatMode: value => value.repeatMode || 'manual',
        Logger: { info() {} }, isMobileDevice: () => true, isRemindersGloballyEnabled: () => true,
        shouldPreferDeviceNotificationBackend: () => true, reminderSettings: { enabled: true, systemNotificationEnabled: true },
        normalizeNotificationId: value => Number.isInteger(value) ? value : null,
        __getReminderScheduleSignature: value => value.signature || '', __getReminderNotificationTitle: () => 'title',
        __reminderDeleteKey: (id, reminder) => id + '--' + (reminder.reminderGeneration || 'legacy'),
        __getReminderNotificationBody: () => 'body', __collectReminderScheduleTargets: value => value.enabled ? [target] : [],
        __readReminderForDevice: async () => reminder,
        cancelDeviceNotificationCompat: async id => { calls.push(['cancel', id]); return true; },
        sendDeviceNotificationCompat: async () => { calls.push(['send', nextId]); return nextId++; },
    });
    vm.runInContext([
        between('const __getReminderDeviceScheduleRegistry =', 'const __getReminderNotificationClientLabel ='),
        between('const __buildReminderSchedulePlanKey =', 'let __allReminderDeviceSchedulesFlight'),
        `this.api = { plan: __buildReminderSchedulePlanKey, sync: __syncReminderDeviceSchedule,
            get: __getReminderCurrentDeviceRegistrySchedule, set: __setReminderDeviceRegistryEntry,
            cleanup: __cleanupOrphanReminderDeviceSchedules };`,
    ].join('\n'), h);
    const schedule = id => ({ planKey: h.api.plan(reminder, [target]), entries: [{ ...target, id }] });
    return { h, ...h.api, reminder, target, calls, storage, schedule };
}

test('upgrade adopts only this device legacy appointment and never rewrites the shared snapshot', async () => {
    const f = fixture();
    f.reminder.notificationSchedules = { 'device-a': f.schedule(201), 'device-b': f.schedule(202) };
    const legacy = JSON.stringify(f.reminder);
    assert.equal(await f.sync('task-1', f.reminder), true);
    assert.equal(f.get('task-1').entries[0].id, 201);
    assert.equal(await f.sync('task-1', f.reminder), false);
    assert.deepEqual(f.calls, []);
    f.h.__readReminderForDevice = async () => ({ ...f.reminder, enabled: false });
    await f.sync('task-1', f.reminder, { clear: true });
    await f.sync('task-1', null);
    assert.equal(f.get('task-1'), null);
    assert.deepEqual(f.calls, [['cancel', 201]], 'canceled legacy IDs cannot seed again');
    assert.equal(JSON.stringify(f.reminder), legacy);
});

test('short lists and failed reads do not erase appointments; confirmed deletion retries cancellation', async () => {
    const f = fixture();
    f.set('task-1', f.schedule(201));
    await f.cleanup([]);
    assert.deepEqual(f.calls, []);
    f.h.__readReminderForDevice = async () => { throw new Error('unavailable'); };
    await f.cleanup([]);
    assert.equal(f.get('task-1').entries[0].id, 201);
    f.h.__readReminderForDevice = async () => null;
    f.h.cancelDeviceNotificationCompat = async id => {f.calls.push(['failed', id]); return false;};
    await f.cleanup([]);
    assert.equal(f.get('task-1').entries[0].id, 201);
    f.h.cancelDeviceNotificationCompat = async id => {f.calls.push(['cancel', id]); return true;};
    await f.cleanup([]);
    assert.equal(f.get('task-1'), null);
    assert.deepEqual(f.calls, [['failed', 201], ['cancel', 201]]);
});

test('an updated reminder waits for obsolete cancellation and schedules only once', async () => {
    const f = fixture();
    f.set('task-1', f.schedule(201));
    f.reminder.signature = 'next-round';
    f.target.occurrenceKey = 'round-b';
    f.h.cancelDeviceNotificationCompat = async () => false;
    await f.sync('task-1', f.reminder);
    assert.deepEqual(f.calls, []);
    assert.equal(f.get('task-1').entries[0].id, 201);
    f.h.cancelDeviceNotificationCompat = async id => {f.calls.push(['cancel', id]); return true;};
    await f.sync('task-1', f.reminder);
    await f.sync('task-1', f.reminder);
    assert.deepEqual(f.calls, [['cancel', 201], ['send', 300]]);
});

test('skipping one occurrence keeps other valid legacy appointments on the same device', async () => {
    const f = fixture();
    const later = { occurrenceKey: 'round-later', atMs: f.target.atMs + 3600000 };
    f.reminder.notificationSchedules = {
        'device-a': { planKey: f.plan(f.reminder, [f.target, later]), entries: [{ ...f.target, id: 201 }, { ...later, id: 202 }] },
        'device-b': { planKey: f.plan(f.reminder, [f.target, later]), entries: [{ ...f.target, id: 203 }] },
    };
    f.h.__collectReminderScheduleTargets = () => [later];
    await f.sync('task-1', f.reminder);
    await f.sync('task-1', f.reminder);
    assert.deepEqual(f.calls, [['cancel', 201]]);
    assert.deepEqual(Array.from(f.get('task-1').entries, entry => entry.id), [202]);
});

test('an appointment pending cancellation is not adopted under the new plan', async () => {
    const f = fixture();
    f.set('task-1', f.schedule(201));
    f.reminder.signature = 'new-notification-content';
    f.h.cancelDeviceNotificationCompat = async () => false;
    await f.sync('task-1', f.reminder);
    assert.equal(f.get('task-1').entries[0].cancelPending, true);
    f.h.cancelDeviceNotificationCompat = async id => { f.calls.push(['cancel', id]); return true; };
    await f.sync('task-1', f.reminder);
    await f.sync('task-1', f.reminder);
    assert.deepEqual(f.calls, [['cancel', 201], ['send', 300]]);
});


test('sync-end sends follow-task reminders through a fresh canonical-attrs read', async () => {
    const f = fixture();
    const calls = [];
    const loop = between('                for (const reminder of reminders) {', '                await __cleanupOrphanReminderDeviceSchedules(reminders);');
    vm.runInContext(`this.runReminderLoop = async (reminders, schedule) => {
        const __syncReminderDeviceSchedule = schedule;
        ${loop}
    };`, f.h);
    const followTaskReminder = { blockId: 'task-1', repeatMode: 'followTaskRepeat' };
    const independentReminder = { blockId: 'block-1', repeatMode: 'manual' };

    await f.h.runReminderLoop([followTaskReminder, independentReminder], async (...args) => calls.push(args));

    assert.equal(calls.length, 2);
    assert.equal(calls[0][0], 'task-1');
    assert.equal(calls[0][1], null, 'do not pass the stale SQL reminder object');
    assert.equal(calls[0][2].resolveTarget, true, 'resolve canonical task attributes before reading');
    assert.equal(calls[1][0], 'block-1');
    assert.equal(calls[1][1], independentReminder, 'independent reminders retain the existing snapshot path');
    assert.equal(calls[1][2], undefined);
});

test('follow-task reminder reads canonical synced attrs instead of a stale SQL row', async () => {
    const taskAttrs = {
        'custom-tomato-reminder': JSON.stringify({ blockId: 'task-1', enabled: true, repeatMode: 'followTaskRepeat' }),
        'custom-task-completion-time': '2026-12-01',
    };
    let sqlReads = 0;
    const h = vm.createContext({
        resolveTomatoTaskTarget: async id => ({ kind: 'task', context: { attrHostId: id } }),
        getReminderAttrsForWrite: async id => id === 'task-1' ? taskAttrs : null,
        __getReminderTaskContext: async (id, attrs) => ({ taskCompletionTime: attrs['custom-task-completion-time'] }),
        __sanitizeReminderData: (raw, context) => ({ ...raw, ...context }),
        __loadReminderDeleteIndex: async () => new Set(),
        __reminderDeleteKey: () => 'task-1--generation',
        __readReminderOccurrenceProjection: async reminder => reminder,
        queryAllReminderBlocks: async () => { sqlReads += 1; return []; },
    });
    vm.runInContext(between('async function __readReminderForDevice(blockId, options = {})', 'const __getReminderDockMeta ='), h);

    const reminder = await h.__readReminderForDevice('task-1', { resolveTarget: true });

    assert.equal(reminder.taskCompletionTime, '2026-12-01');
    assert.equal(sqlReads, 0, 'a task reminder must not fall back to the stale SQL snapshot');
});

test('a matching deletion marker cancels the local appointment even when the source block is gone', async () => {
    const f = fixture();
    await f.sync('task-1', f.reminder);
    f.h.resolveTomatoTaskTarget = async () => null;
    f.h.getReminderAttrsForWrite = async () => null;
    f.h.__loadReminderDeleteIndex = async () => new Set(['task-1--other-generation']);
    vm.runInContext(between('async function __readReminderForDevice(blockId, options = {})', 'const __getReminderDockMeta ='), f.h);
    await f.cleanup([]);
    assert.equal(f.get('task-1').entries[0].id, 300);
    f.h.__loadReminderDeleteIndex = async () => new Set(['task-1--legacy']);
    await f.cleanup([]);
    assert.equal(f.get('task-1'), null);
    assert.deepEqual(f.calls, [['send', 300], ['cancel', 300]]);
});
