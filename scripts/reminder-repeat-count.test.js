'use strict';

const assert = require('node:assert/strict');
const fs = require('./i18n-source-fixture');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'tomato.js'), 'utf8');
const countStart = source.indexOf('const __normalizeReminderMaxOccurrences =');
const countEnd = source.indexOf('const __normalizeReminderRepeatMode =', countStart);
const weekdayStart = source.indexOf('const __normalizeReminderWeekdays =');
const weekdayEnd = source.indexOf('const __getReminderWeekdaysLabel =', weekdayStart);
const scheduleStart = source.indexOf('const __getReminderMondayStart = (');
const scheduleEnd = source.indexOf('const __collectReminderOccurrencesInRange = (', scheduleStart);
assert.ok(countStart >= 0 && countEnd > countStart, 'count helper block must remain extractable');
assert.ok(weekdayStart >= 0 && weekdayEnd > weekdayStart, 'weekday normalizer must remain extractable');
assert.ok(scheduleStart >= 0 && scheduleEnd > scheduleStart, 'schedule helper block must remain extractable');

const normalizeDateKey = (value) => {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const pad = (number) => String(number).padStart(2, '0');
        return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
    }
    const match = String(value || '').match(/^\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : '';
};

const normalizeInterval = (value) => {
    const raw = String(value || '').toLowerCase();
    return ['once', 'daily', 'workday', 'weekly', 'monthly', 'yearly'].includes(raw) ? raw : 'once';
};

const buildMonthlyDate = (anchor, monthOffset) => {
    const total = anchor.getFullYear() * 12 + anchor.getMonth() + Number(monthOffset || 0);
    const year = Math.floor(total / 12);
    const month = ((total % 12) + 12) % 12;
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(anchor.getDate(), lastDay));
};

const context = {
    Date,
    Math,
    Number,
    Set,
    String,
    REMINDER_REPEAT_MODE_MANUAL: 'manual',
    REMINDER_REPEAT_MODE_FOLLOW_TASK: 'followTaskRepeat',
    toDateSafe: (value) => value instanceof Date ? new Date(value.getTime()) : new Date(value),
    formatDateKey: normalizeDateKey,
    __normalizeReminderDateKey: normalizeDateKey,
    __normalizeReminderInterval: normalizeInterval,
    __parseTime: (value) => {
        const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
        return match ? { hh: Number(match[1]), mm: Number(match[2]), key: String(value) } : null;
    },
    __getStartDateKey: (reminder) => normalizeDateKey(reminder?.startDate),
    __parseReminderTaskRepeatRule: (value) => value && typeof value === 'object' ? value : null,
    __normalizeReminderCalendarMode: (value) => String(value || 'solar'),
    __getReminderEvery: (reminder) => Math.max(1, Number(reminder?.every) || 1),
    __getReminderMonthlyMode: (reminder) => String(reminder?.monthlyMode || 'date'),
    __getReminderRepeatMode: (reminder) => String(reminder?.repeatMode || 'manual'),
    __doesReminderFollowTaskSchedule: (reminder) => reminder?.repeatMode === 'followTaskRepeat',
    __getReminderFollowTaskAnchorKey: (reminder) => normalizeDateKey(reminder?.taskCompletionTime || reminder?.startDate),
    __getReminderCompletedOccurrences: (reminder) => reminder.completedOccurrences || [],
    __isReminderOccurrenceSuppressed: () => false,
    __isReminderWorkdayOccurrence: (candidate) => candidate.getDay() !== 0 && candidate.getDay() !== 6,
    __buildReminderMonthlyDate: buildMonthlyDate,
    __buildReminderMonthlyWeekdayDate: buildMonthlyDate,
    __normalizeReminderTaskRepeatState: (value) => ({ occurrenceCount: Math.max(1, Number(value?.occurrenceCount) || 1) }),
};
context.globalThis = context;
vm.createContext(context);
const monthCoreStart = source.indexOf('function __createMonthRepeatCore');
const monthCoreEnd = source.indexOf('\n', source.indexOf('const __monthRepeatCore ='));
assert.ok(monthCoreStart >= 0 && monthCoreEnd > monthCoreStart, 'Tomato must embed its own monthly core');
vm.runInContext(source.slice(monthCoreStart, monthCoreEnd), context);
vm.runInContext(source.slice(countStart, countEnd), context);
vm.runInContext(source.slice(weekdayStart, weekdayEnd), context);
vm.runInContext(`${source.slice(scheduleStart, scheduleEnd)}\nthis.__test = { __normalizeReminderMaxOccurrences, __normalizeReminderWeekdays, __getReminderCountEndDate, getNextReminderDateTime, __getNextFollowTaskReminderPreviewDateTime };`, context);

const { __normalizeReminderMaxOccurrences: normalizeMax, __getReminderCountEndDate: getEndDate, __getNextFollowTaskReminderPreviewDateTime: getFollowPreview } = context.__test;
assert.equal(normalizeMax(0), 0);
assert.equal(normalizeMax(999), 200);
assert.deepEqual(Array.from(context.__test.__normalizeReminderWeekdays([], '2026-07-20')), [], 'empty weekday selections must remain empty');
assert.equal(getEndDate({ interval: 'daily', every: 1, startDate: '2026-07-18' }, 1), '2026-07-18');
assert.equal(getEndDate({ interval: 'daily', every: 2, startDate: '2026-07-18' }, 5), '2026-07-26');
assert.equal(getEndDate({ interval: 'weekly', every: 1, startDate: '2026-07-18' }, 3), '2026-08-01');
assert.equal(getEndDate({ interval: 'weekly', every: 1, weekdays: [1, 3, 5], startDate: '2026-07-20' }, 5), '2026-07-29');
assert.equal(getEndDate({ interval: 'weekly', every: 2, weekdays: [1, 3], startDate: '2026-07-20' }, 3), '2026-08-03');
assert.equal(getEndDate({ interval: 'monthly', every: 1, monthlyMode: 'date', calendarMode: 'solar', startDate: '2026-01-31' }, 3), '2026-03-31');

const exhaustedFollow = {
    enabled: true,
    repeatMode: 'followTaskRepeat',
    interval: 'once',
    times: ['09:00'],
    startDate: '2026-07-18',
    taskCompletionTime: '2026-07-18',
    taskRepeatRule: { enabled: true, type: 'daily', every: 1, maxOccurrences: 3, until: '', anchorDate: '2026-07-18' },
    taskRepeatState: { occurrenceCount: 3 },
};
assert.equal(getFollowPreview(exhaustedFollow, new Date('2026-07-18T09:01:00')), null, 'follow preview must stop at the task count limit');

const weeklyNext = context.__test.getNextReminderDateTime({
    enabled: true,
    repeatMode: 'manual',
    interval: 'weekly',
    every: 1,
    weekdays: [1, 3, 5],
    startDate: '2026-07-20',
    times: ['09:00'],
}, new Date('2026-07-20T10:00:00'));
assert.equal(normalizeDateKey(weeklyNext), '2026-07-22', 'weekly recurrence must use the next selected weekday');

const emptyWeeklyNext = context.__test.getNextReminderDateTime({
    enabled: true,
    repeatMode: 'manual',
    interval: 'weekly',
    every: 1,
    weekdays: [],
    startDate: '2026-07-20',
    times: ['09:00'],
}, new Date('2026-07-20T10:00:00'));
assert.equal(normalizeDateKey(emptyWeeklyNext), '2026-07-27', 'empty weekday recurrence must follow the start date weekday');

assert.match(source, /endCountInput\.max = '200'/, 'dialog count input must cap at 200');
assert.match(source, /option value="count"/, 'dialog must expose count ending as a separate mode');
assert.match(source, /__normalizeReminderMaxOccurrences\(reminder\?\.maxOccurrences\)/, 'schedule signature must include the count limit');
assert.match(source, /\[\[1, '一'\], \[2, '二'\], \[3, '三'\], \[4, '四'\], \[5, '五'\], \[6, '六'\], \[0, '日'\]\]/, 'dialog must render Monday-first weekday controls');
assert.doesNotMatch(source, /selectedWeekdays\.length <= 1/, 'dialog must allow clearing every weekday');

const monthReminder = { enabled: true, interval: 'monthly', every: 2, monthlyMode: 'date', calendarMode: 'solar', monthDays: [10, 11], startDate: '2026-09-10', times: ['09:00', '18:00'] };
assert.equal(getEndDate(monthReminder, 5), '2027-01-10', 'counts are occurrences, not months or reminder times');
assert.equal(normalizeDateKey(context.__test.getNextReminderDateTime(monthReminder, new Date('2026-09-10T19:00:00'))), '2026-09-11');
assert.equal(normalizeDateKey(context.__test.getNextReminderDateTime(monthReminder, new Date('2026-09-11T19:00:00'))), '2026-11-10');
const sameDay = context.__test.getNextReminderDateTime(monthReminder, new Date('2026-09-10T10:00:00'));
assert.equal(sameDay.getHours(), 18, 'later reminder times must remain on the same selected date');
assert.equal(getEndDate({ ...monthReminder, every: 1, startDate: '2026-01-31', monthDays: [31, -1] }, 3), '2026-03-31');
assert.equal(getEndDate({ ...monthReminder, every: 1, startDate: '2026-01-31', monthDays: [31] }, 3), '2026-05-31');
const followMonthly = { ...monthReminder, interval: 'once', repeatMode: 'followTaskRepeat', taskCompletionTime: '2026-09-10', taskRepeatRule: { enabled: true, type: 'monthly', every: 2, monthDays: [10, 11], monthlyMode: 'date', calendarMode: 'solar', anchorDate: '2026-09-10' } };
assert.equal(normalizeDateKey(getFollowPreview(followMonthly, new Date('2026-09-10T19:00:00'))), '2026-09-11');
const limitedFollowMonthly = { ...followMonthly, taskRepeatRule: { ...followMonthly.taskRepeatRule, maxOccurrences: 2 }, taskRepeatState: { occurrenceCount: 1 } };
assert.equal(normalizeDateKey(getFollowPreview(limitedFollowMonthly, new Date('2026-09-10T19:00:00'))), '2026-09-11');
assert.equal(getFollowPreview(limitedFollowMonthly, new Date('2026-09-11T19:00:00')), null, 'monthly follow preview must not advance beyond the remaining count');
context.__isReminderOccurrenceBeforeScheduleEffectiveAt = () => false;
const lastStart = source.indexOf('const __getLastDueReminderDateTime =');
const lastEnd = source.indexOf('const __getSessionNotifiedSet =', lastStart);
vm.runInContext(source.slice(lastStart, lastEnd) + '\nthis.getLastMonthly = __getLastDueReminderDateTime;', context);
assert.equal(normalizeDateKey(context.getLastMonthly(monthReminder, new Date('2026-10-15T10:00:00'))), '2026-09-11');
assert.equal(context.getLastMonthly(monthReminder, new Date('2026-09-10T08:00:00')), null);
const weekReminder = { ...monthReminder, every: 1, monthlyMode: 'weekday', monthWeek: { ordinal: -1, weekday: 5 } };
assert.equal(normalizeDateKey(context.__test.getNextReminderDateTime(weekReminder, new Date('2026-09-10T19:00:00'))), '2026-09-25');
assert.equal(getEndDate(weekReminder, 3), '2026-11-27');
assert.equal(normalizeDateKey(context.getLastMonthly(weekReminder, new Date('2026-10-31T19:00:00'))), '2026-10-30');
assert.equal(context.tmRepeatCore, undefined, 'Tomato monthly recurrence must work without Task Horizon');
assert.equal(context.tmMonthRepeat, undefined, 'Tomato must not rely on a globally loaded monthly module');
assert.doesNotMatch(source, /monthly-repeat\.js/);
for (const [fields, after, expected] of [
    [{ type: 'daily', every: 1 }, '2026-09-30', '2026-10-01'],
    [{ type: 'daily', every: 2 }, '2026-09-30', '2026-10-02'],
    [{ type: 'weekly', every: 1, weekdays: [3, 5] }, '2026-09-28', '2026-09-30'],
    [{ type: 'workday', every: 1 }, '2026-10-02', '2026-10-05'],
    [{ type: 'monthly', every: 1, monthDays: [28, 30] }, '2026-09-30', '2026-10-28'],
    [{ type: 'yearly', every: 1 }, '2026-09-28', '2027-09-28'],
]) {
    const checkin = { ...followMonthly, times: ['09:00'], taskRepeatRule: { enabled: true, trigger: 'checkin', anchorDate: '2026-09-28', ...fields }, taskRepeatState: { occurrenceCount: 200 } };
    const at = new Date(`${after}T19:00:00`);
    assert.equal(normalizeDateKey(context.__test.getNextReminderDateTime(checkin, at)), expected, `check-in reminders progress without completion: ${fields.type}`);
    assert.equal(normalizeDateKey(getFollowPreview(checkin, at)), expected);
    assert.equal(normalizeDateKey(context.getLastMonthly(checkin, new Date(`${expected}T10:00:00`))), expected);
}
const singleCheckin = { ...followMonthly, times: ['09:00'], taskRepeatRule: { enabled: true, trigger: 'checkin', type: 'weekly', every: 1, weekdays: [3, 5], anchorDate: '2026-09-28', maxOccurrences: 1 } };
assert.equal(normalizeDateKey(context.__test.getNextReminderDateTime(singleCheckin, new Date('2026-09-28T10:00:00'))), '2026-09-30');
assert.equal(context.__test.getNextReminderDateTime(singleCheckin, new Date('2026-09-30T10:00:00')), null, 'limits count scheduled days, not completed check-ins');

// Every-N-days reminders count calendar days, so a DST change must not shift the series.
// Kept last: the time zone override applies to the rest of the process.
process.env.TZ = 'America/New_York';
const everyThreeDays = { enabled: true, interval: 'daily', every: 3, times: ['09:00'], startDate: '2026-03-01' };
for (const [day, expected] of [['2026-03-07', '2026-03-07'], ['2026-03-09', '2026-03-10'], ['2026-03-10', '2026-03-10'], ['2026-03-11', '2026-03-13']]) {
    assert.equal(normalizeDateKey(context.__test.getNextReminderDateTime(everyThreeDays, new Date(`${day}T08:00:00`))), expected, `daily interval across DST from ${day}`);
}
assert.equal(normalizeDateKey(context.getLastMonthly(everyThreeDays, new Date('2026-03-12T08:00:00'))), '2026-03-10', 'last due occurrence across DST');
console.log('reminder repeat count tests passed');
