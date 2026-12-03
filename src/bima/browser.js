'use strict';

const {setTimeout: delay} = require('node:timers/promises');
const {isDeepStrictEqual} = require('node:util');
const {PAGE_SIZE, BimaError} = require('./contract');

const UI_TIMEOUT = 12_000;
const controls = ['landingReady', 'loginRequired', 'searchInput', 'searchSubmit', 'nextPage'];
const SSO_LOGIN = 'https://insera-sso.telkom.co.id/jw/web/login';
const WORKORDER_LIST = 'https://wfm.telkom.co.id/jw/web/userview/new_wfm/v/_/workorderlist';

function browserConfig(input, {validateBimaUrls = false} = {}) {
  const sso = new URL(input.ssoUrl);
  const list = new URL(input.workorderUrl);
  const landing = new URL(input.landingUrl);
  const search = new URL(input.searchUrl);
  if ([sso,list,landing,search].some(url => url.protocol !== 'https:' || url.username || url.password) ||
      search.origin !== list.origin || (validateBimaUrls && (sso.href !== SSO_LOGIN || list.href !== WORKORDER_LIST)) ||
      controls.some(key => typeof input.selectors?.[key] !== 'string' || !input.selectors[key].trim())) {
    throw new BimaError('CONFIG_INVALID');
  }
  return {sso, list, landing, search, selectors: input.selectors};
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

function createBrowser(chromium, profile, config, clock = Date.now) {
  let context, page, authPopup, state = 'CLOSED', lastRequest = -Infinity;
  let requestDefaults, pendingSearch, navigationDenial, controlsDeadline = 0;
  let landingAttempted = false, wfmRedirectHandled = false;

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
      current.locator(config.selectors.loginRequired).first().isVisible();
  }

  function isWfmLogin(current) {
    return matchesLocation(current, new URL('/jw/web/login', config.list));
  }

  async function openLogin({newAttempt = true} = {}) {
    if (newAttempt) landingAttempted = wfmRedirectHandled = false;
    state = 'LOGIN_REQUIRED';
    const response = await navigate(config.sso);
    if (response && response.status() >= 400 && !await needsLogin()) throw new BimaError('CONTROL_UNAVAILABLE');
  }

  async function openList(allowed = () => true) {
    const response = await navigate(config.list);
    if (!allowed() || state === 'CLOSED') return;
    if (response?.status() === 401 || await needsLogin()) {
      wfmRedirectHandled = isWfmLogin(workingPage().url());
      return openLogin({newAttempt:false});
    }
    if (response && response.status() >= 400) throw new BimaError('CONTROL_UNAVAILABLE');
  }

  async function controlsReady() {
    const current = workingPage();
    if (!matchesLocation(current.url(), config.list)) return false;
    return await current.locator(config.selectors.searchInput).isVisible() &&
      await current.locator(config.selectors.searchSubmit).isVisible();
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
      if (owner !== context || response.status() !== 403) return;
      const request = response.request();
      if (!request.isNavigationRequest()) return;
      try {
        const frame = request.frame();
        if (frame !== frame.page().mainFrame()) return;
        navigationDenial = new BimaError('ACCESS_DENIED');
        pendingSearch?.reject(navigationDenial);
      } catch { /* Navigation without an associated frame is checked by goto. */ }
    });
    await owner.route(url => url.href === config.search.href, gateSearch);
    track(owner.pages()[0] || await owner.newPage());
    for (const extra of owner.pages().slice(1)) await extra.close();
    owner.on('close', () => {
      if (owner !== context) return;
      context = page = authPopup = null;
      state = 'BROWSER_FAILED';
    });
    owner.on('page', extra => {
      if (extra === page) return;
      if (state !== 'LOGIN_REQUIRED' || authPopup) { void extra.close().catch(() => {}); return; }
      authPopup = extra;
      void (async () => {
        let adopted = false;
        try {
          await extra.waitForURL(url => matchesLocation(url.href,config.landing), {timeout:120_000});
          await extra.locator(config.selectors.landingReady).waitFor({timeout:UI_TIMEOUT});
          if (context !== owner || state !== 'LOGIN_REQUIRED') return;
          const prior = page;
          track(extra);
          adopted = true;
          await prior?.close();
        } catch { /* The primary tab remains the work tab. */ }
        finally {
          if (authPopup === extra) authPopup = null;
          if (!adopted) await extra.close().catch(() => {});
        }
      })();
    });
    if (!allowed()) return close();
    await openLogin();
  }

  async function inspect() {
    if (navigationDenial) throw navigationDenial;
    if (state === 'LOGIN_REQUIRED' && page?.isClosed() && authPopup) return;
    const current = workingPage();
    if (await controlsReady()) {
      state = 'READY';
      return;
    }
    if (isWfmLogin(current.url())) {
      if (wfmRedirectHandled) return;
      wfmRedirectHandled = true;
      return openLogin({newAttempt:false});
    }
    wfmRedirectHandled = false;
    if (matchesLocation(current.url(), config.sso) &&
        await current.locator(config.selectors.loginRequired).first().isVisible()) landingAttempted = false;
    if (state === 'LOGIN_REQUIRED' && !landingAttempted &&
        matchesLocation(current.url(), config.landing) &&
        await current.locator(config.selectors.landingReady).isVisible()) {
      landingAttempted = true;
      state = 'STARTING';
      await openList();
    }
    if (await controlsReady()) state = 'READY';
    else if (state !== 'LOGIN_REQUIRED' && await needsLogin()) await openLogin();
    else if (state !== 'LOGIN_REQUIRED' && clock() >= controlsDeadline) throw new BimaError('CONTROL_UNAVAILABLE');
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
    state = 'CLOSED';
    if (owner) await owner.close();
  }

  return {open, inspect, openLogin, search, close, state: () => navigationDenial?.code || state};
}

module.exports = {createBrowser, browserConfig, rateLimitUntil};
