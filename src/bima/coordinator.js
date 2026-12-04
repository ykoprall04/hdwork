'use strict';

const {randomUUID} = require('node:crypto');
const {BATCH_SIZE, settings, validWorkorder, windowFor} = require('./contract');

const HEARTBEAT_MS = 25_000;
const CYCLE_MS = 8 * 60_000;
const NO_VALID_IDENTIFIERS = 'NO_VALID_IDENTIFIERS';
const runnerStates = new Set(['CLOSED','STARTING','LOGIN_REQUIRED','READY','BROWSER_FAILED','ACCESS_DENIED','RATE_LIMITED']);
const failureCodes = new Set([
  'LOGIN_REQUIRED','BROWSER_FAILED','RATE_LIMITED','ACCESS_DENIED','UPSTREAM_HTTP','UPSTREAM_HTML',
  'UPSTREAM_APPLICATION','INVALID_PAGINATION','INVALID_WORKORDER','INVALID_REQUEST','SEARCH_TIMEOUT',
  'CONTROL_UNAVAILABLE','CYCLE_TIMEOUT','PUBLISH_FAILED'
]);

function reject(statusCode, publicMessage) {
  throw Object.assign(new Error('BIMA_REQUEST_REJECTED'), {statusCode, publicMessage});
}

function validateResult(result, keys) {
  const coverage = result?.coverage;
  if (!keys.length || !coverage || typeof coverage !== 'object' || Array.isArray(coverage) ||
      Object.keys(coverage).length !== keys.length || !Number.isSafeInteger(result.requests)) reject(400);
  let found = 0, totalWO = 0, minimumRequests = 0;
  const seen = new Set();
  for (let offset = 0; offset < keys.length; offset += BATCH_SIZE) {
    let count = 0;
    for (const key of keys.slice(offset, offset + BATCH_SIZE)) {
      const rows = coverage[key];
      if (!Array.isArray(rows)) reject(400);
      if (rows.length) found++;
      for (const row of rows) {
        if (!validWorkorder(row) || seen.has(row.number) || Object.keys(row).length !== 3) reject(400);
        seen.add(row.number);
      }
      count += rows.length;
    }
    totalWO += count;
    minimumRequests += Math.max(1, Math.ceil(count / 10));
  }
  if (result.requests !== minimumRequests) reject(400);
  return {found, missing: keys.length - found, totalWO, requests: result.requests, pages: result.requests};
}

function createCoordinator(store, clock = Date.now) {
  let runner, cycle, loginRequested = false, syncRequested = false;
  let lastCycleAt = 0, finishedId, resumeAfterLogin = false;
  let queue = Promise.resolve();

  function serialize(fn) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  }
  function online(now) { return runner && now - runner.lastSeen < HEARTBEAT_MS; }
  function nextDue(state, now, window) {
    const retryAt = state.failure === NO_VALID_IDENTIFIERS && syncRequested ? 0 : state.retryAt;
    if (state.failure && retryAt) return retryAt;
    const last = Math.max(lastCycleAt, state.completedAt || 0);
    const due = syncRequested || resumeAfterLogin || state.failure === 'ACCESS_RESUMED' || last < window.start ? now : last + state.config.interval * 60_000;
    return Math.max(due, retryAt);
  }
  async function expire(state, window, now) {
    if (cycle && (!window.active || now >= cycle.deadline || !online(now))) {
      cycle = null;
      await store.fail(window.active ? 'CYCLE_TIMEOUT' : 'WINDOW_CLOSED', now, window.active ? now + 60_000 : 0);
      return true;
    }
    if (window.active && runner?.state === 'READY' && !online(now) && state.completedAt &&
        (!state.failure || state.failedAt < state.completedAt)) {
      await store.fail('RUNNER_OFFLINE', now, state.retryAt);
      return true;
    }
  }
  function presentation(state, window, now) {
    if (state.failure === 'ACCESS_DENIED') return 'ACCESS_DENIED';
    if (!state.config.enabled) return 'DISABLED';
    if (!window.active) return 'OUTSIDE_HOURS';
    if (!online(now)) return 'WAITING_RUNNER';
    if (runner.state === 'LOGIN_REQUIRED') return 'LOGIN_REQUIRED';
    if (cycle) return 'SYNCING';
    if (state.failure === NO_VALID_IDENTIFIERS) return NO_VALID_IDENTIFIERS;
    if (runner.state === 'BROWSER_FAILED' || (state.failure && state.failure !== 'ACCESS_RESUMED' &&
        (state.failedAt || 0) >= (state.completedAt || 0))) return 'FAILED';
    return runner.state === 'READY' ? 'CONNECTED' : 'WAITING_RUNNER';
  }

  return {
    workStatus(state, now) {
      const completedAt = state.metrics?.requests === 0 ? null : state.completedAt;
      const window = windowFor(state.config, now);
      let status = presentation(state, window, now);
      if (status === 'WAITING_RUNNER') status = online(now) ? 'NOT_SYNCED' : 'FAILED';
      if (status === 'CONNECTED' && !completedAt) status = 'NOT_SYNCED';
      if (status === 'SYNCING' && now >= cycle.deadline) status = 'FAILED';
      return {state: status, completedAt};
    },
    status: () => serialize(async () => {
      let state = await store.state();
      const now = clock(), window = windowFor(state.config, now);
      if (await expire(state, window, now)) state = await store.state();
      const scope = await store.scope();
      const due = nextDue(state, now, window);
      const legacyEmpty = state.metrics?.requests === 0;
      const skippedAt = state.failure === NO_VALID_IDENTIFIERS ? state.failedAt : legacyEmpty && !state.failure ? state.completedAt : null;
      return {
        settings: state.config, state: presentation(state, window, now),
        runner: online(now) ? runner.state : 'OFFLINE',
        scopeOrders: scope.orders, uniqueKeys: scope.keys.length,
        metrics: legacyEmpty ? null : state.metrics, completedAt: legacyEmpty ? null : state.completedAt,
        failedAt: state.failedAt, failure: state.failure, skippedAt,
        nextAt: !state.config.enabled || state.failure === 'ACCESS_DENIED' ? null : !window.active || due >= window.end ? Math.max(window.nextStart,state.retryAt) : due,
        canResume: state.failure === 'ACCESS_DENIED',
        canControl: state.failure !== 'ACCESS_DENIED' && window.active && Boolean(online(now)) && ['READY','LOGIN_REQUIRED'].includes(runner.state) && !cycle && !loginRequested && !syncRequested,
        canSync: scope.keys.length > 0 && state.failure !== 'ACCESS_DENIED' && window.active && Boolean(online(now)) &&
          runner.state === 'READY' && !cycle && !loginRequested && !syncRequested && (now >= state.retryAt || state.failure === NO_VALID_IDENTIFIERS)
      };
    }),
    configure: value => serialize(async () => {
      const config = settings(value);
      await store.configure(config);
      const wasRunning = Boolean(cycle);
      cycle = null;
      if (wasRunning) await store.fail('SETTINGS_CHANGED', clock(), 0);
      loginRequested = syncRequested = resumeAfterLogin = false;
      lastCycleAt = 0;
    }),
    request: action => serialize(async () => {
      if (!['login','sync','resume-access'].includes(action)) reject(404);
      const state = await store.state(), now = clock(), window = windowFor(state.config, now);
      if (action === 'resume-access') {
        if (state.failure !== 'ACCESS_DENIED') reject(409);
        await store.fail('ACCESS_RESUMED', now, state.retryAt);
        syncRequested = true;
        return;
      }
      if (state.failure === 'ACCESS_DENIED') reject(409, 'Akses BIMA perlu ditinjau oleh Super Admin.');
      await expire(state, window, now);
      if (!window.active || !online(now) || !['READY','LOGIN_REQUIRED'].includes(runner.state) || cycle || loginRequested || syncRequested ||
          (action === 'sync' && ((now < state.retryAt && state.failure !== NO_VALID_IDENTIFIERS) || runner.state !== 'READY'))) {
        reject(409, 'Runner belum siap atau sedang bekerja.');
      }
      if (action === 'login') loginRequested = true;
      else {
        if (!(await store.scope()).keys.length) reject(409, 'Tidak ada identifier BIMA valid dalam cakupan.');
        syncRequested = true;
      }
    }),
    poll: input => serialize(async () => {
      if (!/^[a-f0-9-]{36}$/.test(input?.runnerId || '') || !runnerStates.has(input.state)) reject(400);
      let state = await store.state();
      const now = clock(), window = windowFor(state.config, now);
      if (await expire(state, window, now)) state = await store.state();
      if (online(now) && runner.id !== input.runnerId) reject(409);
      const previous = runner?.state;
      runner = {id: input.runnerId, state: input.state, lastSeen: now};
      const denied = input.state === 'ACCESS_DENIED';
      if (denied && state.failure !== 'ACCESS_DENIED') {
        await store.fail('ACCESS_DENIED', now, state.retryAt);
        cycle = null;
        loginRequested = syncRequested = resumeAfterLogin = false;
      }
      if (denied || state.failure === 'ACCESS_DENIED') return {active: false, accessPaused: true};
      if (window.active && !cycle && input.state !== previous) {
        if (input.state === 'BROWSER_FAILED') await store.fail('BROWSER_FAILED', now, Math.max(state.retryAt, now + 30_000));
        if (input.state === 'LOGIN_REQUIRED' && (state.completedAt || previous === 'READY')) {
          await store.fail('LOGIN_REQUIRED', now, state.retryAt);
        }
        if (input.state === 'RATE_LIMITED') {
          const retryAt = Number.isSafeInteger(input.retryAt) && input.retryAt > now ? input.retryAt : now + 600_000;
          await store.fail('RATE_LIMITED', now, Math.max(state.retryAt, retryAt));
          return {active: false};
        }
      }
      if (input.state === 'LOGIN_REQUIRED') resumeAfterLogin = true;
      if (!window.active) {
        loginRequested = syncRequested = resumeAfterLogin = false;
        return {active: false};
      }
      if (!cycle && state.failure === 'RATE_LIMITED' && now < state.retryAt) return {active: false};
      if (input.cycleId && input.cycleId !== cycle?.id) return {active: true, end: window.end, cancel: input.cycleId !== finishedId};
      if (loginRequested && !cycle && ['READY','LOGIN_REQUIRED'].includes(input.state)) {
        loginRequested = false;
        return {active: true, end: window.end, login: true};
      }
      if (input.state === 'READY' && !cycle && !input.cycleId && now >= nextDue(state, now, window)) {
        const scope = await store.scope();
        syncRequested = resumeAfterLogin = false;
        lastCycleAt = now;
        if (!scope.keys.length) {
          await store.fail(NO_VALID_IDENTIFIERS, now, now + state.config.interval * 60_000);
          return {active: true, end: window.end};
        }
        cycle = {id: randomUUID(), owner: runner.id, scope, startedAt: now, deadline: Math.min(window.end, now + CYCLE_MS)};
        return {active: true, end: window.end, job: {id: cycle.id, keys: scope.keys, deadline: cycle.deadline}};
      }
      return {active: true, end: window.end};
    }),
    finish: input => serialize(async () => {
      const state = await store.state(), now = clock(), window = windowFor(state.config, now);
      await expire(state, window, now);
      if (!window.active || !cycle || cycle.id !== input?.cycleId || cycle.owner !== input.runnerId) reject(409);
      const job = cycle;
      finishedId = job.id;
      cycle = null;
      if (input.failure) {
        if (!failureCodes.has(input.failure)) reject(400);
        if (input.failure === 'LOGIN_REQUIRED') {
          runner.state = 'LOGIN_REQUIRED';
          resumeAfterLogin = true;
        }
        if (input.failure === 'ACCESS_DENIED') {
          await store.fail('ACCESS_DENIED', now, state.retryAt);
          loginRequested = syncRequested = resumeAfterLogin = false;
          return;
        }
        const retryAt = Number.isSafeInteger(input.retryAt) && input.failure === 'RATE_LIMITED' ? input.retryAt : 0;
        const delay = input.failure === 'LOGIN_REQUIRED' ? 0 : Math.min(state.config.interval * 60_000, 120_000);
        await store.fail(input.failure, now, Math.max(state.retryAt, retryAt, now + delay));
        return;
      }
      const {scope} = job;
      try {
        const metrics = validateResult(input.result, scope.keys);
        await store.publish(input.result.coverage, {
          ...metrics, orders: scope.orders, uniqueKeys: scope.keys.length, durationMs: now - job.startedAt
        }, now, () => clock() < job.deadline);
      } catch (error) {
        await store.fail('PUBLISH_FAILED', clock(), clock() + 60_000);
        throw error;
      }
    })
  };
}

module.exports = {createCoordinator, validateResult};
