'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./i18n-vm-fixture');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '../tomato.js'), 'utf8');
function between(from, to) {
    const start = source.indexOf(from), end = source.indexOf(to, start + 1);
    assert.ok(start >= 0 && end > start, from);
    return source.slice(start, end);
}
test('round changes wait for the task journal and a confirmed attribute write', async () => {
    const draft = { taskBlockId: 'task' };
    const operation = { status: 'committed', transitionId: 'op', accountingDrafts: [draft] };
    const journal = { snapshot: { operations: [operation, { ...operation, transitionId: 'other', accountingDrafts: [{ taskBlockId: 'other' }] }] } };
    const ledger = { entries: { test: { ...draft, status: 'pending' } } };
    const context = vm.createContext({ TimerJournal: journal, cloneSyncState: structuredClone, __tomatoDestroyed: false,
        AccountingRepository: { readLedger: async () => ledger } });
    vm.runInContext('this.executor = { ' + between('        async flushProjections(', '        async projectOperation(') + ' };', context);
    const executor = context.executor;
    executor._projections = new Map();
    executor.scheduleProjections = () => {};
    executor.projectOperation = async op => { assert.equal(op.transitionId, 'op'); journal.snapshot.operations.shift(); };
    assert.equal(await executor.confirmTaskAccounting('task'), false);
    ledger.entries.test.status = 'applied';
    assert.equal(await executor.confirmTaskAccounting('task'), true);
    journal.snapshot.operations.push(operation);
    executor._projections.set('op', Promise.resolve().then(() => journal.snapshot.operations.pop()));
    assert.equal(await executor.confirmTaskAccounting('task'), true);
    assert.equal(journal.snapshot.operations.length, 1);
});
const production = [
    between('    async function getTomatoBlockAttrs(', '    function getManagedTomatoTaskAttrKeys('),
    between('    async function readCanonicalTomatoTaskAttrs(', '    function getTomatoAccountingPolicy('),
    between('    function getAccountingProjectionDeltas(', '    const TransitionExecutor = {'),
    between('    async function updateTaskBlockTomatoTime(', '    function normalizeTaskBlockTomatoCountValue('),
    'this.repo = AccountingRepository;',
].join('\n');
function harness(mode) {
    let ledger = { entries: {}, totals: {}, aggregates: {}, baselines: {} };
    const attrs = mode === 'empty' ? {} : { 'custom-tomato-minutes': '75.00', 'custom-tomato-applied-records': '["v2:old"]' };
    const missing = mode === 'missing-block' || mode === 'missing-block-unmigrated';
    const control = { fail: true, reads: 0, writes: 0, blockChecks: 0, missing, attrs, notices: [], get ledger() { return ledger; } };
    const config = { enabled: true, enableHourAttr: false, enableMinuteAttr: true, enableCountAttr: false };
    const context = vm.createContext({
        userSettings: { taskBlockTomatoTime: config }, ensureTaskBlockTomatoTimeConfig: () => config,
        ensureTomatoTaskAttrsMigrated: async () => !(missing && mode === 'missing-block-unmigrated'), Logger: { info() {}, warn() {}, error() {} },
        cloneSyncState: structuredClone, __tomatoDestroyed: false, ACCOUNTING_RETRY_BASE_DELAY_MS: 30000, ACCOUNTING_RETRY_MAX_DELAY_MS: 300000,
        setTimeout: callback => (control.tick = callback), showToast: message => control.notices.push(message),
        postJSON: async (url, body) => {
            if (url.endsWith('/checkBlockExist')) {
                control.blockChecks++;
                return { ok: true, data: { code: 0, data: !control.missing } };
            }
            const reading = url.endsWith('/getBlockAttrs');
            if (reading) control.reads++;
            if (reading && control.fail) {
                if (mode === 'http503' || (mode === 'lost-ack' && control.writes)) return { ok: false, status: 503 };
                if (mode === 'code-1' || (mode === 'second-read' && control.reads === 2)) return { ok: true, data: { code: -1, data: null } };
                if (mode === 'reject') throw Error('offline');
                if (mode === 'invalid-200') return { ok: true, data: { code: 0, data: [] } };
            }
            if (!reading) {
                if (control.missing) return { ok: true, data: { code: -1, msg: 'tree not found', data: null } };
                if (mode === 'write-fail' && control.fail) return { ok: false };
                control.writes++;
                Object.assign(attrs, body.attrs);
                if (mode === 'lost-ack' && control.fail) throw Error('timeout');
            }
            return { ok: true, data: { code: 0, data: reading ? structuredClone(attrs) : null } };
        },
    });
    vm.runInContext(production, context);
    control.repo = Object.assign(context.repo, {
        _enqueue: async fn => fn(), readLedger: async () => structuredClone(ledger),
        writeLedger: async next => { ledger = structuredClone(next); return true; },
    });
    control.effect = { kind: 'duration', effectId: 'test', taskBlockId: 'task', attrHostId: 'task', durationMs: 1500000,
        policy: { enabled: mode !== 'disabled', tomatoSpentAttrMode: 'minutes' }, policyHash: 'demo', timerMode: 'countdown' };
    return control;
}
for (const mode of ['missing-block', 'missing-block-unmigrated']) {
    test(`deleted task block retires the pending settlement: ${mode}`, async () => {
        const c = harness(mode);
        const [result] = await c.repo.applyQueue([c.effect]);
        assert.equal(c.ledger.entries.test?.status, 'skipped');
        assert.equal(c.ledger.entries.test?.skipReason, 'target-block-missing');
        assert.equal(result.durable, true);
        assert.ok(c.blockChecks > 0, 'must check whether the target block still exists');
        assert.equal(c.tick, undefined, 'a retired settlement must not schedule another retry');
        assert.equal((await c.repo.retryPending()).pending, false);
        const again = await c.repo.applyEffect(c.effect);
        assert.equal(again.duplicate, true);
        assert.equal(c.ledger.entries.test?.status, 'skipped');
        assert.equal(c.writes, 0);
    });
}
for (const mode of ['ok', 'empty', 'http503', 'code-1', 'reject', 'write-fail', 'disabled', 'second-read', 'invalid-200', 'lost-ack']) {
    test(`settlement and replay: ${mode}`, async () => {
        const c = harness(mode);
        const [result] = await c.repo.applyQueue([c.effect]);
        const first = mode === 'disabled' ? 'skipped' : ['ok', 'empty'].includes(mode) ? 'applied' : 'pending';
        assert.equal(c.ledger.entries.test?.status, first);
        if (first === 'pending') {
            assert.equal(result.durable, true);
            if (mode !== 'lost-ack') assert.equal(c.writes, 0);
        }
        c.fail = false;
        assert.equal((await c.repo.retryPending()).pending, false);
        assert.equal((await c.repo.applyEffect(c.effect)).duplicate, true);
        assert.equal(c.writes, mode === 'disabled' ? 0 : 1);
        if (mode === 'ok') assert.equal(c.reads, 2, 'no extra post-write read after confirmed increments');
        assert.equal(c.attrs['custom-tomato-minutes'], mode === 'empty' ? '25.00' : mode === 'disabled' ? '75.00' : '100.00');
        if (mode !== 'empty') assert.ok(JSON.parse(c.attrs['custom-tomato-applied-records']).includes('v2:old'));
    });
}
test('long delays surface only one notice per retry episode', async () => {
    const c = harness('http503');
    await c.repo.applyQueue([c.effect]);
    assert.equal(c.notices.length, 0);
    for (let i = 0; i < 6; i++) await c.tick();
    assert.equal(c.notices.length, 1);
    c.fail = false;
    await c.tick();
    assert.equal(c.ledger.entries.test.status, 'applied');
});
