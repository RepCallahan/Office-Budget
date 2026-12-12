/* Update screen. When the office server is in update mode it answers every request with code UPDATING.
   This file shows the "System update in progress" screen over the app and reloads it when update mode ends.
   It also times how long the app takes from opening until its data has finished syncing and reports that number (no personal data).
   It must be the first script on the page so it can watch every request to the office server. */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : null;
  if (!root || root.__updLock || typeof root.fetch !== 'function') return;
  root.__updLock = 1;
  var HOST = 'callahan-office.calvin-callahan.workers.dev';
  var SEAL = 'https://repcallahan.github.io/Office-Budget/img/wi-seal.png';
  var realFetch = root.fetch;
  var shown = false;

  var inflight = 0, gotOk = false, reported = false, lastEnd = 0, quiet = null;

  function appName() {
    var p = String(root.location && root.location.pathname || '').toLowerCase();
    if (p.indexOf('/district-day/') > -1) return p.indexOf('/app/') > -1 ? 'phone' : 'dd';
    if (p.indexOf('/passwords/') > -1) return 'passwords';
    if (p.indexOf('/documents/') > -1) return 'hub';
    return 'budget';
  }

  function maybeReport() {
    if (reported || shown || inflight > 0 || !gotOk) return;
    reported = true;
    var ms = Math.round(lastEnd);
    if (!(ms >= 0 && ms <= 120000)) return;
    try {
      realFetch.call(root, 'https://' + HOST + '/', { method: 'POST', credentials: 'omit', keepalive: true, body: JSON.stringify({ a: 'load.report', app: appName(), ms: ms }) }).catch(function () { });
    } catch (e) { }
  }

  function noteEnd(ok) {
    inflight = Math.max(0, inflight - 1);
    try { lastEnd = root.performance.now(); } catch (e) { lastEnd = 0; }
    if (ok) gotOk = true;
    if (quiet) clearTimeout(quiet);
    quiet = setTimeout(maybeReport, 1000);
  }

  function isUpdating(t) {
    return typeof t === 'string' && t.length < 400 && t.indexOf('"UPDATING"') > -1;
  }

  function show() {
    if (shown) return;
    shown = true;
    var css = '#upd-lock{position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;overflow:auto;' +
      'background:radial-gradient(ellipse at 50% 30%,#264a7c 0,#1b365d 55%,#142845 100%);color:#fff;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
      '#upd-lock .b{max-width:440px;width:100%}#upd-lock .o{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#b9c7dc}#upd-lock .o b{display:block;color:#fff;font-size:13px;letter-spacing:.14em}' +
      '#upd-lock .r{width:64px;height:2px;background:#c9a24b;margin:16px auto 22px;border-radius:2px}' +
      '#upd-lock .g{width:132px;height:132px;border-radius:50%;background:#fff;border:3px solid #c9a24b;box-shadow:0 0 0 6px rgba(201,162,75,.22),0 12px 30px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;margin:0 auto 24px;position:relative;animation:updp 2.8s ease-in-out infinite}' +
      '#upd-lock .g img{width:88px;height:auto;display:block}' +
      '#upd-lock .k{position:absolute;right:-4px;bottom:-4px;width:36px;height:36px;border-radius:50%;background:#1b365d;border:3px solid #fff;display:flex;align-items:center;justify-content:center}' +
      '#upd-lock h1{font-size:23px;font-weight:600;margin:0 0 8px;letter-spacing:.01em;color:#fff}' +
      '#upd-lock p{margin:0 auto 20px;color:#c9d5e8;max-width:360px}' +
      '#upd-lock .l{width:min(260px,70vw);height:4px;background:rgba(255,255,255,.2);border-radius:4px;overflow:hidden;margin:0 auto 20px}#upd-lock .l i{display:block;height:100%;width:40%;background:#c9a24b;border-radius:4px;animation:upds 1.8s ease-in-out infinite}' +
      '#upd-lock .s{display:inline-flex;gap:8px;align-items:center;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:6px 14px;font-size:13px;color:#e6edf7}' +
      '#upd-lock .d{width:8px;height:8px;border-radius:50%;background:#c9a24b;animation:updb 1.4s ease-in-out infinite}#upd-lock .f{margin-top:26px;font-size:12px;color:#8fa3c2}' +
      '@keyframes updp{0%,100%{transform:scale(1)}50%{transform:scale(1.04)}}@keyframes upds{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}@keyframes updb{0%,100%{opacity:1}50%{opacity:.35}}' +
      '#upd-lock .o{white-space:nowrap}#upd-lock .m:before{content:"\\00b7";padding:0 .6em}@media(max-width:520px){#upd-lock .o{font-size:10.5px;letter-spacing:.07em}#upd-lock .o b{font-size:12px;letter-spacing:.09em}}' +
      '@media(min-width:700px){#upd-lock .b{max-width:760px}#upd-lock .o,#upd-lock .f{text-align:left}#upd-lock .r{margin-left:0}#upd-lock .w{display:flex;align-items:center;gap:40px;text-align:left}#upd-lock .g{margin:0;flex:none;width:160px;height:160px}#upd-lock .g img{width:106px}#upd-lock .t p{margin-left:0;max-width:none}#upd-lock .l{margin-left:0}#upd-lock .f{margin-top:30px}}' +
      '@media(prefers-reduced-motion:reduce){#upd-lock *{animation:none!important}}';
    var html = '<div class="b" role="status" aria-live="polite"><div class="o"><b>Office of Rep. Calvin Callahan</b>Wisconsin State Assembly<span class="m"></span>District 35</div><div class="r"></div>' +
      '<div class="w"><div class="g"><img src="' + SEAL + '" alt="Wisconsin coat of arms" onerror="this.style.display=\'none\'"><div class="k"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div></div>' +
      '<div class="t"><h1>System update in progress</h1><p>This application is locked while an update is completed. Saving is turned off to protect your data. It will open on its own when the update is finished.</p>' +
      '<div class="l"><i></i></div><div class="s"><span class="d"></span> Access temporarily restricted</div></div></div><div class="f">No action is needed.</div></div>';
    function mount() {
      var st = document.createElement('style');
      st.textContent = css;
      var box = document.createElement('div');
      box.id = 'upd-lock';
      box.innerHTML = html;
      (document.head || document.documentElement).appendChild(st);
      (document.body || document.documentElement).appendChild(box);
    }
    if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
    setInterval(poll, 10000);
  }

  function poll() {
    try {
      realFetch.call(root, 'https://' + HOST + '/', { method: 'POST', cache: 'no-store', credentials: 'omit', body: JSON.stringify({ app: 'hub', a: 'ping' }) })
        .then(function (r) { return r.text(); })
        .then(function (t) { if (!isUpdating(t)) root.location.reload(); })
        .catch(function () { });
    } catch (e) { }
  }

  root.fetch = function (input) {
    var p = realFetch.apply(this, arguments);
    var url = '';
    try { url = typeof input === 'string' ? input : (input && input.url) || String(input || ''); } catch (e) { }
    if (url.indexOf(HOST) < 0) return p;
    inflight++;
    return p.then(function (r) {
      try {
        r.clone().text().then(function (t) {
          if (isUpdating(t)) show();
          noteEnd(!!(r.ok && t.indexOf('"ok":false') < 0));
        }, function () { noteEnd(false); });
      } catch (e) { noteEnd(false); }
      return r;
    }, function (err) { noteEnd(false); throw err; });
  };
})();
