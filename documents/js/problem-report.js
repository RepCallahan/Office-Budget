/**
 * Office problem reporting v20261214d (CallahanOffice).
 * Quietly tells the Callahan Office server when something goes wrong in an office app, with enough detail to fix it
 * remotely. Nothing is shown to staff. Each report carries: what failed (message, file and line, stack), what the
 * person was doing (the last clicks and the steps just before), the state of the page (tab, in Trello or not,
 * visible or hidden, connection type), and, for connection problems, a check of which parts of the connection
 * work (the office server, another Cloudflare address, GitHub, Trello and a plain control address) with timings.
 * A report that cannot be sent is kept and sent the next time the app opens. The same problem is sent once per page,
 * at most 15 per page load. No passwords or logins are collected (the Passwords app records no clicks and no logged
 * messages).
 */
(function (root) {
  if (root.OfficeProblems) return;
  var BASE = 'https://callahan-office.calvin-callahan.workers.dev', BASE2 = 'https://office.repcalvincallahan.com';   // the same server at two addresses
  var URL_ = BASE + '/net-log';
  var VER = '20261219a', LS = 'officeProblemQ', MAX = 15, seen = {}, sent = 0, busy = false, crumbs = [], T0 = Date.now();
  var quiet = /passwords/i.test(String(root.location && root.location.pathname));
  function lsGet() { try { return JSON.parse(root.localStorage.getItem(LS) || '[]'); } catch (e) { return []; } }
  function lsSet(a) { try { root.localStorage.setItem(LS, JSON.stringify(a.slice(-5))); } catch (e) {} }
  function clip(s, n) { return String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').slice(0, n); }
  function browser() {
    var u = (root.navigator && root.navigator.userAgent) || '';
    var b = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : /Firefox\//.test(u) ? 'Firefox' : 'browser';
    var v = (u.match(/(?:Edg|Chrome|Version|Firefox)\/(\d+)/) || [])[1] || '';
    return b + v + (/Windows/.test(u) ? '/Win' : /iPhone|iPad/.test(u) ? '/iOS' : /Mac OS/.test(u) ? '/Mac' : /Android/.test(u) ? '/Android' : '');
  }
  function page() { try { var p = String(root.location.pathname || '').split('/').filter(Boolean); return p.slice(-2).join('/') || '/'; } catch (e) { return ''; } }
  /* the steps just before: crumb('what') is called by the apps' connection code and by the hooks below */
  function crumb(t) { try { crumbs.push(Math.round((Date.now() - T0) / 1000) + 's ' + clip(t, 70)); if (crumbs.length > 10) crumbs.shift(); } catch (e) {} }
  function state() {
    var s = {}, d = root.document, c = root.navigator && (root.navigator.connection || {});
    try { s.frame = root.top !== root ? 'in frame' : 'top'; } catch (e) { s.frame = 'in frame'; }
    try { s.vis = d.visibilityState; } catch (e) {}
    try { s.ref = clip(String(d.referrer || '').replace(/^https?:\/\//, '').split('/')[0], 40); } catch (e) {}
    try { var hh = String(root.location.hash || ''); s.view = clip(/^#[A-Za-z0-9_\/-]{0,40}$/.test(hh) ? hh : (d.title || ''), 50); } catch (e) {}   // v20261219a: never record a long or encoded address fragment (Trello puts a session code there)
    try { s.conn = [c.effectiveType, c.rtt != null ? c.rtt + 'ms' : '', c.downlink != null ? c.downlink + 'Mb' : '', c.saveData ? 'saveData' : ''].filter(Boolean).join(' '); } catch (e) {}
    try { s.up = Math.round((Date.now() - T0) / 1000) + 's'; } catch (e) {}
    try { s.tz = new Date().getTimezoneOffset(); } catch (e) {}
    try { s.screen = root.innerWidth + 'x' + root.innerHeight; } catch (e) {}
    return s;
  }
  function post(raw) {
    try {
      var q = '/net-log?d=' + encodeURIComponent(raw), u = BASE + q, u2 = BASE2 + q;
      if (typeof root.fetch === 'function') { var o = { mode: 'no-cors', cache: 'no-store', credentials: 'omit', keepalive: true }; return root.fetch(u2, o).then(function () { return true; }, function () { return root.fetch(u, o).then(function () { return true; }, function () { return false; }); }); }
      return new Promise(function (ok) { var im = new root.Image(); im.onload = im.onerror = function () { ok(true); }; im.src = u; });
    } catch (e) { return Promise.resolve(false); }
  }
  function flush() {
    if (busy) return; var q = lsGet(); if (!q.length) return; busy = true;
    var next = function (i) {
      if (i >= q.length) { busy = false; lsSet([]); return; }
      post(q[i]).then(function (ok) { if (ok) next(i + 1); else { busy = false; lsSet(q.slice(i)); } });
    };
    next(0);
  }
  function build(kind, msg, extra) {
    var n = { kind: clip(kind, 20), app: clip(root.__officeApp || page(), 40), page: page(), msg: clip(msg, 200), who: clip(root.__officeWho || '', 40), ua: browser(), ver: VER,
      online: (root.navigator && root.navigator.onLine === false) ? 'no' : 'yes', st: state(), crumbs: crumbs.slice(-8).join(' > ') };
    if (extra) { if (extra.src) n.src = clip(extra.src, 80); if (extra.stack) n.stack = clip(extra.stack, 600); if (extra.code) n.code = clip(extra.code, 30); if (extra.diag) n.diag = clip(extra.diag, 700); if (extra.ms != null) n.ms = extra.ms; if (extra.err) n.err = clip(extra.err, 100); }
    var raw = JSON.stringify(n);
    if (raw.length > 3600) { n.crumbs = clip(n.crumbs, 300); n.stack = clip(n.stack, 250); raw = JSON.stringify(n); }
    return raw;
  }
  function report(kind, msg, extra) {
    try {
      msg = clip(msg, 200); if (!msg) return;
      var key = kind + '|' + msg + '|' + clip(extra && extra.src, 60);
      if (seen[key] || sent >= MAX) return; seen[key] = 1; sent++;
      var raw = build(kind, msg, extra);
      post(raw).then(function (ok) { if (!ok) { var q = lsGet(); q.push(raw); lsSet(q); } });
    } catch (e) {}
  }
  /* which parts of the connection work: the office server (two ways), another Cloudflare address, GitHub, Trello, a control address */
  function diagnose(failedUrl) {
    function one(label, url, mode) {
      var t = Date.now();
      try { return root.fetch(url, { mode: mode, cache: 'no-store', credentials: 'omit' }).then(function (r) { return label + ' ok ' + (Date.now() - t) + 'ms' + (mode === 'cors' && r && r.status ? ' ' + r.status : ''); }, function (e) { return label + ' FAIL ' + (Date.now() - t) + 'ms'; }); }
      catch (e) { return Promise.resolve(label + ' FAIL'); }
    }
    var timing = '';
    try {
      var es = root.performance.getEntriesByType('resource').filter(function (x) { return String(x.name).indexOf(BASE) === 0; }), x = es[es.length - 1];
      if (x) timing = 'last server call: dns ' + Math.round(x.domainLookupEnd - x.domainLookupStart) + 'ms, connect ' + Math.round(x.connectEnd - x.connectStart) + 'ms, tls ' + (x.secureConnectionStart ? Math.round(x.connectEnd - x.secureConnectionStart) : 0) + 'ms, ' + (x.nextHopProtocol || '?') + (x.responseStatus ? ', status ' + x.responseStatus : '') + ', total ' + Math.round(x.duration) + 'ms';
    } catch (e) {}
    return Promise.all([
      one('old address cors', BASE + '/health', 'cors'), one('old address nocors', BASE + '/health', 'no-cors'), one('new address cors', BASE2 + '/health', 'cors'), one('new address nocors', BASE2 + '/health', 'no-cors'),
      one('cloudflare trace', 'https://www.cloudflare.com/cdn-cgi/trace', 'no-cors'),
      one('github', 'https://repcallahan.github.io/Office-Budget/img/wi-seal.png', 'no-cors'),
      one('trello', 'https://api.trello.com/1/', 'no-cors'),
      one('control', 'https://www.gstatic.com/generate_204', 'no-cors')
    ]).then(function (r) { return (timing ? timing + ' | ' : '') + r.join(' | '); }, function () { return timing; });
  }
  try {
    root.addEventListener('error', function (ev) {
      var t = ev && ev.target;
      if (t && t !== root && (t.src || t.href)) { report('resource', 'Did not load: ' + clip(t.src || t.href, 120)); return; }
      report('error', (ev && ev.message) || 'Script error', { src: (ev && ev.filename ? String(ev.filename).split('/').slice(-1)[0] : '') + ':' + ((ev && ev.lineno) || '') + ':' + ((ev && ev.colno) || ''), stack: ev && ev.error && ev.error.stack });
    }, true);
    root.addEventListener('unhandledrejection', function (ev) {
      var r = ev && ev.reason; report('promise', (r && (r.message || r.code)) || String(r || 'Rejected'), { code: r && r.code, stack: r && r.stack });
    });
    root.addEventListener('securitypolicyviolation', function (ev) {   // a browser or Trello security rule blocking something
      report('blocked', 'Blocked by security rule: ' + clip(ev.blockedURI, 90) + ' (' + clip(ev.violatedDirective, 40) + ')', { src: clip(ev.sourceFile, 60) });
    });
    root.addEventListener('offline', function () { crumb('went offline'); });
    root.addEventListener('online', function () { crumb('back online'); });
    if (!quiet) root.addEventListener('click', function (ev) {
      try { var t = ev.target && ev.target.closest ? ev.target.closest('button,a,[role=button],[data-tab],[data-v],input,select,label,li,tr') : null; if (t) crumb('click ' + t.tagName.toLowerCase() + (t.id ? '#' + t.id : '') + ' "' + clip(t.getAttribute('aria-label') || t.textContent || t.value || '', 30) + '"'); } catch (e) {}
    }, true);
    var ce = root.console && root.console.error, cw = root.console && root.console.warn;
    if (ce && !quiet) root.console.error = function () {
      try { var a = [].slice.call(arguments).map(function (x) { return x && x.message ? x.message : (typeof x === 'object' ? '' : String(x)); }).join(' ').trim(); if (a) { crumb('error ' + a); report('logged', a); } } catch (e) {}
      return ce.apply(this, arguments);
    };
    if (cw && !quiet) root.console.warn = function () {
      try { var a = [].slice.call(arguments).map(function (x) { return x && x.message ? x.message : (typeof x === 'object' ? '' : String(x)); }).join(' ').trim(); if (a) crumb('warn ' + a); } catch (e) {}
      return cw.apply(this, arguments);
    };
  } catch (e) {}
  root.OfficeProblems = { report: report, flush: flush, crumb: crumb, diagnose: diagnose, state: state, build: build, post: post, version: VER };
  setTimeout(flush, 2500);
})(typeof globalThis !== 'undefined' ? globalThis : this);
