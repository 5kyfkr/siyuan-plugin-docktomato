'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'tomato.js'), 'utf8');
const normalizeStart = source.indexOf('const __normalizeReminderScheduleRecordLedger =');
const normalizeEnd = source.indexOf('let __legacyReminderScheduleReconcileFlight', normalizeStart);
assert.ok(normalizeStart >= 0 && normalizeEnd > normalizeStart, 'reminder schedule record normalization must remain extractable');

const nowMs = Date.parse('2026-07-30T00:00:00Z');
const retentionMs = 30 * 24 * 60 * 60 * 1000;
const context = vm.createContext({
    Array,
    Date,
    Number,
    Set,
    String,
    REMINDER_DEVICE_SCHEDULE_RECORD_RETENTION_MS: retentionMs,
    __sanitizeReminderNotificationSchedules: (value) => value || {},
});
vm.runInContext(source.slice(normalizeStart, normalizeEnd) + '\nthis.normalizeLedger = __normalizeReminderScheduleRecordLedger;', context);

const ledger = context.normalizeLedger({
    records: [
        {
            entityId: 'expired-task',
            retainedAtMs: nowMs - retentionMs - 1,
            notificationSchedules: { mobile: { entries: [{ id: 1 }] } },
        },
        {
            entityId: 'active-task',
            retainedAtMs: nowMs - retentionMs + 1,
            notificationSchedules: { mobile: { entries: [{ id: 2 }] } },
        },
        {
            entityId: 'canceled-task',
            retainedAtMs: nowMs - 1000,
            notificationSchedules: {
                mobile: {
                    status: 'canceled',
                    canceledAt: '2026-07-29T00:00:00Z',
                    entries: [{ id: 3 }],
                },
            },
        },
    ],
}, nowMs);

assert.deepEqual(
    Array.from(ledger.records, (record) => record.entityId),
    ['active-task', 'canceled-task'],
    'only records older than 30 days may be pruned',
);
assert.equal(ledger.records[1].notificationSchedules.mobile.status, 'canceled', 'canceled metadata must remain until retention expires');

const compatibility = source.slice(normalizeEnd, source.indexOf('const __listReminderOccurrencesForSubscription', normalizeEnd));
assert.match(compatibility, /record\.notificationSchedules\?\.\[SYNC_DEVICE_ID\]/);
assert.doesNotMatch(compatibility, /__tomatoPutFileText|__tomatoRemoveFile|saveBlockReminder/,
    'the shared legacy ledger is read-only during compatibility');
console.log('legacy reminder schedule retention and compatibility tests passed');
