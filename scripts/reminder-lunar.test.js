'use strict';
// Lunar dates of standalone reminders: table conversion, month-end and leap-month rules, time zone independence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'tomato.js'), 'utf8');
const cut = (from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} must remain extractable`);
    return source.slice(start, end);
};
const noon = (key) => new Date(`${key}T12:00:00`);
const dateKey = (date) => date ? [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-') : '';
const context = vm.createContext({ Date, Intl, Math, Number, String,
    toDateSafe: (value) => value instanceof Date ? new Date(value.getTime()) : new Date(value) });
vm.runInContext(cut('const __REMINDER_LUNAR_MONTH_TEXT_MAP', 'const __REMINDER_LUNAR_MONTH_LABELS')
    + cut('const __getReminderLunarMonthIndex', 'const __normalizeReminderTaskRepeatTrigger')
    + '\nthis.lunar = { info: __getReminderLunarDateInfo, yearly: __findReminderNextLunarYearlyDate, monthly: __findReminderNextLunarMonthlyDate };', context);
const { info, yearly, monthly } = context.lunar;
const lunarDay = (key) => { const value = info(noon(key)); return `${value.relatedYear}-${value.isLeap ? 'L' : ''}${value.month}-${value.day}`; };

// Public festival dates, including ones after a leap month and the 2027 New Year that ICU places a day late.
const festivals = [
    ['2024-01-18', '2023-12-8'], ['2023-03-22', '2023-L2-1'], ['2025-05-31', '2025-5-5'], ['2025-10-06', '2025-8-15'],
    ['2025-10-29', '2025-9-9'], ['2026-06-19', '2026-5-5'], ['2026-09-25', '2026-8-15'], ['2027-02-06', '2027-1-1'],
    ['2028-05-28', '2028-5-5'], ['2028-08-26', '2028-7-7'], ['2028-10-03', '2028-8-15'], ['2029-02-13', '2029-1-1'],
];
for (const [key, expected] of festivals) assert.equal(lunarDay(key), expected, `lunar date of ${key}`);

function chain(find, anchorKey, steps) {
    const out = [anchorKey];
    for (let i = 0; i < steps; i += 1) out.push(dateKey(find(noon(out[out.length - 1]), { anchorDate: noon(anchorKey), every: 1 })));
    return out;
}
assert.deepEqual(chain(yearly, '2024-02-09', 3), ['2024-02-09', '2025-01-28', '2026-02-16', '2027-02-05'],
    'a yearly reminder on lunar 12-30 uses the last day of a 29-day month instead of skipping the year');
assert.deepEqual(chain(yearly, '2025-07-25', 2), ['2025-07-25', '2026-07-14', '2027-07-04'],
    'a yearly reminder anchored in a leap month uses the regular month in other years');
assert.deepEqual(chain(monthly, '2026-01-18', 3), ['2026-01-18', '2026-02-16', '2026-03-18', '2026-04-16'],
    'a monthly reminder on lunar day 30 uses the last day of a 29-day month');
assert.deepEqual(chain(monthly, '2028-05-24', 2), ['2028-05-24', '2028-07-22', '2028-08-20'],
    'a monthly reminder outside a leap month does not fire in the leap month');

// The conversion counts calendar days, so it must not depend on the local UTC offset or DST.
// Kept last: the time zone override applies to the rest of the process.
for (const zone of ['Asia/Hong_Kong', 'Asia/Singapore', 'America/New_York', 'Europe/London']) {
    process.env.TZ = zone;
    for (const [key, expected] of festivals) assert.equal(lunarDay(key), expected, `lunar date of ${key} in ${zone}`);
}
console.log('reminder lunar table, month-end, leap-month and time zone tests passed');
