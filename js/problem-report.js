/**
 * Office problem reporting v20261214b (CallahanOffice).
 * Quietly tells the Callahan Office server when something goes wrong in an office app (a script error, a failed
 * promise, a logged error, a failed picture or file, or an app message about a problem), so it can be fixed
 * remotely. Nothing is shown to staff. The report goes to the server as one small request; if it cannot be sent
 * it is kept and sent the next time the app opens. The same problem is only sent once per page, and at most 15
 * reports are sent per page. No passwords or logins are collected (the Passwords app does not report logged messages at all): only the error, the page name,
 * the staff member's name (when the app knows it), the browser and the app version.
 */
(function (root) {
  if (root.OfficeProblems) return;
  var URL_ = 'https://callahan-office.calvin-callahan.workers.dev/net-log';
  var VER = '20261214b', LS = 'officeProblemQ', MAX = 15, seen = {}, sent = 0, busy = false;
  function lsGet() { try { return JSON.parse(root.localStorage.getItem(LS) || '[]'); } catch (e) { return []; } }
  function lsSet(a) { try { root.localStorage.setItem(LS, JSON.stringify(a.slice(-5))); } catch (e) {} }
  function browser() {
    var u = (root.navigator && root.navigator.userAgent) || '';
    var b = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : /Firefox\//.test(u) ? 'Firefox' : 'browser';
    return b + (/Windows/.test(u) ? '/Win' : /iPhone|iPad/.test(u) ? '/iOS' : /Mac OS/.test(u) ? '/Mac' : /Android/.test(u) ? '/Android' : '');
  }
  function page() { try { var p = String(root.location.pathname || '').split('/').filter(Boolean); return p.slice(-2).join('/') || '/'; } catch (e) { return ''; } }
  function clip(s, n) { return String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').slice(0, n); }
  function post(raw) {
    try {
      var u = URL_ + '?d=' + encodeURIComponent(raw);
      if (typeof root.fetch === 'function') return root.fetch(u, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', keepalive: true }).then(function () { return true; }, function () { return false; });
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
  function report(kind, msg, extra) {
    try {
      msg = clip(msg, 200); if (!msg) return;
      var key = kind + '|' + msg + '|' + clip(extra && extra.src, 60);
      if (seen[key] || sent >= MAX) return; seen[key] = 1; sent++;
      var n = { kind: clip(kind, 20), app: clip(root.__officeApp || page(), 40), page: page(), msg: msg, who: clip(root.__officeWho || '', 40), ua: browser(), ver: VER,
        online: (root.navigator && root.navigator.onLine === false) ? 'no' : 'yes' };
      if (extra) { if (extra.src) n.src = clip(extra.src, 80); if (extra.stack) n.stack = clip(extra.stack, 300); if (extra.code) n.code = clip(extra.code, 30); }
      var raw = JSON.stringify(n); if (raw.length > 1400) { n.stack = ''; raw = JSON.stringify(n); }
      post(raw).then(function (ok) { if (!ok) { var q = lsGet(); q.push(raw); lsSet(q); } });
    } catch (e) {}
  }
  try {
    root.addEventListener('error', function (ev) {
      var t = ev && ev.target;
      if (t && t !== root && (t.src || t.href)) { report('resource', 'Did not load: ' + clip(t.src || t.href, 120)); return; }
      report('error', (ev && ev.message) || 'Script error', { src: (ev && ev.filename ? String(ev.filename).split('/').slice(-1)[0] : '') + ':' + ((ev && ev.lineno) || ''), stack: ev && ev.error && ev.error.stack });
    }, true);
    root.addEventListener('unhandledrejection', function (ev) {
      var r = ev && ev.reason; report('promise', (r && (r.message || r.code)) || String(r || 'Rejected'), { code: r && r.code, stack: r && r.stack });
    });
    var ce = root.console && root.console.error;
    if (ce && !/passwords/i.test(page())) root.console.error = function () {
      try { var a = [].slice.call(arguments).map(function (x) { return x && x.message ? x.message : (typeof x === 'object' ? '' : String(x)); }).join(' ').trim(); if (a) report('logged', a); } catch (e) {}
      return ce.apply(this, arguments);
    };
  } catch (e) {}
  root.OfficeProblems = { report: report, flush: flush, version: VER };
  setTimeout(flush, 2500);
})(typeof globalThis !== 'undefined' ? globalThis : this);
