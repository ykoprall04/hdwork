'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {collect, BimaError} = require('./contract');
const {browserConfig, createBrowser} = require('./browser');

const POLL_MS = 2500;
const MAX_RECOVERY_MS = 120_000;

function createRunner({api, browser, clock = Date.now, runnerId = randomUUID(), pause = delay}) {
  let state = 'CLOSED', deadlineTimer, operation, activeJob, recoveryAt = 0, failures = 0;
  let accessDenied = false;
  let closing = Promise.resolve(), stopped = false, generation = 0;

  function closeBrowser() {
    closing = closing.catch(() => {}).then(() => browser.close());
    return closing;
  }

  function cancel() {
    generation++;
    clearTimeout(deadlineTimer);
    activeJob?.controller.abort();
    if (state !== 'CLOSED' || browser.state() !== 'CLOSED') void closeBrowser().catch(() => {});
    state = 'CLOSED';
  }

  function reconcileDeadline(end) {
    clearTimeout(deadlineTimer);
    deadlineTimer = setTimeout(cancel, Math.max(0,end - clock()));
  }

  function startup(action) {
    const attempt = generation;
    operation = (async () => {
      try {
        await action();
        if (attempt !== generation) { await closeBrowser(); return; }
        state = browser.state();
        if (state === 'READY' || state === 'LOGIN_REQUIRED') failures = 0;
      } catch (error) {
        await closeBrowser();
        if (error instanceof BimaError && error.code === 'ACCESS_DENIED') {
          accessDenied = true;
          state = 'ACCESS_DENIED';
          return;
        }
        if (attempt !== generation) return;
        if (error instanceof BimaError && error.code === 'RATE_LIMITED') {
          state = 'RATE_LIMITED';
          recoveryAt = error.retryAt;
          return;
        }
        state = 'BROWSER_FAILED';
        recoveryAt = clock() + Math.min(MAX_RECOVERY_MS, 15_000 * 2 ** Math.min(++failures, 3));
      } finally {
        operation = null;
      }
    })();
    void operation.catch(() => {});
  }

  function begin(job) {
    const controller = new AbortController();
    activeJob = {job, controller};
    const timeout = setTimeout(() => {
      controller.abort();
      void closeBrowser().catch(() => {});
    }, Math.max(0, job.deadline - clock()));
    operation = (async () => {
      let outcome;
      try {
        const allowed = () => !controller.signal.aborted && clock() < job.deadline;
        outcome = {result: await collect(job.keys,
          (batch,page,signal) => browser.search(batch,page,signal,allowed), controller.signal)};
      } catch (error) {
        const code = error instanceof BimaError ? error.code : 'BROWSER_FAILED';
        if (code === 'ACCESS_DENIED') accessDenied = true;
        if (controller.signal.aborted) return;
        outcome = {failure: code, retryAt: error instanceof BimaError ? error.retryAt : 0};
      }
      if (controller.signal.aborted || clock() >= job.deadline) return;
      if (outcome.failure === 'ACCESS_DENIED') accessDenied = true;
      await api('finish',{runnerId,cycleId:job.id,...outcome});
      if (outcome.failure === 'ACCESS_DENIED') {
        await closeBrowser();
        accessDenied = false;
      }
      if (!controller.signal.aborted && clock() < job.deadline && outcome.failure === 'LOGIN_REQUIRED') await browser.openLogin();
      state = browser.state();
    })().catch(async error => {
      await closeBrowser();
      if (error instanceof BimaError && error.code === 'ACCESS_DENIED') accessDenied = true;
      if (error instanceof BimaError && error.code === 'RATE_LIMITED') {
        state = 'RATE_LIMITED';
        recoveryAt = error.retryAt;
        return;
      }
      state = 'BROWSER_FAILED';
      recoveryAt = clock() + 30_000;
    }).finally(() => {
      clearTimeout(timeout);
      operation = activeJob = null;
    });
    void operation.catch(() => {});
  }

  async function tick() {
    if (browser.state() === 'ACCESS_DENIED') accessDenied = true;
    if (browser.state() === 'BROWSER_FAILED' && state === 'READY') {
      state = 'BROWSER_FAILED';
      recoveryAt = clock() + 30_000;
    }
    const reported = accessDenied ? 'ACCESS_DENIED' : operation && !activeJob ? 'STARTING' : state;
    const reply = await api('poll',{runnerId,state:reported,cycleId:activeJob?.job.id,
      ...(reported === 'RATE_LIMITED' ? {retryAt:recoveryAt} : {})});
    if (reply?.accessPaused) accessDenied = false;
    if (accessDenied) {
      cancel();
      return;
    }
    if (!reply?.active || stopped || clock() >= reply.end) {
      cancel();
      return;
    }
    reconcileDeadline(reply.end);
    if (reply.cancel) {
      cancel();
      return;
    }
    if (operation) return;
    if (reply.job) {
      begin(reply.job);
      return;
    }
    if (browser.state() === 'BROWSER_FAILED' && state !== 'BROWSER_FAILED') {
      state = 'BROWSER_FAILED';
      recoveryAt = clock() + 30_000;
      return;
    }
    if (clock() < recoveryAt) return;
    const attempt = generation;
    if (browser.state() === 'CLOSED' || browser.state() === 'BROWSER_FAILED') state = 'STARTING';
    startup(async () => {
      await closing;
      if (attempt !== generation) return;
      if (browser.state() === 'CLOSED' || browser.state() === 'BROWSER_FAILED') await browser.open(() => attempt === generation && clock() < reply.end);
      if (attempt !== generation || clock() >= reply.end) return;
      if (reply.login) await browser.openLogin();
      await browser.inspect();
    });
  }

  return {
    async run(signal) {
      try {
        while (!signal.aborted) {
          try { await tick(); } catch { cancel(); }
          await pause(POLL_MS,undefined,{signal}).catch(() => {});
        }
      } finally {
        stopped = true;
        cancel();
        await operation?.catch(() => {});
        await closeBrowser();
      }
    }
  };
}

function configFromFile(file) {
  const repository = fs.realpathSync(path.resolve(__dirname,'../..')).toLowerCase();
  if (fs.realpathSync(file).toLowerCase().startsWith(repository + path.sep)) throw new Error('CONFIG_INVALID');
  const input = JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const endpoint = new URL(input.apiUrl);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' ||
      endpoint.pathname !== '/' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !/^[a-f0-9]{64}$/.test(input.runnerToken) ||
      typeof input.profile !== 'string' || !path.isAbsolute(input.profile)) throw new Error('CONFIG_INVALID');
  const profile = fs.realpathSync(input.profile).toLowerCase();
  if (profile === repository || profile.startsWith(repository + path.sep) ||
      (process.env.LOCALAPPDATA && profile.startsWith(path.join(process.env.LOCALAPPDATA,'Google','Chrome').toLowerCase() + path.sep))) {
    throw new Error('PROFILE_INVALID');
  }
  return {endpoint, profile: input.profile, token: input.runnerToken, browser: browserConfig(input,{validateBimaUrls:true})};
}

async function main() {
  const config = configFromFile(process.argv[2]);
  // Use the same lockfile-managed Playwright package as the browser fixtures.
  const {chromium} = require('../../frontend/node_modules/playwright');
  const browser = createBrowser(chromium,config.profile,config.browser,Date.now,transition => {
    console.info(JSON.stringify({type:'bima-auth',at:new Date().toISOString(),...transition}));
  });
  const api = async (action, input) => {
    const response = await fetch(new URL('/internal/bima/v1/' + action,config.endpoint), {
      method:'POST', redirect:'error', headers:{'Content-Type':'application/json',Authorization:'Bearer '+config.token},
      body:JSON.stringify(input), signal:AbortSignal.timeout(6000)
    });
    if (response.status === 404 && action === 'poll') return {active:false};
    if (!response.ok) throw new Error('LOCAL_API_UNAVAILABLE');
    return response.json();
  };
  const stop = new AbortController();
  process.once('SIGINT',() => stop.abort());
  process.once('SIGTERM',() => stop.abort());
  await createRunner({api,browser}).run(stop.signal);
}

if (require.main === module) main().catch(() => {
  console.error('BIMA_RUNNER_STOPPED');
  process.exitCode = 1;
});

module.exports = {createRunner, configFromFile};
