'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const index = read('index.js');
const tomato = read('tomato.js');
const between = (start, end) => {
    const a = tomato.indexOf(start), b = tomato.indexOf(end, a + start.length);
    assert.ok(a >= 0 && b > a, start);
    return tomato.slice(a, b);
};

function harness() {
    const jobs = new Map(), files = new Map(), calls = [], errors = [];
    let id = 0;
    const c = vm.createContext({
        module: {}, require: () => ({ Plugin: class {} }), console: { warn: (...args) => errors.push(args) },
        setTimeout(fn) { jobs.set(++id, fn); return id; }, clearTimeout(key) { jobs.delete(key); },
        fetch: async (url, {body}) => {
            assert.equal(url, '/api/file/getFile');
            const name = JSON.parse(body).path.split('/').pop();
            calls.push(name);
            const value = files.get(name);
            return { ok: value != null, status: value == null ? 404 : 200, text: async () => JSON.stringify(value) };
        },
    });
    vm.runInContext(index, c);
    const plugin = new c.module.exports();
    plugin._scriptController = new AbortController();
    c.__tomatoPluginInstance = plugin;
    c.__dockTomato = {};
    const run = async () => {
        const [key, fn] = Array.from(jobs)[0];
        jobs.delete(key);
        await fn();
    };
    return { c, plugin, files, jobs, run, calls, errors };
}

test('sync, overwrite and legacy notifications coalesce without reloading the plugin', async () => {
    const { c, plugin, jobs, run, errors } = harness();
    const busy = Promise.withResolvers();
    let count = 0;
    c.__dockTomato.refreshSyncedData = async () => { count++; await busy.promise; };
    plugin.onDataChanged('sync');
    plugin.onDataChanged('overwrite');
    plugin.onDataChanged();
    assert.equal(jobs.size, 1);
    const first = run();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(count, 1);
    plugin.onDataChanged('sync');
    plugin.onDataChanged('sync');
    assert.equal(jobs.size, 0);
    busy.resolve();
    await first;
    assert.equal(jobs.size, 1);
    await run();
    assert.equal(count, 2);
    assert.deepEqual(errors, []);
    plugin.onDataChanged();
    plugin.onunload();
    assert.equal(jobs.size, 0);
});

function runtime() {
    const h = harness();
    const { c, files } = h;
    const effects = [];
    Object.assign(c, {
        __tomatoDestroyed: false, __tomatoInitPromise: Promise.resolve(), __tomatoTimerReady: true, lastSyncedHistoryIdentity: null,
        __tomatoFileTextCache: new Map(), __tomatoFileWriteQueues: new Map(),
        SETTINGS_FILE_PATH: 'settings', FOCUS_TIME_SETTINGS_PATH: 'focus', WORK_BACKGROUND_PLAYLIST_PATH: 'playlist',
        REMINDER_SETTINGS_PATH: 'reminder', HISTORY_INDEX_FILE_PATH: 'index', SYNC_FILE_PATH: 'timer',
        Logger: { info() {}, warn() {}, debug() {} }, safeJsonParse: JSON.parse,
        document: { getElementById: () => null }, userSettings: {main: {defaultTomatoTime: 25}, sync: {enabled: true}},
        audioSettings: {}, focusTimeSettings: {}, reminderSettings: {enabled: false}, DEFAULT_REMINDER_SETTINGS: {}, reminderCheckTimer: null,
        isSyncEnabled: () => c.userSettings.sync.enabled, isRemindersGloballyEnabled: () => true,
        ensureAudioSettingsDefaults: () => c.userSettings.audioSettings || {}, ensureUserSettings() {}, readWorkBackgroundPlaylistBackup: () => null,
        isRunning: false, isTimerPaused: true, timerMode: 'countdown', remainingSeconds: 100, currentDuration: 25,
        __getDefaultTomatoTimeMinutes: () => c.userSettings.main.defaultTomatoTime,
        TransitionExecutor: { _tail: Promise.resolve() }, prepareCanonicalStateForSync: s => s, cloneSyncState: s => ({ ...s }),
        isMobileDevice: () => false,
    });
    for (const key of ['invalidateHistoryReadCache', 'markTimelineHistoryDirty', 'notifyHistoryRecordsChanged',
        'refreshHistoryDialogIfOpen', 'updateTimelineBar', 'updateDisplay', 'updateRoutineButtonRunningHighlight',
        'refreshReminderDockPanel', 'startTimelineLoop', 'startReminderCheck', 'stopReminderCheck', 'applyDesktopStatusBarTimerVisibility',
        'applyFocusModeDimOpacity', '__publishTomatoFocusModeState', '__publishTomatoDefaultDuration', 'refreshDockTomatoFocusAPI']) {
        c[key] = () => { effects.push(key); };
    }
    vm.runInContext([
        between('    async function __tomatoGetFileText(', '    async function __tomatoSelectStoragePaths'),
        between('    function compareSyncStateVersions(', '    const SyncManager ='),
        between('    function historyIndexIdentity(', '    async function assertHistoryIndexCommitAllowed('),
        'this.SyncManager = {', between('        async loadFromCloud(', '        async saveToCloud('),
        between('        async applyRemote(', '        startPolling()'), '};',
        between('    async function refreshSyncedData(', '    async function softReloadOnResume('),
        'this.__dockTomato.refreshSyncedData = refreshSyncedData;',
    ].join('\n'), c);
    Object.assign(c.SyncManager, {
        localState: {status: 'PAUSED', lastModifiedTime: 10, sequenceId: 4},
        getState() { return this.localState; }, onStateChange: state => effects.push(state.status),
        saveToCloud() { effects.push('unexpected write'); },
        startPolling() { effects.push('startPolling'); }, stopPolling() { effects.push('stopPolling'); },
    });
    files.set('index', {revision: 1, shards: {2026: {hash: 'A'}}});
    files.set('timer', {status: 'IDLE', lastModifiedTime: 5, sequenceId: 10});
    return { ...h, effects };
}

test('refresh keeps a paused timer and newer local version; accepts newer remote transitions only once', async () => {
    const { c, plugin, files, run, effects, errors } = runtime();
    files.set('settings', {main: {defaultTomatoTime: 35}});
    files.set('focus', {groups: [{id: 'work'}]});
    plugin.onDataChanged('sync');
    await run();
    assert.deepEqual(errors, []);
    assert.equal(c.userSettings.main.defaultTomatoTime, 35);
    assert.equal(c.focusTimeSettings.groups[0].id, 'work');
    assert.equal(c.remainingSeconds, 100);
    assert.equal(c.SyncManager.localState.status, 'PAUSED');
    assert.ok(effects.includes('markTimelineHistoryDirty'));
    files.set('timer', {status: 'RUNNING', lastModifiedTime: 20, sequenceId: 1});
    plugin.onDataChanged('overwrite');
    await run();
    assert.equal(effects.filter(x => x === 'markTimelineHistoryDirty').length, 1);
    files.set('index', {revision: 1, shards: {2026: {hash: 'B'}}});
    plugin.onDataChanged();
    await run();
    assert.equal(effects.filter(x => x === 'markTimelineHistoryDirty').length, 2);
    assert.equal(effects.filter(x => x === 'RUNNING').length, 1);
    assert.ok(!effects.includes('unexpected write'));
    assert.deepEqual(errors, []);
});

test('waits for startup and ignores late results after disposal', async () => {
    const { c, plugin, run, effects, calls } = runtime();
    const init = Promise.withResolvers();
    c.__tomatoInitPromise = init.promise;
    plugin.onDataChanged('sync');
    const first = run();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!calls.includes('timer'));
    plugin.onunload();
    init.resolve();
    await first;
    assert.deepEqual(effects, []);
});

test('does not replace open settings, queued edits, or a pending local playlist', async () => {
    const { c, plugin, files, run, errors, calls } = runtime();
    c.document.getElementById = id => id === 'tomato-settings-dialog' ? {} : null;
    c.__tomatoFileWriteQueues.set('focus', Promise.resolve());
    files.set('settings', {main: {defaultTomatoTime: 45}});
    files.set('focus', {groups: [{id: 'incoming'}]});
    files.set('playlist', [{filename: 'remote'}]);
    plugin.onDataChanged('overwrite');
    await run();
    assert.equal(c.userSettings.main.defaultTomatoTime, 25);
    assert.ok(!calls.includes('focus'));
    c.document.getElementById = () => null;
    c.readWorkBackgroundPlaylistBackup = () => ({pending: true, playlist: [{filename: 'local'}]});
    plugin.onDataChanged('sync');
    await run();
    assert.equal(c.userSettings.main.defaultTomatoTime, 45);
    assert.equal(c.audioSettings.workBackgroundPlaylist[0].filename, 'local');
    assert.deepEqual(errors, []);
});

test('does not poll while disabled, and rechecks the local version after pending timer operations', async () => {
    const { c, plugin, files, calls, effects, run, errors } = runtime();
    files.set('settings', {sync: {enabled: false}});
    plugin.onDataChanged('sync');
    await run();
    assert.ok(effects.includes('stopPolling'));
    assert.ok(!calls.includes('timer'));
    const local = Promise.withResolvers();
    c.TransitionExecutor._tail = local.promise;
    files.set('settings', {sync: {enabled: true}});
    files.set('timer', {status: 'RUNNING', sequenceId: 5, lastModifiedTime: 40});
    plugin.onDataChanged('sync');
    const job = run();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(calls.includes('timer'));
    c.SyncManager.localState = {status: 'PAUSED', lastModifiedTime: 41, sequenceId: 6};
    local.resolve();
    await job;
    assert.ok(effects.includes('startPolling'));
    assert.ok(!effects.includes('RUNNING'));
    assert.ok(!effects.includes('unexpected write'));
    assert.deepEqual(errors, []);
});

test('does not re-read unchanged history or fetch any history shard; aborted reads cannot update state', async () => {
    const { c, plugin, run, effects, calls, errors } = runtime();
    c.lastSyncedHistoryIdentity = c.historyIndexIdentity({revision: 1, shards: {2026: {hash: 'A'}}});
    plugin.onDataChanged('sync');
    await run();
    assert.deepEqual(effects, []);
    assert.deepEqual(calls.sort(), ['focus', 'index', 'playlist', 'reminder', 'settings', 'timer', 'tomato-main-settings.json']);
    const remote = Promise.withResolvers();
    c.SyncManager.loadFromCloud = () => remote.promise;
    plugin.onDataChanged('overwrite');
    const job = run();
    await new Promise(resolve => setImmediate(resolve));
    plugin.onunload();
    remote.resolve({status: 'RUNNING', lastModifiedTime: 100, sequenceId: 7});
    await job;
    assert.deepEqual(effects, []);
    assert.deepEqual(errors, []);
});
