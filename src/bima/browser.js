'use strict';

const {setTimeout: delay} = require('node:timers/promises');
const {isDeepStrictEqual} = require('node:util');
const {PAGE_SIZE, BimaError} = require('./contract');

const UI_TIMEOUT = 12_000;
const controls = ['landingReady', 'workorderOpen', 'loginRequired', 'searchInput', 'searchSubmit', 'nextPage'];
const BIMA_ENTRY = 'https://bima.telkom.co.id/';
const SSO_LOGIN = 'https://insera-sso.telkom.co.id/jw/web/login';
const WORKORDER_LIST = 'https://wfm.telkom.co.id/jw/web/userview/new_wfm/v/_/workorderlist';

function browserConfig(input, {validateBimaUrls = false} = {}) {
  const entry = new URL(input.entryUrl);
  const sso = new URL(SSO_LOGIN);
  const list = new URL(input.workorderUrl);
  const search = new URL(input.searchUrl);
  if ([entry,list,search].some(url => url.protocol !== 'https:' || url.username || url.password) ||
      search.origin !== list.origin || (validateBimaUrls && (entry.href !== BIMA_ENTRY || list.href !== WORKORDER_LIST)) ||
      controls.some(key => typeof input.selectors?.[key] !== 'string' || !input.selectors[key].trim())) {
    throw new BimaError('CONFIG_INVALID');
  }
  return {entry, sso, list, search, selectors: input.selectors};
}

function matchesLocation(value, target) {
  const current = new URL(value);
  return current.origin === target.origin && current.pathname === target.pathname;
}

function rateLimitUntil(value, now) {
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const next = now + Number(value) * 1000;
    if (Number.isSafeInteger(next)) return Math.max(next, now + 1500);
  }
  const date = Date.parse(value || '');
  return Number.isFinite(date) && date > now ? date : now + 10 * 60_000;
}

function createBrowser(chromium, profile, config, clock = Date.now, trace = () => {}) {
  let context, page, authPopup, state = 'CLOSED', lastRequest = -Infinity;
  let requestDefaults, pendingSearch, navigationDenial, navigationRate, controlsDeadline = 0;
  let phase = 'CLOSED', traceKey;
  const pendingNavigation = new WeakMap();
  const otpControl = 'input[autocomplete="one-time-code"],input[name*="otp" i],input[id*="otp" i]';

  function routeLabel(value) {
    const url = new URL(value);
    if (matchesLocation(value, config.entry)) return 'BIMA portal';
    if (matchesLocation(value, config.sso)) return 'InserA /jw/web/login';
    if (isWfmLogin(value)) return 'WFM /jw/web/login';
    if (matchesLocation(value, config.list)) return 'WFM Workorder List';
    if (url.origin === config.list.origin) {
      return /^\/jw\/web\/userview\/new_wfm\/v\/_\/[a-z_-]{1,32}\/?$/.test(url.pathname)
        ? 'WFM ' + url.pathname : 'WFM other route';
    }
    return url.origin === config.sso.origin ? 'InserA authentication route' : 'Other redirect';
  }

  function report(current, event) {
    const route = routeLabel(current.url());
    const key = JSON.stringify([phase,route,event]);
    if (traceKey === key) return;
    traceKey = key;
    trace({phase,route,event});
  }

  function setPhase(next, event) {
    phase = next;
    if (page && !page.isClosed()) report(page,event);
  }

  function watch(tab) {
    const requests = new Set();
    pendingNavigation.set(tab,requests);
    tab.on('request',request => {
      if (!request.isNavigationRequest()) return;
      try {
        if (request.frame() === tab.mainFrame()) requests.add(request);
      } catch { /* The initial popup navigation may not have an associated frame yet. */ }
    });
    tab.on('requestfinished',request => requests.delete(request));
    tab.on('requestfailed',request => requests.delete(request));
    tab.on('framenavigated',frame => {
      if (frame === tab.mainFrame()) report(tab,'navigation');
    });
  }

  function track(pageToKeep) {
    page = pageToKeep;
    page.setDefaultTimeout(UI_TIMEOUT);
  }

  function workingPage() {
    if (!page || page.isClosed()) throw new BimaError('BROWSER_FAILED');
    return page;
  }

  async function navigate(url) {
    if (navigationDenial) throw navigationDenial;
    let response;
    try {
      response = await workingPage().goto(url.href, {waitUntil: 'domcontentloaded', timeout: UI_TIMEOUT});
    } catch (error) {
      throw navigationDenial || error;
    }
    if (navigationDenial || response?.status() === 403) throw navigationDenial || new BimaError('ACCESS_DENIED');
    if (response?.status() === 429) {
      throw new BimaError('RATE_LIMITED', rateLimitUntil(await response.headerValue('retry-after'), clock()));
    }
    controlsDeadline = clock() + UI_TIMEOUT;
    return response;
  }

  async function needsLogin() {
    const current = workingPage();
    const url = new URL(current.url());
    return matchesLocation(url.href, config.sso) || isWfmLogin(url.href) ||
      (url.origin === config.list.origin && await current.locator(config.selectors.loginRequired).first().isVisible());
  }

  function isWfmLogin(current) {
    return matchesLocation(current, new URL('/jw/web/login', config.list));
  }

  async function openLogin() {
    if (phase === 'AUTHENTICATING') return;
    state = 'LOGIN_REQUIRED';
    setPhase('AUTHENTICATING','open-bima-portal');
    const response = await navigate(config.entry);
    if (response && response.status() >= 400 && !await needsLogin()) throw new BimaError('CONTROL_UNAVAILABLE');
  }

  async function openList(current) {
    setPhase('VERIFYING_WFM','click-workorder');
    controlsDeadline = clock() + UI_TIMEOUT;
    try {
      await current.locator(config.selectors.workorderOpen).click();
    } catch (error) {
      if (navigationDenial) throw navigationDenial;
      if (phase === 'VERIFYING_WFM') rejectHandoff();
    }
  }

  function rejectHandoff() {
    state = 'LOGIN_REQUIRED';
    setPhase('HANDOFF_REJECTED','wfm-session-not-established');
  }

  async function controlsReady(current = workingPage()) {
    if (!matchesLocation(current.url(), config.list)) return false;
    return await current.locator(config.selectors.searchInput).isVisible() &&
      await current.locator(config.selectors.searchSubmit).isVisible();
  }

  async function settled(current) {
    const url = current.url();
    const requests = pendingNavigation.get(current);
    if (requests?.size) return false;
    const complete = await current.evaluate(() => document.readyState === 'complete').catch(() => false);
    return complete && current.url() === url && !requests?.size;
  }

  async function landingReady(current) {
    const url = new URL(current.url());
    if (matchesLocation(url.href,config.sso) || isWfmLogin(url.href) || matchesLocation(url.href,config.list)) return false;
    if (url.origin !== config.list.origin && url.origin !== config.entry.origin) return false;
    if (await current.locator(config.selectors.loginRequired).first().isVisible() ||
        await current.locator(otpControl).first().isVisible()) return false;
    return await current.locator(config.selectors.landingReady).first().isVisible() &&
      await current.locator(config.selectors.workorderOpen).isVisible();
  }

  async function gateSearch(route) {
    const request = route.request();
    const search = pendingSearch;
    if (request.method() !== 'POST' || !search || search.request || search.signal?.aborted || !search.allowed()) return route.abort();
    let payload;
    try { payload = request.postDataJSON(); } catch { /* rejected below */ }
    const {page: number, ...defaults} = payload || {};
    if (!request.headers()['content-type']?.startsWith('application/json') ||
        number !== search.number || payload?.pageSize !== PAGE_SIZE ||
        payload?.filters?.C_SCORDERNO !== search.batch.join(',') ||
        (requestDefaults && !isDeepStrictEqual(defaults,requestDefaults))) {
      search.reject(new BimaError('INVALID_REQUEST'));
      return route.abort();
    }
    requestDefaults = defaults;
    search.request = request;
    return route.continue();
  }

  async function open(allowed = () => true) {
    state = 'STARTING';
    const owner = await chromium.launchPersistentContext(profile, {
      channel: 'chrome', headless: false, chromiumSandbox: true, timeout: UI_TIMEOUT,
      acceptDownloads: false, serviceWorkers: 'block', args: ['--no-first-run', '--disable-session-crashed-bubble']
    });
    if (!allowed()) { await owner.close(); state = 'CLOSED'; return; }
    context = owner;
    owner.on('response', response => {
      const status = response.status();
      if (owner !== context || ![403,429].includes(status)) return;
      const request = response.request();
      if (!request.isNavigationRequest()) return;
      try {
        const frame = request.frame();
        if (frame !== frame.page().mainFrame()) return;
        if (status === 403) {
          navigationDenial = new BimaError('ACCESS_DENIED');
          pendingSearch?.reject(navigationDenial);
        } else {
          navigationRate = response.headerValue('retry-after').catch(() => null)
            .then(value => new BimaError('RATE_LIMITED',rateLimitUntil(value,clock())));
        }
      } catch { /* Navigation without an associated frame is checked by goto. */ }
    });
    await owner.route(url => url.href === config.search.href, gateSearch);
    track(owner.pages()[0] || await owner.newPage());
    watch(page);
    for (const extra of owner.pages().slice(1)) await extra.close();
    owner.on('close', () => {
      if (owner !== context) return;
      context = page = authPopup = null;
      state = 'BROWSER_FAILED';
      phase = 'CLOSED';
    });
    owner.on('page', extra => {
      if (extra === page) return;
      if (!['AUTHENTICATING','VERIFYING_WFM'].includes(phase) || authPopup) { void extra.close().catch(() => {}); return; }
      authPopup = extra;
      watch(extra);
      extra.once('close', () => { if (authPopup === extra) authPopup = null; });
    });
    if (!allowed()) return close();
    await openLogin();
  }

  async function inspect() {
    if (navigationDenial) throw navigationDenial;
    if (navigationRate) throw await navigationRate;
    if (authPopup && !authPopup.isClosed()) {
      if (await settled(authPopup) && (await controlsReady(authPopup) ||
          (phase === 'AUTHENTICATING' && await landingReady(authPopup)) ||
          (phase === 'VERIFYING_WFM' && isWfmLogin(authPopup.url())))) {
        const prior = page;
        track(authPopup);
        authPopup = null;
        await prior?.close();
      } else if (phase === 'AUTHENTICATING') return;
    }
    const current = workingPage();
    const url = current.url();
    if (!await settled(current)) return;
    if (await controlsReady() && current.url() === url) {
      state = 'READY';
      setPhase('READY','workorder-controls-ready');
    } else if (phase === 'AUTHENTICATING') {
      if (await landingReady(current) && await settled(current) && current.url() === url) await openList(current);
    } else if (phase === 'VERIFYING_WFM') {
      if (await needsLogin()) rejectHandoff();
      else if (clock() >= controlsDeadline) rejectHandoff();
    } else if (phase === 'READY') {
      if (await needsLogin()) await openLogin();
      else if (clock() >= controlsDeadline) throw new BimaError('CONTROL_UNAVAILABLE');
    }
  }

  async function search(batch, number, signal, allowed = () => true) {
    if (navigationDenial) throw navigationDenial;
    if (!allowed()) throw new BimaError('CYCLE_TIMEOUT');
    const current = workingPage();
    if (!await controlsReady()) throw new BimaError(await needsLogin() ? 'LOGIN_REQUIRED' : 'CONTROL_UNAVAILABLE');
    if (number === 1) {
      requestDefaults = null;
      await current.locator(config.selectors.searchInput).fill(batch.join(','));
    }
    await delay(Math.max(0, 1500 - (clock() - lastRequest)), undefined, {signal});
    signal?.throwIfAborted();
    const selector = number === 1 ? config.selectors.searchSubmit : config.selectors.nextPage;
    let response;
    if (!allowed()) throw new BimaError('CYCLE_TIMEOUT');
    const action = {batch, number, signal, allowed};
    const invalid = new Promise((_resolve,reject) => { action.reject = reject; });
    pendingSearch = action;
    try {
      [response] = await Promise.race([invalid,Promise.all([
        current.waitForResponse(res => res.request() === action.request, {timeout: UI_TIMEOUT}),
        current.locator(selector).click({timeout: UI_TIMEOUT})
      ])]);
    } catch (error) {
      if (navigationDenial) throw navigationDenial;
      if (!current.isClosed() && await needsLogin()) throw new BimaError('LOGIN_REQUIRED');
      if (error instanceof BimaError) throw error;
      throw new BimaError(current.isClosed() ? 'BROWSER_FAILED' : 'SEARCH_TIMEOUT');
    } finally {
      pendingSearch = null;
      lastRequest = clock();
    }
    signal?.throwIfAborted();
    if (navigationDenial) throw navigationDenial;
    const status = response.status();
    if (status === 429) throw new BimaError('RATE_LIMITED',rateLimitUntil((await response.allHeaders())['retry-after'],clock()));
    if (status === 403) throw new BimaError('ACCESS_DENIED');
    const headers = await response.allHeaders();
    if (status === 401 || (status >= 300 && status < 400 && headers.location &&
        matchesLocation(new URL(headers.location, response.url()).href, config.sso)) || await needsLogin()) {
      throw new BimaError('LOGIN_REQUIRED');
    }
    if (!response.ok()) throw new BimaError('UPSTREAM_HTTP');
    if (!headers['content-type']?.includes('application/json')) throw new BimaError('UPSTREAM_HTML');
    let data;
    try { data = await response.json(); } catch { throw new BimaError('UPSTREAM_APPLICATION'); }
    if (['ACCESS_DENIED', 403, '403'].includes(data?.code)) throw new BimaError('ACCESS_DENIED');
    return data;
  }

  async function close() {
    const owner = context;
    context = page = authPopup = null;
    navigationDenial = null;
    navigationRate = null;
    state = 'CLOSED';
    phase = 'CLOSED';
    if (owner) await owner.close();
  }

  return {open, inspect, openLogin, search, close, state: () => navigationDenial?.code || state};
}

module.exports = {createBrowser, browserConfig, rateLimitUntil};
