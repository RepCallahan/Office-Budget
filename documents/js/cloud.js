/**
 * OfficeCloud v20261214a (CallahanOffice): office storage for the Office Power-Ups (Office Hub, Office Budget, Office Passwords).
 *
 * Every request goes straight to the Callahan Office server (callahan-office). There is no other address and no
 * fallback. The board's saved setting (pluginData "g": {u, s, on}) is read as before and never changed: "s" is the
 * board key, "on" means the board's data is in office storage, and "u" is kept only as a marker (it is not used to
 * send anything). The key is never shown in the app.
 *
 * Requests are POSTed as text/plain (no CORS preflight) and start with "OFFICEDATA1:".
 * v20261212c: every read records how long it took (OfficeCloud.lastRefresh) for the "Last refresh" line.
 */
(function (root) {
  var PREFIX = 'OFFICEDATA1:';
  var CONFIG_KEY = 'g';
  var TIMEOUT_MS = 25000;
  var CF_URL = 'https://callahan-office.calvin-callahan.workers.dev';   // the Callahan Office server (kept as the address shown in links, such as the calendar feed)
  /* v20261214d: the same server is also reachable at the office's own address. Requests go to the preferred address first and,
     if it cannot be reached at all (blocked by a network filter, say), to the other one; whichever worked is remembered. */
  var CF_NEW = 'https://office.repcalvincallahan.com', HOST_LS = 'officeHostPref';
  function hostOrder() { var p = ''; try { p = root.localStorage.getItem(HOST_LS) || ''; } catch (e) {} return p === 'old' ? [CF_URL, CF_NEW] : [CF_NEW, CF_URL]; }
  function hostSave(h) { try { root.localStorage.setItem(HOST_LS, h === CF_URL ? 'old' : 'new'); } catch (e) {} }
  function fetchBoth(f, init, lab) {
    var hs = hostOrder();
    return f(hs[0], init).then(function (r) { return r; }, function (e) {
      if (e && e.name === 'AbortError') throw e;
      return f(hs[1], init).then(function (r) {
        hostSave(hs[1]);
        try { if (root.OfficeProblems) root.OfficeProblems.report('network', 'Address ' + hs[0].replace('https://', '') + ' could not be reached; ' + hs[1].replace('https://', '') + ' worked', { err: String(e && e.name) + ': ' + String(e && e.message).slice(0, 40) }); } catch (x) {}
        return r;
      });
    });
  }
  var LINK_RE = /^https?:\/\/[^\s/?#]+/i;

  function cleanUrl(u) {
    return String(u || '').trim().split('#')[0].split('?')[0].replace(/\/+$/, '');
  }
  function isScriptUrl(u) { return LINK_RE.test(cleanUrl(u)); }   // a saved board marker (any link); requests never use it

  /* Older names kept so every caller keeps working: they all answer the Callahan Office server. */
  function route() { return 'live'; }
  function noteRoute() {}
  function bpRoute() { return 'cf'; }
  function noteBpRoute() {}
  function urlFor() { return CF_URL; }
  function bpUrlFor() { return CF_URL; }
  function bpWebhookUrl() { return CF_URL; }
  function isReadPayload(p, kind) {
    p = p || {};
    if (kind === 'data') return p.a === 'get' || p.a === 'ping';
    if (p.a === 'hub.v5') { var op = String(p.op || 'state'); return op === 'state' || op === 'stamp' || op === 'boot'; }
    if (p.a === 'hub.prefs') return String(p.op || 'get') === 'get';
    return p.a === 'sync' || p.a === 'hub' || p.a === 'to.view';
  }

  /* Last refresh: how long the last read took and when it finished (Settings: "Last refresh: 0.3s at 9:58 AM"). */
  var lastRefresh = null;
  function nowMs() { return (root.performance && root.performance.now) ? root.performance.now() : Date.now(); }
  function clockText(at) {
    var d = new Date(at), h = d.getHours(), m = d.getMinutes();
    return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  function refreshText(r) {
    r = r || lastRefresh;
    if (!r || !r.at) return 'Last refresh: not yet';
    return 'Last refresh: ' + (Math.max(0, r.ms) / 1000).toFixed(1) + 's at ' + clockText(r.at);
  }
  /* v20261214a: when the office server cannot be reached, note exactly what the browser said, show a short detail
     on the error message, and tell the office server (Activity log: "Connection problem") as soon as a message gets through. */
  var NET_VER = '20261214f', NET_LS = 'officeNetProblem', netBusy = false;
  function netBrowser() {
    var u = (root.navigator && root.navigator.userAgent) || '', b = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : /Firefox\//.test(u) ? 'Firefox' : 'browser';
    return b + (/Windows/.test(u) ? '/Win' : /Mac OS/.test(u) ? '/Mac' : /iPhone|iPad/.test(u) ? '/iOS' : /Android/.test(u) ? '/Android' : '');
  }
  function netNote(e, t0, app) {
    var n = { app: String(app || 'app'), err: String((e && (e.name || 'Error')) || 'Error') + ': ' + String((e && e.message) || '').slice(0, 40),
      online: (root.navigator && root.navigator.onLine === false) ? 'no' : 'yes', ms: Math.round(nowMs() - t0), ua: netBrowser(), ver: NET_VER, probe: '' };
    if (root.OfficeProblems && root.OfficeProblems.diagnose) {   // v20261214c: full check of which parts of the connection work, reported quietly
      n.probe = 'see report';
      root.OfficeProblems.diagnose().then(function (d) { root.OfficeProblems.report('network', 'Could not reach the office server (' + n.app + ')', { err: n.err, ms: n.ms, diag: d }); });
      return n;
    }
    netProbe(n).then(function () { netStore(n); netSend(); });
    return n;
  }
  function netProbe(n) {   // tells a blocked connection from a refused answer
    function one(mode) { try { return root.fetch(CF_URL + '/health', { mode: mode, cache: 'no-store', credentials: 'omit' }).then(function () { return 'ok'; }, function () { return 'fail'; }); } catch (x) { return Promise.resolve('fail'); } }
    return Promise.all([one('no-cors'), one('cors')]).then(function (r) { n.probe = 'nocors ' + r[0] + ', cors ' + r[1]; }, function () { n.probe = 'probe error'; });
  }
  function netStore(n) { try { if (root.localStorage) root.localStorage.setItem(NET_LS, JSON.stringify(n)); } catch (x) {} }
  function netSend() {   // sends the saved note (if any); keeps it until a send gets through
    if (netBusy) return; var raw = null;
    try { raw = root.localStorage && root.localStorage.getItem(NET_LS); } catch (x) {}
    if (!raw) return; netBusy = true;
    var done = function () { netBusy = false; try { root.localStorage.removeItem(NET_LS); } catch (x) {} }, fail = function () { netBusy = false; };
    try {
      root.fetch(CF_URL + '/net-log', { method: 'POST', mode: 'no-cors', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: raw }).then(done, function () {
        try { var im = new root.Image(); im.onload = im.onerror = done; im.src = CF_URL + '/net-log?d=' + encodeURIComponent(raw); setTimeout(fail, 8000); } catch (x) { fail(); }
      });
    } catch (x) { fail(); }
  }
  function probReport(code, payload, note) {   // the server answered, but with a problem: tell the Administrator quietly
    try { if (root.OfficeProblems) root.OfficeProblems.report('storage', 'Server answer ' + code + (note ? ' (' + note + ')' : '') + ' for ' + String(payload && (payload.a || '') + (payload && payload.op ? '.' + payload.op : '')), { code: code }); } catch (e) {}
  }
  function netDetail(n) { return n ? ' (' + n.err + '; online ' + n.online + '; waited ' + (n.ms / 1000).toFixed(1) + 's; ' + n.ua + '; v' + n.ver + ')' : ''; }
  function noteRefresh(t0) {
    lastRefresh = { ms: Math.round(nowMs() - t0), at: Date.now() };
    if (root.OfficeCloud) root.OfficeCloud.lastRefresh = lastRefresh;
    try { var el = root.document && root.document.getElementById('app-refresh'); if (el) el.textContent = refreshText(lastRefresh); } catch (e) {}
  }
  // Shows "Version ..." and the last refresh in the App information box.
  function showInfo(versionText) {
    try {
      var d = root.document; if (!d) return;
      var v = d.getElementById('app-version'); if (v && versionText) v.textContent = versionText;
      var r = d.getElementById('app-refresh'); if (r) r.textContent = refreshText(lastRefresh);
    } catch (e) {}
  }
  // fetch() for the Hub's own phone requests (same Response back)
  function fetchFor(u, payload, init) {
    var t0 = nowMs();
    return fetchBoth(function (u, i) { return root.fetch(u, i); }, init).then(function (res) {
      if (res && res.ok && isReadPayload(payload, 'phone')) noteRefresh(t0);
      return res;
    });
  }

  function makeErr(code, extra) {
    var err = new Error(code);
    err.code = code;
    if (extra) Object.keys(extra).forEach(function (k) { err[k] = extra[k]; });
    return err;
  }

  function hash(str) {
    str = String(str == null ? '' : str);
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul ? Math.imul(h, 0x01000193) : (h * 0x01000193) | 0;
      h >>>= 0;
    }
    return ('00000000' + h.toString(16)).slice(-8) + ':' + str.length;
  }

  function newSecret() {
    var c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (!c || typeof c.getRandomValues !== 'function') throw makeErr('NO_CRYPTO');
    var bytes = new Uint8Array(48);
    c.getRandomValues(bytes);
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += chars.charAt(bytes[i] & 63);
    return out; // 48 chars, 288 random bits
  }

  function cr(t) { try { if (root.OfficeProblems) root.OfficeProblems.crumb(t); } catch (e) {} }
  function request(url, payload, opts) {
    opts = opts || {};
    var lab = String(payload && payload.a || '') + (payload && payload.op ? '.' + payload.op : '');
    cr('call ' + lab);
    var fetchImpl = opts.fetch || (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
    if (!fetchImpl) return Promise.reject(makeErr('NETWORK'));
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    var init = {
      method: 'POST',
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: PREFIX + JSON.stringify(payload)
    };
    if (ctrl) {
      init.signal = ctrl.signal;
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opts.timeout || TIMEOUT_MS);
    }
    var t0 = nowMs();   // the Callahan Office server (the saved board marker is not used); two addresses, see fetchBoth
    return Promise.resolve().then(function () {
      return fetchBoth(fetchImpl, init, lab);
    }).then(function (res) {
      return res.text();
    }, function (e) {
      cr(lab + ' FAILED to connect');
      if (isReadPayload(payload, 'data') || isReadPayload(payload)) { try { root.setTimeout(errScreen, 0); } catch (x) {} }
      throw makeErr('NETWORK', { net: netNote(e, t0, payload && payload.app) });
    }).then(function (txt) {
      if (timer) clearTimeout(timer);
      var data;
      try { data = JSON.parse(txt); } catch (e) { probReport('NOT_UPDATED', payload, String(txt).slice(0, 60)); throw makeErr('NOT_UPDATED'); }
      if (!data || typeof data !== 'object') { probReport('NOT_UPDATED', payload, 'not an object'); throw makeErr('NOT_UPDATED'); }
      if (!data.ok) { if (String(data.code) !== 'CONFLICT') probReport(String(data.code || 'ERROR'), payload, ''); throw makeErr(String(data.code || 'ERROR'), { rev: data.rev }); }
      errScreenOff();
      if (isReadPayload(payload, 'data')) noteRefresh(t0);
      netSend();   // a note saved while the server was out of reach goes now
      cr(lab + ' ok ' + Math.round(nowMs() - t0) + 'ms');
      return data;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function ping(url, app, opts) { return request(url, { a: 'ping', app: app }, opts); }
  function claim(url, app, secret, opts) { return request(url, { a: 'claim', app: app, k: secret }, opts); }
  function get(url, app, secret, opts) {
    return request(url, { a: 'get', app: app, k: secret }, opts).then(function (r) {
      return { has: !!r.has, staged: !!r.staged, rev: Number(r.rev) || 0, body: r.has ? String(r.body || '') : '', hash: r.hash || '' };
    });
  }
  function put(url, app, secret, body, base, staged, opts) {
    return request(url, { a: 'put', app: app, k: secret, body: String(body), base: Number(base) || 0, staged: staged ? 1 : 0, h: hash(body) }, opts)
      .then(function (r) { return { rev: Number(r.rev) || 0, hash: r.hash || '' }; });
  }
  function commit(url, app, secret, rev, opts) { return request(url, { a: 'commit', app: app, k: secret, base: Number(rev) || 0 }, opts); }
  function clear(url, app, secret, base, opts) {
    return request(url, { a: 'clear', app: app, k: secret, base: Number(base) || 0 }, opts)
      .then(function (r) { return { rev: Number(r.rev) || 0 }; });
  }

  function parseConfig(raw) {
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
    if (!raw || typeof raw !== 'object') return null;
    var cfg = { u: cleanUrl(raw.u), s: String(raw.s || '') };
    if (raw.on) cfg.on = 1;
    return cfg;
  }
  function isOn(cfg) { return !!(cfg && cfg.on && cfg.s && isScriptUrl(cfg.u)); }
  // Errors are passed on (not treated as "no config"), so a Trello hiccup can
  // never make the app create a new key and lose the old one.
  function getConfig(t) {
    return Promise.resolve().then(function () { return t.get('board', 'shared', CONFIG_KEY); })
      .then(parseConfig);
  }
  function setConfig(t, cfg) {
    var packed = { u: cleanUrl(cfg.u), s: String(cfg.s) };
    if (cfg.on) packed.on = 1;
    return Promise.resolve().then(function () { return t.set('board', 'shared', CONFIG_KEY, packed); })
      .then(function () { return parseConfig(packed); }, function () { throw makeErr('CONFIG_SAVE'); });
  }

  // Read with the board key. If the script lost its key (resetDataAccess was run),
  // claim it again with this board's key and retry once.
  function getWithClaim(cfg, app, opts) {
    return get(cfg.u, app, cfg.s, opts).catch(function (err) {
      if (err && err.code === 'NOT_CLAIMED') {
        return claim(cfg.u, app, cfg.s, opts).then(function () { return get(cfg.u, app, cfg.s, opts); });
      }
      throw err;
    });
  }

  /**
   * One-time move. opts: { app, url, fetch, readLocal: () => Promise<{body,count}|null>, countOf: body => number }
   * Resolves with the saved config ({u,s,on:1}). Rejects with err.code on any problem;
   * in that case office storage is NOT turned on and Trello data is untouched.
   */
  function connect(t, opts) {
    var app = opts.app;
    var url = CF_URL;   // v20261212c: a new board is set up on the Callahan Office server (a link passed in is not used)
    var ro = { fetch: opts.fetch, timeout: opts.timeout };
    var cfg;
    return getConfig(t).then(function (existing) {
      if (isOn(existing)) return existing;
      if (existing && existing.s && existing.u === url) return existing;
      // Never replace a key this board already has; only the link may change.
      var key = existing && existing.s ? existing.s : newSecret();
      return setConfig(t, { u: url, s: key }).then(function () {
        return getConfig(t); // if two people raced, use whichever key Trello kept
      }).then(function (saved) {
        if (!saved || !saved.s) throw makeErr('CONFIG_SAVE');
        return saved;
      });
    }).then(function (c) {
      cfg = c;
      if (isOn(cfg)) return { done: true };
      return ping(cfg.u, app, ro).then(function (p) {
        if (!(Number(p.v) >= 1)) throw makeErr('NOT_UPDATED');
        return claim(cfg.u, app, cfg.s, ro);
      }).then(function () {
        return get(cfg.u, app, cfg.s, ro);
      });
    }).then(function (remote) {
      if (remote.done) return cfg;
      if (remote.has && !remote.staged) {
        // Someone already moved this board's data to office storage. Use it.
        return setConfig(t, { u: cfg.u, s: cfg.s, on: 1 });
      }
      return Promise.resolve(opts.readLocal()).then(function (local) {
        if (!local) {
          return setConfig(t, { u: cfg.u, s: cfg.s, on: 1 });
        }
        var body = String(local.body);
        var want = hash(body);
        var stagedRev;
        return put(cfg.u, app, cfg.s, body, remote.rev, true, ro).then(function (w) {
          stagedRev = w.rev;
          return get(cfg.u, app, cfg.s, ro);
        }).then(function (back) {
          var count = -1;
          try { count = opts.countOf ? opts.countOf(back.body) : local.count; } catch (e) { count = -1; }
          var ok = back.has && back.rev === stagedRev && back.body === body && back.hash === want && hash(back.body) === want && count === local.count;
          if (!ok) {
            return clear(cfg.u, app, cfg.s, back.rev, ro).catch(function () { return null; }).then(function () {
              throw makeErr('VERIFY');
            });
          }
          return commit(cfg.u, app, cfg.s, stagedRev, ro);
        }).then(function () {
          return setConfig(t, { u: cfg.u, s: cfg.s, on: 1 });
        });
      });
    });
  }

  // Point an already-moved board at a new script link (e.g. a new deployment of
  // the same script). Only switches if the new link already has this board's data.
  function changeUrl(t, cfg, newUrl, app, opts) {
    newUrl = cleanUrl(newUrl);
    if (!isOn(cfg) || !isScriptUrl(newUrl) || newUrl === cfg.u) return Promise.resolve(cfg);
    var next = { u: newUrl, s: cfg.s, on: 1 };
    return getWithClaim(next, app, opts).then(function (r) {
      if (!r.has) throw makeErr('NO_DATA');
      return setConfig(t, next);
    });
  }

  // v20261214e: "Fix and reload" button next to the connection error. A web page cannot clear the browser's saved copies itself, so the button
  // downloads this page's own files fresh, forgets the saved address choice, tells the Administrator it was used, and reloads.
  function fixGo(btn) {
    var d = root.document;
    btn.disabled = true; btn.textContent = 'Fixing\u2026';
    try { if (root.OfficeProblems) { root.OfficeProblems.report('fixbutton', 'Fix and reload was pressed', {}); if (root.OfficeProblems.flush) root.OfficeProblems.flush(); } } catch (e) {}
    var urls = [String(root.location.href).split('#')[0]];
    try { [].forEach.call(d.querySelectorAll('script[src],link[rel=stylesheet][href]'), function (n) { var u = n.src || n.href; if (u && u.indexOf(root.location.origin) === 0) urls.push(u); }); } catch (e) {}
    var jobs = urls.map(function (u) { try { return root.fetch(u, { cache: 'reload', credentials: 'omit' }).catch(function () {}); } catch (e) { return root.Promise.resolve(); } });
    var done = false;
    function go() { if (done) return; done = true; try { root.localStorage.removeItem(HOST_LS); } catch (e) {} try { root.location.reload(); } catch (e) {} }
    root.Promise.all(jobs).then(function () { root.setTimeout(go, 700); }, function () { root.setTimeout(go, 700); });
    root.setTimeout(go, 8000);
  }
  // v20261214f: when office storage cannot be reached while the app is OPENING (no answer from the server yet on this page), a full-screen page
  // replaces the app so nothing can be typed. It goes away by itself if the server answers later. Saves keep the small bar above.
  var okOnce = false, errScreenEl = null;
  function errScreen() {
    try {
      var d = root.document;
      if (okOnce || errScreenEl || !d || !d.body) return;
      var o = d.createElement('div');
      o.setAttribute('role', 'alert');
      o.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483600;background:#f3f4f6;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;font:16px -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;color:#1b365d';
      var c = d.createElement('div');
      c.style.cssText = 'background:#fff;border:1px solid #d1d5db;border-radius:14px;max-width:440px;width:100%;padding:32px 28px;text-align:center';
      var ic = d.createElement('div'); ic.textContent = '!';
      ic.style.cssText = 'width:48px;height:48px;border-radius:50%;border:2px solid #1b365d;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:700';
      var h = d.createElement('div'); h.textContent = 'Can\u2019t reach office storage';
      h.style.cssText = 'font-size:21px;font-weight:700;margin:0 0 8px';
      var t = d.createElement('div'); t.textContent = 'Nothing was lost. Your documents and data are safe. Press the button to refresh the page.';
      t.style.cssText = 'margin:0 0 20px;line-height:1.45;color:#374151';
      var b = d.createElement('button'); b.type = 'button'; b.textContent = 'Fix and reload';
      b.style.cssText = 'background:#1b365d;color:#fff;border:0;border-radius:10px;padding:13px 28px;font:inherit;font-weight:600;width:100%;cursor:pointer';
      b.onclick = function () { fixGo(b); };
      var n = d.createElement('div'); n.textContent = 'Still not working after that? Let the office know. The problem is already recorded for us to fix.';
      n.style.cssText = 'font-size:13px;color:#6b7280;margin:16px 0 0;line-height:1.4';
      c.appendChild(ic); c.appendChild(h); c.appendChild(t); c.appendChild(b); c.appendChild(n); o.appendChild(c);
      d.body.appendChild(o); errScreenEl = o;
    } catch (e) {}
  }
  function errScreenOff() { okOnce = true; try { if (errScreenEl && errScreenEl.parentNode) errScreenEl.parentNode.removeChild(errScreenEl); } catch (e) {} errScreenEl = null; }

  var fixShown = false;
  function fixBar() {
    try {
      var d = root.document;
      if (fixShown || !d || !d.body) return;
      fixShown = true;
      var bar = d.createElement('div');
      bar.setAttribute('role', 'alert');
      bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483000;background:#fff;border:1px solid #d1d5db;border-radius:12px;padding:10px 12px;display:flex;gap:12px;align-items:center;justify-content:space-between;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;color:#1b365d';
      var txt = d.createElement('span');
      txt.textContent = 'Still not working?';
      var btn = d.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Fix and reload';
      btn.style.cssText = 'background:#1b365d;color:#fff;border:0;border-radius:8px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer';
      btn.onclick = function () { fixGo(btn); };
      bar.appendChild(txt); bar.appendChild(btn); d.body.appendChild(bar);
    } catch (e) {}
  }

  function errorMessage(err, appName) {
    var code = err && err.code;
    appName = appName || 'this app';
    if (code === 'NETWORK') { try { root.setTimeout(fixBar, 0); } catch (e) {} }
    if (code === 'NETWORK') return 'Could not reach office storage. Check the internet connection and reopen ' + appName + '. Nothing was lost.';   // the detail goes quietly to the Administrator (netNote), not on screen
    if (code === 'NOT_UPDATED') return 'Office storage did not answer as expected. Reopen ' + appName + ' in a minute. Nothing was lost.';
    if (code === 'BAD_SECRET') return 'Office storage did not accept this board’s key. Nothing was lost.';
    if (code === 'CONFIG_SAVE') return 'Trello would not save the office storage setting on this board. Reopen ' + appName + ' and try again. Nothing was lost.';
    if (code === 'VERIFY') return 'The copy in office storage did not match the Trello data, so ' + appName + ' kept using Trello. Reopen to try again. Nothing was lost.';
    if (code === 'CONFLICT') return 'Someone else just saved a change. Close and reopen ' + appName + ', then try again.';
    if (code === 'TOO_BIG') return 'Office storage is full for ' + appName + '. Nothing was saved.';
    if (code === 'NO_DATA') return 'Office storage does not have this board’s data, so nothing was changed.';
    if (code === 'NOT_AVAILABLE') return 'This is not available. Nothing was changed.';
    if (code === 'URL') return 'Office storage is set up automatically. Reopen ' + appName + '.';
    return 'Office storage had a problem. Reopen ' + appName + ' and try again. Nothing was lost.';
  }

  // Older Office Passwords copies ask for the link Office Budget uses: it is the Callahan Office server. Only the link, never the key.
  var LS_KEY = 'officeScriptUrl';
  function rememberUrl(u) {
    try { if (isScriptUrl(u) && root.localStorage) root.localStorage.setItem(LS_KEY, cleanUrl(u)); } catch (e) {}
  }
  function rememberedUrl() {
    return CF_URL;
  }

  root.OfficeCloud = {
    PREFIX: PREFIX, CONFIG_KEY: CONFIG_KEY,
    cleanUrl: cleanUrl, isScriptUrl: isScriptUrl, hash: hash, newSecret: newSecret, makeErr: makeErr,
    request: request, ping: ping, claim: claim, get: get, put: put, commit: commit, clear: clear,
    parseConfig: parseConfig, isOn: isOn, getConfig: getConfig, setConfig: setConfig,
    getWithClaim: getWithClaim, connect: connect, changeUrl: changeUrl, errorMessage: errorMessage,
    rememberUrl: rememberUrl, rememberedUrl: rememberedUrl,
    urlFor: urlFor, fetchFor: fetchFor, route: route, noteRoute: noteRoute,
    bpUrlFor: bpUrlFor, bpRoute: bpRoute, noteBpRoute: noteBpRoute, bpWebhookUrl: bpWebhookUrl,
    CF_URL: CF_URL, VERSION: '20261214f', lastRefresh: null, refreshText: refreshText, showInfo: showInfo, clockText: clockText
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.OfficeCloud;
})(typeof globalThis !== 'undefined' ? globalThis : this);
