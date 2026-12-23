/* Office Hub v12 — Time Off, Overview availability, and assigned to-dos.
   Data is office-wide and lives in the Hub's Google storage (the same Apps Script and board key as the Hub,
   app name 'timeoff'). Emails are sent by the Apps Script (v10) after each save; the browser never sends mail
   and never chooses email addresses. Staff only ever get email about their own requests. */
(function () {
'use strict';
/* v33 (Dec 8, 2026): hours instead of days (exact, kept as whole thousandths of an hour), policies assigned to people,
   HR balances (hours now + hours added each year), admin edit/delete of any request (soft delete, history kept),
   comp time earned (admin adds; staff submit for approval), staff balances table, and "No set schedule (always available)".
   All new fields are optional and additive; nothing stored is reset, migrated or deleted. */
var TO_APP = 'timeoff';
var $ = function (id) { return document.getElementById(id); };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function p2(n) { return (n < 10 ? '0' : '') + n; }
var MON = ['January','February','March','April','May','June','July','August','September','October','November','December'];
var MS = MON.map(function (m) { return m.slice(0, 3); });
var DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function pd(s) { var a = s.split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); }
function fd(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function addDays(s, n) { var d = pd(s); d.setDate(d.getDate() + n); return fd(d); }
function isWE(s) { var w = pd(s).getDay(); return w === 0 || w === 6; }
function todayStr() { return fd(new Date()); }
function fShort(s) { var d = pd(s); return MS[d.getMonth()] + ' ' + d.getDate(); }
function fLong(s) { var d = pd(s); return DOW[d.getDay()] + ', ' + MS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear(); }
function fRange(a, b) { if (a === b) return fLong(a); return fShort(a) + ' – ' + fShort(b) + ', ' + pd(b).getFullYear(); }
function tipCell(text) {
  var t = String(text || '').trim();
  if (!t) return '—';
  return '<span class="wrap">' + esc(t) + '</span>';
}
function fStamp(iso) { var d = new Date(iso); var h = d.getHours(), m = d.getMinutes(); return MS[d.getMonth()] + ' ' + d.getDate() + ', ' + (h % 12 || 12) + ':' + p2(m) + ' ' + (h < 12 ? 'AM' : 'PM'); }
function dy(n) { return num(n) + (Math.abs(n) === 1 ? ' day' : ' days'); }
function num(n) { return String(Math.round(n * 100) / 100); }
/* v33: hours are kept as whole thousandths of an hour ("mh"), so 7.125 hrs = 7125 and adding never drifts or rounds. */
function mhParse(v) {   // "7.125" -> 7125; up to 3 decimals; null if not a number like that
  var m = /^\s*(-)?(\d{1,6})(?:\.(\d{1,3})?)?\s*$/.exec(String(v == null ? '' : v)) || /^\s*(-)?()\.(\d{1,3})\s*$/.exec(String(v == null ? '' : v));
  if (!m) return null;
  var n = (+(m[2] || 0)) * 1000 + (+(((m[3] || '') + '000').slice(0, 3)));
  return m[1] ? -n : n;
}
function mhStr(mh) { mh = Math.round(+mh || 0); var a = Math.abs(mh), i = Math.floor(a / 1000), f = a % 1000; return (mh < 0 ? '-' : '') + i + (f ? '.' + String(1000 + f).slice(1).replace(/0+$/, '') : ''); }
function hrs(mh) { return mhStr(mh) + (Math.abs(Math.round(+mh || 0)) === 1000 ? ' hr' : ' hrs'); }
function hrsIn(mh) { return mh == null || mh === '' ? '' : mhStr(mh); }   // value for an <input>
function hpd() { return (st && st.settings && +st.settings.hours > 0) ? +st.settings.hours : 8; }   // hours per day (settings.hours, 8)
function daysToMh(d) { return Math.round((+d || 0) * hpd() * 1000); }   // an older amount saved in days, shown in hours
function mhToDays(mh) { return (+mh || 0) / 1000 / hpd(); }   // written next to the hours so older readers keep working
function mhOf(r) { return Math.round(hoursOf(r) * 1000); }
function uid() { return 'x' + Math.random().toString(36).slice(2, 9); }
function nextBizDay(s) { while (isWE(s)) s = addDays(s, 1); return s; }

/* ---------- holidays ---------- */
function nth(y, m, wd, n) { var d = new Date(y, m, 1); var off = (wd - d.getDay() + 7) % 7; return new Date(y, m, 1 + off + (n - 1) * 7); }
function lastWd(y, m, wd) { var d = new Date(y, m + 1, 0); var off = (d.getDay() - wd + 7) % 7; return new Date(y, m, d.getDate() - off); }
function usHolidayDefs(y) {
  return [[new Date(y, 0, 1), "New Year's Day"], [nth(y, 0, 1, 3), 'Martin Luther King Jr. Day'], [nth(y, 1, 1, 3), "Presidents' Day"],
    [lastWd(y, 4, 1), 'Memorial Day'], [new Date(y, 5, 19), 'Juneteenth'], [new Date(y, 6, 4), 'Independence Day'], [nth(y, 8, 1, 1), 'Labor Day'],
    [nth(y, 9, 1, 2), 'Columbus Day'], [new Date(y, 10, 11), 'Veterans Day'], [nth(y, 10, 4, 4), 'Thanksgiving Day'], [new Date(y, 11, 25), 'Christmas Day']];
}
function defaultClosed(name) { return name !== 'Martin Luther King Jr. Day'; }
/* v16: rolling holiday window = last year, this year, next year */
function winYears() { var y = new Date().getFullYear(); return { prev: y - 1, cur: y, next: y + 1 }; }
function winEnd() { return winYears().next + '-12-31'; }
function holNameKey(n) { return String(n || '').trim().toLowerCase(); }
function ensureHolidayWindow() {
  if (!st || !Array.isArray(st.holidays)) return 0;
  var w = winYears(), changed = 0, list = st.holidays;
  // 1) drop holiday entries that ended before last year (holidays only)
  var keep = list.filter(function (h) { return !(h && h.date && pd(holEnd(h)).getFullYear() < w.prev); });
  changed += list.length - keep.length;
  list = keep;
  // 2) add missing federal holidays for prev..next (never touch existing ones)
  var ids = {}; list.forEach(function (h) { if (h && h.id) ids[h.id] = 1; });
  function findByNameYear(name, y) { return list.filter(function (h) { return h && holNameKey(h.name) === holNameKey(name) && pd(holStart(h)).getFullYear() === y; })[0]; }
  for (var y = w.prev; y <= w.next; y++) {
    usHolidayDefs(y).forEach(function (x) {
      var date = fd(x[0]), name = x[1], id = 'us-' + y + '-' + date;
      if (ids[id] || findByNameYear(name, y)) return;
      var before = findByNameYear(name, y - 1);
      list.push({ id: id, date: date, name: name, closed: before ? !!before.closed : defaultClosed(name), ptoa: false, auto: 1 });
      ids[id] = 1; changed++;
    });
  }
  if (changed) { st.holidays = list; HM = holidayMap(); } // order kept (new ones appended): overlapping days show the same entry as before
  return changed;
}
function holStart(h) { return h.date; }
function holEnd(h) { return (h.end && h.end >= h.date) ? h.end : h.date; }
function holDateLabel(h) {
  var a = holStart(h), b = holEnd(h);
  return a === b ? fLong(a) : fRange(a, b);
}
function holDays(h) {
  var out = [], s = holStart(h), b = holEnd(h), g = 0;
  while (s <= b && g++ < 400) { out.push(s); s = addDays(s, 1); }
  return out;
}
function holidayMap() {
  var m = {};
  (st.holidays || []).forEach(function (h) {
    holDays(h).forEach(function (s) { m[s] = h; });
  });
  return m;
}
function isClosedHol(s) { var h = holAt(s); return !!(h && h.closed); }
function isPtoa(h) { return !!(h && h.closed && h.ptoa); }
function holBadge(h) {
  if (isPtoa(h)) return ' <span class="badge">PTOA · paid full 8-hour day</span>';
  if (h && h.closed) return ' <span class="badge">Office closed</span>';
  return ' <span class="badge off">Workday</span>';
}
/* v17: informational tag for the admin Holidays list (Wis. Stat. 230.35(4) state list vs federal-only) */
function holKind(h) {
  if (!h || !h.date || (h.end && h.end !== h.date)) return '';
  var n = String(h.name || '').toLowerCase().replace(/[’`]/g, "'"), md = h.date.slice(5), d = pd(h.date), dow = d.getDay(), dom = d.getDate();
  if (/break|ptoa|recess|retreat|after|half|friday/.test(n)) return '';
  var mon = dow === 1, obsMon = mon && (md === '01-02' || md === '07-05' || md === '12-26');
  if (/eve\b/.test(n) && /christmas|xmas|new\s*year/.test(n)) return 'state';
  if (/new\s*year|christmas|xmas|independence|fourth of july|4th of july|july\s*4/.test(n)) return 'state';
  if (/martin|mlk|king/.test(n) && md.slice(0, 2) === '01' && mon) return 'state';
  if (/memorial/.test(n) && md.slice(0, 2) === '05' && mon) return 'state';
  if (/labor|labour/.test(n) && md.slice(0, 2) === '09' && mon) return 'state';
  if (/thanksgiving/.test(n) && md.slice(0, 2) === '11' && dow === 4 && dom >= 22 && dom <= 28) return 'state';
  if (md === '12-24' || md === '12-25' || md === '12-31' || md === '01-01' || md === '07-04' || (obsMon && /observ|holiday|day off/.test(n))) return 'state';
  if (/president|washington/.test(n) || /juneteenth/.test(n) || /columbus|indigenous/.test(n) || /veteran/.test(n)) return 'federal';
  return '';
}
function holTag(h) { var k = holKind(h); return k === 'state' ? ' <span class="badge">State holiday</span>' : k === 'federal' ? ' <span class="badge off">Federal</span>' : ''; }
function holMark(h) { return isPtoa(h) ? 'P' : (h && h.closed ? 'H' : 'W'); }
function holTitle(h) {
  if (isPtoa(h)) return h.name + ' · PTOA, paid full 8-hour day';
  if (h && h.closed) return h.name + ' · office closed';
  return h.name + ' · workday, office open';
}
var HM = {};
function holAt(s) { return HM[s] || null; }

/* ---------- seed + state ---------- */
var st;
function newFeedToken() {
  try { if (window.OfficeCloud && OfficeCloud.newSecret) return OfficeCloud.newSecret().slice(0, 32); } catch (e) {}
  return uid() + uid() + uid() + uid();
}
function defaultHolidays() {
  var list = [], y0 = new Date().getFullYear();
  for (var yi = y0 - 1; yi <= y0 + 1; yi++) {
    usHolidayDefs(yi).forEach(function (x) {
      list.push({ id: 'us-' + yi + '-' + fd(x[0]), date: fd(x[0]), name: x[1], closed: defaultClosed(x[1]), ptoa: false });
    });
  }
  // Office closures carried over from the reviewed Hub demo. Review them in Time Off > Settings > Time Off.
  list.push({ id: 'h1', date: y0 + '-11-27', name: 'Office Thanksgiving - PTOA', closed: true, ptoa: true });
  list.push({ id: 'h2', date: y0 + '-12-24', end: (y0 + 1) + '-01-01', name: 'Office holiday break', closed: true, ptoa: true });
  return list;
}
function seed() {
  return {
    v: 12, me: '', staff: [],
    policies: [
      { id: 'p1', name: 'Vacation', limit: null, approvals: 1, custom: true, accrual: 'year', carry: null, notice: 7, maxRun: null, neg: true },
      { id: 'p2', name: 'Sick Day', limit: null, approvals: 0, custom: true, accrual: 'year', carry: null, notice: 0, maxRun: null, neg: true },
      { id: 'p3', name: 'Work From Home Request', limit: 5, approvals: 1, custom: false, accrual: 'year', carry: null, notice: 1, maxRun: 2, neg: false },
      { id: 'p4', name: 'Comp Time', limit: null, approvals: 1, custom: true, accrual: 'year', carry: null, notice: 1, maxRun: null, neg: true }],
    holidays: defaultHolidays(),
    settings: { ysM: 1, ysD: 1, hours: 8, name: 'Callahan Office', feedToken: newFeedToken(), selfApprove: true, remindAfter: 2, upcomingDays: 1, digestDay: 1 },
    admins: [], schedules: {}, adjustments: [], requests: [], usedArchive: [], tasks: [], nlog: [],
    names: {}, approverIds: [], hubUrl: ''
  };
}

/* ---------- storage: Hub Google storage (Apps Script), app 'timeoff', same board key ---------- */
var SYNC = { cfg: null, rev: 0, base: null, loaded: false, loading: null, failed: false, off: false, err: '',
  saving: false, again: false, timer: null, queue: [], lastFetch: 0 };
var LOCAL_ONLY = { me: 1, staff: 1 };
function snapshot() { var c = {}; Object.keys(st).forEach(function (k) { if (!LOCAL_ONLY[k]) c[k] = st[k]; }); return JSON.stringify(c); }
function normalize(o) {
  var d = seed();
  if (!o || typeof o !== 'object' || Array.isArray(o)) o = d;
  Object.keys(d).forEach(function (k) { if (o[k] == null) o[k] = d[k]; });
  Object.keys(d.settings).forEach(function (k) { if (o.settings[k] == null) o.settings[k] = d.settings[k]; });
  ['policies', 'holidays', 'admins', 'adjustments', 'requests', 'usedArchive', 'tasks', 'nlog', 'approverIds', 'districtDays'].forEach(function (k) { if (!Array.isArray(o[k])) o[k] = []; });
  if (!o.schedules || typeof o.schedules !== 'object') o.schedules = {};
  if (!o.names || typeof o.names !== 'object') o.names = {};
  if (!o.hrBalances || typeof o.hrBalances !== 'object' || Array.isArray(o.hrBalances)) o.hrBalances = {};   // v33
  if (!Array.isArray(o.compEarned)) o.compEarned = [];   // v33
  if (!Array.isArray(o.earlyReturns)) o.earlyReturns = [];   // v34
  if (!Array.isArray(o.madeUp)) o.madeUp = [];   // v34
  if (!Array.isArray(o.reqChanges)) o.reqChanges = [];   // v34
  o.v = 12;
  o.me = st ? st.me : ''; o.staff = st ? st.staff : [];
  return o;
}
function adoptObj(o) { st = normalize(o); HM = holidayMap(); }
function storageMsg() {
  if (SYNC.off) return 'Time Off needs the Hub’s office storage. Reopen Office Hub.';
  return 'Couldn’t reach Office Hub storage' + (SYNC.err ? ' (' + SYNC.err + ')' : '') + '. Close and reopen Office Hub to try again.';
}
function errCode(err) { return String((err && (err.code || err.message)) || 'error'); }
function cloudCfg() {
  if (SYNC.cfg) return Promise.resolve(SYNC.cfg);
  if (typeof OfficeCloud === 'undefined' || !window.t) return Promise.resolve(null);
  return OfficeCloud.getConfig(window.t).then(function (c) {
    if (c && OfficeCloud.isOn(c)) { SYNC.cfg = c; return c; }
    return null;
  });
}
function loadRemote() {
  if (SYNC.loading) return SYNC.loading;
  SYNC.loading = cloudCfg().then(function (cfg) {
    if (!cfg) { SYNC.off = true; return; }
    try { if (window.t && window.t.board) window.t.board('url').then(function (b) { if (b && b.url) SYNC.boardUrl = b.url; }, function () {}); } catch (e) {}
    var pre = SYNC.pre; SYNC.pre = null;   // v24: the one-trip answer already carried this
    return (pre ? Promise.resolve(pre) : OfficeCloud.getWithClaim(cfg, TO_APP)).then(function (r) {
      SYNC.rev = r.rev; SYNC.lastFetch = Date.now(); SYNC.failed = false; SYNC.off = false;
      if (r.has) { adoptObj(JSON.parse(r.body)); SYNC.base = r.body; }
      else { adoptObj(seed()); SYNC.base = null; SYNC.loaded = true; sync(); save(); } // first open creates the record
    });
  }).catch(function (err) { SYNC.failed = true; SYNC.err = errCode(err); }).then(function () {
    SYNC.loaded = true; SYNC.loading = null; afterLoad();
  });
  return SYNC.loading;
}
/* Pull newer data (someone else saved) when a Time Off view opens or every minute. Never while saving. */
/* v19: never refresh while someone is typing or a dialog is open (the background refresh must not wipe a form). */
function editingNow() {
  var ov = $('to-ov'); if (ov && !ov.hidden) return true;
  var a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
  return !!document.querySelector('.overlay:not([hidden]):not(#bulletin-overlay)');
}
function refreshRemote(force) {
  if (!SYNC.loaded || SYNC.failed || SYNC.off || !SYNC.cfg || SYNC.saving || SYNC.timer || SYNC.loading || SYNC.unsaved) return Promise.resolve(false);   // v21: an unsaved change is never replaced
  if (!force && Date.now() - SYNC.lastFetch < 20000) return Promise.resolve(false);
  if (!force && editingNow()) return Promise.resolve(false);
  SYNC.lastFetch = Date.now();
  return OfficeCloud.get(SYNC.cfg.u, TO_APP, SYNC.cfg.s).then(function (r) {
    if (SYNC.saving || SYNC.timer || !r.has || r.rev === SYNC.rev) return false;
    SYNC.rev = r.rev; SYNC.base = r.body; adoptObj(JSON.parse(r.body)); afterLoad(); return true;
  }, function () { return false; });
}
/* 3-way merge used when two people save at the same time (CONFLICT): lists with ids merge per item,
   objects merge per key, anything else keeps this browser's change only if it made one. */
function jsEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function isIdList(x) { return Array.isArray(x) && x.length > 0 && x.every(function (v) { return v && typeof v === 'object' && v.id != null; }); }
function merge3(base, loc, rem) {
  if (jsEq(loc, base)) return rem === undefined ? loc : rem;
  if (jsEq(rem, base) || rem === undefined) return loc;
  if (loc === undefined) return undefined; // deleted here
  var bothLists = Array.isArray(loc) && Array.isArray(rem) && (isIdList(loc) || isIdList(rem) || isIdList(base));
  if (bothLists && (!base || Array.isArray(base))) {
    var bm = {}, lm = {}, out = [], seen = {};
    (base || []).forEach(function (x) { if (x && x.id != null) bm[x.id] = x; });
    loc.forEach(function (x) { if (x && x.id != null) lm[x.id] = x; });
    rem.forEach(function (x) {
      if (!x || x.id == null) return;
      seen[x.id] = 1;
      if (bm[x.id] && !lm[x.id]) return; // deleted in this browser
      var v = lm[x.id] ? merge3(bm[x.id], lm[x.id], x) : x;
      if (v !== undefined) out.push(v);
    });
    loc.forEach(function (x) { if (x && x.id != null && !seen[x.id] && !bm[x.id]) out.push(x); }); // new here
    return out;
  }
  if (loc && rem && typeof loc === 'object' && typeof rem === 'object' && !Array.isArray(loc) && !Array.isArray(rem)) {
    var o = {}, b = (base && typeof base === 'object' && !Array.isArray(base)) ? base : {};
    var keys = {}; Object.keys(loc).concat(Object.keys(rem), Object.keys(b)).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      var v = merge3(b[k], loc[k], rem[k]);
      if (v !== undefined) o[k] = v;
    });
    return o;
  }
  return loc;
}
/* Shared lookups the Apps Script needs to send email (names, who approves, the board link). */
function stampShared() {
  st.names = st.names || {};
  st.staff.forEach(function (e) { if (e.id && e.name) st.names[e.id] = e.name; });
  st.approverIds = st.staff.filter(function (e) { return isAdminMember(e); }).map(function (e) { return e.id; });
  // v18: also save current board member ids and avatar URLs for the phone app.
  // Does not delete names (history still needs them). People who have left drop off memberIds
  // the next time Office Hub is opened on Trello.
  st.memberIds = st.staff.map(function (e) { return e.id; }).filter(Boolean);
  st.avatars = {};
  st.staff.forEach(function (e) {
    if (!e.id) return;
    var url = '';
    if (window.Docs && typeof Docs.avatarUrlOf === 'function') url = Docs.avatarUrlOf(e) || '';
    if (!url) {
      url = String(e.avatarUrl || e.avatar || '');
      if (/trello-members\.s3/.test(url) && !/\.(png|jpe?g|gif|webp)(\?|$)/i.test(url)) url = url.replace(/\/$/, '') + '/170.png';
    }
    if (/^https:\/\//i.test(url)) st.avatars[e.id] = url;
  });
  if (SYNC.boardUrl) st.hubUrl = SYNC.boardUrl;
}
function save() {
  if (!SYNC.loaded || SYNC.failed || SYNC.off || !SYNC.cfg) { if (SYNC.loaded) toast(storageMsg()); return false; }
  stampShared();
  clearTimeout(SYNC.timer);
  SYNC.timer = setTimeout(function () { SYNC.timer = null; flushSave(); }, 250);
  return true;
}
function flushSave() {
  if (SYNC.saving) { SYNC.again = true; return; }
  SYNC.saving = true; SYNC.again = false;
  var tries = 0, merged = false;
  function attempt() {
    var body = snapshot();
    return OfficeCloud.put(SYNC.cfg.u, TO_APP, SYNC.cfg.s, body, SYNC.rev).then(function (w) {
      SYNC.rev = w.rev; SYNC.base = body; SYNC.lastFetch = Date.now();
    }, function (err) {
      if (err && err.code === 'CONFLICT' && tries++ < 4) {
        return OfficeCloud.get(SYNC.cfg.u, TO_APP, SYNC.cfg.s).then(function (r) {
          var base = SYNC.base ? JSON.parse(SYNC.base) : {};
          var remote = r.has ? JSON.parse(r.body) : {};
          adoptObj(merge3(base, JSON.parse(snapshot()), remote));
          SYNC.rev = r.rev; SYNC.base = r.has ? r.body : null; merged = true;
          stampShared();
          return attempt();
        });
      }
      throw err;
    });
  }
  attempt().then(function () {
    SYNC.saving = false;
    if (SYNC.unsaved) { SYNC.unsaved = false; SYNC.fails = 0; toNote(''); toast('Saved'); }   // v21
    flushNotify();
    if (SYNC.again) return flushSave();
    if (merged) afterLoad();
  }, function (err) {
    SYNC.saving = false;
    var c = errCode(err);
    if (c === 'TOO_BIG') toast('Time Off data is too large to save. Use Settings › Time Off › Clean up history.');
    else {   // v21: keep the change on screen, try again on its own, and say so until it is saved
      SYNC.unsaved = true; SYNC.fails = (SYNC.fails || 0) + 1;
      toNote('Didn’t save your Time Off change yet (' + c + '). Trying again… Click here to try now.');
      clearTimeout(SYNC.retryT);
      SYNC.retryT = setTimeout(function () { if (SYNC.unsaved && !SYNC.saving) flushSave(); }, [3000, 8000, 20000, 45000][Math.min(SYNC.fails, 4) - 1]);
    }
    if (SYNC.again) flushSave();
  });
}
/* v21: the "didn't save" note uses the Hub's existing warning banner. */
function toNote(msg) {
  var b = document.getElementById('banner'); if (!b) { if (msg) toast(msg); return; }
  if (!msg) { if (b.dataset.v21to) { delete b.dataset.v21to; b.style.cursor = ''; b.hidden = true; } return; }
  b.className = 'banner'; b.textContent = msg; b.dataset.v21to = '1'; b.style.cursor = 'pointer'; b.hidden = false;
}
document.addEventListener('click', function (e) {
  var b = e.target && e.target.closest ? e.target.closest('#banner') : null;
  if (b && b.dataset.v21to && SYNC.unsaved && !SYNC.saving) { clearTimeout(SYNC.retryT); flushSave(); }
});
/* Emails: queued by notify(), posted to the Apps Script after the save that contains the change. */
function flushNotify() {
  if (!SYNC.queue.length || !SYNC.cfg || !window.Docs || !Docs.postOfficeRequest) return;
  var q = SYNC.queue.splice(0, SYNC.queue.length);
  q.forEach(function (n) {
    Docs.postOfficeRequest(SYNC.cfg.u, { mode: 'timeoffnotify', key: SYNC.cfg.s, kind: n.kind, id: n.id }).then(function (res) {
      if (!res || !res.ok) return;
      var miss = (res.missing || []).filter(Boolean);
      if (miss.length) toast('No email on file for ' + miss.join(', ') + ', so no email was sent to them. They can add one in Settings.');
    });
  });
}
function timeoffPost(mode, extra) {
  if (!SYNC.cfg || !window.Docs || !Docs.postOfficeRequest) return Promise.resolve({ ok: false, code: 'NO_STORAGE' });
  var p = { mode: mode, key: SYNC.cfg.s }; Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
  return Docs.postOfficeRequest(SYNC.cfg.u, p);
}
function sharedNeedsSave() {
  var before = JSON.stringify({ ids: st.memberIds || [], av: st.avatars || {} });
  stampShared();
  return before !== JSON.stringify({ ids: st.memberIds || [], av: st.avatars || {} });
}
function afterLoad() {
  // Sync live board members first, then save if holidays rolled or memberIds/avatars need writing.
  // v18 called save() only when holidays changed, and it ran stampShared before sync(), so
  // opening the Hub did not write avatars or current member ids.
  sync();
  var holChanged = ensureHolidayWindow();
  var sharedChanged = sharedNeedsSave();
  if (SYNC.loaded && !SYNC.failed && !SYNC.off && SYNC.cfg && (holChanged || sharedChanged)) save();
  refreshNav();
  try { if (typeof window.renderSidebarUser === 'function') window.renderSidebarUser(); } catch (e) {}
  try { if (typeof window.renderAll === 'function' && window.state) window.renderAll(); } catch (e) {}
  var act = document.querySelector('.nav-btn.is-active'), name = act && act.getAttribute('data-section');
  try {
    if (name === 'overview' && typeof window.renderOverview === 'function') window.renderOverview();
    if (name === 'settings') { if (typeof window.renderSettings === 'function') window.renderSettings(); var slot = $('to-ics-slot'); if (slot) slot.innerHTML = icsCard(); }
  } catch (e) {}
  if (cur && !$('to-ov').hidden) return; // a Time Off dialog is open: don't redraw under it
  if (cur) render();
}

/* ---------- lookups + math ---------- */
var SAMPLE_EMP = '__sample_staff', SAMPLE_POL = '__sample_pol';
function emp(id) { if (id === SAMPLE_EMP) return { id: id, name: 'Sample Staff' }; return (st.staff.filter(function (e) { return e.id === id; })[0] || { id: id, name: 'Former member' }); }
function initialsOf(name) {
  var p = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  if (p.length === 1) return p[0].slice(0, 2).toUpperCase();
  return (p[0].charAt(0) + p[p.length - 1].charAt(0)).toUpperCase();
}
function avatarColor(id) {
  var colors = ['#1b365d', '#2a4a73', '#0f4c5c', '#2f5d50', '#3d4e6b'];
  var n = 0, s = String(id || '');
  for (var i = 0; i < s.length; i++) n = ((n * 33) + s.charCodeAt(i)) >>> 0;
  return colors[n % colors.length];
}
function avatarHtml(person) {
  person = person || {};
  if (person.avatarUrl) return '<img class="avatar" src="' + esc(person.avatarUrl) + '" alt="">';
  return '<span class="avatar" style="background:' + avatarColor(person.id) + '">' + esc(person.initials || initialsOf(person.name)) + '</span>';
}
function whoHtml(person, extra) {
  person = person || { name: 'Unknown' };
  return '<span class="who' + (extra ? ' ' + extra : '') + '">' + avatarHtml(person) + '<span class="who-name">' + esc(person.name) + '</span></span>';
}
function barLabel(r, span) {
  var p = pol(r.pol) || { name: 'Time off' };
  if (r.mode === 'custom') return tcompact(r);
  if (span <= 1) return p.name.charAt(0).toUpperCase() + '.';
  if (polKey(p) === 'wfh') return 'Work from home';
  return p.name;
}
function holTipText(h) {
  var status = isPtoa(h) ? 'PTOA · paid full 8-hour day' : (h.closed ? 'Office closed' : 'Workday');
  var lines = [h.name, status];
  if (holStart(h) !== holEnd(h)) lines.push(holDateLabel(h));
  return lines.join('\n');
}
function barTipText(e, r) {
  var p = pol(r.pol) || { name: 'Time off' };
  if (!isAdmin()) return p.name + (r.mode === 'custom' ? ' · Out ' + tlabel(r) + (r.start !== r.end ? ' each day' : '') : '');
  var when = r.mode === 'custom' ? (fLong(r.start) + (r.start !== r.end ? ' – ' + fLong(r.end) : '') + '\n' + 'Hours\t' + tlabel(r) + (r.start !== r.end ? ' each day' : '')) : fRange(r.start, r.end);
  var lines = [e.name, p.name + ' · ' + (r.status === 'pending' ? 'Pending approval' : 'Approved')];
  lines.push('Dates\t' + when.split('\n')[0]);
  if (when.indexOf('\n') >= 0) lines.push(when.split('\n')[1]);
  lines.push('Time off\t' + durPlain(r));
  if (r.reason) lines.push('Reason\t' + r.reason);
  if (r.status === 'pending') lines.push('Submitted\t' + fStamp(r.submitted));
  else if (r.auto) lines.push('Approver\tAuto-approved (no approval needed)');
  else if (r.by) lines.push('Approver\t' + emp(r.by).name + (r.at ? ' · ' + fStamp(r.at) : ''));
  if (r.note) lines.push('Note\t' + r.note);
  return lines.join('\n');
}
function bindCalTips(scope) {
  var tip = $('cal-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'cal-tip';
    tip.className = 'cal-tip to-scope';
    tip.hidden = true;
    document.body.appendChild(tip);
  }
  function hide() { tip.hidden = true; }
  function place(el) {
    var r = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    var left = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), window.innerWidth - tw - 8);
    var top = r.top - th - 10, below = false;
    if (top < 8) { top = r.bottom + 10; below = true; }
    tip.classList.toggle('is-below', below);
    var ax = Math.min(Math.max(14, r.left + r.width / 2 - left), tw - 14);
    tip.style.setProperty('--arrow-x', ax + 'px');
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }
  function show(el) {
    var raw = el.getAttribute('data-tip');
    if (!raw) return;
    tip.innerHTML = raw.split('\n').map(function (line, i) {
      if (i === 0) return '<div class="tip-title">' + esc(line) + '</div>';
      var kv = line.split('\t');
      if (kv.length > 1) return '<div class="tip-row"><span class="tip-k">' + esc(kv[0]) + '</span><span class="tip-v">' + esc(kv.slice(1).join(' ')) + '</span></div>';
      return '<div class="tip-sub">' + esc(line) + '</div>';
    }).join('');
    tip.hidden = false;
    place(el);
  }
  scope.querySelectorAll('[data-tip]').forEach(function (el) {
    el.addEventListener('mouseenter', function () { show(el); });
    el.addEventListener('mouseleave', hide);
    el.addEventListener('focus', function () { show(el); });
    el.addEventListener('blur', hide);
  });
  hide();
}
function pol(id) { if (id === SAMPLE_POL) return { id: id, name: 'Vacation', limit: null }; return st.policies.filter(function (p) { return p.id === id; })[0]; }
function me() { return emp(st.me); }
function isOwner(m) { return !!(m && window.Docs && Docs.isAdmin && Docs.isAdmin(m, window.state && window.state.admin)); }
function isAdminMember(m) { return !!(m && m.id && (isOwner(m) || (st.admins || []).indexOf(m.id) >= 0)); }
function isAdmin() { return isAdminMember(me()); }
function adminCount() { return st.staff.filter(function (e) { return isAdminMember(e); }).length; }
function approvers() { return st.staff.filter(function (e) { return e.admin; }); }
function H() { return st.settings.hours; }
var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function schedOf(id) {
  var s = (st.schedules || {})[id];
  var days = s && s.days && s.days.length ? s.days.slice().sort() : [1, 2, 3, 4, 5];
  var al = !!(s && s.always === true);   // v33: No set schedule (always available)
  return { days: al ? [0, 1, 2, 3, 4, 5, 6] : days, hours: s && +s.hours > 0 ? +s.hours : H(), custom: !al && !!(s && ((s.days && s.days.join(',') !== '1,2,3,4,5') || +s.hours > 0)), always: al };
}
/* ---------- v28: hours per weekday and dated schedule changes (additive; old schedules {days, hours, start} work unchanged) ----------
   schedules[id].times  = { "<weekday 0-6>": { from: "HH:MM", to: "HH:MM" } }  hours this person is in Calvin's office that weekday (missing = full day)
   schedules[id].next   = { from: "YYYY-MM-DD", days: [...], hours: n|null, times: {...} }  a schedule change that starts on that date
   Before next.from the schedule in days/hours/times is used, so earlier time off still counts the old way. ---------- */
function schedPlanNorm(p) {
  p = p && typeof p === 'object' ? p : {};
  var days = Array.isArray(p.days) && p.days.length ? p.days.map(Number).filter(function (d) { return d >= 0 && d <= 6; }).sort() : [1, 2, 3, 4, 5];
  var times = {};
  if (p.times && typeof p.times === 'object') Object.keys(p.times).forEach(function (k) {
    var t = p.times[k]; if (t && /^\d\d:\d\d$/.test(t.from || '') && /^\d\d:\d\d$/.test(t.to || '') && tmin(t.to) > tmin(t.from) && days.indexOf(+k) >= 0) times[k] = { from: t.from, to: t.to };
  });
  return { days: days, hours: +p.hours > 0 ? +p.hours : null, times: times };
}
function schedRaw(id) { var s = (st.schedules || {})[id]; return s && typeof s === 'object' ? s : {}; }
function schedPlanAt(id, s) {   // the schedule in effect on date s
  var raw = schedRaw(id), nx = raw.next && typeof raw.next === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(raw.next.from || '') ? raw.next : null;
  if (nx && s && s >= nx.from) return schedPlanNorm(nx);
  return schedPlanNorm(raw);
}
function schedAlways(id) { return schedRaw(id).always === true; }   // v33: missing = off
function schedDayWin(id, s) {   // {from,to} if this person is in the office only part of that weekday, else null
  if (schedAlways(id)) return null;
  var p = schedPlanAt(id, s), w = p.times[String(pd(s).getDay())];
  return w ? { from: w.from, to: w.to } : null;
}
function schedDayHours(id, s) { var w = schedDayWin(id, s); return w ? (tmin(w.to) - tmin(w.from)) / 60 : schedPlanAt(id, s).hours || H(); }
function schedBaseHours(id) { var raw = schedRaw(id); return (+raw.hours > 0 ? +raw.hours : 0) || H(); }   // one "day" = this many hours
function reqHoursSum(emp, a, b, custom, from, to) {   // hours of time off: full days count that day's scheduled hours; custom hours count only the part inside them
  var sum = 0;
  workdaysFor(emp, a, b).forEach(function (s) {
    var w = schedDayWin(emp, s);
    if (!custom) { sum += schedDayHours(emp, s); return; }
    var f = tmin(from), t = tmin(to);
    if (w) { f = Math.max(f, tmin(w.from)); t = Math.min(t, tmin(w.to)); }
    sum += Math.max(0, t - f) / 60;
  });
  return sum;
}
function customOutsideSched(emp, s, from, to) {   // custom hours that fall outside the scheduled office hours on that day
  var w = schedDayWin(emp, s);
  return !!w && (tmin(from) < tmin(w.from) || tmin(to) > tmin(w.to));
}
function schedWinLabel(w) { return w ? fT(w.from) + ' – ' + fT(w.to) : ''; }
function schedPlanLabel(p) {   // "Mon – Fri · 8 hrs/day" or "Mon – Fri · Fri 8:00 AM – 12:00 PM"
  var days = p.days, dl = days.join(',') === '1,2,3,4,5' ? 'Mon – Fri' : days.map(function (x) { return WD[x]; }).join(', ');
  var parts = [], anyT = false;
  days.forEach(function (d) { var w = p.times[String(d)]; if (w) { anyT = true; parts.push(WD[d] + ' ' + fT(w.from) + ' – ' + fT(w.to)); } });
  return dl + ' · ' + num(p.hours || H()) + ' hrs/day' + (anyT ? ' · ' + parts.join(', ') + ' in office' : '');
}
function worksOn(id, s) { if (schedAlways(id)) return true; return schedPlanAt(id, s).days.indexOf(pd(s).getDay()) >= 0; }   // v28: dated schedule changes
function schedDaysLabel(id) {
  var d = schedOf(id).days;
  if (d.join(',') === '1,2,3,4,5') return 'Mon – Fri';
  return d.map(function (x) { return WD[x]; }).join(', ');
}
function schedHasHours(id) { var raw = schedRaw(id); return Object.keys(schedPlanNorm(raw).times).length > 0 || !!(raw.next && Object.keys(schedPlanNorm(raw.next).times).length); }
function schedLabel(id) {   // v28: adds partial-hours days and a dated schedule change
  if (schedAlways(id)) return 'No set schedule (always available)';   // v33
  var s = schedOf(id), raw = schedRaw(id), base = schedPlanLabel(schedPlanNorm(raw));
  if (!schedHasHours(id) && !(raw.next && raw.next.from)) return schedDaysLabel(id) + ' · ' + num(s.hours) + ' hrs/day';
  if (raw.next && raw.next.from) base += ' · from ' + fShort(raw.next.from) + ': ' + schedPlanLabel(schedPlanNorm(raw.next));
  return base;
}
function workdaysFor(id, a, b) { var al = schedAlways(id), out = [], s = a, g = 0; while (s <= b && g++ < 400) { if (al || (worksOn(id, s) && !isClosedHol(s))) out.push(s); s = addDays(s, 1); } return out; }
function workdays(a, b) { var out = [], s = a, g = 0; while (s <= b && g++ < 400) { if (!isWE(s) && !isClosedHol(s)) out.push(s); s = addDays(s, 1); } return out; }
function dayStartMin(empId, s) { var w = schedDayWin(empId, s), o = officeWinOf(st.settings); return w ? tmin(w.from) : o ? tmin(o.from) : 480; }   // v34: when that day starts: schedule window, else office hours, else 8:00 AM
function hoursOf(r) {   // v28: partial-hours days count only the scheduled hours. v34: an approved "I'm back" time (endT) cuts the last day short
  var h = reqHoursSum(r.emp, r.start, r.end, r.mode === 'custom', r.from, r.to);
  if (r.endT && r.mode !== 'custom' && /^\d\d:\d\d$/.test(r.endT) && workdaysFor(r.emp, r.end, r.end).length) {
    var full = schedDayHours(r.emp, r.end), part = Math.min(full, Math.max(0, (tmin(r.endT) - dayStartMin(r.emp, r.end)) / 60));
    h = h - full + part;
  }
  return h;
}
function daysOf(r) { return hoursOf(r) / schedBaseHours(r.emp); }
function period(t) {
  var y = pd(t).getFullYear(); var s = y + '-' + p2(st.settings.ysM) + '-' + p2(st.settings.ysD);
  if (s > t) { y--; s = y + '-' + p2(st.settings.ysM) + '-' + p2(st.settings.ysD); }
  var e = addDays((y + 1) + '-' + p2(st.settings.ysM) + '-' + p2(st.settings.ysD), -1);
  return { start: s, end: e };
}
function hasLimit(p) { return !!(p && p.limit != null && p.limit !== ''); }
function polAdminOnly(id) { var p = (st.policies || []).filter(function (x) { return x && x.id === id; })[0]; return !!(p && p.adminOnly === true); }   // v27: missing = off
function polFor(p, id) { return !!p && (!Array.isArray(p.assignees) || p.assignees.indexOf(id) >= 0); }   // v33: no list = everyone
function reqPolicies() { return st.policies.filter(function (p) { return (!p.adminOnly || isAdmin()) && polFor(p, st.me); }); }
function polLimitMh(p) { if (!p) return null; if (p.limitMh != null && p.limitMh !== '' && isFinite(+p.limitMh)) return Math.round(+p.limitMh); return hasLimit(p) ? daysToMh(p.limit) : null; }
function polCarryMh(p) { if (!p || p.carry === 'all') return p && p.carry === 'all' ? 'all' : 0; if (p.carryMh != null && p.carryMh !== '' && isFinite(+p.carryMh)) return Math.round(+p.carryMh); return p.carry ? daysToMh(p.carry) : 0; }
function polMaxMh(p) { if (!p) return 0; if (p.maxRunMh != null && p.maxRunMh !== '' && isFinite(+p.maxRunMh)) return Math.round(+p.maxRunMh); return +p.maxRun ? daysToMh(p.maxRun) : 0; }
function isCompPol(p) { return !!p && polKey(p) === 'comp'; }
function compPol() { return st.policies.filter(isCompPol)[0] || null; }
function hrKey(empId, polId) { return empId + '|' + polId; }
function hrEntry(empId, polId) { var e = (st.hrBalances || {})[hrKey(empId, polId)]; return e && typeof e === 'object' && isFinite(+e.mh) && /^\d{4}-\d{2}-\d{2}$/.test(e.asOf || '') ? e : null; }
function hasBal(empId, p) { return !!p && (hasLimit(p) || isCompPol(p) || !!hrEntry(empId, p.id)); }   // v27: request forms hide admin-only policies from staff
function polKey(p) {
  var n = ((p && p.name) || '').toLowerCase();
  if (n.indexOf('sick') >= 0) return 'sick';
  if (n.indexOf('work from home') >= 0 || n === 'wfh') return 'wfh';
  if (n.indexOf('comp') >= 0) return 'comp';
  if (n.indexOf('vacation') >= 0) return 'vac';
  return 'other';
}
/* v33: every amount below is in mh (thousandths of an hour). Older entries saved in days are read as days x hours per day. */
function adjMh(a) { return a && a.mh != null && a.mh !== '' && isFinite(+a.mh) ? Math.round(+a.mh) : daysToMh(a ? a.days : 0); }
function muEff(c) {   // v34: made up hours count from the later of the day worked and the day an admin approved them (waiting ones: today), so a late approval is never lost to an earlier HR date
  var d = c.date || '', a = c.status === 'approved' && c.at ? fd(new Date(c.at)) : todayStr();
  return a > d ? a : d;
}
function rawUsed(empId, polId, per) {
  var used = 0, pend = 0, adj = 0, earn = 0, epend = 0, mu = 0, mupend = 0, inP = function (d) { return d >= per.start && d <= per.end; };
  st.adjustments.forEach(function (a) { if (a.emp === empId && a.pol === polId && inP(a.date)) adj += adjMh(a); });
  st.requests.forEach(function (r) { if (r.emp === empId && r.pol === polId && inP(r.start)) { if (r.status === 'approved') used += mhOf(r); else if (r.status === 'pending') pend += mhOf(r); } });
  (st.usedArchive || []).forEach(function (a) { if (a.emp === empId && a.pol === polId && inP(a.date)) used += adjMh(a); }); // v19: cleaned-up history still counts
  (st.compEarned || []).forEach(function (c) { if (c && c.emp === empId && c.pol === polId && inP(c.date)) { if (c.status === 'approved') earn += Math.round(+c.mh || 0); else if (c.status === 'pending') epend += Math.round(+c.mh || 0); } });   // v33: comp time earned
  (st.madeUp || []).forEach(function (c) { if (c && c.emp === empId && c.pol === polId && inP(muEff(c))) { if (c.status === 'approved') mu += Math.round(+c.mh || 0); else if (c.status === 'pending') mupend += Math.round(+c.mh || 0); } });   // v34: made up time
  return { used: used, pend: pend, adj: adj + earn + mu, adjOnly: adj, earn: earn, epend: epend, mu: mu, mupend: mupend };
}
function accruedOf(p, per, t) {
  var lim = polLimitMh(p) || 0;
  if (p.accrual !== 'month') return lim;
  var a = pd(per.start), b = pd(t), months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
  months = Math.max(0, Math.min(12, months));
  return Math.round(lim * months / 12);   // to the nearest thousandth of an hour
}
function carryOf(p, empId, per) {
  var c = polCarryMh(p); if (!c) return 0;
  var prev = period(addDays(per.start, -1)), u = rawUsed(empId, p.id, prev), left = (polLimitMh(p) || 0) + u.adj - u.used;
  if (left <= 0) return 0;
  return c === 'all' ? left : Math.min(left, c);
}
function nextYearStart(s) { return addDays(period(s).end, 1); }
function hrYearMh(p, e) { return e.yearMh != null && e.yearMh !== '' && isFinite(+e.yearMh) ? Math.round(+e.yearMh) : (polLimitMh(p) || 0); }
/* v33 HR balance: an admin typed the hours the person has now (as of a date) and the hours added at each year start.
   Running balance = hours now + yearly additions + adjustments + comp time earned - approved time off since that date.
   At each year end the policy's carryover rule applies (as before). Pending is shown, not taken off. */
function firstsIn(a, b) { if (!a || !b || b <= a) return 0; var A = pd(a), B = pd(b); return Math.max(0, (B.getFullYear() - A.getFullYear()) * 12 + (B.getMonth() - A.getMonth())); }   // v34: how many 1st-of-month dates fall after a and up to b
function hrMonthMh(e) { return e && e.accr === 'month' && e.monthMh != null && e.monthMh !== '' && isFinite(+e.monthMh) ? Math.max(0, Math.round(+e.monthMh)) : 0; }
function hrBalance(p, empId, e, per, tEff) {
  var mon = !!e && e.accr === 'month', mm = hrMonthMh(e), from = e.asOf, bal = Math.round(+e.mh) || 0, yr = mon ? 0 : hrYearMh(p, e), credits = 0, expired = 0, g = 0, carry = polCarryMh(p), ny = nextYearStart(from);
  while (ny <= per.start && g++ < 60) {
    var u = rawUsed(empId, p.id, { start: from, end: addDays(ny, -1) });
    bal += u.adj - u.used;
    if (mon) bal += firstsIn(from, addDays(ny, -1)) * mm;   // v34: monthly credits through the year end
    var kept = bal <= 0 ? 0 : (carry === 'all' ? bal : Math.min(bal, carry || 0));
    expired += bal - kept; bal = kept + yr; credits += yr; from = ny; ny = nextYearStart(from);
    if (mon && pd(from).getDate() === 1) { bal += mm; credits += mm; }   // the credit for the year start day itself
  }
  var u2 = rawUsed(empId, p.id, { start: from, end: per.end });   // from is the HR date or the latest year start
  var upTo = tEff && tEff < per.end ? tEff : per.end, cm = mon ? firstsIn(from, upTo) * mm : 0;   // v34: monthly credits so far in this year
  return { mode: 'hr', accr: mon ? 'month' : 'year', monthly: mm, mcredit: cm, start: bal, base: Math.round(+e.mh) || 0, asOf: e.asOf, since: from, yearly: yr, credits: credits, expired: expired, limit: mon ? mm * 12 : yr, accrued: bal + cm, carry: 0,
    allow: bal + cm, adj: u2.adj, adjOnly: u2.adjOnly, earn: u2.earn, epend: u2.epend, mu: u2.mu, mupend: u2.mupend, used: u2.used, pend: u2.pend, remaining: bal + cm + u2.adj - u2.used };
}
function balance(empId, polId, t) {
  var p = pol(polId); t = t || todayStr(); var per = period(t);
  var e = hrEntry(empId, polId); if (e && p) return hrBalance(p, empId, e, per, t < todayStr() ? todayStr() : t);
  if (!hasLimit(p) && !isCompPol(p)) return { allow: 0, adj: 0, used: 0, pend: 0, remaining: 0, none: true };
  var u = rawUsed(empId, polId, per), acc = hasLimit(p) ? accruedOf(p, per, t < todayStr() ? todayStr() : t) : 0, carry = carryOf(p, empId, per);
  return { mode: 'limit', hasLimit: hasLimit(p), limit: polLimitMh(p) || 0, accrued: acc, carry: carry, allow: acc + carry, adj: u.adj, adjOnly: u.adjOnly, earn: u.earn, epend: u.epend, mu: u.mu, mupend: u.mupend, used: u.used, pend: u.pend, remaining: acc + carry + u.adj - u.used };
}
function polRuleText(p) {
  var out = [];
  if (hasLimit(p)) {
    out.push(p.accrual === 'month' ? 'Earned monthly (' + hrs(Math.round((polLimitMh(p) || 0) / 12)) + '/mo)' : 'Full limit at year start');
    out.push(p.carry === 'all' ? 'All unused carries over' : (polCarryMh(p) ? 'Up to ' + hrs(polCarryMh(p)) + ' carries over' : 'No carryover'));
    out.push(p.neg ? 'Can go over (warning)' : 'Can’t go over limit');
  }
  out.push(+p.notice ? dy(+p.notice).replace('day', 'day') + ' notice' : 'No notice needed');
  if (polMaxMh(p)) out.push('Max ' + hrs(polMaxMh(p)) + ' per request');
  if (Array.isArray(p.assignees)) out.push('Only ' + (p.assignees.length ? p.assignees.length + (p.assignees.length === 1 ? ' person' : ' people') : 'no one'));
  return out.join(' · ');
}
function reqStatusBadge(r) { return r && r.del ? '<span class="badge off">Deleted</span>' : statusBadge(r.status); }   // v33
function statusBadge(s) { var c = s === 'approved' ? 'ok' : s === 'rejected' ? 'bad' : s === 'cancelled' ? 'off' : ''; return '<span class="badge ' + c + '">' + s.charAt(0).toUpperCase() + s.slice(1) + '</span>'; }
function durText(r) { return hrs(mhOf(r)); }   // v33: hours
function durPlain(r) { return hrs(mhOf(r)); }
function dateText(r) { return fRange(r.start, r.end) + (r.mode === 'custom' ? '<div class="sub"><b>' + tlabel(r) + '</b>' + (r.start !== r.end ? ' each day' : '') + '</div>' : (r.endT ? '<div class="sub"><b>Back at ' + fT(r.endT) + '</b> on the last day</div>' : '')); }
/* ---------- ui helpers ---------- */
var toastT;
function toast(msg) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 3200); if (typeof window.toastTimer !== 'undefined') clearTimeout(window.toastTimer); }
var dlgOk = null;
function modal(title, body, ok, onOk, o) {
  o = o || {};
  var dlg = $('to-dlg'); dlg.className = 'dialog' + (o.small ? ' small' : '');
  dlg.innerHTML = '<h2>' + esc(title) + '</h2>' + body + '<div id="to-dlg-err" class="error" role="alert"></div><div class="dialog-actions"><button type="button" class="ghost" id="to-dlg-cancel">' + (ok ? 'Cancel' : 'Close') + '</button>' + (ok ? '<button type="submit" class="' + (o.danger ? 'danger' : 'primary') + '">' + esc(ok) + '</button>' : '') + '</div>';
  dlgOk = onOk; $('to-ov').hidden = false;
  $('to-dlg-cancel').onclick = closeModal;
  if (o.init) o.init(dlg);
}
function closeModal() { $('to-ov').hidden = true; dlgOk = null; }
$('to-dlg').addEventListener('submit', function (e) {
  e.preventDefault(); if (!dlgOk) return;
  var err = dlgOk($('to-dlg')); if (err) $('to-dlg-err').textContent = err; else closeModal();
});
$('to-ov').addEventListener('mousedown', function (e) { if (e.target === $('to-ov')) closeModal(); });
function ico(n) {
  var p = { ann: '<path d="M4 8v6h2.5L14 19V3L6.5 8H4z"/><path d="M16.2 8.2a4.2 4.2 0 0 1 0 5.6"/><path d="M18.4 6.4a7.2 7.2 0 0 1 0 9.2"/>', docs: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="M10 12h5M10 16h5"/>', pw: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>', tosettings: '', overview: '<path d="M4 8v6h2.5L14 19V3L6.5 8H4z"/><path d="M16.2 8.2a4.2 4.2 0 0 1 0 5.6"/>', mine: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>', approvals: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>' };
  p.tosettings = p.settings;
  return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p[n] + '</svg>';
}
function iconBtn(act, id, label, svg, del) {
  var short = (del || /delete/i.test(label)) ? 'Delete' : 'Edit';
  return '<button type="button" class="text-act' + (del ? ' del' : '') + '" data-act="' + act + '" data-id="' + id + '" title="' + label + '" aria-label="' + label + '">' + svg + '<span>' + short + '</span></button>';
}
var ICO_EDIT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
var ICO_DEL = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>';

/* ---------- email notifications: admin-defined formats; the Apps Script (v10) renders the same format and sends ---------- */
var EM_EVENTS = [
  ['submitted', 'Request submitted'], ['approved', 'Request approved'], ['rejected', 'Request rejected'],
  ['cancelled', 'Request cancelled'], ['edited', 'Request changed by an admin'], ['deleted', 'Request deleted by an admin'],
  ['comp_submitted', 'Comp time earned: submitted'], ['comp_approved', 'Comp time earned: approved'], ['comp_rejected', 'Comp time earned: rejected'],
  ['back_submitted', 'I’m back: submitted'], ['back_approved', 'I’m back: approved'], ['back_rejected', 'I’m back: rejected'],
  ['madeup_submitted', 'Made up time: submitted'], ['madeup_approved', 'Made up time: approved'], ['madeup_rejected', 'Made up time: rejected'],
  ['change_submitted', 'Change to approved time off: submitted'], ['change_approved', 'Change to approved time off: approved'], ['change_rejected', 'Change to approved time off: rejected'],
  ['reminder', 'Reminder: requests waiting'], ['upcoming', 'Upcoming time off reminder'], ['digest', 'Weekly who’s out digest']];
var EM_FIELDS = [
  ['name', 'Employee name'], ['type', 'Time off type'], ['dates', 'Dates'], ['hours', 'Custom hours (out times)'],
  ['duration', 'Duration (hours)'], ['reason', 'Reason'], ['status', 'Status'], ['approverName', 'Approver name'],
  ['approverNote', 'Approver note'], ['decided', 'Decision time'], ['balance', 'Remaining balance'], ['submitted', 'Submitted time'],
  ['schedule', 'Work schedule'], ['hubLink', 'Link to Office Hub']];
function emDefaults() {
  return {
    events: {
      submitted: { on: true, req: false, app: true,
        subj: { req: 'Time off: Request received - {name}, {type} ({dates})', app: 'Time off: New request - {name}, {type} ({dates})' },
        intro: { req: 'Request received - {name}', app: 'New request - {name}' } },
      approved: { on: true, req: true, app: false,
        subj: { req: 'Time off: Approved - {name}, {type} ({dates})', app: 'Time off: Approved - {name}, {type} ({dates})' },
        intro: { req: 'Approved - {name}', app: 'Approved - {name}' } },
      rejected: { on: true, req: true, app: false,
        subj: { req: 'Time off: Rejected - {name}, {type} ({dates})', app: 'Time off: Rejected - {name}, {type} ({dates})' },
        intro: { req: 'Rejected - {name}', app: 'Rejected - {name}' } },
      cancelled: { on: false, req: false, app: true,
        subj: { req: 'Time off: Cancelled - {name}, {type} ({dates})', app: 'Time off: Cancelled - {name}, {type} ({dates})' },
        intro: { req: 'Cancelled - {name}', app: 'Cancelled - {name}' } },
      edited: { on: true, req: true, app: false,
        subj: { req: 'Time off: Changed - {name}, {type} ({dates})', app: 'Time off: Changed - {name}, {type} ({dates})' },
        intro: { req: 'Your time off was changed by {approver}', app: 'Changed - {name}' } },
      deleted: { on: true, req: true, app: false,
        subj: { req: 'Time off: Deleted - {name}, {type} ({dates})', app: 'Time off: Deleted - {name}, {type} ({dates})' },
        intro: { req: 'Your time off was deleted by {approver}', app: 'Deleted - {name}' } },
      comp_submitted: { on: true, req: false, app: true,
        subj: { req: 'Comp time: Received - {name} ({dates})', app: 'Comp time: New entry - {name} ({dates})' },
        intro: { req: 'Comp time received - {name}', app: 'Comp time earned - {name}' } },
      comp_approved: { on: true, req: true, app: false,
        subj: { req: 'Comp time: Approved - {name} ({dates})', app: 'Comp time: Approved - {name} ({dates})' },
        intro: { req: 'Comp time approved - {name}', app: 'Comp time approved - {name}' } },
      comp_rejected: { on: true, req: true, app: false,
        subj: { req: 'Comp time: Not approved - {name} ({dates})', app: 'Comp time: Not approved - {name} ({dates})' },
        intro: { req: 'Comp time not approved - {name}', app: 'Comp time not approved - {name}' } },
      back_submitted: { on: true, req: false, app: true,
        subj: { req: 'Time off: I’m back sent - {name}, {type} ({dates})', app: 'Time off: I’m back - {name}, {type} ({dates})' },
        intro: { req: 'I’m back sent - {name}', app: 'I’m back - {name}' } },
      back_approved: { on: true, req: true, app: false,
        subj: { req: 'Time off: I’m back approved - {name}, {type} ({dates})', app: 'Time off: I’m back approved - {name}, {type} ({dates})' },
        intro: { req: 'I’m back approved - {name}', app: 'I’m back approved - {name}' } },
      back_rejected: { on: true, req: true, app: false,
        subj: { req: 'Time off: I’m back not approved - {name}, {type} ({dates})', app: 'Time off: I’m back not approved - {name}, {type} ({dates})' },
        intro: { req: 'I’m back not approved - {name}', app: 'I’m back not approved - {name}' } },
      madeup_submitted: { on: true, req: false, app: true,
        subj: { req: 'Made up time: Received - {name}, {type} ({dates})', app: 'Made up time: New entry - {name}, {type} ({dates})' },
        intro: { req: 'Made up time received - {name}', app: 'Made up time - {name}' } },
      madeup_approved: { on: true, req: true, app: false,
        subj: { req: 'Made up time: Approved - {name}, {type} ({dates})', app: 'Made up time: Approved - {name}, {type} ({dates})' },
        intro: { req: 'Made up time approved - {name}', app: 'Made up time approved - {name}' } },
      madeup_rejected: { on: true, req: true, app: false,
        subj: { req: 'Made up time: Not approved - {name}, {type} ({dates})', app: 'Made up time: Not approved - {name}, {type} ({dates})' },
        intro: { req: 'Made up time not approved - {name}', app: 'Made up time not approved - {name}' } },
      change_submitted: { on: true, req: false, app: true,
        subj: { req: 'Time off: Change sent - {name}, {type} ({dates})', app: 'Time off: Change to approved time off - {name}, {type} ({dates})' },
        intro: { req: 'Change sent - {name}', app: 'Change to approved time off - {name}' } },
      change_approved: { on: true, req: true, app: false,
        subj: { req: 'Time off: Change approved - {name}, {type} ({dates})', app: 'Time off: Change approved - {name}, {type} ({dates})' },
        intro: { req: 'Change approved - {name}', app: 'Change approved - {name}' } },
      change_rejected: { on: true, req: true, app: false,
        subj: { req: 'Time off: Change not approved - {name}, {type} ({dates})', app: 'Time off: Change not approved - {name}, {type} ({dates})' },
        intro: { req: 'Change not approved - {name}', app: 'Change not approved - {name}' } },
      upcoming: { on: false, req: true, app: true,
        subj: { req: 'Time off: Upcoming - {name}, {type} ({dates})', app: 'Time off: Upcoming - {name}, {type} ({dates})' },
        intro: { req: 'Upcoming - {name}', app: 'Upcoming - {name}' } },
      digest: { on: false, req: false, app: true,
        subj: { req: '', app: 'Time off: Who’s out this week ({count})' },
        intro: { req: '', app: 'Approved time off this week' } },
      reminder: { on: false, req: false, app: true,
        subj: { req: '', app: 'Time off: {count} request(s) waiting for approval' },
        intro: { req: '', app: 'Waiting for approval' } }
    },
    fields: {
      req: ['type', 'dates', 'hours', 'duration', 'status', 'approverName', 'approverNote', 'balance', 'hubLink'],
      app: ['name', 'type', 'dates', 'hours', 'duration', 'reason', 'status', 'approverName', 'approverNote', 'balance', 'submitted', 'hubLink']
    }
  };
}
function emCfg() {
  var d = emDefaults();
  if (!st.settings.email) st.settings.email = d;
  var c = st.settings.email;
  EM_EVENTS.forEach(function (ev) { if (!c.events[ev[0]]) c.events[ev[0]] = d.events[ev[0]]; });
  if (!c.fields) c.fields = d.fields;
  return c;
}
function firstName(n) { return String(n || '').split(/\s+/)[0] || ''; }
function emCtx(kind, r, list) {
  var e = r ? emp(r.emp) : null, p = r ? pol(r.pol) : null;
  var appr = r && r.auto && r.status !== 'cancelled' ? 'Auto-approval' : (r && r.by ? emp(r.by).name : (approvers()[0] || {}).name || 'the office');
  if (r && (r.del || r.edAt) && (kind === 'deleted' || kind === 'edited')) appr = emp(r.del ? r.del.by : r.edBy).name;   // v33: the admin who made the change
  return { name: e ? e.name : '', first: e ? firstName(e.name) : '', type: r && r.cmp ? 'Comp time earned' : (p ? p.name : 'time off'), dates: r ? isoRange(r) : '',
    status: r ? stText(r) : '', approver: appr,
    approvers: approvers().map(function (a) { return a.name; }).join(' and ') || 'the office', office: 'Callahan Office', count: list ? String(list.length) : '1' };
}
function stText(r) { return r.del ? 'Deleted' : r.status.charAt(0).toUpperCase() + r.status.slice(1); }   // v33
function isoRange(r) { if (r && r.ch) return isoRange(r.nw); if (r && (r.cmp || r.mu)) return r.date; if (r && r.bk) { var q_ = entReq(r); return q_ ? isoRange(q_) : r.date; } return r.start === r.end ? r.start : r.start + ' to ' + r.end; }
function ctStamp(iso) {
  try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/, (\d{1,2}:\d{2})/, ' $1').replace(/\u202f/g, ' ') + ' CT'; } catch (e) { return fStamp(iso); }
}
function fillTpl(s, ctx) { return String(s || '').replace(/\{(\w+)\}/g, function (m, k) { return ctx[k] != null ? ctx[k] : m; }); }
function emFieldRows(aud, r) {
  if (r && r.cmp) return compFieldRows(aud, r);   // v33
  if (r && r.bk) return backFieldRows(aud, r);   // v34
  if (r && r.mu) return muFieldRows(aud, r);   // v34
  if (r && r.ch) return chFieldRows(aud, r);   // v34
  var f = emCfg().fields[aud], rows = [], p = pol(r.pol), e = emp(r.emp);
  function add(k, label, v) { if (f.indexOf(k) >= 0 && v) rows.push([label, v]); }
  add('name', 'Who', e.name);
  add('type', 'Type', p.name);
  add('dates', 'Dates', isoRange(r));
  add('hours', 'Hours out', r.mode === 'custom' ? tlabel(r) + (r.start !== r.end ? ' each day' : '') : '');
  add('duration', 'Hours', hrs(mhOf(r)));
  add('reason', 'Reason', r.reason);
  add('status', 'Status', stText(r));
  if (r.del) rows.push(['Deleted by', emp(r.del.by).name + ' · ' + ctStamp(r.del.at)]); else if (r.edAt) rows.push(['Changed by', emp(r.edBy).name + ' · ' + ctStamp(r.edAt)]);   // v33
  add('approverName', 'Approver', r.status === 'pending' ? '' : (r.auto ? 'Auto-approved' : (r.by ? emp(r.by).name + (r.override ? ' (admin override)' : '') : '')));
  add('approverNote', 'Approver note', r.note && r.note !== 'Cancelled by employee' ? r.note : '');
  add('decided', 'Decided', r.at && r.status !== 'pending' ? ctStamp(r.at) : '');
  if (hasBal(r.emp, p)) { var b = balance(r.emp, r.pol, r.start); add('balance', p.name + ' left', hrs(b.remaining) + (b.pend ? ' (' + hrs(b.pend) + ' pending)' : '')); }
  add('submitted', r.override ? 'Added' : 'Submitted', ctStamp(r.submitted));
  add('schedule', 'Work schedule', schedOf(r.emp).custom ? schedLabel(r.emp) : '');
  return rows;
}
function compFieldRows(aud, c) {   // v33: comp time earned
  var f = emCfg().fields[aud], rows = [], p = pol(c.pol);
  function add(k, label, v) { if (f.indexOf(k) >= 0 && v) rows.push([label, v]); }
  add('name', 'Who', emp(c.emp).name);
  rows.push(['Type', 'Comp time earned']);
  rows.push(['Date worked', c.date]);
  rows.push(['Hours', hrs(c.mh)]);
  if (c.what) rows.push(['What they did', c.what]);
  add('status', 'Status', stText(c));
  add('approverName', 'Approver', c.status === 'pending' ? '' : (c.by ? emp(c.by).name : ''));
  add('approverNote', 'Approver note', c.note || '');
  if (p && c.status === 'approved') { var b = balance(c.emp, c.pol, c.date); add('balance', p.name + ' left', hrs(b.remaining)); }
  add('submitted', c.added ? 'Added' : 'Submitted', ctStamp(c.submitted));
  return rows;
}
/* v17: Calvin's live Time Off email (Apple Mail): grey page, rounded white card, seal, CALLAHAN OFFICE caps,
   navy title, grey subtitle (= opening line), coloured status pill, two-column detail rows, grey footer.
   Sender name: Callahan Office Time Off. The Apps Script attaches the seal inline (cid:seal); the preview swaps __TO_SEAL__. */
var EM_FROM = 'Callahan Office Time Off';
var EM_BADGE = { submitted: ['New request', '#e8890c'], approved: ['Approved', '#15803d'], rejected: ['Rejected', '#c2410c'], cancelled: ['Cancelled', '#6b7280'],
  edited: ['Changed', '#1b365d'], deleted: ['Deleted', '#6b7280'], comp_submitted: ['Comp time earned', '#e8890c'], comp_approved: ['Approved', '#15803d'], comp_rejected: ['Not approved', '#c2410c'],
  back_submitted: ['I’m back', '#e8890c'], back_approved: ['Approved', '#15803d'], back_rejected: ['Not approved', '#c2410c'],
  madeup_submitted: ['Made up time', '#e8890c'], madeup_approved: ['Approved', '#15803d'], madeup_rejected: ['Not approved', '#c2410c'],
  change_submitted: ['Change requested', '#e8890c'], change_approved: ['Change approved', '#15803d'], change_rejected: ['Not approved', '#c2410c'],
  reminder: ['Waiting for approval', '#e8890c'], upcoming: ['Upcoming', '#1b365d'], digest: ['Who’s out', '#1b365d'] };
var EM_TITLE = { submitted: 'Time Off Request', approved: 'Time Off Request', rejected: 'Time Off Request', cancelled: 'Time Off Request', edited: 'Time Off Request', deleted: 'Time Off Request', comp_submitted: 'Comp Time Earned', comp_approved: 'Comp Time Earned', comp_rejected: 'Comp Time Earned', back_submitted: 'Early Return', back_approved: 'Early Return', back_rejected: 'Early Return', madeup_submitted: 'Made Up Time', madeup_approved: 'Made Up Time', madeup_rejected: 'Made Up Time', change_submitted: 'Time Off Change', change_approved: 'Time Off Change', change_rejected: 'Time Off Change', reminder: 'Time Off Reminder', upcoming: 'Time Off Reminder', digest: 'Who’s Out This Week' };
function sealSrc() { var i = document.querySelector('.sidebar-logo'); return i ? i.src : ''; }
function withBanner(html) { return String(html || '').split('__TO_SEAL__').join(sealSrc()); }
function emailHtml(aud, kind, r, list) {
  var c = emCfg(), ev = c.events[kind], ctx = emCtx(kind, r, list), bd = EM_BADGE[kind] || ['Update', '#1b365d'];
  var K = 'padding:11px 0;border-top:1px solid #e5e7eb;font-size:14px;color:#6b7280;width:34%;vertical-align:top;text-align:left;font-weight:normal;';
  var V = 'padding:11px 0;border-top:1px solid #e5e7eb;font-size:14px;color:#111827;font-weight:bold;vertical-align:top;word-break:break-word;overflow-wrap:anywhere;';
  var blocks = (list || [r]).map(function (x, i) {
    var rows = emFieldRows(aud, x); if (!rows.length) return '';
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;table-layout:fixed;margin:' + (i ? '18px' : '0') + ' 0 0;">' +
      rows.map(function (rw) { return '<tr><td style="' + K + '">' + esc(rw[0]) + '</td><td style="' + V + '">' + esc(rw[1]) + '</td></tr>'; }).join('') + '</table>';
  }).join('');
  var link = c.fields[aud].indexOf('hubLink') >= 0 ? '<div style="padding:18px 0 0;font-size:14px;"><a href="#" onclick="return false" style="color:#1b365d;font-weight:bold;text-decoration:underline;">Open Office Hub</a></div>' : '';
  var sub = fillTpl(ev.intro[aud], ctx);
  return '<div class="em-mail" style="background:#f3f4f6;padding:28px 12px;font-family:-apple-system,BlinkMacSystemFont,\'Helvetica Neue\',Arial,Helvetica,sans-serif;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;border-collapse:separate;overflow:hidden;">' +
    '<tr><td style="padding:28px 28px 8px;" align="center">' +
      '<img src="__TO_SEAL__" width="72" alt="Coat of arms of Wisconsin" style="display:block;width:72px;height:auto;margin:0 auto;border:0;outline:none;" />' +
      '<div style="padding:12px 0 0;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#1b365d;font-weight:600;">CALLAHAN OFFICE</div>' +
      '<div style="padding:6px 0 0;font-size:24px;font-weight:bold;color:#1b365d;line-height:1.25;">' + EM_TITLE[kind] + '</div>' +
      (sub ? '<div style="padding:6px 0 0;font-size:14px;color:#6b7280;line-height:1.45;overflow-wrap:anywhere;">' + esc(sub) + '</div>' : '') +
    '</td></tr>' +
    '<tr><td style="padding:16px 28px 22px;">' +
      '<div style="padding:0 0 14px;"><span style="display:inline-block;background:' + bd[1] + ';color:#ffffff;font-size:12px;font-weight:bold;padding:4px 12px;border-radius:999px;">' + bd[0] + '</span></div>' +
      blocks + link +
    '</td></tr>' +
    '<tr><td style="padding:14px 28px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5;">Sent automatically from Office Hub in Trello. Reply to reach Rep. Callahan.</td></tr>' +
    '</table></div>';
}
function emailOf(id) {
  // Preview only (admins see everyone's saved email; staff see their own). The Apps Script looks up real addresses itself.
  try { var m = window.staffEmails || {}; if (m[id]) return m[id]; } catch (e) {}
  return '';
}
function notify(kind, r, list) {
  var c = emCfg(), ev = c.events[kind];
  if (!ev || !r) return null;   // v20261215: the Administrator's settings decide (the office server checks On, Staff and Approvers before sending), not this Hub's own copy
  if (kind === 'reminder' || kind === 'digest' || kind === 'upcoming') return null; // scheduled: the office server's daily run sends these
  SYNC.queue.push({ kind: kind, id: r.id });
  return 'email';
}
/* ===================== Announcements (Hub bulletins + availability) ===================== */
function availability(day) {
  var now = new Date(), isToday = day === todayStr(), nowM = now.getHours() * 60 + now.getMinutes();
  return st.staff.map(function (e) {
    var h = holAt(day);
    if (isWE(day) || !worksOn(e.id, day)) return { e: e, cls: 'out', txt: isWE(day) ? 'Weekend' : 'Not scheduled', sub: isWE(day) ? '' : 'Works ' + schedDaysLabel(e.id) };
    if (h && h.closed && !schedAlways(e.id)) return { e: e, cls: 'out', txt: h.name };   // v33: always available is not off on closed days
    if (ddStaffOn(day).some(function (p) { return p.id === e.id; })) return { e: e, cls: 'out', txt: 'Out: District Day', sub: 'Along on the District Day' };   // v37: checked in the planner (display only)
    var rs = st.requests.filter(function (r) { return r.emp === e.id && r.status === 'approved' && r.start <= day && r.end >= day; });
    if (!rs.length) return { e: e, cls: 'in', txt: 'In the office' };
    var r = rs[0], p = pol(r.pol);
    if (p.name.toLowerCase().indexOf('work from home') >= 0) return { e: e, cls: 'wfh', txt: r.mode === 'custom' ? 'Working from home ' + tcompactLong(r) : 'Working from home' };
    if (r.mode === 'custom') {
      var win = tcompactLong(r);
      if (isToday && (nowM < tmin(r.from) || nowM >= tmin(r.to))) return { e: e, cls: 'in', txt: 'In the office', sub: nowM < tmin(r.from) ? 'Out ' + win + ' today' : 'Was out ' + win + ', back at ' + fT(r.to) };
      return { e: e, cls: 'part', txt: 'Out ' + win + ', back at ' + fT(r.to).replace(':00', ''), sub: p.name + ' · in the office the rest of the day' };
    }
    if (r.endT && day === r.end) {   // v34: back early on the last day
      if (isToday && nowM >= tmin(r.endT)) return { e: e, cls: 'in', txt: 'In the office', sub: 'Back at ' + fT(r.endT) };
      return { e: e, cls: 'part', txt: 'Out until ' + fT(r.endT).replace(':00', ''), sub: p.name + ' · in the office the rest of the day' };
    }
    return { e: e, cls: 'out', txt: 'Out all day', sub: p.name };
  });
}
function tcompactLong(r) { return tcompact(r).replace(/a$/, ' AM').replace(/p$/, ' PM').replace('a–', ' AM–'); }
/* ---------- My Time Off ---------- */
function rMine() {
  var me_ = me(), per = period(todayStr());
  var h = '<div class="page-head"><div><h1>My Time Off</h1><p class="page-sub">' + esc(me_.name) + ' · year ' + fShort(per.start) + ', ' + pd(per.start).getFullYear() + ' – ' + fShort(per.end) + ', ' + pd(per.end).getFullYear() + '</p></div><div class="head-actions"><button type="button" class="primary" data-go-tab="new">+ New request</button></div></div>';
  if (mineTab === 'comp' && !myCompOk()) mineTab = 'balances';
  h += '<div class="tabs" role="tablist">' + [['balances', 'Balances'], ['requests', 'My Requests'], ['new', 'New Request']].concat(myCompOk() ? [['comp', 'Comp Time Earned']] : []).map(function (t) { return '<button type="button" class="chip' + (mineTab === t[0] ? ' is-active' : '') + '" data-go-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
  if (mineTab === 'balances') {
    var reqP = reqPolicies(), limited = reqP.filter(function (p) { return hasBal(st.me, p); }), others = reqP.filter(function (p) { return !hasBal(st.me, p); });
    h += '<div class="bal-grid">';
    limited.forEach(function (p) { h += balCardHtml(p, balance(st.me, p.id), true); });
    others.forEach(function (p) {
      h += '<div class="bal"><h3><span class="pol-swatch ' + polKey(p) + '"></span>' + esc(p.name) + '</h3><p class="req-only">Request and approve only. This policy has no yearly balance.</p>' +
        '<div class="bal-tags"><span class="badge">' + (p.approvals ? p.approvals + ' approval required' : 'No approval needed') + '</span>' + (p.custom ? '<span class="badge">Custom hours</span>' : '') + '</div>' +
        '<div><button type="button" class="ghost" data-newpol="' + p.id + '">Request ' + esc(p.name) + '</button></div></div>';
    });
    if (!reqP.length) h += '<div class="empty"><strong>No policies yet</strong>An admin hasn’t given you any time off policies.</div>';
    h += '</div>';
  } else if (mineTab === 'comp' && myCompOk()) {
    h += compMineHtml();
  } else if (mineTab === 'requests') {
    var mine = st.requests.filter(function (r) { return r.emp === st.me; }).sort(function (a, b) { return a.start < b.start ? 1 : -1; });
    h += '<div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Policy</th><th>Dates</th><th>Duration</th><th>Reason</th><th>Status</th><th>Submitted</th><th></th></tr></thead><tbody>';
    mine.forEach(function (r) {
      var canC = (r.status === 'pending' || r.status === 'approved') && r.end >= todayStr();
      h += '<tr><td><b>' + esc(pol(r.pol).name) + '</b></td><td>' + dateText(r) + '</td><td>' + durText(r) + '</td><td><div class="wrap">' + esc(r.reason || '—') + (r.note ? '<div class="sub">Note: ' + esc(r.note) + '</div>' : '') + attHtml(r) + '</div></td><td>' + reqStatusBadge(r) + chgSub(r) + adjLines(r) + (r.auto ? '<div class="sub">Auto-approved</div>' : '') + (r.override ? '<div class="sub">Added by ' + esc(emp(r.by).name) + ' (admin override)</div>' : '') + '</td><td class="sub">' + fStamp(r.submitted) + '</td><td class="acts">' + (canC ? '<button type="button" class="ghost sm" data-cancel="' + r.id + '">Cancel</button>' : '') + (canChange(r) ? ' <button type="button" class="ghost sm" data-change="' + r.id + '">Change</button>' : '') + (canBack(r) ? ' <button type="button" class="ghost sm" data-back="' + r.id + '">I’m back</button>' : '') + (canMadeUp(r) ? ' <button type="button" class="ghost sm" data-madeup="' + r.id + '">Make time up</button>' : '') + (adjAll().filter(function (x) { return x.req === r.id && x.status === 'pending'; }).map(function (x) { return ' <button type="button" class="ghost sm" data-acancel="' + x.id + '" data-akind="' + adjKind(x) + '">Cancel ' + (x.bk ? 'I’m back' : x.ch ? 'change' : 'made up') + '</button>'; }).join('')) + '</td></tr>';
    });
    if (!mine.length) h += '<tr><td colspan="7" class="sub">No requests yet.</td></tr>';
    h += '</tbody></table></div></div>';
  } else {
    h += newReqForm();
  }
  $('sec-to-mine').innerHTML = h;
  if (mineTab === 'new') bindNewReq();
  if (mineTab === 'comp') bindCompForm();
}
var draftPol = null;
/* ---------- v20261220: attach files to a time-off request (optional: up to 3 files, 10 MB each, photos or PDF) ----------
   Files are uploaded to the office server (private storage) one by one when the request is sent; the request then
   carries only {id, name, size, type} for each. Only the person who sent a file and an admin can open it. */
var ATT = { max: 3, bytes: 10 * 1024 * 1024, files: [] };
function attSize(n) { return n >= 1048576 ? (Math.round(n / 104857.6) / 10) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
function attApi(op, extra) {
  var cfg = SYNC.cfg;
  if (!cfg || !window.Docs || !Docs.postOfficeRequest) return Promise.resolve({ ok: false, code: 'NO_STORAGE' });
  var p = { a: 'hub.v5', op: op, key: cfg.s, actorId: st.me };
  Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
  // v20261223: "OFFICEPHONE1:" marks this as a hub.v5 request. Without it the office server takes the request for a Budget email.
  return Docs.postOfficeRequest(cfg.u, p, { fetch: function (u, init) {
    init.body = 'OFFICEPHONE1:' + init.body;
    return window.OfficeCloud && OfficeCloud.fetchFor ? OfficeCloud.fetchFor(u, p, init) : fetch(u, init);
  } });
}
function attRead(blob) {   // base64 of a Blob (no data: prefix)
  return new Promise(function (ok, no) {
    var fr = new FileReader(); fr.onerror = function () { no(new Error('read')); };
    fr.onload = function () { ok(String(fr.result).replace(/^data:[^,]*,/, '')); }; fr.readAsDataURL(blob);
  });
}
function attPrep(f) {   // photos are made smaller first (long side 2000 px, JPEG); PDFs go as they are
  var isImg = /^image\//.test(f.type);
  if (!isImg || f.type === 'image/heic' || f.type === 'image/heif') return attRead(f).then(function (b64) { return { name: f.name, type: f.type || 'application/octet-stream', b64: b64 }; });
  return new Promise(function (ok) {
    var url = URL.createObjectURL(f), im = new Image();
    im.onload = function () {
      try {
        var k = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
        var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
        var d = c.toDataURL('image/jpeg', 0.85); URL.revokeObjectURL(url);
        ok({ name: String(f.name || 'photo').replace(/\.[A-Za-z0-9]+$/, '') + '.jpg', type: 'image/jpeg', b64: d.replace(/^data:[^,]*,/, '') });
      } catch (e) { URL.revokeObjectURL(url); attRead(f).then(function (b) { ok({ name: f.name, type: f.type, b64: b }); }); }
    };
    im.onerror = function () { URL.revokeObjectURL(url); attRead(f).then(function (b) { ok({ name: f.name, type: f.type, b64: b }); }); };
    im.src = url;
  });
}
var ATT_ERR = { BAD_TYPE: 'That kind of file can’t be attached. Use a photo or a PDF.', TOO_BIG: 'That file is too big (10 MB at most).', TOO_MANY: 'Too many saved files for now. Ask an admin.', NO_STORAGE: 'Office storage isn’t reachable right now.', NETWORK: 'The office server couldn’t be reached. Try again.' };
function attUploadAll() {   // resolves with [{id,name,size,type}], rejects with a plain sentence
  var out = [], i = 0;
  function next() {
    if (i >= ATT.files.length) return Promise.resolve(out);
    var f = ATT.files[i++];
    return attPrep(f.blob).then(function (o) {
      o.nonce = uid();
      return attApi('to.attach', o).then(function (r) {
        if (!r || !r.ok || !r.file) throw new Error('“' + f.name + '”: ' + (ATT_ERR[r && r.code] || 'it couldn’t be attached. Try again, or send without it.'));
        out.push(r.file); return next();
      });
    });
  }
  return next().catch(function (e) { throw (e && e.message) || 'The file couldn’t be attached. Try again, or send without it.'; });
}
function attListHtml() {
  if (!ATT.files.length) return '<span class="sub">No file attached.</span>';
  return ATT.files.map(function (f, i) { return '<div class="att-item"><span class="att-name">' + esc(f.name) + '</span> <span class="sub">' + esc(attSize(f.size)) + '</span> <button type="button" class="ghost sm" data-att-rm="' + i + '">Remove</button></div>'; }).join('');
}
function attBind() {
  var inp = $('r-file'), btn = $('r-file-btn'), box = $('r-file-list'); if (!inp || !btn || !box) return;
  var draw = function () { box.innerHTML = attListHtml(); btn.hidden = ATT.files.length >= ATT.max; };
  btn.addEventListener('click', function () { inp.click(); });
  inp.addEventListener('change', function () {
    var err = $('r-err'); err.textContent = '';
    Array.prototype.forEach.call(inp.files || [], function (f) {
      if (ATT.files.length >= ATT.max) { err.textContent = 'You can attach up to ' + ATT.max + ' files.'; return; }
      if (!(/^image\//.test(f.type) || f.type === 'application/pdf')) { err.textContent = '“' + f.name + '” isn’t a photo or a PDF.'; return; }
      if (f.size > ATT.bytes * (/^image\//.test(f.type) ? 4 : 1)) { err.textContent = '“' + f.name + '” is too big.'; return; }
      ATT.files.push({ name: f.name, size: f.size, type: f.type, blob: f });
    });
    inp.value = ''; draw();
  });
  box.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-att-rm]'); if (!b) return; ATT.files.splice(+b.getAttribute('data-att-rm'), 1); draw(); });
  draw();
}
function attHtml(r) {   // the attached files of a request, with View buttons
  var a = r && Array.isArray(r.files) ? r.files : [];
  if (!a.length) return '';
  return '<div class="att-row sub">Attached: ' + a.map(function (f) { return '<button type="button" class="ghost sm att-view" data-att-view="' + esc(f.id) + '" data-att-name="' + esc(f.name) + '" data-att-type="' + esc(f.type) + '">View ' + esc(f.name) + '</button>'; }).join(' ') + '</div>';
}
function attView(id, name, type, btn) {   // opens the file in a new tab (the office server checks who is asking)
  var w = null; try { w = window.open('', '_blank'); } catch (e) { w = null; }
  var old = btn ? btn.textContent : ''; if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
  attApi('to.file', { id: id }).then(function (r) {
    if (btn) { btn.disabled = false; btn.textContent = old; }
    if (!r || !r.ok || !r.b64) { if (w) w.close(); toast(r && r.code === 'FORBIDDEN' ? 'You can’t open this file.' : 'The file couldn’t be opened right now.'); return; }
    var bin = atob(r.b64), u8 = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([u8], { type: r.type || type || 'application/octet-stream' }));
    if (w) { w.location.href = url; } else { var a = document.createElement('a'); a.href = url; a.download = name || 'file'; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
  });
}
document.addEventListener('click', function (e) {
  var b = e.target && e.target.closest ? e.target.closest('[data-att-view]') : null; if (!b) return;
  e.preventDefault(); attView(b.getAttribute('data-att-view'), b.getAttribute('data-att-name'), b.getAttribute('data-att-type'), b);
});
/* ---- time helpers (custom hours = a start and end time) ---- */
function tmin(t) { var a = String(t || '0:0').split(':'); return (+a[0]) * 60 + (+a[1] || 0); }
function fT(t) { var m = tmin(t), h = Math.floor(m / 60), mi = m % 60; return (h % 12 || 12) + ':' + p2(mi) + ' ' + (h < 12 ? 'AM' : 'PM'); }
function tlabel(r) { return fT(r.from) + ' – ' + fT(r.to); }
function tcompact(r) {
  var a = tmin(r.from), b = tmin(r.to);
  function part(m, suf) { var h = Math.floor(m / 60), mi = m % 60; return (h % 12 || 12) + (mi ? ':' + p2(mi) : '') + (suf ? (h < 12 ? 'a' : 'p') : ''); }
  var sameHalf = (a < 720) === (b <= 720);
  return part(a, !sameHalf) + '–' + part(b, true);
}
function durHrs(from, to) { return Math.max(0, (tmin(to) - tmin(from)) / 60); }

var draftPol = null;
function newReqForm() {
  ATT.files = [];
  var B = nextBizDay(addDays(todayStr(), 1));
  var h = '<form class="card" id="reqform" autocomplete="off"><h2>New request</h2><div class="form-grid">' +
    '<div class="field full"><label for="r-pol">Policy</label><select id="r-pol">' + reqPolicies().map(function (p) { return '<option value="' + p.id + '"' + (p.id === draftPol ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="r-start">First day</label><input type="date" id="r-start" value="' + B + '"></div>' +
    '<div class="field"><label for="r-end">Last day</label><input type="date" id="r-end" value="' + B + '"></div>' +
    '<div class="field full"><label>Time</label><div class="radio-row"><label><input type="radio" name="r-mode" value="full" checked> Full day</label><label id="r-custom-wrap"><input type="radio" name="r-mode" value="custom"> Custom hours <span class="opt">(a start and end time)</span></label></div></div>' +
    '<div class="field" id="r-from-wrap" hidden><label for="r-from">Out of office from</label><input type="time" id="r-from" step="900" value="13:00"></div>' +
    '<div class="field" id="r-to-wrap" hidden><label for="r-to">Until</label><input type="time" id="r-to" step="900" value="15:00"></div>' +
    '<div class="field full"><label for="r-reason">Reason <span class="opt">(optional)</span></label><textarea class="sm" id="r-reason" maxlength="1000" placeholder="Short note for your approver"></textarea></div>' +
    '<div class="field full"><label>Attach a file <span class="opt">(optional: photo or PDF, up to 3)</span></label><input type="file" id="r-file" accept="image/*,application/pdf" multiple hidden><button type="button" class="ghost sm" id="r-file-btn" style="align-self:flex-start">Attach a file</button><div id="r-file-list" style="margin-top:6px"></div></div>' +
    '<div class="full"><div class="summary" id="r-sum"></div></div></div>' +
    '<div id="r-err" class="error" role="alert" style="margin-top:10px"></div>' +
    '<div class="row-actions"><button type="submit" class="primary" id="r-submit">Submit request</button><button type="button" class="ghost" data-go-tab="balances">Cancel</button></div></form>';
  return h;
}
function readDraft() {
  var p = pol($('r-pol').value), mode = document.querySelector('input[name=r-mode]:checked').value;
  var from = $('r-from').value, to = $('r-to').value;
  return { emp: st.me, pol: p.id, start: $('r-start').value, end: $('r-end').value, mode: mode, from: mode === 'custom' ? from : '', to: mode === 'custom' ? to : '', hrs: mode === 'custom' ? durHrs(from, to) : 0, reason: $('r-reason').value.trim() };
}
function canDecide(r) {
  if (!isAdmin()) return false;
  if (r.emp !== st.me || st.settings.selfApprove !== false) return true;
  return adminCount() <= 1;
}
function ruleViolation(p, d, days) {
  var notice = +p.notice || 0;
  if (notice && d.start) {
    var lead = Math.round((pd(d.start) - pd(todayStr())) / 864e5);
    if (lead < notice) return p.name + ' needs ' + dy(notice) + ' notice (this starts in ' + dy(Math.max(lead, 0)) + ').';
  }
  var mx = polMaxMh(p); if (mx && days > mx) return p.name + ' is limited to ' + hrs(mx) + ' per request.';   // v33: days here is mh
  return '';
}
function bindNewReq() {
  var upd = function () {
    var p = pol($('r-pol').value);
    $('r-custom-wrap').style.display = p.custom ? '' : 'none';
    if (!p.custom) document.querySelector('input[name=r-mode][value=full]').checked = true;
    var d = readDraft();
    if (d.mode === 'custom') { $('r-end').value = $('r-start').value; d.end = d.start; $('r-end').closest('.field').hidden = true; } else { $('r-end').closest('.field').hidden = false; }
    $('r-from-wrap').hidden = $('r-to-wrap').hidden = d.mode !== 'custom';
    var sum = $('r-sum'); sum.className = 'summary';
    if (!d.start || !d.end || d.end < d.start) { sum.textContent = 'Pick a first and last day.'; sum.classList.add('warn'); return; }
    var n = workdaysFor(st.me, d.start, d.end).length, MH = schedOf(st.me).hours;
    if (!n) { sum.textContent = 'None of those days are on your schedule (' + schedDaysLabel(st.me) + '). Days off and closed holidays are skipped.'; sum.classList.add('warn'); return; }
    if (d.mode === 'custom' && (!d.from || !d.to || d.hrs <= 0)) { sum.textContent = 'The end time must be after the start time.'; sum.classList.add('warn'); return; }
    if (d.mode === 'custom' && d.hrs > MH) { sum.textContent = 'A custom time can’t be longer than your full working day (' + num(MH) + ' hours).'; sum.classList.add('warn'); return; }
    if (d.mode === 'custom' && customOutsideSched(st.me, d.start, d.from, d.to)) { sum.textContent = 'Those hours are outside your office hours that day (' + schedWinLabel(schedDayWin(st.me, d.start)) + ').'; sum.classList.add('warn'); return; }   // v28
    var days = Math.round(reqHoursSum(st.me, d.start, d.end, d.mode === 'custom', d.from, d.to) * 1000);   // v33: mh
    var line = n + ' scheduled day' + (n > 1 ? 's' : '') + (schedOf(st.me).custom ? ' (your schedule: ' + schedLabel(st.me) + ')' : '') + (d.mode === 'custom' ? ' · ' + tlabel(d) : '') + ' · ' + hrs(days) + ' · ' + ((p.approvals && !(p.adminOnly && isAdmin())) ? 'needs ' + p.approvals + ' approval' : 'no approval needed');
    if (hasBal(st.me, p)) {
      var b = balance(st.me, p.id), after = b.remaining - days;
      line += ' · remaining after: ' + hrs(after);
      if (after < 0) { sum.classList.add('warn'); line += p.neg ? ' — over the balance by ' + hrs(-after) : ' — not enough left. This policy can’t go over its limit.'; }
    }
    var rv = ruleViolation(p, d, days);
    if (rv) { sum.classList.add('warn'); line += ' — ' + rv; }
    sum.textContent = line;
  };
  ['r-pol', 'r-start', 'r-end', 'r-from', 'r-to'].forEach(function (i) { $(i).addEventListener('input', upd); $(i).addEventListener('change', upd); });
  Array.prototype.forEach.call(document.getElementsByName('r-mode'), function (r) { r.addEventListener('change', upd); });
  upd(); attBind();
  $('reqform').addEventListener('submit', function (e) {
    e.preventDefault(); var d = readDraft(), p = pol(d.pol), err = $('r-err');
    if (!d.start || !d.end || d.end < d.start) { err.textContent = 'The last day must be on or after the first day.'; return; }
    if (!workdaysFor(st.me, d.start, d.end).length) { err.textContent = 'None of those days are on your schedule (' + schedDaysLabel(st.me) + ').'; return; }
    if (d.mode === 'custom' && (!d.from || !d.to || d.hrs <= 0)) { err.textContent = 'The end time must be after the start time.'; return; }
    if (d.mode === 'custom' && d.hrs > schedOf(st.me).hours) { err.textContent = 'A custom time can’t be longer than your full working day (' + num(schedOf(st.me).hours) + ' hours).'; return; }
    if (d.mode === 'custom' && customOutsideSched(st.me, d.start, d.from, d.to)) { err.textContent = 'Those hours are outside your office hours that day (' + schedWinLabel(schedDayWin(st.me, d.start)) + ').'; return; }   // v28
    if (p.adminOnly && !isAdmin()) { err.textContent = 'This policy is only for admins.'; return; }   // v27
    var clash = st.requests.filter(function (r) {
      if (r.emp !== st.me || !(r.status === 'pending' || r.status === 'approved') || r.start > d.end || r.end < d.start) return false;
      if (r.mode === 'custom' && d.mode === 'custom') return tmin(d.from) < tmin(r.to) && tmin(d.to) > tmin(r.from);
      return true;
    })[0];
    var nDays = Math.round(reqHoursSum(st.me, d.start, d.end, d.mode === 'custom', d.from, d.to) * 1000);   // v33: mh
    var rv2 = ruleViolation(p, d, nDays);
    if (rv2 && !isAdmin()) { err.textContent = rv2.charAt(0).toUpperCase() + rv2.slice(1) + ' Ask an admin if you need an exception.'; return; }
    if (!polFor(p, st.me)) { err.textContent = 'This policy isn’t assigned to you.'; return; }   // v33
    if (hasBal(st.me, p) && !p.neg && balance(st.me, p.id, d.start).remaining - nDays < 0 && !isAdmin()) { err.textContent = 'Not enough ' + p.name + ' left for this request. An admin can set their hours in Approvals › Staff balances.'; return; }
    if (clash) { err.textContent = 'This overlaps your ' + pol(clash.pol).name + ' request for ' + fRange(clash.start, clash.end) + (clash.mode === 'custom' ? ' (' + tlabel(clash) + ')' : '') + '.'; return; }
    var auto27 = !p.approvals || (!!p.adminOnly && isAdmin());   // v27: an admin's own request on an admin-only policy is approved right away
    var go = function (fm) {
    var r = { id: uid(), emp: d.emp, pol: d.pol, start: d.start, end: d.end, mode: d.mode, from: d.from, to: d.to, hrs: d.hrs, reason: d.reason, status: auto27 ? 'approved' : 'pending', submitted: new Date().toISOString(), by: null, at: auto27 ? new Date().toISOString() : null, note: '', auto: auto27 };   // v27
    if (fm && fm.length) r.files = fm;
    st.requests.push(r); var n1 = notify('submitted', r); if (auto27) notify('approved', r);
    save(); mineTab = 'requests'; draftPol = null; render(); refreshNav();
    toast((auto27 ? 'Approved automatically.' : 'Request sent for approval.') + (n1 ? ' Email notification on its way.' : ''));
    };
    if (!ATT.files.length) { go([]); return; }
    var sbtn = $('r-submit'); sbtn.disabled = true; sbtn.textContent = 'Uploading…'; err.textContent = '';
    attUploadAll().then(function (fm) { go(fm); }, function (m) { sbtn.disabled = false; sbtn.textContent = 'Submit request'; err.textContent = m; });
  });
}

/* ---------- Calendar (v13: month grid, Time Off Manager style) ---------- */
var calMonth = null, calQuery = '', calFiltersOpen = false, calHidePol = {}, calHideStat = {};
function monthStart(s) { return s.slice(0, 8) + '01'; }
function monthAdd(m, n) { var d = pd(m); d.setMonth(d.getMonth() + n, 1); return fd(d); }
function monthDays(m) { var d = pd(m), out = [], n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); for (var i = 0; i < n; i++) out.push(addDays(m, i)); return out; }
function calLabel(r, span) {
  var p = pol(r.pol) || { name: 'Time off' };
  var full = r.mode === 'custom' ? p.name + ' ' + tcompact(r) : (polKey(p) === 'wfh' ? 'Work from home' : p.name);
  if (span <= 2) return p.name.charAt(0).toUpperCase() + '.';
  return full;
}
var CAL_ICO = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
function rCalendar() {
  var T = todayStr();
  if (!calMonth) calMonth = monthStart(T);
  var days = monthDays(calMonth), first = days[0], last = days[days.length - 1], dim = days.length;
  var mo = pd(calMonth), hasFilter = Object.keys(calHidePol).some(function (k) { return calHidePol[k]; }) || Object.keys(calHideStat).some(function (k) { return calHideStat[k]; });
  var h = '<div class="page-head"><div><h1>Team member’s time off</h1><p class="page-sub">Approved time off is a solid block; pending requests are lighter with a dashed edge. Hover a block for details.</p></div>' + (isAdmin() ? '<div class="head-actions"><button type="button" class="primary" data-add-for="1">+ Add time off for staff</button></div>' : '') + '</div>';
  h += '<div class="card mcal-card">';
  // toolbar
  var opts = '';
  for (var k = -12; k <= 12; k++) { var m = monthAdd(monthStart(T), k), md = pd(m); opts += '<option value="' + m + '"' + (m === calMonth ? ' selected' : '') + '>' + MON[md.getMonth()] + ' ' + md.getFullYear() + '</option>'; }
  if (opts.indexOf('value="' + calMonth + '"') < 0) opts = '<option value="' + calMonth + '" selected>' + MON[mo.getMonth()] + ' ' + mo.getFullYear() + '</option>' + opts;
  h += '<div class="mcal-toolbar"><div class="mcal-left"><button type="button" class="ghost sq" data-cal="today">Today</button>' +
    '<button type="button" class="ghost sq icon" data-cal="prev" aria-label="Previous month">‹</button><button type="button" class="ghost sq icon" data-cal="next" aria-label="Next month">›</button>' +
    '<select id="cal-month" class="mcal-month" aria-label="Month">' + opts + '</select></div>' +
    '<div class="mcal-right"><input type="search" id="cal-search" class="mcal-search" placeholder="Search employees" autocomplete="off" value="' + esc(calQuery) + '">' +
    '<button type="button" class="ghost sq is-on" aria-pressed="true" title="Month view">Month</button>' +
    '<button type="button" class="ghost sq' + (calFiltersOpen || hasFilter ? ' is-on' : '') + '" id="cal-filter-btn" aria-expanded="' + calFiltersOpen + '">Filters' + (hasFilter ? ' •' : '') + '</button></div></div>';
  if (calFiltersOpen) {
    h += '<div class="mcal-filters"><div class="mcal-fgroup"><span class="mcal-flabel">Type</span>' + st.policies.map(function (p) {
      return '<label class="check"><input type="checkbox" data-calpol="' + p.id + '"' + (calHidePol[p.id] ? '' : ' checked') + '> <span><span class="pol-swatch ' + polKey(p) + '"></span>' + esc(p.name) + '</span></label>';
    }).join('') + '</div><div class="mcal-fgroup"><span class="mcal-flabel">Status</span>' + [['approved', 'Approved'], ['pending', 'Pending']].map(function (x) {
      return '<label class="check"><input type="checkbox" data-calstat="' + x[0] + '"' + (calHideStat[x[0]] ? '' : ' checked') + '> <span>' + x[1] + '</span></label>';
    }).join('') + '</div></div>';
  }
  // grid
  h += '<div class="mcal-scroll"><table class="mcal" style="--dim:' + dim + '"><colgroup><col class="mcal-namecol">' + days.map(function () { return '<col>'; }).join('') + '</colgroup><thead><tr><th class="name">Team Members</th>';
  days.forEach(function (s0) {
    var d = pd(s0), hol = holAt(s0), ddx = ddAt(s0), cls = (isWE(s0) ? 'we ' : '') + (s0 === T ? 'today ' : '') + (hol && hol.closed ? 'hol-closed' : '') + (ddx ? ' dd' : '');
    var dot = hol && !isWE(s0) ? '<span class="hol-dot ' + (isPtoa(hol) ? 'ptoa' : hol.closed ? 'closed' : 'open') + '"></span>' : '<span class="hol-dot none"></span>'; // v14: every weekday in a range, none on weekends
    var thTip = [hol ? holTipText(hol) : '', ddx ? ddTipText(ddx) : ''].filter(Boolean).join('\n\n');
    h += '<th class="' + cls + '"' + (thTip ? ' data-tip="' + esc(thTip) + '"' : '') + '><span class="dow">' + DOW[d.getDay()].toUpperCase() + '</span><span class="dnum">' + d.getDate() + '</span>' + dot + '</th>';
  });
  h += '</tr></thead><tbody>';
  function dayCells(withIcons, empId) {
    var c = '<div class="mcal-days">';
    days.forEach(function (s0, idx) {
      var hol = holAt(s0), off = empId ? !worksOn(empId, s0) : isWE(s0);
      var shadeOff = off || (empId ? schedAlways(empId) : false);   // v35: weekend shading ignores No set schedule (as before v33); hours and counts are unchanged
      var cls = (isWE(s0) ? (shadeOff ? 'we ' : 'we-work ') : (off ? 'off ' : '')) + (s0 === T ? 'today ' : '') + (hol && hol.closed ? 'hol-closed' : hol ? 'hol-open' : '');
      if (!hol && empId && off && !isWE(s0)) { c += '<div class="mcal-day ' + cls + '" data-tip="Not scheduled\n' + esc(emp(empId).name) + ' works ' + esc(schedDaysLabel(empId)) + '"></div>'; return; }
      var icoDay = hol && !isWE(s0); // v14: icon on every weekday of a holiday/closure/PTOA range, none on weekends
      var pw = !hol && empId && !off ? schedDayWin(empId, s0) : null;   // v28: partial-hours day
      c += '<div class="mcal-day ' + cls + (pw ? ' part-hrs' : '') + '"' + (hol ? ' data-tip="' + esc(holTipText(hol)) + '"' : (pw ? ' data-tip="' + esc('In office ' + schedWinLabel(pw) + '\n' + emp(empId).name) + '"' : '')) + '>' + (withIcons && icoDay ? '<span class="hol-ico">' + CAL_ICO + '</span>' : '') + '</div>';
    });
    return c + '</div>';
  }
  // v31: vertical District Day block down the whole date column (District Days row + every staff row). Finalized = solid navy,
  // planned (planner draft) = lighter blue with a dashed navy edge. Built into each row's track, so it lines up with the day cells.
  function ddCols(layer) {
    var c = '';
    ddSegs.forEach(function (sg) {
      var pl = ddPlanned(sg.x), lbl = pl ? 'Planned District Day' : 'District Day';
      c += '<div class="mcal-ddcol' + (pl ? ' planned' : '') + (layer === 'top' ? ' top' : '') + '" style="' + pos(sg.i0, sg.i1) + '" data-ddcol="' + sg.i0 + '-' + sg.i1 + '" data-tip="' + esc(ddTipText(sg.x)) + '"><span class="mcal-ddcol-label">' + lbl + '</span></div>';
    });
    return c ? '<div class="mcal-ddcols' + (layer === 'top' ? ' top' : '') + '" aria-hidden="true">' + c + '</div>' : '';
  }
  function pos(i0, i1) { return 'left:calc(' + (i0 / dim * 100) + '% + 1px);width:calc(' + ((i1 - i0 + 1) / dim * 100) + '% - 2px)'; }
  // holidays row (keeps holiday ranges)
  var segs = [];
  days.forEach(function (s0, idx) {
    var hol = holAt(s0); if (!hol) return;
    var prev = segs[segs.length - 1];
    if (prev && prev.h.id === hol.id && prev.i1 === idx - 1) prev.i1 = idx; else segs.push({ h: hol, i0: idx, i1: idx });
  });
  if (false && segs.length) { // v17: holidays show as the date dot, member-cell icons, and column shading only
    h += '<tr class="mcal-hol-row"><td class="name"><span class="mcal-hol-label">Holidays</span></td><td class="mcal-track" colspan="' + dim + '">' + dayCells(false) + '<div class="mcal-bars">';
    segs.forEach(function (sg) {
      var ho = sg.h, span = sg.i1 - sg.i0 + 1;
      h += '<div class="mcal-bar hol ' + (isPtoa(ho) ? 'ptoa' : ho.closed ? 'closed' : 'open') + '" style="' + pos(sg.i0, sg.i1) + ';top:7px" data-tip="' + esc(holTipText(ho)) + '"><span class="mcal-bar-label">' + esc(span <= 2 ? ho.name.charAt(0) + '.' : ho.name) + '</span></div>';
    });
    h += '</div></td></tr>';
  }
  // v20: District Days row (same bars as time off, in navy)
  var ddSegs = [];
  days.forEach(function (s0, idx) { var x = ddAt(s0); if (!x) return; var prev = ddSegs[ddSegs.length - 1]; if (prev && prev.x.id === x.id && prev.i1 === idx - 1) prev.i1 = idx; else ddSegs.push({ x: x, i0: idx, i1: idx }); });
  // v32: the District Days row is removed; District Days show as the vertical block over the staff rows only
  st.staff.forEach(function (e) {
    var reqs = st.requests.filter(function (r) {
      return r.emp === e.id && (r.status === 'approved' || r.status === 'pending') && !calHidePol[r.pol] && !calHideStat[r.status] && r.start <= last && r.end >= first;
    }).sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
    var lanes = [];
    reqs.forEach(function (r) {
      for (var li = 0; li < lanes.length; li++) { if (lanes[li].every(function (o) { return o.end < r.start || o.start > r.end; })) { lanes[li].push(r); return; } }
      lanes.push([r]);
    });
    var rowH = Math.max(40, 8 + Math.max(lanes.length, 1) * 30);
    var hidden = calQuery && e.name.toLowerCase().indexOf(calQuery.toLowerCase()) < 0;
    h += '<tr class="mcal-row" data-name="' + esc(e.name.toLowerCase()) + '" style="height:' + rowH + 'px"' + (hidden ? ' hidden' : '') + '><td class="name">' + whoHtml(e) + (schedOf(e.id).custom ? '<span class="mcal-sched">' + esc(schedDaysLabel(e.id)) + '</span>' : '') + '</td><td class="mcal-track" colspan="' + dim + '">' + dayCells(true, e.id) + ddCols() + '<div class="mcal-bars">';
    lanes.forEach(function (lane, li) {
      lane.forEach(function (r) {
        var p = pol(r.pol), kk = polKey(p);
        var vs = r.start < first ? first : r.start, ve = r.end > last ? last : r.end;
        var i0 = days.indexOf(vs), i1 = days.indexOf(ve); if (i0 < 0 || i1 < 0) return;
        var top = Math.round((rowH - (lanes.length * 30 - 6)) / 2) + li * 30;
        h += '<div class="mcal-bar ' + kk + ' ' + r.status + (r.start < first ? ' cont-l' : '') + (r.end > last ? ' cont-r' : '') + '" style="' + pos(i0, i1) + ';top:' + top + 'px' + (isAdmin() ? ';cursor:pointer' : '') + '" data-tip="' + esc(barTipText(e, r)) + '" tabindex="0"' + (isAdmin() ? ' data-req="' + r.id + '"' : '') + '><span class="mcal-bar-label">' + esc(calLabel(r, i1 - i0 + 1)) + '</span></div>';
      });
    });
    h += ddCols('top') + '</div></td></tr>';   // v32b: second District Day layer, above the time-off bars
  });
  h += '<tr class="mcal-empty" hidden><td colspan="' + (dim + 1) + '">No team members match “<span id="cal-q"></span>”.</td></tr>';
  h += '</tbody></table><div class="mcal-ddlabels" aria-hidden="true"></div></div>';   // v31: one vertical label per District Day column
  h += '<div class="legend mcal-legend">' +
    '<span><span class="lg vac"></span> Vacation</span><span><span class="lg sick"></span> Sick Day</span><span><span class="lg wfh"></span> Work From Home</span><span><span class="lg comp"></span> Comp Time</span>' +
    '<span><span class="lg vac pending"></span> Pending</span><span><span class="hol-dot closed"></span> Holiday, office closed</span><span><span class="hol-dot ptoa"></span> PTOA, paid full 8-hour day</span><span><span class="hol-dot open"></span> Holiday, workday</span><span><span class="lg dd"></span> District Day</span>' +
    '<span><span class="lg today"></span> Today</span><span><span class="lg we"></span> Weekend</span><span><span class="lg off"></span> Not scheduled (custom schedule)</span></div>';
  h += '</div>';
  h += availCard();
  $('sec-to-calendar').innerHTML = h;
  bindCalTips($('sec-to-calendar'));
  applyCalSearch();
  placeDdColLabels();
}
/* v31: put one vertical "District Day" / "Planned District Day" label in the middle of each vertical block, measured after the
   table is drawn (display only; nothing stored). */
/* v32: District Day blocks span the staff rows only (the District Days row is gone).
   One vertical label per block: planned = "PLANNED DD", finalized = "DISTRICT DAY" (same font size), centered, with top/bottom padding.
   Time off on a District Day shows as a faint background tint in that person's row cell inside the block, under the label; the real bar
   is made invisible but still hoverable, so its tooltip still works. Display only; nothing stored. */
function placeDdColLabels() {
  var sec = $('sec-to-calendar'); if (!sec) return;
  var box = sec.querySelector('.mcal-ddlabels'); if (!box) return;
  box.innerHTML = '';
  var tbl = sec.querySelector('table.mcal'); if (!tbl) return;
  var rows = Array.prototype.filter.call(tbl.querySelectorAll('tbody tr.mcal-row'), function (r) { return !r.hidden; });
  if (!rows.length) return;
  var first = rows[0], last = rows[rows.length - 1];
  var sc = box.parentElement, br = box.getBoundingClientRect(), sx = sc ? sc.scrollLeft : 0, sy = sc ? sc.scrollTop : 0;
  var top = first.getBoundingClientRect().top - br.top + sy, bot = last.getBoundingClientRect().bottom - br.top + sy;
  var h = '', faded = [];
  Array.prototype.forEach.call(first.querySelectorAll('.mcal-ddcols:not(.top) .mcal-ddcol'), function (col) {   // v32b: lower layer only (the top layer repeats the same columns)
    var cr = col.getBoundingClientRect(), pl = col.classList.contains('planned');
    var L = cr.left - br.left + sx, R = cr.right - br.left + sx;
    rows.forEach(function (r) {
      Array.prototype.forEach.call(r.querySelectorAll('.mcal-bars .mcal-bar'), function (b) {
        var q = b.getBoundingClientRect(), bl = q.left - br.left + sx, brr = q.right - br.left + sx;
        if (brr > L + 1 && bl < R - 1) {
          b.classList.add('dd-behind'); faded.push({ bar: b, row: r });
          if (bl < L - 1 || brr > R + 1) b.setAttribute('data-ddseg', Math.round(L - bl) + ',' + Math.round(brr - R));   // v32b: bar runs past the column: visible widths left / right of it
        }
      });
    });
    h += '<div class="mcal-ddlabels-item' + (pl ? ' planned' : ' solid') + '" style="left:' + L + 'px;width:' + (R - L) + 'px;top:' + top + 'px;height:' + (bot - top) + 'px"><span class="mcal-ddv"><span>' + (pl ? 'Planned DD' : 'District Day') + '</span></span></div>';
  });
  box.innerHTML = h;
  var items = Array.prototype.slice.call(box.querySelectorAll('.mcal-ddlabels-item'));
  faded.forEach(function (f) {
    var q = f.bar.getBoundingClientRect(), cx = (q.left + q.right) / 2, rr = f.row.getBoundingClientRect();
    var item = items.filter(function (it) { var r = it.getBoundingClientRect(); return cx >= r.left && cx <= r.right; })[0];
    if (!item) return;
    var ir = item.getBoundingClientRect();
    item.insertAdjacentHTML('afterbegin', '<i class="mcal-ddtint' + (item.classList.contains('solid') ? ' on-final' : '') + '" style="top:' + (rr.top - ir.top) + 'px;height:' + rr.height + 'px"></i>');
  });
  // v32b: a multi-day bar that runs past a District Day shows its text in its longest visible part outside the column (never cut by the column).
  // Rebuilt from the original label on every pass, so repeated passes never stack copies.
  Array.prototype.forEach.call(tbl.querySelectorAll('.mcal-bars .mcal-bar'), function (b) {
    var lab = b.querySelector('.mcal-bar-label:not(.dd-seg)'), seg = b.querySelector('.mcal-bar-label.dd-seg');
    if (!lab) return;
    if (!b.hasAttribute('data-ddseg')) { if (seg) { while (seg.firstChild) lab.appendChild(seg.firstChild); seg.remove(); lab.classList.remove('dd-src'); } return; }
    var w = b.getAttribute('data-ddseg').split(',').map(Number), lw = w[0], rw = w[1];
    if (!seg) { seg = document.createElement('span'); seg.className = 'mcal-bar-label dd-seg'; b.appendChild(seg); }
    while (seg.firstChild) seg.removeChild(seg.firstChild);
    Array.prototype.forEach.call(lab.childNodes, function (n) { seg.appendChild(n.cloneNode(true)); });
    lab.classList.add('dd-src');
    if (lw >= rw) { seg.style.left = '0px'; seg.style.width = Math.max(0, lw) + 'px'; seg.style.right = ''; }
    else { seg.style.left = ''; seg.style.right = '0px'; seg.style.width = Math.max(0, rw) + 'px'; }
    // if the full text does not fit in that part, use the short initial (e.g. "V."), the same short form the calendar uses for 1-2 day bars
    var full = seg.textContent;
    if (seg.scrollWidth > seg.clientWidth && /^\S/.test(full)) seg.textContent = full.charAt(0).toUpperCase() + '.';
  });
  // same font size for both labels; shrink only if the text would not fit with 8px padding top and bottom (and inside the column width)
  Array.prototype.forEach.call(box.querySelectorAll('.mcal-ddv'), function (v) {
    var pr = v.parentElement.getBoundingClientRect(), avail = pr.height - 16, availW = pr.width - 6, fs = 10;
    v.style.fontSize = fs + 'px';
    while (fs > 6 && (v.getBoundingClientRect().height > avail || v.getBoundingClientRect().width > availW)) { fs -= 0.5; v.style.fontSize = fs + 'px'; }
  });
}
function applyCalSearch() {
  var q = calQuery.trim().toLowerCase(), shown = 0;
  document.querySelectorAll('#sec-to-calendar .mcal-row').forEach(function (tr) { var on = !q || tr.getAttribute('data-name').indexOf(q) >= 0; tr.hidden = !on; if (on) shown++; });
  var em = document.querySelector('#sec-to-calendar .mcal-empty'); if (em) { em.hidden = shown > 0; if ($('cal-q')) $('cal-q').textContent = calQuery; }
  try { placeDdColLabels(); } catch (e31) {}   // v31
}

/* ---------- Outlook subscription (.ics) ---------- */
function feedToken() { return (st.settings && st.settings.feedToken) || ''; }
function calBase() { return String((window.OfficeCloud && OfficeCloud.CF_URL) || 'https://callahan-office.calvin-callahan.workers.dev'); }   // v42: always the Callahan Office server   // v25: the office Worker (from the office script)
function feedUrl() { if (!feedToken()) return ''; var b = calBase(); return b + '/timeoff.ics?token=' + encodeURIComponent(feedToken()); }
function feedWebcal() { var u = feedUrl(); return calBase() && u ? u.replace(/^https:\/\//, 'webcal://') : ''; }
function icsCard() {
  var wc = feedWebcal();
  return '<div class="card" id="ics-card"><div class="card-head"><h2>Subscribe in your calendar (.ics)</h2><span class="badge">Read-only feed</span></div>' +
    '<p class="muted" style="margin:0 0 10px">Staff can see approved time off, office holidays, office closed days and PTOA in their own Outlook or Apple Calendar. Optional, one person at a time.</p>' +
    '<div class="inline-form" style="margin-top:0;padding-top:0;border-top:0"><div class="field"><label for="ics-url">Calendar link</label><input type="text" id="ics-url" readonly value="' + esc(feedUrl() || (SYNC.loaded ? 'Not available yet' : 'Loading…')) + '"></div><button type="button" class="primary" data-ics="copy">Copy calendar link</button>' +
    (wc ? '<a class="ghost ics-add" href="' + esc(wc) + '" target="_blank" rel="noopener">Add to my Calendar</a>' : '') +
    '<button type="button" class="ghost" data-ics="download">Download .ics</button></div>' +
    '<ol class="steps"><li><b>Apple Calendar (Mac or iPhone):</b> click <b>Add to my Calendar</b>, then <b>Subscribe</b>. For Location choose <b>iCloud</b> so it also shows on your iPhone, set Auto-refresh to <b>Every hour</b>, and click OK.</li><li><b>Outlook:</b> choose <b>Add calendar</b> › <b>Subscribe from web</b>, paste the calendar link, click <b>Import</b>, and name it “Callahan Office Time Off”. Outlook refreshes it on its own every few hours.</li></ol>' +
    '<p class="muted small-note" style="margin:8px 0 0">Includes approved time off (custom hours show as timed events) and office holidays (closed days, PTOA days, workday holidays, and multi-day holidays as one all-day event). Pending and rejected requests are not included. Cancelled or deleted time off and deleted holidays come off calendars at their next refresh. Download .ics is a one-time copy that does not update. Anyone with this link can see the office calendar, so share it only with staff.</p>' +

    '</div>';
}
/* ---------- Calendar fix v1 (the same text is in Office Hub timeoff.js and Office Budget Email script v11) ----------
   Same event UIDs as before. Each event now carries SEQUENCE and LAST-MODIFIED from the saved change time, so
   calendars notice edits. Time off that was on the calendar and is then cancelled or deleted (and deleted holidays)
   is sent as STATUS:CANCELLED for 1 day (v12, was 14) so calendars that keep old events remove it, then it drops out.
   Lines are folded by bytes (75-octet rule), so names with dashes and dots never break a line. */
var ICS_EPOCH = Date.UTC(2026, 0, 1), ICS_GONE_DAYS = 1, ICS_GONE_KEEP_DAYS = 30, ICS_GONE_MAX = 150;   // v12: cancelled/deleted events stay STATUS:CANCELLED ICS_GONE_DAYS days (was 14), then are left out; 0 = leave them out right away;
function icsEsc(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsOctets(c) { return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0xD800 || c > 0xDFFF ? 3 : 4; }
function icsFold(line) {
  var out = [], cur = '', n = 0;
  for (var i = 0; i < line.length; i++) {
    var c = line.charCodeAt(i), ch = line.charAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < line.length) ch += line.charAt(++i);   // keep a surrogate pair together
    var b = icsOctets(c);
    if (n + b > 75) { out.push(cur); cur = ' '; n = 1; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n');
}
function icsD(s) { return String(s).replace(/-/g, ''); }
function icsT(s, t) { var m = tmin(t); return icsD(s) + 'T' + p2(Math.floor(m / 60)) + p2(m % 60) + '00'; }
function icsUtc(ms) { return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); }
function icsMs(iso) { var v = Date.parse(iso || ''); return isFinite(v) ? v : 0; }
function icsSeq(iso) { var v = icsMs(iso); return v > ICS_EPOCH ? Math.floor((v - ICS_EPOCH) / 60000) : 0; }
function icsReqEvents(r) {   // the calendar events one time off request makes (same UIDs as before)
  var name = emp(r.emp).name, p = pol(r.pol).name, out = [];
  if (r.mode === 'custom') {
    workdaysFor(r.emp, r.start, r.end).forEach(function (s) {
      out.push({ uid: r.id + '-' + icsD(s) + '@timeoff.callahan-office', s: 'DTSTART;TZID=America/Chicago:' + icsT(s, r.from), e: 'DTEND;TZID=America/Chicago:' + icsT(s, r.to),
        sum: name + ' – ' + p + ' (' + tlabel(r) + ')', desc: p + ' · ' + tlabel(r) + ' · ' + num(r.hrs) + ' hrs', cat: 'Time Off' });
    });
  } else {
    out.push({ uid: r.id + '@timeoff.callahan-office', s: 'DTSTART;VALUE=DATE:' + icsD(r.start), e: 'DTEND;VALUE=DATE:' + icsD(addDays(r.end, 1)),
      sum: name + ' – ' + p, desc: p + ' · full day', cat: 'Time Off' });
  }
  return out;
}
function icsHolEvent(x) {
  var a = holStart(x), b = holEnd(x);
  return { uid: 'holiday-' + String(x.id).replace(/[^A-Za-z0-9-]/g, '') + '@timeoff.callahan-office', s: 'DTSTART;VALUE=DATE:' + icsD(a), e: 'DTEND;VALUE=DATE:' + icsD(addDays(b, 1)),
    sum: (isPtoa(x) ? 'PTOA: ' : x.closed ? 'Office closed: ' : 'Holiday (workday): ') + x.name,
    desc: (isPtoa(x) ? 'PTOA day: office closed, paid a full 8-hour day.' : x.closed ? 'Office closed (day off).' : 'Holiday: the office is open, this is a workday.') + (a !== b ? ' ' + holDateLabel(x) + '.' : ''),
    cat: isPtoa(x) ? 'PTOA' : x.closed ? 'Office Closed' : 'Holiday, Workday' };
}
function icsWasOn(r) { return !!(r && r.status === 'cancelled' && (r.auto || r.by)); }   // it had been approved before it was cancelled
function icsGoneAdd(evs) {   // remember removed events for a short time so subscribed calendars drop them
  if (!evs || !evs.length) return;
  if (!st.settings || typeof st.settings !== 'object') st.settings = {};
  var now = Date.now(), at = new Date(now).toISOString(), keep = now - ICS_GONE_KEEP_DAYS * 864e5;
  var list = (Array.isArray(st.settings.icsGone) ? st.settings.icsGone : []).filter(function (g) { return g && icsMs(g.at) >= keep; });
  evs.forEach(function (ev) { list.push({ u: ev.uid, s: ev.s, e: ev.e, n: ev.sum, at: at }); });
  if (list.length > ICS_GONE_MAX) list = list.slice(list.length - ICS_GONE_MAX);
  st.settings.icsGone = list;
}
function buildICS() {
  var L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Callahan Office//Office Time Off//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Callahan Office Time Off', 'NAME:Callahan Office Time Off', 'X-WR-TIMEZONE:America/Chicago', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE', 'TZID:America/Chicago', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0600', 'TZNAME:CST', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0600', 'TZOFFSETTO:-0500', 'TZNAME:CDT', 'END:DAYLIGHT', 'END:VTIMEZONE'];
  var now = Date.now(), nowStamp = icsUtc(now), since = now - ICS_GONE_DAYS * 864e5, seen = {};
  function add(x, status, at, prefix) {
    if (!x || !x.uid || seen[x.uid]) return;
    seen[x.uid] = 1;
    var ms = icsMs(at), stamp = ms ? icsUtc(ms) : nowStamp;
    L.push('BEGIN:VEVENT', 'UID:' + x.uid, 'DTSTAMP:' + stamp);
    if (ms) L.push('LAST-MODIFIED:' + stamp);
    L.push('SEQUENCE:' + icsSeq(at), x.s, x.e, 'SUMMARY:' + icsEsc((prefix || '') + x.sum));
    if (x.desc) L.push('DESCRIPTION:' + icsEsc(x.desc));
    L.push('CATEGORIES:' + x.cat, 'STATUS:' + status, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  (st.requests || []).filter(function (r) { return r && r.status === 'approved'; }).sort(function (a, b) { return a.start < b.start ? -1 : 1; }).forEach(function (r) {
    icsReqEvents(r).forEach(function (x) { add(x, 'CONFIRMED', r.edAt && r.edAt > (r.at || '') ? r.edAt : (r.at || r.submitted)); });   // v33: a changed request gets a newer stamp
  });
  (st.holidays || []).slice().sort(function (a, b) { return holStart(a) < holStart(b) ? -1 : 1; }).forEach(function (x) { add(icsHolEvent(x), 'CONFIRMED', x.at); });
  // cancelled after it was approved: tell calendars to remove it (14 days), then leave it out
  (st.requests || []).filter(function (r) { return icsWasOn(r) && icsMs(r.at) >= since; }).forEach(function (r) {
    icsReqEvents(r).forEach(function (x) { x.cat = 'Time Off'; add(x, 'CANCELLED', r.at, 'Cancelled: '); });
  });
  // deleted time off and deleted holidays (remembered by the Hub when they were deleted)
  ((st.settings && Array.isArray(st.settings.icsGone)) ? st.settings.icsGone : []).forEach(function (g) {
    if (!g || !g.u || !/^DTSTART[;:]/.test(String(g.s || '')) || !/^DTEND[;:]/.test(String(g.e || '')) || icsMs(g.at) < since) return;
    add({ uid: String(g.u), s: String(g.s), e: String(g.e), sum: String(g.n || 'Time off'), cat: 'Removed' }, 'CANCELLED', g.at, 'Removed: ');
  });
  L.push('END:VCALENDAR');
  return L.map(icsFold).join('\r\n') + '\r\n';
}
/* ---------- end of Calendar fix v1 block ---------- */
/* ---------- Coverage v1 (the same text is in Office Hub timeoff.js and Phone Addon v11) ----------
   Read-only. Works out who is in the office on each workday of a request, who else asked for the same days, and a
   quick history for each person. Nothing is stored. Office closed days and PTOA never need coverage. Vacation, sick,
   comp time and work from home all count as out of the office; custom hours count as partial coverage.
   X = { reqs, staff (ids that count toward coverage), worksOn(id, day), isClosed(day), startOf(id), min, addDays(day, n),
         isWfh(polId), polName(polId), name(id), frac(request) } */
function covDays(a, b, X) { var out = [], s = a, g = 0; while (s && b && s <= b && g++ < 400) { out.push(s); s = X.addDays(s, 1); } return out; }
function covOn(q, s) { return !!q && q.start <= s && q.end >= s; }
function covWorks(X, id, s) { var f = String(X.startOf(id) || ''); return (!f || s >= f) && !!X.worksOn(id, s); }
function covAdminPol(X, polId) { return !!(X.isAdminPol && X.isAdminPol(polId)); }   // v27: admin-only policies (e.g. Not Available) don't count as out of the office
function tminS(t) { var a = String(t || '0:0').split(':'); return (+a[0]) * 60 + (+a[1] || 0); }
function covSchedWin(X, id, s) { var w = X.schedWindow ? X.schedWindow(id, s) : null; return w && w.from && w.to && tminS(w.to) > tminS(w.from) ? w : null; }   // v28
function covMinus(segs, cuts) {   // v28: time segments minus cut segments
  cuts.forEach(function (c) {
    var next = [];
    segs.forEach(function (g) {
      if (c[1] <= g[0] || c[0] >= g[1]) { next.push(g); return; }
      if (c[0] > g[0]) next.push([g[0], c[0]]);
      if (c[1] < g[1]) next.push([c[1], g[1]]);
    });
    segs = next;
  });
  return segs.filter(function (g) { return g[1] > g[0]; });
}
function covHM(m) { var h = Math.floor(m / 60), mi = m % 60; return (h % 12 || 12) + ':' + (mi < 10 ? '0' : '') + mi + ' ' + (h < 12 ? 'AM' : 'PM'); }
function covGaps(present, office) {   // v28: office hours not covered by the present segments, as "12:00 PM – 5:00 PM"
  if (!office || !office.from || !office.to) return [];
  return covMinus([[tminS(office.from), tminS(office.to)]], present).map(function (g) { return covHM(g[0]) + ' – ' + covHM(g[1]); });
}
function officeWinOf(s) {   // v28: optional office hours {from,to}, else null
  s = s || {};
  return /^\d\d:\d\d$/.test(s.officeFrom || '') && /^\d\d:\d\d$/.test(s.officeTo || '') && tminS(s.officeTo) > tminS(s.officeFrom) ? { from: s.officeFrom, to: s.officeTo } : null;
}
function covMinOf(v) { var n = parseInt(v, 10); return n >= 1 && n <= 20 ? n : 1; }
function covCheck(r, X) {   // workdays where approving r leaves fewer than the minimum fully in the office
  var min = covMinOf(X.min), out = [];
  if (!r || !r.start || !r.end) return out;
  if (covAdminPol(X, r.pol)) return out;   // v27
  covDays(r.start, r.end, X).forEach(function (s) {
    if (X.isClosed(s) || !covWorks(X, r.emp, s)) return;   // office closed, or the person asking isn't working that day
    var sched = X.staff.filter(function (id) { return covWorks(X, id, s); });
    if (!sched.length || sched.indexOf(r.emp) < 0) return;   // nobody scheduled, or the person asking doesn't count toward coverage (the office owner)
    var inFull = 0, away = [], partial = [];
    sched.forEach(function (id) {
      var mine = X.reqs.filter(function (q) { return q && q.emp === id && covOn(q, s) && (q.status === 'approved' || q.id === r.id) && !covAdminPol(X, q.pol); });
      var sw = covSchedWin(X, id, s);   // v28: hours this person is scheduled in the office that day (null = full day)
      if (!mine.length) {
        if (sw) partial.push({ id: id, name: X.name(id), pol: '', from: sw.from, to: sw.to, sched: true, gaps: covGaps([[tminS(sw.from), tminS(sw.to)]], X.officeWin) });
        else inFull++;
        return;
      }
      var full = mine.filter(function (q) { return q.mode !== 'custom'; })[0];
      if (full) away.push({ id: id, name: X.name(id), pol: X.polName(full.pol) });
      else if (sw) {   // v28: custom hours out on a partial-hours day: in office = scheduled hours minus the time out
        var seg = covMinus([[tminS(sw.from), tminS(sw.to)]], mine.map(function (q) { return [tminS(q.from), tminS(q.to)]; }));
        if (!seg.length) away.push({ id: id, name: X.name(id), pol: X.polName(mine[0].pol) });
        else partial.push({ id: id, name: X.name(id), pol: X.polName(mine[0].pol), from: sw.from, to: sw.to, sched: true, outFrom: mine[0].from || '', outTo: mine[0].to || '', gaps: covGaps(seg, X.officeWin) });
      }
      else partial.push({ id: id, name: X.name(id), pol: X.polName(mine[0].pol), from: mine[0].from || '', to: mine[0].to || '' });
    });
    if (inFull < min) {
      var lvl = inFull + partial.length >= min ? 'partial' : 'none', rec = { date: s, inOffice: inFull, min: min, level: lvl, away: away, partial: partial };
      if (lvl === 'partial' && partial.some(function (p) { return p.sched; })) {   // v28: gaps in the office hours when only partial-hours staff are in
        var pres = []; partial.forEach(function (p) { if (p.sched) pres = pres.concat(covMinus([[tminS(p.from), tminS(p.to)]], p.outFrom ? [[tminS(p.outFrom), tminS(p.outTo)]] : [])); });
        rec.gaps = covGaps(pres, X.officeWin); rec.office = X.officeWin ? { from: X.officeWin.from, to: X.officeWin.to } : null;
      }
      out.push(rec);
    }
  });
  return out;
}
function covHist(id, year, X) {   // days off approved in that calendar year, and the last contested day this person got
  var days = 0, last = '';
  X.reqs.forEach(function (q) {
    if (!q || q.emp !== id || q.status !== 'approved') return;
    covDays(q.start, q.end, X).forEach(function (s) {
      if (X.isClosed(s) || !X.worksOn(id, s)) return;
      if (s.slice(0, 4) === String(year) && !X.isWfh(q.pol)) days += q.mode === 'custom' ? X.frac(q) : 1;
      if (s > last && X.reqs.some(function (o) { return o && o.emp !== id && o.status !== 'cancelled' && covOn(o, s) && X.worksOn(o.emp, s); })) last = s;
    });
  });
  return { year: String(year), days: Math.round(days * 100) / 100, lastContested: last };
}
function covOverlaps(r, X) {   // other people's pending or approved requests that share a workday with r, oldest request first
  if (!r || !r.start || !r.end) return [];
  var days = covDays(r.start, r.end, X).filter(function (s) { return !X.isClosed(s) && X.worksOn(r.emp, s); });
  var others = X.reqs.filter(function (q) {
    return q && q.id !== r.id && q.emp !== r.emp && (q.status === 'pending' || q.status === 'approved') && q.start <= r.end && q.end >= r.start &&
      days.some(function (s) { return covOn(q, s) && X.worksOn(q.emp, s); });
  });
  if (!others.length) return [];
  var year = String(r.start).slice(0, 4);
  var list = [r].concat(others).sort(function (a, b) { var x = String(a.submitted || ''), y = String(b.submitted || ''); return x === y ? 0 : (!x ? 1 : !y ? -1 : x < y ? -1 : 1); });
  return list.map(function (q, i) {
    return { id: q.id, emp: q.emp, name: X.name(q.emp), polName: X.polName(q.pol), start: q.start, end: q.end, mode: q.mode === 'custom' ? 'custom' : 'full', from: q.from || '', to: q.to || '',
      status: q.status, submitted: q.submitted || '', self: q.id === r.id, first: i === 0 && !!q.submitted, hist: covHist(q.emp, year, X) };
  });
}
/* ---------- end of Coverage v1 block ---------- */
/* ---------- v26: coverage view for administrators (uses the Coverage v1 block above) ---------- */
function covDdReqs() {   // v37: people checked for a planner District Day count as out of the office that day (display only; nothing is saved)
  var out = [];
  (PLANNER_DD.list || []).forEach(function (p) { (p.staff || []).forEach(function (s) { out.push({ id: 'dd37-' + p.date + '-' + s.id, emp: s.id, pol: DD37_POL, start: p.date, end: p.date, mode: 'full', status: 'approved' }); }); });
  return out;
}
var DD37_POL = '__district_day';
function covX() {
  var X = covX36();
  X.reqs = X.reqs.concat(covDdReqs());
  var w = X.isWfh, n = X.polName, a = X.isAdminPol;
  X.isWfh = function (id) { return id === DD37_POL ? false : w(id); };
  X.polName = function (id) { return id === DD37_POL ? 'District Day' : n(id); };
  X.isAdminPol = function (id) { return id === DD37_POL ? false : a(id); };
  return X;
}
function covX36() {
  return { reqs: st.requests || [], staff: (st.staff || []).filter(function (e) { return !isOwner(e); }).map(function (e) { return e.id; }),
    worksOn: worksOn, isClosed: isClosedHol, startOf: function (id) { return String(((st.schedules || {})[id] || {}).start || ''); },
    min: covMinOf((st.settings || {}).minStaff), addDays: addDays, isWfh: function (id) { return polKey(pol(id)) === 'wfh'; },
    polName: function (id) { return pol(id).name; }, name: function (id) { return emp(id).name; }, isAdminPol: function (id) { return polAdminOnly(id); }, schedWindow: function (id, s) { return schedDayWin(id, s); }, officeWin: officeWinOf(st.settings || {}),
    frac: function (q) { var hh = schedOf(q.emp).hours; return hh > 0 ? Math.max(0, (tmin(q.to) - tmin(q.from)) / 60) / hh : 1; } };
}
function covDay(s) { var d = pd(s); return DOW[d.getDay()] + ' ' + MS[d.getMonth()] + ' ' + d.getDate(); }
function covDayList(arr) { var a = arr.slice(0, 4).map(covDay).join(', '); return arr.length > 4 ? a + ' and ' + (arr.length - 4) + ' more' : a; }
function covWarnHtml(r) {
  if (!isAdmin()) return '';
  var X = covX(), days = covCheck(r, X); if (!days.length) return '';
  var none = days.filter(function (d) { return d.level === 'none'; }), part = days.filter(function (d) { return d.level === 'partial'; }), h = '';
  if (none.length) {
    var who = {}; none.forEach(function (d) { d.away.forEach(function (a) { who[a.name] = a.pol; }); });
    h += '<div class="red-note cov-note"><b>Coverage:</b> approving leaves ' + (X.min > 1 ? 'fewer than ' + X.min + ' staff' : 'nobody') + ' in the office on ' + esc(covDayList(none.map(function (d) { return d.date; }))) + '. Out: ' + esc(Object.keys(who).map(function (n) { return n + ' (' + who[n] + ')'; }).join(', ')) + '. You can still approve.</div>';
  }
  if (part.length) {
    var pp = {}; part.forEach(function (d) { d.partial.forEach(function (p) { pp[p.name] = p.sched ? p.name + ' in office ' + tlabel(p) + ' only' + (p.outFrom ? ' (out ' + tlabel({ from: p.outFrom, to: p.outTo }) + ', ' + p.pol + ')' : '') + (p.gaps && p.gaps.length ? '; not covered: ' + p.gaps.join(', ') : '') : p.name + ' out ' + tlabel(p) + ' (' + p.pol + ')'; }); });   // v28
    var pa = {}; part.forEach(function (d) { d.away.forEach(function (a) { pa[a.name] = a.name + ' (' + a.pol + ')'; }); });
    h += '<div class="cov-part cov-note"><b>Partial coverage</b> on ' + esc(covDayList(part.map(function (d) { return d.date; }))) + ': ' + esc(Object.keys(pp).map(function (k) { return pp[k]; }).join(', ')) + (Object.keys(pa).length ? '; out all day: ' + esc(Object.keys(pa).map(function (k) { return pa[k]; }).join(', ')) : '') + '.</div>';
  }
  return h;
}
function covOverlapHtml(r) {
  if (!isAdmin()) return '';
  var list = covOverlaps(r, covX()); if (!list.length) return '';
  var y = list[0].hist.year;
  var h = '<div class="cov-ov"><div class="cov-ov-h">Others asked for the same days · oldest request first</div><div class="tbl-wrap"><table class="tbl cov-tbl"><thead><tr><th>Who</th><th>Leave</th><th>Dates</th><th>Status</th><th>Submitted</th><th>Days off ' + esc(y) + '</th><th>Last contested day</th></tr></thead><tbody>';
  list.forEach(function (q) {
    h += '<tr' + (q.self ? ' class="cov-self"' : '') + '><td><b>' + esc(q.name) + '</b>' + (q.first ? ' <span class="badge">Asked first</span>' : '') + (q.self ? ' <span class="badge off">This request</span>' : '') + '</td><td>' + esc(q.polName) + '</td><td>' + fRange(q.start, q.end) + (q.mode === 'custom' ? ' · ' + tlabel(q) : '') + '</td><td>' + statusBadge(q.status) + '</td><td class="sub">' + (q.submitted ? fStamp(q.submitted) + ', ' + new Date(q.submitted).getFullYear() : '—') + '</td><td>' + dy(q.hist.days) + '</td><td class="sub">' + (q.hist.lastContested ? fShort(q.hist.lastContested) + ', ' + q.hist.lastContested.slice(0, 4) : 'None') + '</td></tr>';
  });
  return h + '</tbody></table></div></div>';
}
/* ---------- end of v26 coverage view ---------- */
function downloadICS() {
  var txt = buildICS(), blob = new Blob([txt], { type: 'text/calendar;charset=utf-8' });
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'callahan-office-timeoff.ics';
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  var ev = (txt.match(/BEGIN:VEVENT/g) || []).length;
  toast('Downloaded callahan-office-timeoff.ics (' + ev + ' events).');
}
function copyFeed() {
  var done = function () { toast('Copied calendar link.'); };
  var url = feedUrl();
  if (!url) return toast('The calendar link isn’t available yet.');
  try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(done, function () { legacyCopy(url); done(); }); return; } } catch (e) {}
  legacyCopy(url); done();
}
function legacyCopy(v) {
  var ta = document.createElement('textarea'); ta.value = v; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch (e) {} ta.remove();
}

/* ---------- Approvals ---------- */
function rApprovals() {
  var pend = st.requests.filter(function (r) { return r.status === 'pending'; }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  var cpend = (st.compEarned || []).filter(function (c) { return c && c.status === 'pending'; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var hist = st.requests.filter(function (r) { return r.status !== 'pending' && (histPol === 'all' || r.pol === histPol) && (histStat === 'all' || (histStat === 'deleted' ? !!r.del : (r.status === histStat && !(histStat === 'cancelled' && r.del)))) && (histEmp === 'all' || r.emp === histEmp); }).sort(function (a, b) { return a.start < b.start ? 1 : -1; });
  var h = '<div class="page-head"><div><h1>Approvals</h1><p class="page-sub">Requests waiting on you, and everything decided so far.</p></div><div class="head-actions"><button type="button" class="ghost" data-go-settab="notif">Email settings</button>' + (compPol() ? '<button type="button" class="ghost" data-comp-add="1">+ Add comp time</button>' : '') + '<button type="button" class="primary" data-add-for="1">+ Add time off for staff</button></div></div>';
  h += '<div class="tabs" role="tablist">' + [['req', 'Requests'], ['comp', 'Comp Time Earned'], ['adj', 'Back, Made Up & Changes'], ['bal', 'Staff balances']].filter(function (t) { return t[0] !== 'comp' || compPol(); }).map(function (t) { return '<button type="button" class="chip' + (apprTab === t[0] ? ' is-active' : '') + '" data-appr-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
  if (apprTab === 'bal') { $('sec-to-approvals').innerHTML = h + staffBalHtml(); return; }
  if (apprTab === 'comp' && compPol()) { $('sec-to-approvals').innerHTML = h + compAllHtml(); return; }
  if (apprTab === 'adj') { $('sec-to-approvals').innerHTML = h + adjAllHtml(); return; }   // v34
  h += '<div class="card-head" style="margin-bottom:0"><h2>Pending (' + (pend.length + cpend.length + adjPending().length) + ')</h2></div><div class="list">';
  if (!pend.length && !cpend.length && !adjPending().length) h += '<div class="empty"><strong>All caught up</strong>No requests are waiting for approval.</div>';
  pend.forEach(function (r) {
    var p0 = pol(r.pol), limited = hasBal(r.emp, p0), b = limited ? balance(r.emp, r.pol, r.start) : null, over = limited ? (b.remaining - mhOf(r)) : 0;
    h += '<div class="pend-card" data-rid="' + r.id + '"><div class="pend-main"><h3>' + whoHtml(emp(r.emp)) + ' <span class="badge">' + esc(p0.name) + '</span></h3><div><b>' + fRange(r.start, r.end) + '</b>' + (r.mode === 'custom' ? ' · ' + tlabel(r) + (r.start !== r.end ? ' each day' : '') : '') + ' · ' + durText(r) + '</div>' +
      (r.reason ? '<div>“' + esc(r.reason) + '”</div>' : '') + attHtml(r) + '<div class="ann-meta">Submitted ' + fStamp(r.submitted) + (r.edAt ? ' · ' + (lastBackEdit(r) && lastBackEdit(r).back ? 'back early, approved by ' : 'changed by ') + esc(emp(r.edBy).name) : '') + (limited ? ' · remaining now ' + hrs(b.remaining) + ', after approval ' + hrs(over) : '') + '</div>' +
      (limited && over < 0 ? '<div class="need">Over the balance by ' + hrs(-over) + ' if approved.</div>' : '') + covWarnHtml(r) + covOverlapHtml(r) +
      '<div class="pend-acts">' + iconBtn('req-edit', r.id, 'Edit request', ICO_EDIT) + iconBtn('req-del', r.id, 'Delete request', ICO_DEL, true) + '</div></div>' +
      (canDecide(r) ? '<div class="e-btns"><button type="button" class="primary" data-decide="approve" data-id="' + r.id + '">Approve</button><button type="button" class="danger" data-decide="reject" data-id="' + r.id + '">Reject</button></div>' : '<div class="e-btns"><span class="sub">Another admin needs to approve your own request.</span></div>') + '</div>';
  });
  cpend.forEach(function (c) { h += compPendCard(c); });
  adjPending().forEach(function (x) { h += adjPendCard(x); });   // v34
  h += '</div>';
  h += '<div class="card"><div class="card-head"><h2>History</h2></div><div class="filters">' +
    '<div class="field"><label for="to-f-pol">Policy</label><select id="to-f-pol"><option value="all">All policies</option>' + st.policies.map(function (p) { return '<option value="' + p.id + '"' + (histPol === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="to-f-stat">Status</label><select id="to-f-stat">' + [['all', 'All statuses'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'], ['deleted', 'Deleted']].map(function (s) { return '<option value="' + s[0] + '"' + (histStat === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="to-f-emp">Employee</label><select id="to-f-emp"><option value="all">Everyone</option>' + st.staff.map(function (e) { return '<option value="' + e.id + '"' + (histEmp === e.id ? ' selected' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select></div></div>' +
    '<div class="tbl-wrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>Employee</th><th>Policy</th><th>Dates</th><th>Hours</th><th>Reason</th><th>Status</th><th>Decided</th><th>Approver note</th><th></th></tr></thead><tbody>';
  hist.forEach(function (r) {
    var decided = r.override ? 'Added by ' + esc(emp(r.by).name) + ' (override)<br>' + fStamp(r.at) : r.auto && r.status !== 'cancelled' ? 'Auto-approved' : (r.by ? esc(emp(r.by).name) + '<br>' : '') + (r.at && !r.del ? fStamp(r.at) : '');
    if (r.del) decided = 'Deleted by ' + esc(emp(r.del.by).name) + '<br>' + fStamp(r.del.at);
    else if (r.edAt) decided += '<br>' + (lastBackEdit(r) && lastBackEdit(r).back ? 'Back early, approved by ' : 'Changed by ') + esc(emp(r.edBy).name) + ', ' + fStamp(r.edAt);
    h += '<tr data-rid="' + r.id + '"><td>' + whoHtml(emp(r.emp), 'who-sm') + '</td><td>' + esc(pol(r.pol).name) + '</td><td>' + dateText(r) + '</td><td>' + durText(r) + '</td><td>' + tipCell(r.reason) + attHtml(r) + '</td><td>' + reqStatusBadge(r) + adjLines(r) + (r.override ? ' <span class="badge ovr">Admin override</span>' : '') + '</td><td class="sub">' + decided + '</td><td>' + tipCell(r.note) + '</td><td class="acts">' +
      (r.status === 'approved' ? iconBtn('req-edit', r.id, 'Edit request', ICO_EDIT) + iconBtn('req-del', r.id, 'Delete request', ICO_DEL, true) : '') + '</td></tr>';
  });
  if (!hist.length) h += '<tr><td colspan="9" class="sub">No requests match these filters.</td></tr>';
  h += '</tbody></table></div></div>';
  $('sec-to-approvals').innerHTML = h;
  if (focusReq) {   // opened from a calendar bar: scroll to that request and flash it
    var fr = $('sec-to-approvals').querySelector('[data-rid="' + focusReq + '"]'); focusReq = null;
    if (fr) setTimeout(function () {   // after the page has put itself back at the top
      fr.scrollIntoView({ block: 'center' });
      var was = fr.style.background; fr.style.transition = 'background .4s'; fr.style.background = '#fff0b3';
      if (fr.tagName !== 'TR') fr.style.boxShadow = '0 0 0 3px #c9a227';
      setTimeout(function () { fr.style.background = was; fr.style.boxShadow = ''; }, 3200);
    }, 120);
  }
}
/* ---------- v19: History cleanup ---------- */
var hc = { preset: 'm12', from: '', to: '', emp: 'all', pol: 'all' };
function addMonthsStr(s, n) { var d = pd(s); var day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(day, last)); return fd(d); }
function hcRange() {
  var T = todayStr();
  if (hc.preset === 'custom') return { from: hc.from, to: hc.to };
  var n = { m3: 3, m6: 6, m12: 12 }[hc.preset] || 12;
  return { from: '', to: addMonthsStr(T, -n) };
}
function hcEligible(r) { // never pending, never approved time off that hasn't ended yet
  if (r.status === 'pending') return false;
  if (r.status === 'approved' && r.end >= todayStr()) return false;
  return true;
}
function hcMatches() {
  var rg = hcRange(); if (!rg.to || (rg.from && rg.from > rg.to)) return { reqs: [], logs: [], rg: rg };
  var reqs = st.requests.filter(function (r) {
    return hcEligible(r) && r.end <= rg.to && (!rg.from || r.end >= rg.from) && (hc.emp === 'all' || r.emp === hc.emp) && (hc.pol === 'all' || r.pol === hc.pol);
  });
  var logs = (hc.emp === 'all' && hc.pol === 'all') ? st.nlog.filter(function (l) { var d = fd(new Date(l.at)); return d <= rg.to && (!rg.from || d >= rg.from); }) : [];
  return { reqs: reqs, logs: logs, rg: rg };
}
function hcRangeText(rg) { // phrase used after "requests"
  if (!rg.from) return 'dated on or before ' + fShort(rg.to) + ', ' + pd(rg.to).getFullYear();
  return 'from ' + fShort(rg.from) + (pd(rg.from).getFullYear() !== pd(rg.to).getFullYear() ? ', ' + pd(rg.from).getFullYear() : '') + ' – ' + fShort(rg.to) + ', ' + pd(rg.to).getFullYear();
}
function hcCard() {
  var lc = st.settings.lastClean;
  var h = '<div class="card hc-card"><div class="card-head"><h2>History cleanup</h2></div>' +
    '<p class="muted" style="margin:0 0 10px">Delete old time off history so the list doesn’t grow forever. Pick how far back to keep. Pending requests and approved time off that hasn’t happened yet are never deleted.</p>' +
    '<div class="hc-presets">' + [['m3', 'Older than 3 months'], ['m6', 'Older than 6 months'], ['m12', 'Older than 1 year'], ['custom', 'Custom range']].map(function (p) { return '<button type="button" class="chip' + (hc.preset === p[0] ? ' is-active' : '') + '" data-hc-preset="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '</div>' +
    '<div class="hc-grid">' +
      '<div class="field"><label for="hc-from">From <span class="opt">(blank = from the beginning)</span></label><input type="date" id="hc-from" value="' + (hc.preset === 'custom' ? hc.from : '') + '"' + (hc.preset === 'custom' ? '' : ' disabled') + '></div>' +
      '<div class="field"><label for="hc-to">To</label><input type="date" id="hc-to" value="' + (hc.preset === 'custom' ? hc.to : hcRange().to) + '"' + (hc.preset === 'custom' ? '' : ' disabled') + '></div>' +
      '<div class="field"><label for="hc-emp">Person</label><select id="hc-emp"><option value="all">Everyone</option>' + st.staff.map(function (e) { return '<option value="' + e.id + '"' + (hc.emp === e.id ? ' selected' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="hc-pol">Policy</label><select id="hc-pol"><option value="all">All policies</option>' + st.policies.map(function (p) { return '<option value="' + p.id + '"' + (hc.pol === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></div>' +
    '</div>' +
    '<div class="hc-preview" id="hc-preview"></div>' +
    '<p class="muted small-note">Uses the time off dates (the last day of each request). Deletes approved time off that has ended, rejected and cancelled requests, and their decisions and notes. Deleting history from the current or last year does <b>not</b> give days back: days already used still count toward balances and carryover. Only history from closed prior years stops counting.</p>' +
    '<div class="row-actions"><button type="button" class="danger" id="hc-run">Delete history…</button></div>' +
    '<p class="hc-last" id="hc-last">' + (lc ? 'Last cleaned: ' + ctStamp(lc.at) + ' by ' + esc(lc.byName || emp(lc.by).name) + ' · ' + lc.count + ' request' + (lc.count === 1 ? '' : 's') + (lc.logs ? ' and ' + lc.logs + ' email' + (lc.logs === 1 ? '' : 's') : '') + ' (' + esc(lc.range) + ')' : 'Never cleaned.') + '</p></div>';
  return h;
}
function hcPreview() {
  var box = $('hc-preview'); if (!box) return;
  var m = hcMatches(), rg = m.rg;
  if (hc.preset !== 'custom' && $('hc-to')) $('hc-to').value = rg.to;
  if (!rg.to) { box.className = 'hc-preview warn'; box.textContent = 'Pick an end date.'; $('hc-run').disabled = true; return; }
  if (rg.from && rg.from > rg.to) { box.className = 'hc-preview warn'; box.textContent = 'The From date must be on or before the To date.'; $('hc-run').disabled = true; return; }
  var who = (hc.emp !== 'all' ? ' for ' + emp(hc.emp).name : '') + (hc.pol !== 'all' ? ' (' + pol(hc.pol).name + ')' : '');
  box.className = 'hc-preview' + (m.reqs.length ? ' has' : '');
  box.textContent = m.reqs.length || m.logs.length
    ? 'This will delete ' + m.reqs.length + ' request' + (m.reqs.length === 1 ? '' : 's') + who + ' ' + hcRangeText(rg) + (m.logs.length ? ', plus ' + m.logs.length + ' outbox email' + (m.logs.length === 1 ? '' : 's') : '') + '.'
    : 'Nothing to delete' + who + ' ' + hcRangeText(rg) + '.';
  $('hc-run').disabled = !(m.reqs.length || m.logs.length);
}
function hcRun() {
  if (!isAdmin()) return;
  var m = hcMatches(); if (!m.reqs.length && !m.logs.length) return;
  var txt = hcRangeText(m.rg);
  modal('Delete time off history?',
    '<p class="muted">This permanently deletes <b>' + m.reqs.length + ' request' + (m.reqs.length === 1 ? '' : 's') + '</b>' + (m.logs.length ? ' and <b>' + m.logs.length + ' outbox email' + (m.logs.length === 1 ? '' : 's') + '</b>' : '') + ' ' + esc(txt) + '. This cannot be undone.</p>' +
    '<p class="muted small-note">Balances stay the same. Days already used this year still count.</p>' +
    '<div class="field"><label for="hc-confirm">Type DELETE to confirm</label><input type="text" id="hc-confirm" autocomplete="off" spellcheck="false"></div>',
    'Delete history', function () {
      if ($('hc-confirm').value.trim() !== 'DELETE') return 'Type DELETE (all caps) to confirm.';
      var keepFrom = period(addDays(period(todayStr()).start, -1)).start; // current + previous policy year keep counting
      st.usedArchive = st.usedArchive || [];
      var ids = {};
      m.reqs.forEach(function (r) {
        ids[r.id] = 1;
        if (r.status === 'approved' && r.start >= keepFrom) st.usedArchive.push({ emp: r.emp, pol: r.pol, date: r.start, days: daysOf(r), mh: mhOf(r) });
      });
      var icsOut = []; m.reqs.forEach(function (r) { if (r.status === 'approved' || icsWasOn(r)) icsOut = icsOut.concat(icsReqEvents(r)); }); icsGoneAdd(icsOut);   // v25: calendars drop them too
      st.requests = st.requests.filter(function (r) { return !ids[r.id]; });
      var drop = m.logs; st.nlog = st.nlog.filter(function (l) { return drop.indexOf(l) < 0; });
      st.settings.lastClean = { at: new Date().toISOString(), by: st.me, byName: emp(st.me).name, count: m.reqs.length, logs: m.logs.length, range: txt };
      save(); render(); refreshNav();
      toast('Deleted ' + m.reqs.length + ' request' + (m.reqs.length === 1 ? '' : 's') + ' from history.');
    }, { danger: true, small: true, init: function () { setTimeout(function () { $('hc-confirm').focus(); }, 0); } });
}
function overrideDialog() {
  if (!isAdmin()) return;
  var T = todayStr();
  modal('Add time off for staff',
    '<p class="ovr-flag"><span class="badge ovr">Admin override</span> Approved right away. Skips notice, limits and approval. It still counts against the person’s balance.</p>' +
    '<div class="form-grid"><div class="field"><label for="o-emp">Staff member</label><select id="o-emp">' + st.staff.map(function (e) { return '<option value="' + e.id + '"' + (e.id !== st.me && !e.__picked ? '' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="o-pol">Policy</label><select id="o-pol"></select></div></div>' +
    '<div class="field"><label>Time</label><div class="seg"><label class="check"><input type="radio" name="o-mode" value="full" checked> <span>Full days</span></label><label class="check"><input type="radio" name="o-mode" value="custom"> <span>Custom hours (one day)</span></label></div></div>' +
    '<div class="form-grid"><div class="field"><label for="o-start">First day</label><input type="date" id="o-start" value="' + T + '"></div><div class="field" id="o-end-wrap"><label for="o-end">Last day</label><input type="date" id="o-end" value="' + T + '"></div></div>' +
    '<div class="form-grid" id="o-times" hidden><div class="field"><label for="o-from">Out from</label><input type="time" id="o-from" step="900" value="13:00"></div><div class="field"><label for="o-to">Back at</label><input type="time" id="o-to" step="900" value="17:00"></div></div>' +
    '<div class="field"><label for="o-reason">Reason / note <span class="opt">(optional)</span></label><textarea class="sm" id="o-reason" maxlength="1000"></textarea></div>' +
    '<div class="summary" id="o-sum"></div>',
    'Add and approve', function () {
      var emp_ = $('o-emp').value, p = pol($('o-pol').value), mode = document.querySelector('input[name=o-mode]:checked').value;
      if (!p) return 'Pick a policy. None are assigned to ' + emp(emp_).name + '.';
      var a = $('o-start').value, b = mode === 'custom' ? a : $('o-end').value, from = $('o-from').value, to = $('o-to').value;
      if (!a || !b || b < a) return 'The last day must be on or after the first day.';
      if (!workdaysFor(emp_, a, b).length) return 'None of those days are on ' + emp(emp_).name + '’s schedule (' + schedDaysLabel(emp_) + ').';
      if (mode === 'custom' && !(tmin(to) > tmin(from))) return 'The end time must be after the start time.';
      if (mode === 'custom' && customOutsideSched(emp_, a, from, to)) return 'Those hours are outside ' + emp(emp_).name + '’s office hours that day (' + schedWinLabel(schedDayWin(emp_, a)) + ').';   // v28
      var clash = st.requests.filter(function (r) { return r.emp === emp_ && (r.status === 'approved' || r.status === 'pending') && r.start <= b && r.end >= a && !(r.mode === 'custom' && mode === 'custom' && !(tmin(from) < tmin(r.to) && tmin(to) > tmin(r.from))); })[0];
      if (clash) return 'This overlaps ' + emp(emp_).name + '’s ' + pol(clash.pol).name + ' (' + fRange(clash.start, clash.end) + ', ' + clash.status + ').';
      var now = new Date().toISOString();
      var r = { id: uid(), emp: emp_, pol: p.id, start: a, end: b, mode: mode, from: mode === 'custom' ? from : '', to: mode === 'custom' ? to : '', hrs: mode === 'custom' ? (tmin(to) - tmin(from)) / 60 : 0,
        reason: $('o-reason').value.trim(), status: 'approved', submitted: now, by: st.me, at: now, note: '', auto: false, override: true };
      st.requests.push(r);
      var n = notify('approved', r); save(); render(); refreshNav();
      toast('Added and approved for ' + emp(emp_).name + ' (admin override).' + (n ? ' ' + emp(emp_).name + ' will get an email.' : ''));
    }, { init: function () {
      var upd = function () {
        var mode = document.querySelector('input[name=o-mode]:checked').value, emp_ = $('o-emp').value, p = pol($('o-pol').value);
        $('o-times').hidden = mode !== 'custom'; $('o-end-wrap').hidden = mode === 'custom';
        var a = $('o-start').value, b = mode === 'custom' ? a : $('o-end').value, sum = $('o-sum');
        if (!a || !b || b < a) { sum.textContent = 'Pick a first and last day.'; return; }
        var n = workdaysFor(emp_, a, b).length, H_ = schedOf(emp_).hours;   // v20261216b: a local named hrs hid the hrs() function and broke this summary line
        if (!p) { sum.textContent = 'No policies are assigned to ' + emp(emp_).name + '.'; return; }
        var days = Math.round(reqHoursSum(emp_, a, b, mode === 'custom', $('o-from').value, $('o-to').value) * 1000), line = n + ' scheduled day' + (n === 1 ? '' : 's') + ' for ' + emp(emp_).name + ' · ' + hrs(days);
        if (hasBal(emp_, p)) { var bl = balance(emp_, p.id, a); line += ' · ' + p.name + ' left after: ' + hrs(bl.remaining - days) + (bl.remaining - days < 0 ? ' (over the balance, allowed by override)' : ''); }
        sum.textContent = line;
      };
      var fillPol = function () { var cur_ = $('o-pol').value, e_ = $('o-emp').value; $('o-pol').innerHTML = st.policies.filter(function (p) { return polFor(p, e_); }).map(function (p) { return '<option value="' + p.id + '"' + (p.id === cur_ ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join(''); };   // v33
      fillPol(); $('o-emp').addEventListener('change', fillPol);
      ['o-emp', 'o-pol', 'o-start', 'o-end', 'o-from', 'o-to'].forEach(function (i) { $(i).addEventListener('input', upd); $(i).addEventListener('change', upd); });
      Array.prototype.forEach.call(document.getElementsByName('o-mode'), function (x) { x.addEventListener('change', upd); });
      upd();
    } });
}
function decide(id, kind) {
  var r = st.requests.filter(function (x) { return x.id === id; })[0]; if (!r) return;
  var approve = kind === 'approve', covH = approve ? covWarnHtml(r) + covOverlapHtml(r) : '';   // v26
  modal(approve ? 'Approve request' : 'Reject request',
    '<p class="muted"><b>' + esc(emp(r.emp).name) + '</b> · ' + esc(pol(r.pol).name) + ' · ' + fRange(r.start, r.end) + ' · ' + durPlain(r) + '</p>' + covH +
    '<div class="field"><label for="d-note">Note to ' + esc(emp(r.emp).name) + ' <span class="opt">(optional)</span></label><textarea class="sm" id="d-note" maxlength="2000" style="overflow-wrap:anywhere" placeholder="' + (approve ? 'e.g. Enjoy!' : 'e.g. Need coverage that day') + '"></textarea></div>',
    approve ? 'Approve' : 'Reject', function () {
      r.status = approve ? 'approved' : 'rejected'; r.by = st.me; r.at = new Date().toISOString(); r.note = $('d-note').value.trim();
      var n = notify(approve ? 'approved' : 'rejected', r); save(); render(); refreshNav();
      toast((approve ? 'Approved.' : 'Rejected.') + (n ? ' ' + emp(r.emp).name + ' will get an email.' : ''));
    }, { danger: !approve, small: covH.indexOf('cov-ov') < 0 });
}

/* ---------- v33: balance cards, comp time earned, staff balances, HR hours, admin edit/delete ---------- */
function balCardHtml(p, b, own) {
  var tot = b.allow + b.adj, pct = tot > 0 ? Math.min(100, Math.max(0, (b.used / tot) * 100)) : (b.used ? 100 : 0), neg = b.remaining <= 0, dl = '';
  if (b.mode === 'hr') {
    dl += b.since !== b.asOf ? '<dt>Balance on ' + fShort(b.since) + '</dt><dd>' + hrs(b.start) + '</dd>' : '<dt>Hours on ' + fShort(b.asOf) + ', ' + pd(b.asOf).getFullYear() + '</dt><dd>' + hrs(b.base) + '</dd>';
    if (b.accr === 'month') { dl += '<dt>Added each month</dt><dd>+' + hrs(b.monthly) + '</dd>'; if (b.mcredit) dl += '<dt>Added so far</dt><dd>+' + hrs(b.mcredit) + '</dd>'; } else dl += '<dt>Added each year</dt><dd>' + hrs(b.yearly) + '</dd>';
    if (b.expired > 0) dl += '<dt>Expired at year end</dt><dd class="neg">-' + hrs(b.expired) + '</dd>';
  } else {
    if (b.hasLimit) dl += '<dt>Yearly limit</dt><dd>' + hrs(b.limit) + '</dd>';
    if (b.hasLimit && p.accrual === 'month') dl += '<dt>Earned so far</dt><dd>' + hrs(b.accrued) + '</dd>';
    if (b.carry) dl += '<dt>Carried over</dt><dd>+' + hrs(b.carry) + '</dd>';
  }
  if (b.earn) dl += '<dt>Comp time earned</dt><dd>+' + hrs(b.earn) + '</dd>';
  if (b.mu) dl += '<dt>Made up time</dt><dd>+' + hrs(b.mu) + '</dd>';
  if (b.adjOnly) dl += '<dt>Adjustments</dt><dd class="' + (b.adjOnly < 0 ? 'neg' : '') + '">' + (b.adjOnly > 0 ? '+' : '') + hrs(b.adjOnly) + '</dd>';
  dl += '<dt>Used</dt><dd>' + hrs(b.used) + '</dd>';
  if (b.pend) dl += '<dt>Pending approval</dt><dd>' + hrs(b.pend) + '</dd>';
  if (b.epend) dl += '<dt>Earned, waiting for approval</dt><dd>' + hrs(b.epend) + '</dd>';
  if (b.mupend) dl += '<dt>Made up, waiting for approval</dt><dd>' + hrs(b.mupend) + '</dd>';
  dl += '<dt>Remaining</dt><dd class="' + (b.remaining < 0 ? ' neg' : '') + '">' + hrs(b.remaining) + '</dd>';
  return '<div class="bal"><h3><span class="pol-swatch ' + polKey(p) + '"></span>' + esc(p.name) + '</h3><div class="bal-big' + (b.remaining < 0 ? ' neg' : '') + '">' + mhStr(b.remaining) + '<small>' + (Math.abs(b.remaining) === 1000 ? 'hr' : 'hrs') + ' left</small></div>' +
    '<div class="meter"><div class="meter-fill' + (neg ? ' is-warn' : '') + '" style="width:' + pct + '%"></div></div>' +
    '<div class="bal-tags"><span class="badge">' + (p.approvals ? p.approvals + ' approval required' : 'No approval needed') + '</span>' + (p.custom ? '<span class="badge">Custom hours</span>' : '') + (b.mode === 'hr' ? '<span class="badge">Hours from HR</span>' : b.hasLimit ? '<span class="badge">Yearly limit</span>' : '') + '</div>' +
    '<dl>' + dl + '</dl>' +
    (b.remaining < 0 ? '<div class="red-note" style="margin:0">Over the balance by ' + hrs(-b.remaining) + '.</div>' : (b.remaining === 0 && (b.hasLimit || b.mode === 'hr') ? '<div class="red-note" style="margin:0">No ' + esc(p.name.toLowerCase()) + ' time left.</div>' : '')) +
    (own ? '<div><button type="button" class="ghost" data-newpol="' + p.id + '">Request ' + esc(p.name) + '</button>' + (isCompPol(p) && myCompOk() ? ' <button type="button" class="ghost" data-go-tab="comp">Comp time earned</button>' : '') + '</div>' : '') + '</div>';
}
function myCompOk() { var p = compPol(); return !!(p && polFor(p, st.me) && (!p.adminOnly || isAdmin())); }
function compStatus(c) { return statusBadge(c.status) + (c.added ? '<div class="sub">Added by ' + esc(emp(c.by).name) + '</div>' : ''); }
function compMineHtml() {
  var p = compPol(), b = balance(st.me, p.id);
  var h = '<div class="bal-grid">' + balCardHtml(p, b, false) + '</div>';
  h += '<form class="card" id="cform" autocomplete="off"><h2>Comp time earned</h2><p class="muted" style="margin:0 0 8px">Tell the office about extra hours you worked. An admin approves it, and then the hours are added to your ' + esc(p.name) + '.</p><div class="form-grid">' +
    '<div class="field"><label for="c-hrs">Hours</label><input type="text" inputmode="decimal" id="c-hrs" placeholder="e.g. 2.5"></div>' +
    '<div class="field"><label for="c-date">Date worked</label><input type="date" id="c-date" value="' + todayStr() + '"></div>' +
    '<div class="field full"><label for="c-what">What you did</label><textarea class="sm" id="c-what" maxlength="500" placeholder="e.g. Evening town hall in Merrill"></textarea></div></div>' +
    '<div id="c-err" class="error" role="alert" style="margin-top:10px"></div><div class="row-actions"><button type="submit" class="primary">Send for approval</button></div></form>';
  var mine = (st.compEarned || []).filter(function (c) { return c && c.emp === st.me; }).sort(function (a, b2) { return a.date < b2.date ? 1 : -1; });
  h += '<div class="card"><div class="card-head"><h2>My comp time entries</h2></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date worked</th><th>Hours</th><th>What you did</th><th>Status</th><th>Submitted</th><th></th></tr></thead><tbody>';
  mine.forEach(function (c) {
    h += '<tr><td>' + fLong(c.date) + '</td><td>' + hrs(c.mh) + '</td><td><div class="wrap">' + esc(c.what || '—') + (c.note ? '<div class="sub">Note: ' + esc(c.note) + '</div>' : '') + '</div></td><td>' + compStatus(c) + '</td><td class="sub">' + fStamp(c.submitted) + '</td><td class="acts">' + (c.status === 'pending' ? '<button type="button" class="ghost sm" data-ccancel="' + c.id + '">Cancel</button>' : '') + '</td></tr>';
  });
  if (!mine.length) h += '<tr><td colspan="6" class="sub">No comp time entries yet.</td></tr>';
  return h + '</tbody></table></div></div>';
}
function bindCompForm() {
  var f = $('cform'); if (!f) return;
  f.addEventListener('submit', function (e) {
    e.preventDefault(); var err = $('c-err'), p = compPol(), mh = mhParse($('c-hrs').value), dt = $('c-date').value, what = $('c-what').value.trim();
    if (!p || !myCompOk()) { err.textContent = 'Comp time isn’t set up for you.'; return; }
    if (!(mh > 0) || mh > 24000) { err.textContent = 'Enter the hours you worked, like 2.5 (more than 0, up to 24, up to 3 decimals).'; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) { err.textContent = 'Pick the date you worked.'; return; }
    if (!what) { err.textContent = 'Say what you did.'; return; }
    var c = { id: uid(), cmp: 1, emp: st.me, pol: p.id, mh: mh, date: dt, what: what, status: 'pending', submitted: new Date().toISOString(), by: null, at: null, note: '' };
    st.compEarned = st.compEarned || []; st.compEarned.push(c);
    var n = notify('comp_submitted', c); save(); render(); refreshNav();
    toast('Comp time sent for approval: ' + hrs(mh) + '.' + (n ? ' Email notification on its way.' : ''));
  });
}
function canDecideComp(c) { if (!isAdmin()) return false; if (c.emp !== st.me || st.settings.selfApprove !== false) return true; return adminCount() <= 1; }
function compPendCard(c) {
  var p = pol(c.pol), b = p ? balance(c.emp, c.pol, c.date) : null;
  return '<div class="pend-card"><div class="pend-main"><h3>' + whoHtml(emp(c.emp)) + ' <span class="badge">Comp time earned</span></h3><div><b>' + fLong(c.date) + '</b> · ' + hrs(c.mh) + '</div>' +
    (c.what ? '<div>“' + esc(c.what) + '”</div>' : '') + '<div class="ann-meta">Submitted ' + fStamp(c.submitted) + (b ? ' · ' + esc(p.name) + ' now ' + hrs(b.remaining) + ', after approval ' + hrs(b.remaining + Math.round(+c.mh || 0)) : '') + '</div></div>' +
    (canDecideComp(c) ? '<div class="e-btns"><button type="button" class="primary" data-cdecide="approve" data-id="' + c.id + '">Approve</button><button type="button" class="danger" data-cdecide="reject" data-id="' + c.id + '">Reject</button></div>' : '<div class="e-btns"><span class="sub">Another admin needs to approve your own entry.</span></div>') + '</div>';
}
function compAllHtml() {
  var list = (st.compEarned || []).filter(Boolean).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.submitted < b.submitted ? 1 : -1); });
  var h = '<div class="card"><div class="card-head"><h2>Comp time earned</h2><button type="button" class="primary" data-comp-add="1">+ Add comp time</button></div><p class="muted" style="margin:0 0 8px">Hours added by an admin count right away. Hours sent in by staff count once approved. Comp time used still comes off the balance as before.</p>' +
    '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Employee</th><th>Date worked</th><th>Hours</th><th>What they did</th><th>Status</th><th>Decided</th><th></th></tr></thead><tbody>';
  list.forEach(function (c) {
    h += '<tr><td>' + whoHtml(emp(c.emp), 'who-sm') + '</td><td>' + fLong(c.date) + '</td><td>' + hrs(c.mh) + '</td><td>' + tipCell(c.what) + (c.note ? '<div class="sub">Note: ' + esc(c.note) + '</div>' : '') + '</td><td>' + compStatus(c) + '</td><td class="sub">' + (c.status === 'pending' ? 'Submitted ' + fStamp(c.submitted) : (c.by ? esc(emp(c.by).name) + '<br>' : '') + (c.at ? fStamp(c.at) : '')) + '</td><td class="acts">' +
      (c.status === 'pending' && canDecideComp(c) ? '<button type="button" class="ghost sm" data-cdecide="approve" data-id="' + c.id + '">Approve</button> <button type="button" class="ghost sm" data-cdecide="reject" data-id="' + c.id + '">Reject</button>' : '') + '</td></tr>';
  });
  if (!list.length) h += '<tr><td colspan="7" class="sub">No comp time entries yet.</td></tr>';
  return h + '</tbody></table></div></div>';
}
function compAddDialog() {
  var p = compPol(); if (!isAdmin() || !p) return;
  var people = st.staff.filter(function (e) { return polFor(p, e.id); });
  if (!people.length) return modal('Add comp time', '<p class="muted">No one is assigned ' + esc(p.name) + '. Pick people in Time Off Settings › Policies.</p>', null, null, { small: true });
  modal('Add comp time',
    '<p class="muted" style="margin:0 0 10px">The hours are added to the person’s ' + esc(p.name) + ' right away.</p>' +
    '<div class="form-grid"><div class="field"><label for="ca-emp">Staff member</label><select id="ca-emp">' + people.map(function (e) { return '<option value="' + e.id + '">' + esc(e.name) + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="ca-hrs">Hours</label><input type="text" inputmode="decimal" id="ca-hrs" placeholder="e.g. 2.5"></div></div>' +
    '<div class="field" style="max-width:240px"><label for="ca-date">Date worked</label><input type="date" id="ca-date" value="' + todayStr() + '"></div>' +
    '<div class="field"><label for="ca-note">Note</label><input type="text" id="ca-note" maxlength="200" placeholder="e.g. Saturday parade"></div>' +
    '<div class="summary" id="ca-sum"></div>',
    'Add comp time', function () {
      var emp_ = $('ca-emp').value, mh = mhParse($('ca-hrs').value), dt = $('ca-date').value;
      if (!(mh > 0) || mh > 24000) return 'Enter the hours, like 2.5 (more than 0, up to 24, up to 3 decimals).';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return 'Pick the date worked.';
      var now = new Date().toISOString();
      st.compEarned = st.compEarned || [];
      st.compEarned.push({ id: uid(), cmp: 1, emp: emp_, pol: p.id, mh: mh, date: dt, what: $('ca-note').value.trim(), status: 'approved', submitted: now, by: st.me, at: now, note: '', added: true });
      save(); render(); refreshNav(); toast('Added ' + hrs(mh) + ' of comp time for ' + emp(emp_).name + '.');
    }, { small: true, init: function () {
      var upd = function () { var mh = mhParse($('ca-hrs').value), b = balance($('ca-emp').value, p.id, $('ca-date').value || todayStr()); $('ca-sum').textContent = mh > 0 ? p.name + ' after this: ' + hrs(b.remaining + mh) + ' (now ' + hrs(b.remaining) + ')' : p.name + ' now: ' + hrs(b.remaining); };
      ['ca-emp', 'ca-hrs', 'ca-date'].forEach(function (i) { $(i).addEventListener('input', upd); $(i).addEventListener('change', upd); }); upd();
    } });
}
function decideComp(id, kind) {
  var c = (st.compEarned || []).filter(function (x) { return x.id === id; })[0]; if (!c || c.status !== 'pending' || !canDecideComp(c)) return;
  var approve = kind === 'approve';
  modal(approve ? 'Approve comp time' : 'Reject comp time',
    '<p class="muted"><b>' + esc(emp(c.emp).name) + '</b> · ' + fLong(c.date) + ' · ' + hrs(c.mh) + (c.what ? '<br>“' + esc(c.what) + '”' : '') + '</p>' +
    '<div class="field"><label for="cd-note">Note to ' + esc(emp(c.emp).name) + ' <span class="opt">(optional)</span></label><textarea class="sm" id="cd-note" maxlength="1000"></textarea></div>',
    approve ? 'Approve' : 'Reject', function () {
      c.status = approve ? 'approved' : 'rejected'; c.by = st.me; c.at = new Date().toISOString(); c.note = $('cd-note').value.trim();
      var n = notify(approve ? 'comp_approved' : 'comp_rejected', c); save(); render(); refreshNav();
      toast((approve ? 'Approved. ' + hrs(c.mh) + ' added.' : 'Rejected.') + (n ? ' ' + emp(c.emp).name + ' will get an email.' : ''));
    }, { danger: !approve, small: true });
}
/* ---------- v34: monthly accrual, I’m back (early return), made up time ---------- */
function reqById(id) { return st.requests.filter(function (r) { return r.id === id; })[0] || null; }
function bkOf(id) { return (st.earlyReturns || []).filter(function (x) { return x && x.id === id; })[0] || null; }
function muOf(id) { return (st.madeUp || []).filter(function (x) { return x && x.id === id; })[0] || null; }
function entReq(x) { return x && x.sampleReq ? x.sampleReq : reqById(x && x.req); }
function backEntries(rid, status) { return (st.earlyReturns || []).filter(function (x) { return x && x.req === rid && (!status || x.status === status); }); }
function muEntries(rid) { return (st.madeUp || []).filter(function (x) { return x && x.req === rid; }); }
function muSum(rid, statuses) { var s = 0; muEntries(rid).forEach(function (x) { if (statuses.indexOf(x.status) >= 0) s += Math.round(+x.mh || 0); }); return s; }
function muCapLeft(r) { return Math.max(0, mhOf(r) - muSum(r.id, ['approved', 'pending'])); }
function canBack(r) { return !!r && r.emp === st.me && r.status === 'approved' && !r.del && r.start <= todayStr() && r.end >= todayStr() && !backEntries(r.id, 'pending').length; }
function canMadeUp(r) { return !!r && r.emp === st.me && r.status === 'approved' && !r.del && muCapLeft(r) > 0; }
function nowHM() { var n = new Date(); return p2(n.getHours()) + ':' + p2(n.getMinutes()); }
/* the request as it would be if the person is back at this time on this day */
function backApply(r, date, time) {
  var c = {}; Object.keys(r).forEach(function (k) { c[k] = r[k]; });
  if (r.mode === 'custom') { c.to = time; c.hrs = (tmin(time) - tmin(r.from)) / 60; } else { c.end = date; c.endT = time; }
  return c;
}
function backCalc(r, date, time) {
  if (!r || r.status !== 'approved' || r.del) return { err: 'This request is no longer approved.' };
  if (!/^\d\d:\d\d$/.test(time || '')) return { err: 'Pick the time you are back.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || date < r.start || date > r.end) return { err: 'This request is not happening on that day.' };
  if (r.mode === 'custom') {
    if (date !== r.start) return { err: 'This request is not happening on that day.' };
    if (tmin(time) <= tmin(r.from)) return { err: 'That is before the request starts. Cancel the request instead.' };
    if (tmin(time) >= tmin(r.to)) return { err: 'The request already ends by then.' };
  } else if (!workdaysFor(r.emp, date, date).length) return { err: 'That day is not on the schedule.' };
  var c = backApply(r, date, time), before = mhOf(r), after = mhOf(c);
  if (after >= before) return { err: 'That would not return any hours.' };
  if (after <= 0) return { err: 'That would return the whole request. Cancel the request instead.' };
  return { ok: true, before: before, after: after, ret: before - after, c: c };
}
function lastBackEdit(r) { var e = Array.isArray(r.edits) ? r.edits : []; return e.length ? e[e.length - 1] : null; }
function chgSub(r) {
  var le = lastBackEdit(r);
  if (r.del) return '<div class="sub">Deleted by ' + esc(emp(r.del.by).name) + '</div>';
  if (!r.edAt) return '';
  return '<div class="sub">' + (le && le.back ? 'Back early, approved by ' : le && le.chg ? 'Change approved by ' : 'Changed by ') + esc(emp(r.edBy).name) + '</div>';
}
function adjLines(r) {
  var h = '';
  backEntries(r.id).forEach(function (x) {
    if (x.status === 'pending') h += '<div class="sub">I’m back sent for approval · ' + fT(x.time) + '</div>';
    else if (x.status === 'approved') h += '<div class="sub">I’m back at ' + fT(x.time) + ' · ' + hrs(x.retMh) + ' returned</div>';
  });
  chEntries(r.id).forEach(function (x) {
    if (x.status === 'pending') h += '<div class="sub">Change waiting for approval: ' + esc(chWhen(x.nw)) + ' (the approved time stays until then)</div>';
    else if (x.status === 'rejected') h += '<div class="sub">Change not approved' + (x.note ? ': ' + esc(x.note) : '') + '</div>';
  });
  var ma = muSum(r.id, ['approved']), mp = muSum(r.id, ['pending']);
  if (ma) h += '<div class="sub">Made up ' + hrs(ma) + '</div>';
  if (mp) h += '<div class="sub">Made up ' + hrs(mp) + ' waiting for approval</div>';
  return h;
}
function backDialog(id) {
  var r = reqById(id); if (!r || !canBack(r)) return;
  var T = todayStr(), p = pol(r.pol);
  modal('I’m back',
    '<p class="muted"><b>' + esc(p ? p.name : '') + '</b> · ' + fRange(r.start, r.end) + (r.mode === 'custom' ? ' · ' + tlabel(r) : '') + ' · ' + durPlain(r) + '</p>' +
    '<div class="field" style="max-width:240px"><label for="bk-t">Time you are back</label><input type="time" id="bk-t" step="60" value="' + nowHM() + '"></div>' +
    '<div class="summary" id="bk-sum"></div>' +
    '<p class="muted small-note">An admin has to approve this. Your hours come back after they do.</p>',
    'Send for approval', function () {
      var t = $('bk-t').value, c = backCalc(r, T, t); if (!c.ok) return c.err;
      var now = new Date().toISOString(), x = { id: uid(), bk: 1, req: r.id, emp: r.emp, pol: r.pol, date: T, time: t, retMh: c.ret, status: 'pending', submitted: now, by: null, at: null, note: '' };
      st.earlyReturns = st.earlyReturns || []; st.earlyReturns.push(x);
      var n = notify('back_submitted', x); save(); render(); refreshNav();
      toast('Sent for approval: back at ' + fT(t) + '.' + (n ? ' Email notification on its way.' : ''));
    }, { small: true, init: function () {
      var upd = function () { var c = backCalc(r, T, $('bk-t').value), s = $('bk-sum'); s.className = 'summary' + (c.ok ? '' : ' warn'); s.textContent = c.ok ? 'Counts ' + hrs(c.after) + ' of ' + hrs(c.before) + ' · ' + hrs(c.ret) + ' of ' + (p ? p.name : 'time off') + ' come back after approval.' : c.err; };
      $('bk-t').addEventListener('input', upd); $('bk-t').addEventListener('change', upd); upd();
    } });
}
function applyBack(r, x, c) {
  var before = reqSnap(r), evB = icsReqEvents(r), now = new Date().toISOString();
  if (r.mode === 'custom') { r.to = x.time; r.hrs = (tmin(r.to) - tmin(r.from)) / 60; } else { r.end = x.date; r.endT = x.time; }
  x.retMh = c.ret;
  r.edits = (Array.isArray(r.edits) ? r.edits : []).concat([{ by: st.me, at: now, before: before, back: x.id }]).slice(-20); r.edAt = now; r.edBy = st.me;
  var keep = icsReqEvents(r).map(function (e) { return e.uid; }); icsGoneAdd(evB.filter(function (e) { return keep.indexOf(e.uid) < 0; }));
}
function decideBack(id, kind) {
  var x = bkOf(id); if (!x || x.status !== 'pending' || !canDecideComp(x)) return;
  var r = reqById(x.req), approve = kind === 'approve', c0 = approve ? backCalc(r, x.date, x.time) : null, p = pol(x.pol);
  modal(approve ? 'Approve I’m back' : 'Reject I’m back',
    '<p class="muted"><b>' + esc(emp(x.emp).name) + '</b> · ' + esc(p ? p.name : '') + (r ? ' · ' + fRange(r.start, r.end) : '') + '<br>Back at <b>' + fT(x.time) + '</b> on ' + fLong(x.date) + '</p>' +
    (approve ? (c0.ok ? '<div class="summary">' + hrs(c0.ret) + ' of ' + esc(p ? p.name : '') + ' go back. The request becomes ' + hrs(c0.after) + ' (was ' + hrs(c0.before) + ').</div>' : '<div class="summary warn">' + esc(c0.err) + '</div>') : '') +
    '<div class="field"><label for="bd-note">Note to ' + esc(emp(x.emp).name) + ' <span class="opt">(optional)</span></label><textarea class="sm" id="bd-note" maxlength="1000"></textarea></div>',
    approve ? 'Approve' : 'Reject', function () {
      var c = null; if (approve) { c = backCalc(r, x.date, x.time); if (!c.ok) return c.err; applyBack(r, x, c); }
      x.status = approve ? 'approved' : 'rejected'; x.by = st.me; x.at = new Date().toISOString(); x.note = $('bd-note').value.trim();
      var n = notify(approve ? 'back_approved' : 'back_rejected', x); save(); render(); refreshNav();
      toast((approve ? 'Approved. ' + hrs(c.ret) + ' returned.' : 'Rejected.') + (n ? ' ' + emp(x.emp).name + ' will get an email.' : ''));
    }, { danger: !approve, small: true });
}
/* ---------- v36: made up time must be in the same work week (Monday to Friday) as the time off ---------- */
function muMonday(d) { var w = pd(d).getDay(); return addDays(d, w === 0 ? -6 : 1 - w); }
function muWeekOk(r, d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '') || !r) return false; var w = pd(d).getDay(); if (w === 0 || w === 6) return false; var m = muMonday(d); return m >= muMonday(r.start) && m <= muMonday(r.end); }
function muWeekText(r) { var a = muMonday(r.start), b = addDays(muMonday(r.end), 4); return 'Mon ' + fShort(a) + ' – Fri ' + fShort(b); }
/* v37: only time actually taken off in that same Monday to Friday week can be made up (a request over several weeks is counted week by week) */
function muWeekTaken(r, d) { var m = muMonday(d), a = m > r.start ? m : r.start, b = addDays(m, 4) < r.end ? addDays(m, 4) : r.end; if (a > b) return 0; return Math.round(reqHoursSum(r.emp, a, b, r.mode === 'custom', r.from, r.to) * 1000); }
function muWeekUsed(r, d) { var m = muMonday(d), e = addDays(m, 4), s_ = 0; muEntries(r.id).forEach(function (x) { if ((x.status === 'approved' || x.status === 'pending') && x.date >= m && x.date <= e) s_ += Math.round(+x.mh || 0); }); return s_; }
function muWeekLeft(r, d) { return Math.max(0, muWeekTaken(r, d) - muWeekUsed(r, d)); }
function muWeekMsg(r) { return 'Made up time must be in the same work week as the time off: ' + muWeekText(r) + ' (Monday to Friday).'; }
function madeUpDialog(id) {
  var r = reqById(id); if (!r || !canMadeUp(r)) return;
  var p = pol(r.pol), left = muCapLeft(r);
  modal('Make time up',
    '<p class="muted"><b>' + esc(p ? p.name : '') + '</b> · ' + fRange(r.start, r.end) + (r.mode === 'custom' ? ' · ' + tlabel(r) : '') + ' · ' + durPlain(r) + '<br>Pick the day and the hours you will work extra. You can make up to ' + hrs(left) + ' for this request.</p>' +
    '<div class="field"><label for="mu-date">Day you will make it up</label><input type="date" id="mu-date" value="' + (muWeekOk(r, r.start) ? r.start : muMonday(r.start)) + '"></div>' +
    '<div class="form-grid"><div class="field"><label for="mu-from">From</label><input type="time" id="mu-from" step="900"></div>' +
    '<div class="field"><label for="mu-to">To</label><input type="time" id="mu-to" step="900"></div></div>' +
    '<div class="summary" id="mu-len"></div>' +
    '<div class="field"><label for="mu-note">Note <span class="opt">(optional)</span></label><input type="text" id="mu-note" maxlength="200"></div>' +
    '<div class="summary" id="mu-week"></div>' +
    '<p class="muted small-note">An admin has to approve this before you work the extra time. Once approved, the hours go back to your ' + esc(p ? p.name : '') + '.</p>',
    'Send for approval', function () {
      var dt = $('mu-date').value, what = $('mu-note').value.trim(), f_ = $('mu-from').value, t_ = $('mu-to').value;
      if (!f_ || !t_) return 'Pick the time you will start and finish.';
      if (tmin(t_) <= tmin(f_)) return 'The finish time must be after the start time.';
      var mh = Math.round((tmin(t_) - tmin(f_)) * 1000 / 60);
      if (mh > muCapLeft(r)) return 'That is more than the ' + hrs(muCapLeft(r)) + ' left on this request.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return 'Pick the date you worked.';
      if (dt < todayStr()) return 'That day has already passed. Pick today or a later day, and wait for approval before working it.';
      if (!muWeekOk(r, dt)) return muWeekMsg(r);   // v36
      if (mh > muWeekLeft(r, dt)) return 'You took ' + hrs(muWeekTaken(r, dt)) + ' off that week' + (muWeekUsed(r, dt) ? ' (' + hrs(muWeekUsed(r, dt)) + ' already made up or waiting)' : '') + ', so you can make up at most ' + hrs(muWeekLeft(r, dt)) + ' that week.';
      var x = { id: uid(), mu: 1, req: r.id, emp: r.emp, pol: r.pol, mh: mh, date: dt, from: f_, to: t_, what: what, status: 'pending', submitted: new Date().toISOString(), by: null, at: null, note: '' };
      st.madeUp = st.madeUp || []; st.madeUp.push(x);
      var n = notify('madeup_submitted', x); save(); render(); refreshNav();
      toast('Made up time sent for approval: ' + hrs(mh) + '.' + (n ? ' Email notification on its way.' : ''));
    }, { small: true, init: function () {
      var upd = function () { var d = $('mu-date').value, el = $('mu-week'), bad = !!d && !muWeekOk(r, d); el.className = 'summary' + (bad ? ' warn' : ''); el.textContent = 'Make-up dates allowed: ' + muWeekText(r) + ' (Monday to Friday)' + (!bad && d ? '. You can make up ' + hrs(muWeekLeft(r, d)) + ' that week.' : '.');
        var f_ = $('mu-from').value, t_ = $('mu-to').value, ln = $('mu-len'); ln.textContent = f_ && t_ && tmin(t_) > tmin(f_) ? 'That is ' + hrs(Math.round((tmin(t_) - tmin(f_)) * 1000 / 60)) + '.' : ''; };
      ['mu-date', 'mu-from', 'mu-to'].forEach(function (k) { $(k).addEventListener('input', upd); $(k).addEventListener('change', upd); }); upd();
    } });
}
function decideMadeUp(id, kind) {
  var x = muOf(id); if (!x || x.status !== 'pending' || !canDecideComp(x)) return;
  var r = reqById(x.req), approve = kind === 'approve', p = pol(x.pol), b = p && hasBal(x.emp, p) ? balance(x.emp, x.pol, x.date) : null;
  modal(approve ? 'Approve made up time' : 'Reject made up time',
    '<p class="muted"><b>' + esc(emp(x.emp).name) + '</b> · ' + esc(p ? p.name : '') + (r ? ' · ' + fRange(r.start, r.end) : '') + '<br>' + fLong(x.date) + (x.from ? ' · ' + fT(x.from) + ' to ' + fT(x.to) : '') + ' · ' + hrs(x.mh) + (x.what ? '<br>“' + esc(x.what) + '”' : '') + '</p>' +
    (approve && b ? '<div class="summary">' + esc(p.name) + ' now ' + hrs(b.remaining) + ', after approval ' + hrs(b.remaining + Math.round(+x.mh || 0)) + '.</div>' : '') +
    '<div class="field"><label for="md-note">Note to ' + esc(emp(x.emp).name) + ' <span class="opt">(optional)</span></label><textarea class="sm" id="md-note" maxlength="1000"></textarea></div>',
    approve ? 'Approve' : 'Reject', function () {
      if (approve) {
        if (!r || r.status !== 'approved' || r.del) return 'The request is no longer approved.';
        if (Math.round(+x.mh || 0) + muSum(r.id, ['approved']) > mhOf(r)) return 'That is more than the request’s ' + hrs(mhOf(r)) + '.';
      }
      x.status = approve ? 'approved' : 'rejected'; x.by = st.me; x.at = new Date().toISOString(); x.note = $('md-note').value.trim();
      var n = notify(approve ? 'madeup_approved' : 'madeup_rejected', x); save(); render(); refreshNav();
      toast((approve ? 'Approved. ' + hrs(x.mh) + ' added.' : 'Rejected.') + (n ? ' ' + emp(x.emp).name + ' will get an email.' : ''));
    }, { danger: !approve, small: true });
}
function adjPending() { return adjAll().filter(function (x) { var q = reqById(x.req); return x.status === 'pending' && q && q.status === 'approved' && !q.del; }).sort(function (a, b) { return a.submitted < b.submitted ? -1 : 1; }); }
function adjSummary(x) {
  if (x.ch) { var w_ = x.was || {}; return 'Change to <b>' + chWhen(x.nw) + '</b><div class="sub">Now ' + (w_.start ? chWhen(w_) : '') + ' · ' + esc((pol(x.pol) || {}).name || '') + '</div>' + (x.nw.reason ? '<div class="sub">' + esc(x.nw.reason) + '</div>' : ''); }
  var r = entReq(x), p = pol(x.pol), rr = r ? fRange(r.start, r.end) : '';
  if (x.bk) return 'Back at <b>' + fT(x.time) + '</b> on ' + fShort(x.date) + (x.status === 'approved' ? ' · ' + hrs(x.retMh) + ' returned' : '') + '<div class="sub">' + esc(p ? p.name : '') + (rr ? ' · ' + rr : '') + '</div>';
  return '<b>' + hrs(x.mh) + '</b> ' + (x.status === 'pending' ? 'to make up ' : 'made up ') + fShort(x.date) + (x.from ? ', ' + fT(x.from) + ' to ' + fT(x.to) : '') + (x.what ? '<div class="sub">' + esc(x.what) + '</div>' : '') + '<div class="sub">' + esc(p ? p.name : '') + (rr ? ' · ' + rr : '') + '</div>';
}
function adjPendCard(x) {
  var p = pol(x.pol), r = entReq(x);
  return '<div class="pend-card"><div class="pend-main"><h3>' + whoHtml(emp(x.emp)) + ' <span class="badge">' + adjLabel(x) + '</span></h3><div>' + adjSummary(x) + '</div>' +
    '<div class="ann-meta">Submitted ' + fStamp(x.submitted) + (x.bk && r ? (function () { var c = backCalc(r, x.date, x.time); return c.ok ? ' · ' + hrs(c.ret) + ' of ' + esc(p.name) + ' come back' : ' · ' + esc(c.err); })() : '') + '</div></div>' +
    (canDecideComp(x) ? '<div class="e-btns"><button type="button" class="primary" data-adecide="approve" data-akind="' + adjKind(x) + '" data-id="' + x.id + '">Approve</button><button type="button" class="danger" data-adecide="reject" data-akind="' + adjKind(x) + '" data-id="' + x.id + '">Reject</button></div>' : '<div class="e-btns"><span class="sub">Another admin needs to approve your own entry.</span></div>') + '</div>';
}
function adjAllHtml() {
  var list = adjAll().sort(function (a, b) { return a.submitted < b.submitted ? 1 : -1; });
  var h = '<div class="card"><div class="card-head"><h2>Back, Made Up Time &amp; Changes</h2></div><p class="muted" style="margin:0 0 8px">“I’m back” ends an approved request early, and the unused hours return once approved. Made up time adds hours back to the same policy. A change to approved time off replaces the old times once approved; until then the old times stay. All need an admin’s approval.</p>' +
    '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Employee</th><th>Type</th><th>Details</th><th>Status</th><th>Decided</th><th></th></tr></thead><tbody>';
  list.forEach(function (x) {
    h += '<tr><td>' + whoHtml(emp(x.emp), 'who-sm') + '</td><td>' + adjLabel(x) + '</td><td>' + adjSummary(x) + '</td><td>' + statusBadge(x.status) + '</td><td class="sub">' + (x.status === 'pending' ? 'Submitted ' + fStamp(x.submitted) : (x.by ? esc(emp(x.by).name) + '<br>' : '') + (x.at ? fStamp(x.at) : '')) + (x.note ? '<div class="sub">Note: ' + esc(x.note) + '</div>' : '') + '</td><td class="acts">' +
      (x.status === 'pending' && canDecideComp(x) ? '<button type="button" class="ghost sm" data-adecide="approve" data-akind="' + adjKind(x) + '" data-id="' + x.id + '">Approve</button> <button type="button" class="ghost sm" data-adecide="reject" data-akind="' + adjKind(x) + '" data-id="' + x.id + '">Reject</button>' : '') + '</td></tr>';
  });
  if (!list.length) h += '<tr><td colspan="6" class="sub">Nothing yet.</td></tr>';
  return h + '</tbody></table></div></div>';
}
function backFieldRows(aud, x) {
  var f = emCfg().fields[aud], rows = [], p = pol(x.pol), q = entReq(x), c = q && x.status === 'pending' ? backCalc(q, x.date, x.time) : null;
  function add(k, label, v) { if (f.indexOf(k) >= 0 && v) rows.push([label, v]); }
  add('name', 'Who', emp(x.emp).name);
  if (p) rows.push(['Type', p.name]);
  if (q) rows.push(['Request', isoRange(q) + (q.mode === 'custom' ? ' · ' + tlabel(q) : '')]);
  rows.push(['Back at', fT(x.time) + ' on ' + x.date]);
  if (x.status === 'approved') rows.push(['Hours returned', hrs(x.retMh)]); else if (c && c.ok) rows.push(['Hours that would return', hrs(c.ret)]);
  add('status', 'Status', stText(x));
  add('approverName', 'Approver', x.status === 'pending' ? '' : (x.by ? emp(x.by).name : ''));
  add('approverNote', 'Approver note', x.note || '');
  if (p && x.status === 'approved' && hasBal(x.emp, p)) { var b = balance(x.emp, x.pol, x.date); add('balance', p.name + ' left', hrs(b.remaining)); }
  add('submitted', 'Submitted', ctStamp(x.submitted));
  return rows;
}
function muFieldRows(aud, x) {
  var f = emCfg().fields[aud], rows = [], p = pol(x.pol), q = entReq(x);
  function add(k, label, v) { if (f.indexOf(k) >= 0 && v) rows.push([label, v]); }
  add('name', 'Who', emp(x.emp).name);
  if (p) rows.push(['Type', p.name + ' (made up time)']);
  rows.push(['Day to make up', x.date]);
  if (x.from) rows.push(['Time', fT(x.from) + ' to ' + fT(x.to)]);
  rows.push(['Hours', hrs(x.mh)]);
  if (q) rows.push(['Request', isoRange(q)]);
  if (x.what) rows.push(['Note', x.what]);
  add('status', 'Status', stText(x));
  add('approverName', 'Approver', x.status === 'pending' ? '' : (x.by ? emp(x.by).name : ''));
  add('approverNote', 'Approver note', x.note || '');
  if (p && x.status === 'approved' && hasBal(x.emp, p)) { var b = balance(x.emp, x.pol, x.date); add('balance', p.name + ' left', hrs(b.remaining)); }
  add('submitted', 'Submitted', ctStamp(x.submitted));
  return rows;
}
function emFakeAdj(evt, status) {   // preview only, never saved
  var now = Date.now(), fr = emFakeRequest('approved', 0), p = pol(fr.pol);
  fr.start = addDays(todayStr(), 0); fr.end = addDays(todayStr(), 1);
  var base = { id: '__sample_' + evt, emp: SAMPLE_EMP, pol: fr.pol, req: fr.id, status: status, submitted: new Date(now - 7200000).toISOString(), by: status === 'pending' ? null : (st.me || ''), at: status === 'pending' ? null : new Date(now - 600000).toISOString(), note: '', sample: true, sampleReq: fr };
  if (/^change_/.test(evt)) { base.ch = 1; base.was = reqSnap(fr); base.nw = { start: addDays(todayStr(), 7), end: addDays(todayStr(), 8), mode: 'full', from: '', to: '', hrs: 0, reason: 'Moving my days (sample)' }; return base; }
  if (/^back_/.test(evt)) { base.bk = 1; base.date = todayStr(); base.time = '14:30'; base.retMh = 5500; return base; }
  base.mu = 1; base.mh = 2500; base.date = addDays(todayStr(), -1); base.what = 'Worked Saturday morning (sample)'; return base;
}
/* ---------- v34: staff change an approved request (needs approval again; the original stays in effect until then) ---------- */
function chOf(id) { return (st.reqChanges || []).filter(function (x) { return x && x.id === id; })[0] || null; }
function chEntries(rid, status) { return (st.reqChanges || []).filter(function (x) { return x && x.req === rid && (!status || x.status === status); }); }
function canChange(r) { return !!r && r.emp === st.me && r.status === 'approved' && !r.del && r.end >= todayStr() && !chEntries(r.id, 'pending').length; }
function chReqOf(r, nw) { var c = {}; Object.keys(r).forEach(function (k) { c[k] = r[k]; }); delete c.endT; c.start = nw.start; c.end = nw.end; c.mode = nw.mode; c.from = nw.from || ''; c.to = nw.to || ''; c.hrs = nw.hrs || 0; c.reason = nw.reason || ''; return c; }
function chMh(emId, o) { return mhOf({ emp: emId, start: o.start, end: o.end, mode: o.mode, from: o.from || '', to: o.to || '', hrs: o.hrs || 0 }); }
function chWhen(o) { return fRange(o.start, o.end) + (o.mode === 'custom' ? ' · ' + tlabel(o) : ''); }
/* soft errors (a balance or length limit) are shown to the approver but do not block an approval */
function chCheck(r, nw) {
  var p = pol(r.pol), e = emp(r.emp);
  if (!nw.start || !nw.end || nw.end < nw.start) return { err: 'The last day must be on or after the first day.' };
  if (nw.mode === 'custom' && !(p && p.custom) && r.mode !== 'custom') return { err: 'Custom hours aren’t available for this type of time off.' };
  if (!workdaysFor(r.emp, nw.start, nw.end).length) return { err: 'None of those days are on ' + e.name + '’s schedule (' + schedDaysLabel(r.emp) + ').' };
  if (nw.mode === 'custom') {
    if (!(nw.from && nw.to && tmin(nw.to) > tmin(nw.from))) return { err: 'The end time must be after the start time.' };
    if (nw.hrs > schedOf(r.emp).hours) return { err: 'A custom time can’t be longer than a full working day (' + num(schedOf(r.emp).hours) + ' hours).' };
    if (customOutsideSched(r.emp, nw.start, nw.from, nw.to)) return { err: 'Those hours are outside office hours that day (' + schedWinLabel(schedDayWin(r.emp, nw.start)) + ').' };
  }
  if (nw.start === r.start && nw.end === r.end && nw.mode === r.mode && (nw.mode !== 'custom' || (nw.from === r.from && nw.to === r.to)) && !r.endT && (nw.reason || '') === (r.reason || '')) return { err: 'Nothing is different from the approved request.' };
  var clash = st.requests.filter(function (q) { return q.id !== r.id && q.emp === r.emp && (q.status === 'approved' || q.status === 'pending') && !q.del && q.start <= nw.end && q.end >= nw.start && !(q.mode === 'custom' && nw.mode === 'custom' && !(tmin(nw.from) < tmin(q.to) && tmin(nw.to) > tmin(q.from))); })[0];
  if (clash) return { err: 'This overlaps ' + e.name + '’s ' + pol(clash.pol).name + ' (' + fRange(clash.start, clash.end) + ', ' + clash.status + ').' };
  var cur = mhOf(r), nmh = chMh(r.emp, nw);
  if (!(nmh > 0)) return { err: 'None of those days are on ' + e.name + '’s schedule.' };
  var out = { ok: true, before: cur, after: nmh, rem: null, soft: '' };
  if (p && hasBal(r.emp, p)) {
    var b = balance(r.emp, r.pol, nw.start), same = nw.start.slice(0, 4) === r.start.slice(0, 4), left = b.remaining + (same ? cur : 0) - nmh;
    out.rem = left; if (left < 0 && nmh > cur) out.soft = p.neg ? 'This would go over the balance by ' + hrs(-left) + '.' : 'Not enough ' + p.name + ' left for this change (short by ' + hrs(-left) + ').';
  }
  var mx = polMaxMh(p); if (mx && nmh > mx && nmh > cur) out.soft = (out.soft ? out.soft + ' ' : '') + p.name + ' is limited to ' + hrs(mx) + ' per request.';
  return out;
}
function chRead() {
  var mode = (document.querySelector('input[name=c-mode]:checked') || {}).value || 'full', a = $('c-start').value, from = $('c-from').value, to = $('c-to').value;
  return { start: a, end: mode === 'custom' ? a : $('c-end').value, mode: mode, from: mode === 'custom' ? from : '', to: mode === 'custom' ? to : '', hrs: mode === 'custom' ? durHrs(from, to) : 0, reason: $('c-reason').value.trim() };
}
function changeDialog(id) {
  var r = reqById(id); if (!r || !canChange(r)) return;
  var custom = r.mode === 'custom', p = pol(r.pol);
  modal('Change time off',
    '<p class="muted"><b>' + esc(p ? p.name : '') + '</b> · ' + chWhen(r) + ' · ' + durPlain(r) + '<br>Your approved time stays in effect until an admin approves the change.</p>' +
    '<div class="field"><label>Time</label><div class="seg"><label class="check"><input type="radio" name="c-mode" value="full"' + (custom ? '' : ' checked') + '> <span>Full days</span></label>' + (p && p.custom || custom ? '<label class="check"><input type="radio" name="c-mode" value="custom"' + (custom ? ' checked' : '') + '> <span>Custom hours</span></label>' : '') + '</div></div>' +
    '<div class="form-grid"><div class="field"><label for="c-start">First day</label><input type="date" id="c-start" value="' + r.start + '"></div><div class="field" id="c-end-wrap"><label for="c-end">Last day</label><input type="date" id="c-end" value="' + r.end + '"></div></div>' +
    '<div class="form-grid" id="c-times"' + (custom ? '' : ' hidden') + '><div class="field"><label for="c-from">Out from</label><input type="time" id="c-from" step="900" value="' + (r.from || '13:00') + '"></div><div class="field"><label for="c-to">Back at</label><input type="time" id="c-to" step="900" value="' + (r.to || '15:00') + '"></div></div>' +
    '<div class="field"><label for="c-reason">Reason / note <span class="opt">(optional)</span></label><textarea class="sm" id="c-reason" maxlength="1000">' + esc(r.reason || '') + '</textarea></div>' +
    '<div class="summary" id="c-sum"></div>' +
    '<p class="muted small-note">An admin has to approve the change. If it is not approved, your original time stays. To cancel the whole request, use Cancel.</p>',
    'Send change for approval', function () {
      var nw = chRead(), c = chCheck(r, nw); if (!c.ok) return c.err;
      var x = { id: uid(), ch: 1, req: r.id, emp: r.emp, pol: r.pol, was: reqSnap(r), nw: nw, status: 'pending', submitted: new Date().toISOString(), by: null, at: null, note: '' };
      st.reqChanges = st.reqChanges || []; st.reqChanges.push(x);
      var n = notify('change_submitted', x); save(); render(); refreshNav();
      toast('Change sent for approval. Your approved time stays until then.' + (n ? ' Email notification on its way.' : ''));
    }, { small: true, init: function () {
      var upd = function () {
        var nw = chRead(); $('c-end-wrap').hidden = nw.mode === 'custom'; $('c-times').hidden = nw.mode !== 'custom';
        var c = chCheck(r, nw), s = $('c-sum'); s.className = 'summary' + (c.ok && !c.soft ? '' : ' warn');
        s.textContent = c.ok ? 'Now ' + hrs(c.before) + ' · changed ' + hrs(c.after) + (c.rem != null ? ' · left after: ' + hrs(c.rem) : '') + (c.soft ? ' — ' + c.soft : '') : c.err;
      };
      ['c-start', 'c-end', 'c-from', 'c-to', 'c-reason'].forEach(function (i) { $(i).addEventListener('input', upd); $(i).addEventListener('change', upd); });
      Array.prototype.forEach.call(document.getElementsByName('c-mode'), function (x) { x.addEventListener('change', upd); }); upd();
    } });
}
function applyChange(r, x) {
  var nw = x.nw, before = reqSnap(r), evB = icsReqEvents(r), now = new Date().toISOString();
  r.start = nw.start; r.end = nw.end; r.mode = nw.mode; r.from = nw.mode === 'custom' ? nw.from : ''; r.to = nw.mode === 'custom' ? nw.to : ''; r.hrs = nw.mode === 'custom' ? nw.hrs : 0; r.reason = nw.reason || ''; delete r.endT;
  r.edits = (Array.isArray(r.edits) ? r.edits : []).concat([{ by: st.me, at: now, before: before, chg: x.id }]).slice(-20); r.edAt = now; r.edBy = st.me;   // the approved times before the change stay in the history
  var keep = icsReqEvents(r).map(function (e) { return e.uid; }); icsGoneAdd(evB.filter(function (e) { return keep.indexOf(e.uid) < 0; }));
}
function decideChange(id, kind) {
  var x = chOf(id); if (!x || x.status !== 'pending' || !canDecideComp(x)) return;
  var r = reqById(x.req), approve = kind === 'approve', p = pol(x.pol), c0 = r ? chCheck(r, x.nw) : { err: 'The request is gone.' };
  modal(approve ? 'Approve change' : 'Reject change',
    '<p class="muted"><b>' + esc(emp(x.emp).name) + '</b> · ' + esc(p ? p.name : '') + '<br>Approved now: ' + (r ? chWhen(r) + ' · ' + hrs(mhOf(r)) : '') + '<br>Change to: <b>' + chWhen(x.nw) + '</b>' + (c0.ok ? ' · ' + hrs(c0.after) : '') + '</p>' +
    (x.nw.reason ? '<p class="muted">Reason: ' + esc(x.nw.reason) + '</p>' : '') +
    (approve ? (c0.ok ? '<div class="summary' + (c0.soft ? ' warn' : '') + '">' + (c0.rem != null ? esc(p.name) + ' left after the change: ' + hrs(c0.rem) + '.' : 'The new times replace the old ones.') + (c0.soft ? ' ' + esc(c0.soft) : '') + '</div>' : '<div class="summary warn">' + esc(c0.err) + '</div>') : '<div class="summary">The original approved time stays.</div>') +
    '<div class="field"><label for="ch-note">Note to ' + esc(emp(x.emp).name) + ' <span class="opt">(optional)</span></label><textarea class="sm" id="ch-note" maxlength="1000"></textarea></div>',
    approve ? 'Approve change' : 'Reject change', function () {
      if (approve) {
        if (!r || r.status !== 'approved' || r.del) return 'The request is no longer approved.';
        var c = chCheck(r, x.nw); if (!c.ok) return c.err; applyChange(r, x);
      }
      x.status = approve ? 'approved' : 'rejected'; x.by = st.me; x.at = new Date().toISOString(); x.note = $('ch-note').value.trim();
      var n = notify(approve ? 'change_approved' : 'change_rejected', x); save(); render(); refreshNav();
      toast((approve ? 'Approved. The new times replace the old ones.' : 'Rejected. The original stays.') + (n ? ' ' + emp(x.emp).name + ' will get an email.' : ''));
    }, { danger: !approve, small: true });
}
function adjKind(x) { return x.bk ? 'bk' : x.ch ? 'ch' : 'mu'; }
function adjLabel(x) { return x.bk ? 'I’m back' : x.ch ? 'Change to approved time off' : 'Made up time'; }
function adjEntOf(k, id) { return k === 'bk' ? bkOf(id) : k === 'ch' ? chOf(id) : muOf(id); }
function adjAll() { return (st.earlyReturns || []).concat(st.madeUp || [], st.reqChanges || []).filter(Boolean); }
function cancelAdj(rid) { adjAll().forEach(function (x) { if (x.req === rid && x.status === 'pending') { x.status = 'cancelled'; x.at = new Date().toISOString(); } }); }   // a cancelled request takes its waiting entries with it
function chFieldRows(aud, x) {
  var f = emCfg().fields[aud], rows = [], p = pol(x.pol), q = entReq(x), was = x.was || (q ? reqSnap(q) : null), nw = x.nw || {};
  function add(k, label, v) { if (f.indexOf(k) >= 0 && v) rows.push([label, v]); }
  add('name', 'Who', emp(x.emp).name);
  if (p) rows.push(['Type', p.name + ' (change)']);
  if (was) rows.push(['Approved now', isoRange(was) + (was.mode === 'custom' ? ' · ' + tlabel(was) : '')]);
  rows.push(['Change to', isoRange(nw) + (nw.mode === 'custom' ? ' · ' + tlabel(nw) : '')]);
  if (was) rows.push(['Hours', hrs(chMh(x.emp, was)) + ' to ' + hrs(chMh(x.emp, nw))]);
  add('reason', 'Reason', nw.reason);
  add('status', 'Status', stText(x));
  add('approverName', 'Approver', x.status === 'pending' ? '' : (x.by ? emp(x.by).name : ''));
  add('approverNote', 'Approver note', x.note || '');
  if (p && x.status === 'approved' && hasBal(x.emp, p)) { var b = balance(x.emp, x.pol, nw.start); add('balance', p.name + ' left', hrs(b.remaining)); }
  add('submitted', 'Submitted', ctStamp(x.submitted));
  return rows;
}
function ysLabel() { return MON[(+st.settings.ysM || 1) - 1] + ' ' + (+st.settings.ysD || 1); }
function staffBalHtml() {
  var per = period(todayStr());
  var h = '<div class="card"><div class="card-head"><h2>Staff balances</h2><span class="badge">Admins only</span></div><p class="muted" style="margin:0 0 8px">Year ' + fShort(per.start) + ', ' + pd(per.start).getFullYear() + ' – ' + fShort(per.end) + ', ' + pd(per.end).getFullYear() + ' · as of ' + fLong(todayStr()) + ' · 1 day = ' + num(hpd()) + ' hours. Use Set hours to type the hours someone has now (from HR) and the hours added each ' + ysLabel() + '. Pending is shown but not taken off.</p>' +
    '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Employee</th>' + st.policies.map(function (p) { return '<th>' + esc(p.name) + '</th>'; }).join('') + '</tr></thead><tbody>';
  st.staff.forEach(function (e) {
    h += '<tr><td>' + whoHtml(e, 'who-sm') + '</td>';
    st.policies.forEach(function (p) {
      var setB = '<button type="button" class="text-act" data-hrbal="' + esc(e.id + '|' + p.id) + '">' + ICO_EDIT + '<span>Set hours</span></button>';
      if (!polFor(p, e.id)) { h += '<td class="sub">Not assigned</td>'; return; }
      if (!hasBal(e.id, p)) { h += '<td><div class="sub">No balance</div>' + setB + '</td>'; return; }
      var b = balance(e.id, p.id);
      h += '<td><div class="bal-cell' + (b.remaining < 0 ? ' neg' : '') + '"><b>' + hrs(b.remaining) + '</b> left</div><div class="sub">' +
        (b.mode === 'hr' ? 'HR ' + hrs(b.base) + ' on ' + fShort(b.asOf) + (b.accr === 'month' ? ' · +' + mhStr(b.monthly) + ' hr/mo' : ' · +' + hrs(b.yearly) + '/yr') : b.hasLimit ? 'of ' + hrs(b.allow + b.adj) : 'earned ' + hrs(b.earn)) +
        ' · used ' + hrs(b.used) + (b.pend ? ' · pending ' + hrs(b.pend) : '') + (b.epend ? ' · earned pending ' + hrs(b.epend) : '') + (b.mu ? ' · made up ' + hrs(b.mu) : '') + (b.mupend ? ' · made up pending ' + hrs(b.mupend) : '') + '</div>' + setB + '</td>';
    });
    h += '</tr>';
  });
  if (!st.staff.length) h += '<tr><td colspan="' + (st.policies.length + 1) + '" class="sub">No staff yet.</td></tr>';
  return h + '</tbody></table></div></div>';
}
function approvedFromMh(empId, polId, from, to) {   // approved time off from a date to the end of the year: already taken off the balance
  var s = 0; st.requests.forEach(function (r) { if (r.emp === empId && r.pol === polId && r.status === 'approved' && r.start >= from && r.start <= to) s += mhOf(r); }); return s;
}
function hrBalDialog(key) {
  if (!isAdmin()) return;
  var parts = String(key).split('|'), e = emp(parts[0]), p = pol(parts[1]); if (!p) return;
  var cur_ = hrEntry(e.id, p.id), T = todayStr(), per = period(T), has = hasBal(e.id, p), b = has ? balance(e.id, p.id) : null;
  var nowMh = b ? b.remaining + approvedFromMh(e.id, p.id, T, per.end) : null;   // what they have today, before approved time off that hasn't happened yet
  var yr = cur_ ? hrYearMh(p, cur_) : polLimitMh(p), mon = !!(cur_ && cur_.accr === 'month'), monv = cur_ && cur_.monthMh != null && cur_.monthMh !== '' && isFinite(+cur_.monthMh) ? Math.round(+cur_.monthMh) : null;
  modal('Set hours · ' + e.name + ' · ' + p.name,
    '<div class="field"><label for="hb-now">Hours they have now</label><input type="text" inputmode="decimal" id="hb-now" value="' + (nowMh != null ? hrsIn(nowMh) : '') + '" placeholder="e.g. 7.125" style="max-width:240px"></div>' +
    '<div class="field"><label>How hours are added</label><div class="radio-row"><label><input type="radio" name="hb-accr" value="year"' + (mon ? '' : ' checked') + '> All on ' + esc(ysLabel()) + '</label><label><input type="radio" name="hb-accr" value="month"' + (mon ? ' checked' : '') + '> Added each month</label></div></div>' +
    '<div class="field" id="hb-year-wrap"' + (mon ? ' hidden' : '') + ' style="max-width:240px"><label for="hb-year">Hours added each ' + esc(ysLabel()) + '</label><input type="text" inputmode="decimal" id="hb-year" value="' + (yr != null ? hrsIn(yr) : '') + '" placeholder="e.g. 80"></div>' +
    '<div class="field" id="hb-mon-wrap"' + (mon ? '' : ' hidden') + ' style="max-width:240px"><label for="hb-mon">Hours added each month</label><input type="text" inputmode="decimal" id="hb-mon" value="' + (monv != null ? hrsIn(monv) : '') + '" placeholder="e.g. 6.667"></div>' +
    '<p class="muted small-note">Type the hours exactly as HR has them (up to 3 decimals). They count from today, ' + fLong(T) + '. Approved time off from today on comes off automatically, so don’t subtract it. Pending requests are shown but not taken off; rejected or cancelled ones never count. <span id="hb-note-year"' + (mon ? ' hidden' : '') + '>The yearly hours are added on ' + esc(ysLabel()) + ' each year, after the policy’s carryover rule</span><span id="hb-note-mon"' + (mon ? '' : ' hidden') + '>The monthly hours are added on the 1st of each month, starting with the next 1st after today (a 1st that is today counts as already in the hours above). The policy’s carryover rule still applies at the year start</span> (' + esc(p.carry === 'all' ? 'all unused hours carry over' : polCarryMh(p) ? 'up to ' + hrs(polCarryMh(p)) + ' carries over' : 'unused hours expire') + '). You can change these any time.</p>' +
    (cur_ ? '<p class="muted small-note" style="margin-top:4px">Last set by ' + esc(emp(cur_.by).name) + ' on ' + fStamp(cur_.at) + ': ' + hrs(cur_.mh) + ' as of ' + fShort(cur_.asOf) + (cur_.accr === 'month' ? ', +' + mhStr(hrMonthMh(cur_)) + ' hr/mo' : '') + '.</p>' : ''),
    'Save hours', function () {
      var accr = (document.querySelector('input[name=hb-accr]:checked') || {}).value === 'month' ? 'month' : 'year';
      var mh = mhParse($('hb-now').value), yv = $('hb-year').value.trim(), ymh = yv === '' ? 0 : mhParse(yv), mv = $('hb-mon').value.trim(), mmh = mv === '' ? 0 : mhParse(mv);
      if (mh == null) return 'Enter the hours they have now, like 40 or 7.125 (up to 3 decimals).';
      if (accr === 'year' && (ymh == null || ymh < 0)) return 'Enter the hours added each year (0 or more, up to 3 decimals).';
      if (accr === 'month' && (mmh == null || mmh < 0)) return 'Enter the hours added each month, like 6.667 (0 or more, up to 3 decimals).';
      if (ymh == null || ymh < 0) ymh = 0;
      st.hrBalances = st.hrBalances || {};
      var k = hrKey(e.id, p.id), old = st.hrBalances[k], hist = old && Array.isArray(old.hist) ? old.hist.slice(-19) : [];
      if (old) hist.push({ mh: old.mh, asOf: old.asOf, yearMh: old.yearMh, accr: old.accr || 'year', monthMh: old.monthMh == null ? null : old.monthMh, by: old.by, at: old.at });
      st.hrBalances[k] = { mh: mh, asOf: T, yearMh: ymh, accr: accr, monthMh: mmh, by: st.me, at: new Date().toISOString(), hist: hist };
      save(); render(); toast(e.name + ' · ' + p.name + ': ' + hrs(mh) + ' now, ' + (accr === 'month' ? '+' + mhStr(mmh) + ' hr each month.' : '+' + hrs(ymh) + ' each ' + ysLabel() + '.'));
    }, { small: true, init: function () {
      var upd = function () { var m = (document.querySelector('input[name=hb-accr]:checked') || {}).value === 'month'; $('hb-year-wrap').hidden = m; $('hb-mon-wrap').hidden = !m; $('hb-note-year').hidden = m; $('hb-note-mon').hidden = !m; };
      Array.prototype.forEach.call(document.getElementsByName('hb-accr'), function (x) { x.addEventListener('change', upd); });
    } });
}
function reqSnap(r) { return { start: r.start, end: r.end, endT: r.endT || '', mode: r.mode, from: r.from || '', to: r.to || '', hrs: r.hrs || 0, reason: r.reason || '', status: r.status, at: r.at || null }; }
function editReqDialog(id) {
  var r = st.requests.filter(function (x) { return x.id === id; })[0]; if (!r || !isAdmin() || r.del) return;
  var custom = r.mode === 'custom', p = pol(r.pol);
  modal('Edit time off · ' + emp(r.emp).name,
    '<p class="ovr-flag"><span class="badge ovr">Admin edit</span> Changes apply right away and skip notice and limit checks. ' + esc(emp(r.emp).name) + ' gets an email and a phone notification.</p>' +
    '<div class="form-grid"><div class="field"><label>Staff member</label><input type="text" value="' + esc(emp(r.emp).name) + '" disabled></div><div class="field"><label for="e-pol">Policy</label><select id="e-pol">' + st.policies.filter(function (q) { return q.id === r.pol || polFor(q, r.emp); }).map(function (q) { return '<option value="' + esc(q.id) + '"' + (q.id === r.pol ? ' selected' : '') + '>' + esc(q.name) + '</option>'; }).join('') + '</select></div></div>' +
    '<div class="field"><label>Time</label><div class="seg"><label class="check"><input type="radio" name="e-mode" value="full"' + (custom ? '' : ' checked') + '> <span>Full days</span></label>' + (custom || st.policies.some(function (q) { return q.custom && (q.id === r.pol || polFor(q, r.emp)); }) ? '<label class="check"><input type="radio" name="e-mode" value="custom"' + (custom ? ' checked' : '') + '> <span>Custom hours (one day)</span></label>' : '') + '</div></div>' +
    '<div class="form-grid"><div class="field"><label for="e-start">First day</label><input type="date" id="e-start" value="' + r.start + '"></div><div class="field" id="e-end-wrap"><label for="e-end">Last day</label><input type="date" id="e-end" value="' + r.end + '"></div></div>' +
    '<div class="form-grid" id="e-times"' + (custom ? '' : ' hidden') + '><div class="field"><label for="e-from">Out from</label><input type="time" id="e-from" step="900" value="' + (r.from || '13:00') + '"></div><div class="field"><label for="e-to">Back at</label><input type="time" id="e-to" step="900" value="' + (r.to || '17:00') + '"></div></div>' +
    '<div class="field"><label for="e-reason">Reason / note <span class="opt">(optional)</span></label><textarea class="sm" id="e-reason" maxlength="1000">' + esc(r.reason || '') + '</textarea></div>' +
    '<div class="summary" id="e-sum"></div>',
    'Save changes', function () {
      var mode = (document.querySelector('input[name=e-mode]:checked') || {}).value || 'full', a = $('e-start').value, b = mode === 'custom' ? a : $('e-end').value, from = $('e-from').value, to = $('e-to').value, reason = $('e-reason').value.trim(), np = pol($('e-pol').value) || p;
      if (!a || !b || b < a) return 'The last day must be on or after the first day.';
      if (mode === 'custom' && !(np && np.custom) && !(np && p && np.id === p.id && r.mode === 'custom')) return np.name + ' doesn’t allow custom hours. Pick another policy, or turn on custom hours for it in the policy settings.';
      if (!workdaysFor(r.emp, a, b).length) return 'None of those days are on ' + emp(r.emp).name + '’s schedule (' + schedDaysLabel(r.emp) + ').';
      if (mode === 'custom' && !(tmin(to) > tmin(from))) return 'The end time must be after the start time.';
      if (mode === 'custom' && customOutsideSched(r.emp, a, from, to)) return 'Those hours are outside ' + emp(r.emp).name + '’s office hours that day (' + schedWinLabel(schedDayWin(r.emp, a)) + ').';
      var clash = st.requests.filter(function (q) { return q.id !== r.id && q.emp === r.emp && (q.status === 'approved' || q.status === 'pending') && q.start <= b && q.end >= a && !(q.mode === 'custom' && mode === 'custom' && !(tmin(from) < tmin(q.to) && tmin(to) > tmin(q.from))); })[0];
      if (clash) return 'This overlaps ' + emp(r.emp).name + '’s ' + pol(clash.pol).name + ' (' + fRange(clash.start, clash.end) + ', ' + clash.status + ').';
      var nf = mode === 'custom' ? from : '', nt = mode === 'custom' ? to : '';
      if (np.id === r.pol && a === r.start && b === r.end && mode === r.mode && nf === (r.from || '') && nt === (r.to || '') && reason === (r.reason || '')) return 'Nothing changed.';
      var before = reqSnap(r), evB = r.status === 'approved' ? icsReqEvents(r) : [], now = new Date().toISOString();
      if (b !== r.end || mode !== r.mode) delete r.endT;   // v34: an early return time belongs to the old last day
      var polWas = r.pol; r.pol = np.id;   // an admin can move an approved request to another policy; hours move with it
      r.start = a; r.end = b; r.mode = mode; r.from = nf; r.to = nt; r.hrs = mode === 'custom' ? (tmin(to) - tmin(from)) / 60 : 0; r.reason = reason;
      r.edits = (Array.isArray(r.edits) ? r.edits : []).concat([polWas !== np.id ? { by: st.me, at: now, before: before, polWas: polWas } : { by: st.me, at: now, before: before }]).slice(-20); r.edAt = now; r.edBy = st.me;
      if (evB.length) { var keep = icsReqEvents(r).map(function (x) { return x.uid; }); icsGoneAdd(evB.filter(function (x) { return keep.indexOf(x.uid) < 0; })); }   // calendars drop days that were removed
      var n = notify('edited', r); save(); render(); refreshNav();
      toast('Saved: ' + fRange(r.start, r.end) + ' · ' + hrs(mhOf(r)) + '.' + (n ? ' ' + emp(r.emp).name + ' will be notified.' : ''));
    }, { init: function () {
      var upd = function () {
        var mode = (document.querySelector('input[name=e-mode]:checked') || {}).value || 'full';
        $('e-times').hidden = mode !== 'custom'; $('e-end-wrap').hidden = mode === 'custom';
        var a = $('e-start').value, b = mode === 'custom' ? a : $('e-end').value, sum = $('e-sum');
        if (!a || !b || b < a) { sum.textContent = 'Pick a first and last day.'; return; }
        var n = workdaysFor(r.emp, a, b).length, mh = Math.round(reqHoursSum(r.emp, a, b, mode === 'custom', $('e-from').value, $('e-to').value) * 1000), line = n + ' scheduled day' + (n === 1 ? '' : 's') + ' · ' + hrs(mh) + ' (was ' + hrs(mhOf(r)) + ')';
        var sp = pol($('e-pol').value) || p;
        if (sp && hasBal(r.emp, sp) && r.status === 'approved') { var bl = balance(r.emp, sp.id, a), back = sp.id === r.pol ? mhOf(r) : 0; line += ' · ' + sp.name + ' left after: ' + hrs(bl.remaining + back - mh); }
        sum.textContent = line;
      };
      ['e-pol', 'e-start', 'e-end', 'e-from', 'e-to'].forEach(function (i) { $(i).addEventListener('input', upd); $(i).addEventListener('change', upd); });
      Array.prototype.forEach.call(document.getElementsByName('e-mode'), function (x) { x.addEventListener('change', upd); });
      upd();
    } });
}
function deleteReqDialog(id) {
  var r = st.requests.filter(function (x) { return x.id === id; })[0]; if (!r || !isAdmin() || r.del) return;
  var p = pol(r.pol), back = r.status === 'approved' && p && hasBal(r.emp, p) ? balance(r.emp, p.id, r.start) : null;
  modal('Delete this time off?',
    '<p class="muted"><b>' + esc(emp(r.emp).name) + '</b> · ' + esc(p ? p.name : '') + ' · ' + fRange(r.start, r.end) + (r.mode === 'custom' ? ' · ' + tlabel(r) : '') + ' · ' + durPlain(r) + '</p>' +
    (back ? '<div class="summary">' + esc(emp(r.emp).name) + ' gets ' + hrs(mhOf(r)) + ' of ' + esc(p.name) + ' back: ' + hrs(back.remaining + mhOf(r)) + ' left (now ' + hrs(back.remaining) + ').</div>' : '') +
    '<p class="muted small-note">It comes off the calendar and the calendar feed. A record stays in History marked “Deleted”, so nothing is lost. ' + esc(emp(r.emp).name) + ' gets an email and a phone notification.</p>',
    'Delete request', function () {
      var now = new Date().toISOString();
      r.edits = (Array.isArray(r.edits) ? r.edits : []).concat([{ by: st.me, at: now, del: 1, before: reqSnap(r) }]).slice(-20);
      r.del = { by: st.me, at: now, was: r.status }; r.status = 'cancelled'; r.at = now;   // soft delete: kept on file; older readers see it as cancelled
      var n = notify('deleted', r); save(); render(); refreshNav();
      toast('Deleted.' + (back ? ' ' + hrs(mhOf(r)) + ' back to ' + emp(r.emp).name + '.' : '') + (n ? ' ' + emp(r.emp).name + ' will be notified.' : ''));
    }, { danger: true, small: true });
}

/* ---------- Settings ---------- */
function rTOSettings() { rTOSettingsBody(); if (setTab === 'notif') loadEmailLog(false); }
function rTOSettingsBody() {
  var h = '<div class="page-head"><div><h1>Time Off Settings</h1><p class="page-sub">Administrator only.</p></div></div><div class="tabs">' +
    [['general', 'Team'], ['timeoff', 'Time Off']].map(function (t) { return '<button type="button" class="chip' + (setTab === t[0] ? ' is-active' : '') + '" data-settab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
  if (setTab === 'feed') setTab = 'timeoff';
  if (setTab === 'notif') setTab = 'general';
  if (setTab === 'general') h += setGeneral(); else if (setTab === 'timeoff') h += setTimeOff(); else h += setNotif();
  h += '<p class="muted small-note" style="margin:14px 0 0">Email and phone notification settings are now managed in the Callahan Office Administrator.</p>';
  h += '<p class="muted small-note" style="margin:14px 0 0">“Subscribe in Outlook (.ics)” is on the <button type="button" class="text-act" data-go="settings">Settings</button> page, where everyone on the staff can copy the calendar link.</p>';
  $('sec-to-settings').innerHTML = h;
  if (setTab === 'notif') renderEmailPreview();
  if (setTab === 'timeoff') hcPreview();
}
function setGeneral() {
  var h = '<div class="card"><div class="card-head"><h2>Team</h2><span class="badge">From the Trello board</span></div><p class="muted" style="margin:0 0 6px">Everyone on the board can request time off. New board members show up here on their own, and people who leave the board drop off. Administrators approve requests, change these settings, post announcements, and manage documents. Set a work schedule for anyone who does not work Monday – Friday.</p>';
  st.staff.forEach(function (e) {
    var adm = isAdminMember(e), own = isOwner(e), sc = schedOf(e.id);
    h += '<div class="set-row team-row"><div class="team-who">' + whoHtml(e) + '<p>' + esc(e.title || 'Staff') + (own ? ' · office owner, always an administrator' : '') + '</p></div>' +
      '<div class="team-sched"><span class="team-k">Schedule</span><span class="team-v">' + esc(schedLabel(e.id)) + (((st.schedules || {})[e.id] || {}).start > todayStr() ? ' · starts ' + esc(fShort(st.schedules[e.id].start)) : '') + (sc.custom ? ' <span class="badge">Custom</span>' : '') + (sc.always ? ' <span class="badge">Always available</span>' : '') + '</span><button type="button" class="text-act" data-sched="' + e.id + '">' + ICO_EDIT + '<span>Edit schedule</span></button></div>' +
      '<div class="team-role"><span class="team-k">' + (adm ? 'Administrator' : 'Employee') + '</span><input type="checkbox" class="switch" data-admin="' + e.id + '"' + (adm ? ' checked' : '') + (own ? ' disabled' : '') + ' aria-label="Administrator: ' + esc(e.name) + '"></div></div>';
  });
  h += '</div>';
  return h;
}
function schedGridHtml(pfx, plan) {
  return '<div class="sc-grid">' + [1, 2, 3, 4, 5, 6, 0].map(function (d) {
    var on = plan.days.indexOf(d) >= 0, w = plan.times[String(d)], mode = !on ? 'off' : (w ? 'hours' : 'full');
    return '<div class="sc-grow"><span class="sc-gday">' + WD[d] + '</span>' +
      '<select class="sc-mode" data-scm="' + pfx + '" data-d="' + d + '" aria-label="' + WD[d] + '"><option value="off"' + (mode === 'off' ? ' selected' : '') + '>Off</option><option value="full"' + (mode === 'full' ? ' selected' : '') + '>Full day</option><option value="hours"' + (mode === 'hours' ? ' selected' : '') + '>Hours</option></select>' +
      '<span class="sc-gtimes"' + (mode === 'hours' ? '' : ' hidden') + '><input type="time" step="900" data-scf="' + pfx + '" data-d="' + d + '" value="' + (w ? w.from : '08:00') + '" aria-label="' + WD[d] + ' from"> <span class="muted">–</span> <input type="time" step="900" data-sct="' + pfx + '" data-d="' + d + '" value="' + (w ? w.to : '12:00') + '" aria-label="' + WD[d] + ' to"></span></div>';
  }).join('') + '</div>';
}
function schedGridRead(dlg, pfx) {
  var days = [], times = {};
  [].slice.call(dlg.querySelectorAll('[data-scm="' + pfx + '"]')).forEach(function (sel) {
    var d = +sel.getAttribute('data-d'), m = sel.value;
    if (m === 'off') return;
    days.push(d);
    if (m === 'hours') {
      var f = (dlg.querySelector('[data-scf="' + pfx + '"][data-d="' + d + '"]') || {}).value || '', t = (dlg.querySelector('[data-sct="' + pfx + '"][data-d="' + d + '"]') || {}).value || '';
      times[String(d)] = { from: f.slice(0, 5), to: t.slice(0, 5) };
    }
  });
  return { days: days.sort(function (a, b) { return a - b; }), times: times };
}
function schedGridCheck(g) {
  if (!g.days.length) return 'Pick at least one work day.';
  for (var k in g.times) {
    var w = g.times[k];
    if (!/^\d\d:\d\d$/.test(w.from) || !/^\d\d:\d\d$/.test(w.to)) return 'Enter a start and end time for ' + WD[+k] + '.';
    if (tmin(w.to) <= tmin(w.from)) return 'On ' + WD[+k] + ', the end time must be after the start time.';
  }
  return '';
}
function schedDialog(id) {
  var e = emp(id), raw = schedRaw(id);
  var base = schedPlanNorm(raw);
  var nx = raw.next && typeof raw.next === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(raw.next.from || '') ? raw.next : null;
  var nxPlan = nx ? schedPlanNorm(nx) : base;
  modal('Work schedule · ' + e.name,
    '<label class="check"><input type="checkbox" id="sc-always"' + (raw.always === true ? ' checked' : '') + '> <span>No set schedule (always available)</span></label>' +
    '<p class="muted small-note" style="margin:-4px 0 10px">' + esc(e.name) + ' is available every day, any hour, unless they add time off such as Not Available. Never shown as off on weekends or outside office hours.</p>' +
    '<div id="sc-rest"' + (raw.always === true ? ' hidden' : '') + '>' +
    '<p class="muted">Pick the days ' + esc(e.name) + ' normally works. For each day choose Off, Full day, or Hours if ' + esc(e.name) + ' is in this office only part of the day. Days off are shaded on the calendar, are skipped when counting time off, and show as “Not scheduled” in availability.</p>' +
    '<div class="field"><label>Work days</label>' + schedGridHtml('cur', base) + '</div>' +
    '<div class="field"><label for="sc-hrs">Hours per day <span class="opt">(optional — blank uses the office default of ' + num(H()) + ')</span></label><input type="number" id="sc-hrs" min="1" max="24" step="0.5" value="' + (+raw.hours > 0 ? raw.hours : '') + '" placeholder="' + num(H()) + '"></div>' +
    '<div class="field"><label for="sc-start">First day <span class="opt">(optional — for new staff; they count toward office coverage from this day)</span></label><input type="date" id="sc-start" value="' + esc(raw.start || '') + '"></div>' +
    '<div class="sc-next"><label class="check"><input type="checkbox" id="sc-next-on"' + (nx ? ' checked' : '') + '> <span>Add a schedule change starting on a date</span></label>' +
    '<div id="sc-next-box"' + (nx ? '' : ' hidden') + '><div class="field" style="max-width:240px"><label for="sc-next-from">Schedule starting</label><input type="date" id="sc-next-from" value="' + esc(nx ? nx.from : '') + '"></div>' +
    '<p class="muted small-note" style="margin:0 0 6px">The schedule above stays until this date. From this date, this schedule is used.</p>' + schedGridHtml('nxt', nxPlan) +
    (nx ? '<label class="check" style="margin-top:8px"><input type="checkbox" id="sc-next-del"> <span>Remove this schedule change</span></label>' : '') + '</div></div>' +
    '<button type="button" class="text-act" id="sc-default">Reset to Monday – Friday, office hours</button></div>',
    'Save schedule', function (dlg) {
      if ($('sc-always') && $('sc-always').checked) {   // v33: keep everything else as it was, add always: true
        st.schedules = st.schedules || {}; var ao = {}; Object.keys(raw).forEach(function (k) { ao[k] = raw[k]; }); ao.always = true; st.schedules[id] = ao;
        save(); render(); toast('Saved: ' + e.name + ' has no set schedule (always available).'); return;
      }
      var g = schedGridRead(dlg, 'cur'), bad = schedGridCheck(g); if (bad) return bad;
      var hv = $('sc-hrs').value.trim(), hrsV = hv === '' ? null : parseFloat(hv);
      if (hrsV != null && (isNaN(hrsV) || hrsV <= 0 || hrsV > 24)) return 'Enter hours between 1 and 24, or leave it blank.';
      var nextOn = $('sc-next-on') && $('sc-next-on').checked && !($('sc-next-del') && $('sc-next-del').checked);
      var nextFrom = nextOn ? (($('sc-next-from') && $('sc-next-from').value) || '') : '';
      var ng = null;
      if (nextOn) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(nextFrom)) return 'Pick the date the schedule change starts.';
        ng = schedGridRead(dlg, 'nxt'); bad = schedGridCheck(ng); if (bad) return 'Schedule change: ' + bad.charAt(0).toLowerCase() + bad.slice(1);
      }
      st.schedules = st.schedules || {};
      var first = ($('sc-start') && $('sc-start').value) || '';   // v26
      var hasT = Object.keys(g.times).length > 0;
      if (g.days.join(',') === '1,2,3,4,5' && hrsV == null && !first && !hasT && !nextOn && !raw.always) { delete st.schedules[id]; }
      else {
        var o = { days: g.days, hours: hrsV };
        if (first) o.start = first;
        if (hasT) o.times = g.times;
        if (nextOn) { o.next = { from: nextFrom, days: ng.days, hours: hrsV, times: ng.times }; }
        st.schedules[id] = o;
      }
      save(); render(); toast('Schedule saved for ' + e.name + '.');
    }, { init: function (dlg) {
      function syncTimes() {
        dlg.querySelectorAll('[data-scm]').forEach(function (sel) {
          var box = sel.parentNode.querySelector('.sc-gtimes'); if (box) box.hidden = sel.value !== 'hours';
        });
      }
      dlg.querySelectorAll('[data-scm]').forEach(function (sel) { sel.addEventListener('change', syncTimes); });
      $('sc-next-on').addEventListener('change', function () { $('sc-next-box').hidden = !this.checked; });
      $('sc-always').addEventListener('change', function () { $('sc-rest').hidden = this.checked; });
      $('sc-default').addEventListener('click', function () {
        dlg.querySelectorAll('[data-scm="cur"]').forEach(function (sel) { var d = +sel.getAttribute('data-d'); sel.value = d >= 1 && d <= 5 ? 'full' : 'off'; });
        $('sc-hrs').value = ''; syncTimes();
      });
    } });
}
function setTimeOff() {
  var s = st.settings;
  var h = '<div class="card"><h2>Year and hours</h2><div class="form-grid"><div class="field"><label for="t-ysm">Year starts</label><div style="display:flex;gap:8px"><select id="t-ysm">' + MON.map(function (m, i) { return '<option value="' + (i + 1) + '"' + (s.ysM === i + 1 ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select><select id="t-ysd" style="max-width:90px">' + Array.apply(null, Array(28)).map(function (_, i) { return '<option' + (s.ysD === i + 1 ? ' selected' : '') + '>' + (i + 1) + '</option>'; }).join('') + '</select></div></div>' +
    '<div class="field"><label for="t-hrs">Working hours per day</label><input type="number" id="t-hrs" min="1" max="24" step="0.5" value="' + s.hours + '"></div></div><p class="muted small-note">Time off is counted in hours, exactly as entered (up to 3 decimals). Amounts saved earlier in days are shown in hours using the working hours per day (1 day = ' + num(hpd()) + ' hours). Yearly limits reset on the year start date (unused hours carry over only if the policy allows it). A full day counts that day’s scheduled hours; custom hours count only that window.</p></div>';
  h += '<div class="card"><h2>Approval flow</h2><p class="muted" style="margin:0 0 8px">Requests on a policy that needs approval go to every admin (set admins on the Team tab). Any one admin can approve or reject. The requester is emailed the decision.</p>' +
    '<label class="check"><input type="checkbox" id="t-self"' + (s.selfApprove !== false ? ' checked' : '') + '> <span>Admins can approve their own requests</span></label>' +
    '<p class="muted small-note">Turn this off once there is more than one admin, so another admin approves an admin’s time off. When you are the only admin, your own requests stay approvable by you.</p>' +
    '<div class="field" style="max-width:240px;margin-top:12px"><label for="t-minstaff">Minimum staff in office</label><input type="number" id="t-minstaff" min="1" max="20" step="1" value="' + covMinOf(s.minStaff) + '"></div>' +
    '<div class="field" style="margin-top:12px"><label>Office hours <span class="opt">(optional — used to show which hours are not covered when only partial-hours staff are in)</span></label><div style="display:flex;gap:8px;align-items:center;max-width:300px"><input type="time" id="t-offrom" step="900" value="' + esc(officeWinOf(s) ? officeWinOf(s).from : '') + '" aria-label="Office opens"> <span class="muted">–</span> <input type="time" id="t-ofto" step="900" value="' + esc(officeWinOf(s) ? officeWinOf(s).to : '') + '" aria-label="Office closes"></div></div>' +
    '<p class="muted small-note">Approvals warn when approving would leave fewer staff than this in the office on a workday. You can still approve. Office closed days and PTOA don’t need coverage. Vacation, sick, comp time and work from home count as out; custom hours show as partial coverage. New staff count from the First day on their schedule.</p></div>';
  h += '<div class="card"><div class="card-head"><h2>Policies</h2><button type="button" class="primary" id="pol-add">+ Add policy</button></div><p class="muted" style="margin:0 0 8px">A yearly limit is optional. Policies without one are request and approve only, with no balance. Choose who gets each policy; a person only sees and requests the policies they get.</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Policy</th><th>Yearly limit</th><th>Who gets it</th><th>Approval</th><th>Custom hours</th><th>Rules</th><th></th></tr></thead><tbody>';
  st.policies.forEach(function (p) {
    h += '<tr><td><span class="pol-swatch ' + polKey(p) + '"></span><b>' + esc(p.name) + '</b>' + (p.adminOnly ? ' <span class="badge off">Admins only</span>' : '') + '</td><td>' + (hasLimit(p) ? hrs(polLimitMh(p)) : 'None') + '</td><td class="sub wrap">' + (Array.isArray(p.assignees) ? (p.assignees.length ? p.assignees.map(function (x) { return esc(emp(x).name); }).join(', ') : 'No one') : 'Everyone') + '</td><td>' + (p.approvals ? 'Required' : 'Not required') + '</td><td>' + (p.custom ? 'Yes' : 'No') + '</td><td class="sub wrap">' + esc(polRuleText(p)) + '</td><td class="acts">' + iconBtn('pol-edit', p.id, 'Edit policy', ICO_EDIT) + iconBtn('pol-del', p.id, 'Delete policy', ICO_DEL, true) + '</td></tr>';
  });
  h += '</tbody></table></div></div>';
  if (holYear == null) {
    var nextH = st.holidays.filter(function (x) { return holEnd(x) >= todayStr(); }).sort(function (a, b) { return holStart(a) < holStart(b) ? -1 : 1; })[0];
    holYear = nextH ? pd(holStart(nextH)).getFullYear() : new Date().getFullYear();
    if (holYear < new Date().getFullYear()) holYear = new Date().getFullYear();
  }
  var years = {};
  st.holidays.forEach(function (x) {
    var y0 = pd(holStart(x)).getFullYear(), y1 = pd(holEnd(x)).getFullYear();
    for (var y = y0; y <= y1; y++) years[y] = true;
  });
  var WY = winYears(), ylist = [WY.prev, WY.cur, WY.next];
  if (holYear < WY.prev || holYear > WY.next) holYear = WY.cur;
  var shownH = st.holidays.filter(function (x) { return pd(holStart(x)).getFullYear() <= +holYear && pd(holEnd(x)).getFullYear() >= +holYear; }).sort(function (a, b) { return holStart(a) < holStart(b) ? -1 : 1; });
  h += '<div class="card"><div class="card-head"><h2>Holidays</h2><button type="button" class="primary" id="hol-add">+ Add holiday</button></div><p class="muted" style="margin:0 0 8px">A holiday can be one day or a range (start date plus an optional end date). Turn off “Office closed (day off)” for a holiday the office still works, like Martin Luther King Jr. Day. Those days stay on the calendar as workdays and are counted if someone requests time off. If the office is closed and you will still approve pay for a full 8-hour day, turn on PTOA. Office closed and PTOA apply to every day in the range. Staff should reflect a full 8-hour day on their time card.</p>' +
    '<div class="field" style="max-width:160px;margin-bottom:10px"><label for="hol-year">Year</label><select id="hol-year">' + ylist.map(function (y) { return '<option' + (y === +holYear ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select></div>' +
    '<p class="muted small-note" style="margin:-4px 0 8px">Showing ' + (+holYear) + '. Each year has its own copy of a holiday; when you edit one, you can apply its type to every year.</p>' +
    '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Holiday</th><th>Date</th><th>Office closed</th><th></th></tr></thead><tbody>';
  shownH.forEach(function (x) {
    h += '<tr><td><b>' + esc(x.name) + '</b>' + holTag(x) + '</td><td>' + holDateLabel(x) + '</td><td>' + holBadge(x) + '</td><td class="acts">' + iconBtn('hol-edit', x.id, 'Edit holiday', ICO_EDIT) + iconBtn('hol-del', x.id, 'Delete holiday', ICO_DEL, true) + '</td></tr>';
  });
  if (!shownH.length) h += '<tr><td colspan="4" class="sub">No holidays in this year.</td></tr>';
  h += '</tbody></table></div></div>';
  h += ddCardHtml();   // v20
  if (st.adjustments.length) {
    h += '<div class="card"><div class="card-head"><h2>Earlier balance adjustments</h2></div><p class="muted" style="margin:0 0 8px">These older adjustments still count toward balances. To set the hours someone has now, use Approvals › Staff balances › Set hours. You can delete an adjustment here.</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Employee</th><th>Policy</th><th class="num">Hours</th><th>Note</th><th>Date</th><th></th></tr></thead><tbody>';
    st.adjustments.forEach(function (a) {
      var am = adjMh(a);
      h += '<tr><td><b>' + esc(emp(a.emp).name) + '</b></td><td>' + esc(pol(a.pol) ? pol(a.pol).name : '—') + '</td><td class="num"' + (am < 0 ? ' style="color:var(--red);font-weight:600"' : '') + '>' + (am > 0 ? '+' : '') + mhStr(am) + '</td><td>' + esc(a.note || '—') + '</td><td class="sub">' + fShort(a.date) + '</td><td class="acts">' + iconBtn('adj-del', a.id, 'Delete adjustment', ICO_DEL, true) + '</td></tr>';
    });
    h += '</tbody></table></div></div>';
  }
  h += hcCard();
  return h;
}
var emAud = 'req', emEvt = 'submitted';
function setNotif() {
  var c = emCfg();
  var h = '<div class="card"><h2>Email</h2><p class="muted" style="margin:0 0 6px">Turn each email on or off and choose who gets it. Staff only ever get email about their own requests and decisions, never about another person’s.</p>';
  h += '<div class="tbl-wrap"><table class="tbl em-events"><thead><tr><th>Email</th><th>On</th><th>To the requester</th><th>To approvers</th></tr></thead><tbody>';
  EM_EVENTS.forEach(function (x) {
    var ev = c.events[x[0]];
    var sub = { reminder: '<div class="sub em-when">Requests pending for <input type="number" id="em-remind-days" min="0" max="30" value="' + (+st.settings.remindAfter || 0) + '"> days or more, once a day.</div>',
      upcoming: '<div class="sub em-when">Sent <input type="number" id="em-upcoming-days" min="0" max="30" value="' + (+st.settings.upcomingDays || 0) + '"> day(s) before approved time off starts.</div>',
      digest: '<div class="sub em-when">Sent every <select id="em-digest-day">' + WD.map(function (w, i) { return '<option value="' + i + '"' + (+st.settings.digestDay === i ? ' selected' : '') + '>' + w + '</option>'; }).join('') + '</select> morning.</div>' }[x[0]] || '';
    h += '<tr><td><b>' + x[1] + '</b>' + sub + '</td>' +
      '<td><input type="checkbox" class="switch" data-em-on="' + x[0] + '"' + (ev.on ? ' checked' : '') + ' aria-label="' + x[1] + ' on"></td>' +
      '<td>' + (x[0] === 'reminder' || x[0] === 'digest' ? '<span class="sub">Approvers only</span>' : '<label class="check em-check"><input type="checkbox" data-em-to="' + x[0] + ':req"' + (ev.req ? ' checked' : '') + '> <span>Staff format</span></label>') + '</td>' +
      '<td><label class="check em-check"><input type="checkbox" data-em-to="' + x[0] + ':app"' + (ev.app ? ' checked' : '') + '> <span>Approver format</span></label></td></tr>';
  });
  h += '</tbody></table></div><div class="row-actions" style="margin-top:10px"><button type="button" class="ghost" id="em-run-now">Send today’s scheduled emails now</button><span class="sub">Reminder, upcoming and weekly emails go out automatically each morning (about 7 AM CT) when turned on.</span></div></div>';
  // format editor
  var ev = c.events[emEvt], noReq = (emEvt === 'reminder' || emEvt === 'digest') && emAud === 'req';
  h += '<div class="card"><div class="card-head"><h2>Email format</h2></div>' +
    '<div class="tabs em-tabs"><span class="em-tabs-label">Format for</span>' + [['req', 'Staff (requester)'], ['app', 'Approvers (admins)']].map(function (a) { return '<button type="button" class="chip' + (emAud === a[0] ? ' is-active' : '') + '" data-em-aud="' + a[0] + '">' + a[1] + '</button>'; }).join('') + '</div>' +
    '<p class="muted small-note" style="margin:8px 0 12px">' + (emAud === 'req' ? 'One format for every staff member. It is used only for the person’s own request.' : 'Used for everyone who approves time off.') + '</p>' +
    '<div class="em-grid"><div class="em-edit">' +
    '<div class="field"><label for="em-evt">Email</label><select id="em-evt">' + EM_EVENTS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === emEvt ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
    (noReq ? '<p class="muted">This email goes to approvers only. Switch to “Approvers (admins)” to edit it.</p>' :
    '<div class="field"><label for="em-subj">Subject</label><input type="text" id="em-subj" maxlength="140" value="' + esc(ev.subj[emAud]) + '"></div>' +
    '<div class="field"><label for="em-intro">Opening line</label><textarea class="sm" id="em-intro" maxlength="400">' + esc(ev.intro[emAud]) + '</textarea></div>' +
    '<p class="muted small-note em-ph">Placeholders: <code>{name}</code> <code>{first}</code> <code>{type}</code> <code>{dates}</code> <code>{status}</code> <code>{approver}</code> <code>{approvers}</code> <code>{office}</code>' + (emEvt === 'reminder' || emEvt === 'digest' ? ' <code>{count}</code>' : '') + '</p>' +
    '<button type="button" class="text-act" id="em-reset">Reset this email’s wording</button>') +
    '<div class="field em-fields-pick"><label>Information included in ' + (emAud === 'req' ? 'staff' : 'approver') + ' emails</label><div class="em-checks">' + EM_FIELDS.map(function (f) {
      return '<label class="check"><input type="checkbox" data-em-field="' + f[0] + '"' + (c.fields[emAud].indexOf(f[0]) >= 0 ? ' checked' : '') + '> <span>' + f[1] + '</span></label>';
    }).join('') + '</div><p class="muted small-note">Blank items are left out (for example, no approver note on an approval without one).</p></div>' +
    '</div><div class="em-preview-wrap"><div class="em-preview-label">Live preview</div><div id="em-preview"></div></div></div></div>';
  // recent emails (from the Apps Script's send log)
  h += '<div class="card"><div class="card-head"><h2>Recent emails</h2><button type="button" class="ghost sm" id="em-log-refresh">Refresh</button></div><p class="muted" style="margin:0 0 6px">The last emails Office Hub sent for Time Off, newest first. Each person only gets their own.</p><div id="em-log-box"><p class="muted small-note">Loading…</p></div>';
  return h + '</div>';
}
var emLog = { at: 0, res: null };
function paintEmailLog(res) {
  var box = $('em-log-box'); if (!box) return;
  if (!res || !res.ok) { box.innerHTML = '<p class="muted small-note">Couldn’t load the email log' + (res && res.code ? ' (' + esc(res.code) + ')' : '') + '. Try again in a minute.</p>'; return; }
  var L = res.log || [];
  if (!L.length) { box.innerHTML = '<p class="muted small-note">No Time Off emails yet.</p>'; return; }
  box.innerHTML = L.map(function (l) {
    var lab = (EM_EVENTS.filter(function (x) { return x[0] === l.kind; })[0] || [0, l.kind])[1];
    return '<div class="log-item"><span>' + esc(ctStamp(l.at)) + ' · ' + esc(lab) + ' · ' + (l.aud === 'req' ? 'Staff format' : 'Approver format') + '</span><br><b>' + esc(l.subject) + '</b><br><span class="sub">To: ' + esc(l.to) + (l.ok === false ? ' · not sent: ' + esc(l.err || 'error') : '') + '</span></div>';
  }).join('');
}
function loadEmailLog(force) {
  if (!$('em-log-box')) return;
  if (!force && emLog.res && Date.now() - emLog.at < 15000) return paintEmailLog(emLog.res);
  timeoffPost('timeofflog', {}).then(function (res) { emLog = { at: Date.now(), res: res }; paintEmailLog(res); });
}
/* Preview only: a made-up request used when no real request fits the event (e.g. a new install with no
   time off yet). Built fresh for every preview and never added to st, never saved, never emailed. */
function emFakeRequest(status, n) {
  n = n || 0;
  var vac = st.policies.filter(function (p) { return polKey(p) === 'vac'; })[0];
  var a = nextBizDay(addDays(todayStr(), 7 + n * 7)), b = nextBizDay(addDays(a, 1));
  var now = Date.now(), approver = (st.me && isAdmin()) ? st.me : ((approvers()[0] || {}).id || st.me || '');
  var notes = { approved: 'Enjoy your time off. Please hand off anything urgent before you go.', rejected: 'We need coverage in the office that week. Let’s find other dates.', cancelled: 'Cancelled by employee' };
  return { id: '__sample_' + status + '_' + n, emp: SAMPLE_EMP, pol: vac ? vac.id : SAMPLE_POL, start: a, end: b, mode: 'full', from: '', to: '', hrs: 0,
    reason: 'Family trip (sample)', status: status, submitted: new Date(now - 3600000 * (2 + n)).toISOString(),
    by: status === 'pending' ? null : approver, at: status === 'pending' ? null : new Date(now - 600000).toISOString(),
    note: notes[status] || '', auto: false, sample: true };
}
function emFakeComp(status) {   // v33 preview only, never saved
  var cp = compPol(), now = Date.now();
  return { id: '__sample_comp_' + status, cmp: 1, emp: SAMPLE_EMP, pol: cp ? cp.id : SAMPLE_POL, mh: 2500, date: addDays(todayStr(), -2), what: 'Evening town hall (sample)', status: status,
    submitted: new Date(now - 7200000).toISOString(), by: status === 'pending' ? null : (st.me || ''), at: status === 'pending' ? null : new Date(now - 600000).toISOString(), note: '', sample: true };
}
function emSampleRequest() {
  if (/^(back|madeup|change)_/.test(emEvt)) { var aw = { submitted: 'pending', approved: 'approved', rejected: 'rejected' }[emEvt.split('_')[1]], al = /^back_/.test(emEvt) ? st.earlyReturns : /^change_/.test(emEvt) ? st.reqChanges : st.madeUp; return (al || []).filter(function (c) { return c && c.status === aw; }).slice(-1)[0] || emFakeAdj(emEvt, aw); }   // v34
  if (/^comp_/.test(emEvt)) { var cw = { comp_submitted: 'pending', comp_approved: 'approved', comp_rejected: 'rejected' }[emEvt]; return (st.compEarned || []).filter(function (c) { return c && c.status === cw; }).slice(-1)[0] || emFakeComp(cw); }
  if (emEvt === 'edited') { var ed = st.requests.filter(function (r) { return r.edAt && !r.del; }).slice(-1)[0]; if (ed) return ed; var fe = emFakeRequest('approved', 0); fe.edAt = new Date().toISOString(); fe.edBy = st.me; return fe; }
  if (emEvt === 'deleted') { var dl = st.requests.filter(function (r) { return r.del; }).slice(-1)[0]; if (dl) return dl; var fd_ = emFakeRequest('cancelled', 0); fd_.note = ''; fd_.del = { by: st.me, at: new Date().toISOString(), was: 'approved' }; return fd_; }
  var want = { submitted: 'pending', approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', reminder: 'pending', upcoming: 'approved', digest: 'approved' }[emEvt];
  var list = st.requests.filter(function (r) { return r.status === want; }).sort(function (a, b) { return a.submitted < b.submitted ? 1 : -1; });
  var r = list[0];
  if (emEvt === 'rejected' && r && !r.note) r = list.filter(function (x) { return x.note; })[0] || r;
  return r || emFakeRequest(want, 0);
}
function renderEmailPreview() {
  var box = $('em-preview'); if (!box) return;
  var c = emCfg(), ev = c.events[emEvt];
  if ((emEvt === 'reminder' || emEvt === 'digest') && emAud === 'req') { box.innerHTML = '<p class="muted">This email goes to approvers only.</p>'; return; }
  var r = emSampleRequest();
  var list = emEvt === 'reminder' ? st.requests.filter(function (x) { return x.status === 'pending'; }).slice(0, 3) : emEvt === 'digest' ? st.requests.filter(function (x) { return x.status === 'approved' && x.end >= todayStr(); }).sort(function (a, b) { return a.start < b.start ? -1 : 1; }).slice(0, 3) : null;
  if (list && !list.length) list = [emFakeRequest(emEvt === 'reminder' ? 'pending' : 'approved', 0), emFakeRequest(emEvt === 'reminder' ? 'pending' : 'approved', 1)];
  if (list) r = list[0];
  var fake = !!r.sample;
  var ctx = emCtx(emEvt, r, list);
  var to = emAud === 'req' ? emp(r.emp).name : approvers().map(function (a) { return a.name; }).join(', ');
  box.innerHTML = '<div class="em-env"><div><b>From:</b> ' + EM_FROM + '</div><div><b>To:</b> ' + esc(to) + '</div><div><b>Subject:</b> ' + esc(fillTpl(ev.subj[emAud], ctx)) + '</div>' + (ev.on && ev[emAud] ? '' : '<div class="em-off">This email is turned off for this group, so it would not be sent.</div>') + '</div>' + withBanner(emailHtml(emAud, emEvt, r, list)) +
    '<p class="muted small-note" style="margin:6px 0 0">' + (fake ? 'Sample preview only: made-up request (Sample Staff, Vacation). Not saved and never sent. Real emails use the real request.' : 'Sample: ' + esc(emp(r.emp).name) + '’s ' + (r.cmp ? 'comp time entry' : r.bk ? 'I’m back entry' : r.ch ? 'change to an approved request' : r.mu ? 'made up time entry' : esc(pol(r.pol).name) + ' request') + '.') + '</p>';
}
function polDialog(id) {
  var p = id ? pol(id) : { name: '', limit: null, approvals: 1, custom: true, accrual: 'year', carry: null, notice: 0, maxRun: null, neg: true };
  var carrySel = p.carry === 'all' ? 'all' : (polCarryMh(p) ? 'some' : 'none'), some = Array.isArray(p.assignees), lim = polLimitMh(p), cmh = polCarryMh(p), mx = polMaxMh(p);
  modal(id ? 'Edit policy' : 'Add policy',
    '<div class="field"><label for="p-name">Policy name</label><input id="p-name" type="text" maxlength="40" value="' + esc(p.name) + '" placeholder="e.g. Personal Day"></div>' +
    '<label class="check"><input type="checkbox" id="p-app"' + (p.approvals ? ' checked' : '') + '> <span>Approval required (otherwise approved automatically)</span></label>' +
    '<label class="check"><input type="checkbox" id="p-cust"' + (p.custom ? ' checked' : '') + '> <span>Allow custom hours (a start and end time on one day)</span></label>' +
    '<label class="check"><input type="checkbox" id="p-adminonly"' + (p.adminOnly ? ' checked' : '') + '> <span>Only for admins</span></label>' +
    '<p class="muted small-note" style="margin:-4px 0 10px">Staff don’t see this policy when they request time off. When an admin uses it for themselves, it is approved right away. It shows on the office calendar and in subscribed calendars.</p>' +
    '<div class="field"><label>Who gets this policy</label><div class="seg"><label class="check"><input type="radio" name="p-who" value="all"' + (some ? '' : ' checked') + '> <span>Everyone</span></label><label class="check"><input type="radio" name="p-who" value="some"' + (some ? ' checked' : '') + '> <span>Only these people</span></label></div>' +
    '<div id="p-who-list" class="p-who-list"' + (some ? '' : ' hidden') + '>' + st.staff.map(function (e) { return '<label class="check"><input type="checkbox" data-p-who="' + e.id + '"' + (some && p.assignees.indexOf(e.id) >= 0 ? ' checked' : '') + '> <span>' + esc(e.name) + '</span></label>'; }).join('') + '</div>' +
    '<p class="muted small-note" style="margin:4px 0 0">People who aren’t picked don’t see this policy or a balance for it and can’t request it. Their earlier requests stay on record.</p></div>' +
    '<div class="form-grid"><div class="field"><label for="p-notice">Minimum notice (days)</label><input id="p-notice" type="number" min="0" step="1" value="' + (+p.notice || 0) + '"></div>' +
    '<div class="field"><label for="p-max">Max hours per request</label><input id="p-max" type="text" inputmode="decimal" value="' + (mx ? hrsIn(mx) : '') + '" placeholder="No max"></div></div>' +
    '<div class="field"><label for="p-limit">Yearly limit (hours) <span class="opt">(optional — leave blank for no balance)</span></label><input id="p-limit" type="text" inputmode="decimal" placeholder="e.g. 40" value="' + (lim != null ? hrsIn(lim) : '') + '"></div>' +
    '<p class="muted small-note" style="margin:-6px 0 10px">Hours, exactly as entered, up to 3 decimals (for example 7.125). ' + (hasLimit(p) && p.limitMh == null ? 'This was saved as ' + num(+p.limit) + (+p.limit === 1 ? ' day' : ' days') + '; at ' + num(hpd()) + ' hours per day that is ' + hrs(lim) + '. ' : '') + 'Per-person balances from HR are set in Approvals › Staff balances.</p>' +
    '<div id="p-limit-rules"' + (lim != null ? '' : ' hidden') + '><div class="form-grid"><div class="field"><label for="p-accr">How it is earned</label><select id="p-accr"><option value="year"' + (p.accrual !== 'month' ? ' selected' : '') + '>All at the start of the year</option><option value="month"' + (p.accrual === 'month' ? ' selected' : '') + '>Earned monthly (1/12 each month)</option></select></div>' +
    '<div class="field"><label for="p-carry">Unused hours at year end</label><select id="p-carry"><option value="none"' + (carrySel === 'none' ? ' selected' : '') + '>Expire (no carryover)</option><option value="some"' + (carrySel === 'some' ? ' selected' : '') + '>Carry over up to…</option><option value="all"' + (carrySel === 'all' ? ' selected' : '') + '>Carry over all</option></select></div></div>' +
    '<div class="field" id="p-carry-max-wrap"' + (carrySel === 'some' ? '' : ' hidden') + ' style="max-width:200px"><label for="p-carry-max">Carry over up to (hours)</label><input id="p-carry-max" type="text" inputmode="decimal" value="' + (carrySel === 'some' && cmh !== 'all' ? hrsIn(cmh) : '') + '"></div>' +
    '<label class="check" style="margin-top:10px"><input type="checkbox" id="p-neg"' + (p.neg ? ' checked' : '') + '> <span>Let staff go over the limit (show a warning instead of blocking)</span></label></div>' +
    '<p class="muted small-note">Admins can always submit past these rules. Notice and max length apply to new requests only.</p>',
    'Save', function () {
      var nm = $('p-name').value.trim(); if (!nm) return 'Give the policy a name.';
      var limRaw = $('p-limit').value.trim(), cs = $('p-carry').value, cRaw = $('p-carry-max').value.trim(), mRaw = $('p-max').value.trim();
      var limMh = limRaw === '' ? null : mhParse(limRaw), cMh = cs === 'some' ? mhParse(cRaw) : null, mMh = mRaw === '' ? null : mhParse(mRaw);
      if (limRaw !== '' && (limMh == null || limMh < 0)) return 'Enter a yearly limit in hours (0 or more, up to 3 decimals), or leave it blank.';
      if (cs === 'some' && !(cMh > 0)) return 'Enter how many hours can carry over (up to 3 decimals).';
      if (mRaw !== '' && !(mMh > 0)) return 'Enter the max hours per request (up to 3 decimals), or leave it blank.';
      var who = (document.querySelector('input[name=p-who]:checked') || {}).value, picked = [].slice.call(document.querySelectorAll('[data-p-who]')).filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-p-who'); });
      if (who === 'some' && !picked.length) return 'Pick at least one person, or choose Everyone.';
      var o = { name: nm, approvals: $('p-app').checked ? 1 : 0, custom: $('p-cust').checked,
        limit: limMh == null ? null : mhToDays(limMh), limitMh: limMh,                       // v33: hours, plus the older day value for older readers
        notice: Math.max(0, parseInt($('p-notice').value, 10) || 0), maxRun: mMh ? mhToDays(mMh) : null, maxRunMh: mMh || null,
        accrual: $('p-accr').value, carry: cs === 'all' ? 'all' : (cs === 'some' ? mhToDays(cMh) : null), carryMh: cs === 'some' ? cMh : null,
        neg: $('p-neg').checked, adminOnly: !!($('p-adminonly') && $('p-adminonly').checked) };   // v27
      if (id) { for (var k in o) p[k] = o[k]; if (who === 'some') p.assignees = picked; else delete p.assignees; }
      else { o.id = uid(); if (who === 'some') o.assignees = picked; st.policies.push(o); }
      save(); render(); toast('Policy saved.');
    }, { init: function () {
      var sync = function () { $('p-limit-rules').hidden = $('p-limit').value.trim() === ''; $('p-carry-max-wrap').hidden = $('p-carry').value !== 'some'; var s_ = (document.querySelector('input[name=p-who]:checked') || {}).value === 'some'; $('p-who-list').hidden = !s_; };
      $('p-limit').addEventListener('input', sync); $('p-carry').addEventListener('change', sync);
      Array.prototype.forEach.call(document.getElementsByName('p-who'), function (x) { x.addEventListener('change', sync); });
    } });
}
function bindPtoaField() {
  var closed = $('h-closed') && $('h-closed').checked;
  if ($('h-ptoa-wrap')) $('h-ptoa-wrap').hidden = !closed;
  if (!closed && $('h-ptoa')) $('h-ptoa').checked = false;
}
function holDialog(id) {
  var x = id ? st.holidays.filter(function (h) { return h.id === id; })[0] : { name: '', date: '', end: '', closed: true, ptoa: false };
  if (!x) return;
  var endVal = (x.end && x.end !== x.date) ? x.end : '';
  var nameKey = function (n) { return String(n || '').trim().toLowerCase(); };
  var twins = id ? st.holidays.filter(function (h) { return h !== x && nameKey(h.name) === nameKey(x.name) && pd(holStart(h)).getFullYear() !== pd(holStart(x)).getFullYear(); }).sort(function (a, b) { return holStart(a) < holStart(b) ? -1 : 1; }) : [];
  var twinYears = twins.map(function (h) { return pd(holStart(h)).getFullYear(); });
  modal(id ? 'Edit holiday' : 'Add holiday',
    '<div class="field"><label for="h-name">Name</label><input id="h-name" type="text" maxlength="80" value="' + esc(x.name) + '" placeholder="e.g. Office holiday break"></div>' +
    '<div class="field"><label for="h-date">Start date</label><input id="h-date" type="date" value="' + esc(x.date) + '"></div>' +
    '<div class="field"><label for="h-end">End date <span class="opt">(optional)</span></label><input id="h-end" type="date" value="' + esc(endVal) + '"></div>' +
    '<p class="muted small-note">Leave End date blank for a one-day holiday. Office closed and PTOA apply to every day in the range.</p>' +
    '<label class="check"><input type="checkbox" id="h-closed"' + (x.closed ? ' checked' : '') + '> <span>Office closed (day off)</span></label>' +
    '<p class="muted small-note">When this is off, the holiday still appears on the calendar as a workday and is counted if someone requests time off that day.</p>' +
    '<div id="h-ptoa-wrap"' + (x.closed ? '' : ' hidden') + '><label class="check"><input type="checkbox" id="h-ptoa"' + (isPtoa(x) ? ' checked' : '') + '> <span>PTOA (paid full 8-hour day)</span></label>' +
    '<p class="muted small-note">On a PTOA day the office is closed, and staff should reflect a full 8-hour day on their time card.</p></div>' +
    (twins.length ? '<label class="check" style="margin-top:10px"><input type="checkbox" id="h-allyears" checked> <span>Use this type for “' + esc(x.name) + '” in every year (also ' + twinYears.join(', ') + ')</span></label><p class="muted small-note">Changes Office closed and PTOA only. Dates stay the same.</p>' : ''),
    'Save', function () {
      var nm = $('h-name').value.trim(), dt = $('h-date').value, en = $('h-end').value;
      if (!nm || !dt) return 'Add a name and a start date.';
      if (en && en < dt) return 'The end date must be on or after the start date.';
      if (en === dt) en = '';
      var closed = $('h-closed').checked, ptoa = closed && $('h-ptoa') && $('h-ptoa').checked;
      var also = (id && twins.length && $('h-allyears') && $('h-allyears').checked) ? twins : [];
      var hAt = new Date().toISOString();   // v25: change time for calendars
      if (id) { x.name = nm; x.date = dt; x.end = en; x.closed = closed; x.ptoa = ptoa; x.at = hAt; }
      else st.holidays.push({ id: uid(), date: dt, end: en, name: nm, closed: closed, ptoa: ptoa, at: hAt });
      also.forEach(function (h) { h.closed = closed; h.ptoa = ptoa; h.at = hAt; });
      save(); render();
      toast('Holiday saved: ' + nm + ', ' + (en ? fRange(dt, en) : fLong(dt)) + (also.length ? ', and the same type for ' + twinYears.join(', ') : '') + '.');
    }, { init: function () { if ($('h-closed')) $('h-closed').addEventListener('change', bindPtoaField); } });
}

/* ---------- availability card + Outlook card on the Calendar page ---------- */
function availCard() {
  var T = todayStr(), D = isWE(T) || isClosedHol(T) ? nextBizDay(addDays(T, 1)) : T;
  while (isClosedHol(D) || isWE(D)) D = addDays(D, 1);
  var av = availability(D);
  var h = '<div class="card side-card"><div class="card-head"><h2>People’s availability</h2><span class="muted small-note" style="margin:0">' + (D === T ? 'Today, ' : 'Next business day, ') + fLong(D) + '</span></div>';
  av.forEach(function (a) { h += '<div class="avail-row"><span class="avail-name">' + whoHtml(a.e) + '</span><span class="avail-status' + (a.cls === 'in' ? ' in' : '') + '">' + esc(a.txt) + (a.sub ? '<span class="avail-sub">' + esc(a.sub) + '</span>' : '') + '</span></div>'; });
  return h + '</div>';
}

/* ---------- link to the v11 Hub (board members, who am I, admin) ---------- */
var apprTab = 'req';   // v33
var focusReq = null, cur = null, mineTab = 'balances', setTab = 'general', histPol = 'all', histStat = 'all', histEmp = 'all';
var calStart, holYear;
var SECTIONS = { 'to-mine': rMine, 'to-calendar': rCalendar, 'to-approvals': rApprovals, 'to-settings': rTOSettings };
var ADMIN_ONLY = { 'to-approvals': 1, 'to-settings': 1 };
function hubMembers() { try { return (typeof window.members !== 'undefined' && window.members) || []; } catch (e) { return []; } }
function sync() {
  var list = hubMembers(), hubMe = (typeof window.me !== 'undefined') ? window.me : null;
  var adminPair = (window.state && window.state.admin) || null;
  st.staff = list.map(function (m) {
    var adm = isAdminMember({ id: m.id, name: m.name || m.fullName || '' });
    return { id: m.id, name: m.name || m.fullName || 'Member', avatarUrl: m.avatarUrl || m.avatar || '', avatarHash: m.avatarHash || '', initials: m.initials || '', admin: adm, title: adm ? 'Administrator' : 'Staff' };
  });
  st.me = hubMe && hubMe.id ? hubMe.id : '';
  if (st.me && !st.staff.some(function (e) { return e.id === st.me; })) st.staff.push({ id: st.me, name: hubMe.name || 'You', avatarUrl: hubMe.avatarUrl || hubMe.avatar || '', avatarHash: hubMe.avatarHash || '', admin: isAdminMember(hubMe), title: isAdminMember(hubMe) ? 'Administrator' : 'Staff' });
  HM = holidayMap();
}
function render() {
  HM = holidayMap();
  if (!cur || !SECTIONS[cur]) return;
  if (!SYNC.loaded || SYNC.failed || SYNC.off) {
    var box = $('sec-' + cur);
    if (box) box.innerHTML = '<div class="card to-wait"><h2>Time Off</h2><p class="muted">' + (SYNC.loaded ? esc(storageMsg()) : 'Loading time off…') + '</p></div>';
    return;
  }
  if (ADMIN_ONLY[cur] && !isAdmin()) { cur = 'to-mine'; }
  SECTIONS[cur]();
}
function refreshNav() {
  var admin = isAdmin();
  document.querySelectorAll('[data-to-admin]').forEach(function (n) { n.hidden = !admin; });
  var pc = st.requests.filter(function (r) { return r.status === 'pending'; }).length + (st.compEarned || []).filter(function (c) { return c && c.status === 'pending'; }).length + adjPending().length;   // v33, v34
  var b = $('to-nav-pending');
  if (b) { b.textContent = pc; b.hidden = !(admin && pc); }
}
function go(s) {
  if (typeof window.showSection === 'function') window.showSection(s); else { cur = s; render(); }
}

/* ---------- events (only inside Time Off) ---------- */
document.addEventListener('click', function (e) {   // an admin clicks a time-off bar on the calendar: open that request in Approvals
  var bar = e.target.closest ? e.target.closest('.mcal-bar[data-req]') : null; if (!bar || !bar.closest('.to-scope') || !isAdmin()) return;
  var r = st.requests.filter(function (x) { return x.id === bar.getAttribute('data-req'); })[0]; if (!r) return;
  apprTab = 'req'; histPol = 'all'; histStat = 'all'; histEmp = 'all'; focusReq = r.id; go('to-approvals');
});
document.addEventListener('click', function (e) {
  var t = e.target.closest('button, a'); if (!t || !t.closest('.to-scope')) return;
  var d = t.dataset;
  if (d.go) return go(d.go);
  if (d.goTab) { mineTab = d.goTab; draftPol = null; if (cur !== 'to-mine') return go('to-mine'); return render(); }
  if (d.newpol) { draftPol = d.newpol; mineTab = 'new'; if (cur !== 'to-mine') return go('to-mine'); return render(); }
  if (d.cancel) {
    var r = st.requests.filter(function (x) { return x.id === d.cancel; })[0];
    return modal('Cancel this request?', '<p class="muted">' + esc(pol(r.pol).name) + ' · ' + fRange(r.start, r.end) + '</p>', 'Cancel request', function () { r.status = 'cancelled'; r.at = new Date().toISOString(); r.note = 'Cancelled by employee'; cancelAdj(r.id); var n = notify('cancelled', r); save(); render(); refreshNav(); toast('Request cancelled.' + (n ? ' Email notification on its way.' : '')); }, { danger: true, small: true });
  }
  if (d.cal) { calMonth = d.cal === 'today' ? monthStart(todayStr()) : monthAdd(calMonth || monthStart(todayStr()), d.cal === 'next' ? 1 : -1); return rCalendar(); }
  if (t.id === 'cal-filter-btn') { calFiltersOpen = !calFiltersOpen; return rCalendar(); }
  if (d.decide) { if (!isAdmin()) return; return decide(d.id, d.decide); }
  if (d.apprTab) { apprTab = d.apprTab; return rApprovals(); }   // v33
  if (d.ccancel) { var cc = (st.compEarned || []).filter(function (x) { return x.id === d.ccancel && x.emp === st.me && x.status === 'pending'; })[0]; if (!cc) return;
    return modal('Cancel this comp time entry?', '<p class="muted">' + fLong(cc.date) + ' · ' + hrs(cc.mh) + '</p>', 'Cancel entry', function () { cc.status = 'cancelled'; cc.at = new Date().toISOString(); save(); render(); refreshNav(); toast('Comp time entry cancelled.'); }, { danger: true, small: true }); }
  if (d.back) return backDialog(d.back);   // v34 (staff)
  if (d.change) return changeDialog(d.change);
  if (d.madeup) return madeUpDialog(d.madeup);
  if (d.acancel) {
    var ax = adjEntOf(d.akind, d.acancel); if (!ax || ax.emp !== st.me || ax.status !== 'pending') return;
    return modal(d.akind === 'bk' ? 'Cancel I’m back?' : 'Cancel this made up time?', '<p class="muted">' + (d.akind === 'bk' ? 'Back at ' + fT(ax.time) : fLong(ax.date) + ' · ' + hrs(ax.mh)) + '</p>', 'Cancel it', function () { ax.status = 'cancelled'; ax.at = new Date().toISOString(); save(); render(); refreshNav(); toast('Cancelled.'); }, { danger: true, small: true });
  }
  if (d.settab) { setTab = d.settab; return rTOSettings(); }
  if (d.addFor) return overrideDialog();
  if (d.hcPreset) { hc.preset = d.hcPreset; if (hc.preset === 'custom' && !hc.to) { hc.to = addMonthsStr(todayStr(), -3); hc.from = addMonthsStr(todayStr(), -12); } return rTOSettings(); }
  if (t.id === 'hc-run') return hcRun();
  if (d.goSettab) { setTab = d.goSettab; return go('to-settings'); }
  if (d.ics === 'copy') return copyFeed();
  if (d.ics === 'download') return downloadICS();
  if (t.id === 'ics-regen') {
    if (!isAdmin()) return;
    return modal('Regenerate feed link?', '<p class="muted">This creates a new calendar link. Existing Outlook subscriptions would stop updating until people subscribe with the new link.</p>', 'Regenerate', function () {
      st.settings.feedToken = newFeedToken(); save(); render(); toast('New calendar link created. The old link stops working after this saves.');
    }, { danger: true, small: true });
  }
  if (!isAdmin()) return;
  if (d.sched) return schedDialog(d.sched);
  if (d.emAud) { emAud = d.emAud; return rTOSettings(); }
  if (t.id === 'em-reset') { var dd = emDefaults().events[emEvt]; emCfg().events[emEvt].subj[emAud] = dd.subj[emAud]; emCfg().events[emEvt].intro[emAud] = dd.intro[emAud]; save(); rTOSettings(); return toast('Wording reset.'); }
  if (t.id === 'em-run-now') {
    t.disabled = true;
    return timeoffPost('timeoffdaily', { force: 1 }).then(function (res) {
      t.disabled = false;
      if (!res || !res.ok) return toast('Couldn’t run scheduled emails' + (res && res.code ? ' (' + res.code + ')' : '') + '.');
      loadEmailLog(true);
      toast(res.sent && res.sent.length ? 'Sent: ' + res.sent.join(', ') + '.' : 'Nothing to send (turned off, already sent today, or nothing due).');
    });
  }
  if (t.id === 'em-log-refresh') return loadEmailLog(true);
  if (d.act === 'pol-edit') return polDialog(d.id);
  if (d.act === 'pol-del') { var used = st.requests.some(function (r) { return r.pol === d.id; }); if (used) return modal('Can’t delete this policy', '<p class="muted">It already has requests on file. You can edit it instead, or turn off its yearly limit.</p>', null, null, { small: true }); st.policies = st.policies.filter(function (p) { return p.id !== d.id; }); st.adjustments = st.adjustments.filter(function (a) { return a.pol !== d.id; }); save(); render(); return toast('Policy deleted.'); }
  if (d.act === 'hol-edit') return holDialog(d.id);
  if (d.act === 'dd-edit') return ddDialog(d.id);
  if (d.act === 'dd-del') { st.districtDays = ddList().filter(function (x) { return x.id !== d.id; }); save(); render(); return toast('District Day deleted.'); }
  if (d.act === 'hol-del') { icsGoneAdd(st.holidays.filter(function (h) { return h.id === d.id; }).map(icsHolEvent)); st.holidays = st.holidays.filter(function (h) { return h.id !== d.id; }); save(); render(); return toast('Holiday deleted.'); }
  if (d.act === 'adj-del') { st.adjustments = st.adjustments.filter(function (a) { return a.id !== d.id; }); save(); render(); return toast('Adjustment deleted.'); }
  if (t.id === 'pol-add') return polDialog(null);
  if (t.id === 'hol-add') return holDialog(null);
  if (t.id === 'dd-add') return ddDialog(null);
  if (t.id === 'ad-add') { var amh = mhParse($('ad-days').value); if (!amh) return toast('Enter the hours, up to 3 decimals (use a minus sign to subtract).'); st.adjustments.push({ id: uid(), emp: $('ad-emp').value, pol: $('ad-pol').value, mh: amh, days: mhToDays(amh), note: $('ad-note').value.trim(), date: todayStr() }); save(); render(); return toast('Adjustment added: ' + (amh > 0 ? '+' : '') + hrs(amh) + '.'); }   // v33: hours
  if (d.act === 'req-edit') return editReqDialog(d.id);
  if (d.act === 'req-del') return deleteReqDialog(d.id);
  if (d.hrbal) return hrBalDialog(d.hrbal);
  if (d.compAdd) return compAddDialog();
  if (d.cdecide) return decideComp(d.id, d.cdecide);
  if (d.adecide) return d.akind === 'bk' ? decideBack(d.id, d.adecide) : d.akind === 'ch' ? decideChange(d.id, d.adecide) : decideMadeUp(d.id, d.adecide);   // v34 (admin: gated above)
});
document.addEventListener('input', function (e) {
  if (e.target && e.target.id === 'cal-search') { calQuery = e.target.value; applyCalSearch(); }
  if (e.target && (e.target.id === 'em-subj' || e.target.id === 'em-intro') && isAdmin()) {
    var evc = emCfg().events[emEvt]; if (e.target.id === 'em-subj') evc.subj[emAud] = e.target.value; else evc.intro[emAud] = e.target.value;
    save(); renderEmailPreview();
  }
});
document.addEventListener('change', function (e) {
  var t = e.target; if (!t.closest || !t.closest('.to-scope')) return;
  if (t.dataset.admin) {
    if (!isAdmin()) { t.checked = !t.checked; return; }
    var who = emp(t.dataset.admin), list = (st.admins || []).filter(function (x) { return x !== who.id; });
    if (!t.checked && isOwner(who)) { t.checked = true; return toast('The office owner is always an administrator.'); }
    if (!t.checked && adminCount() <= 1) { t.checked = true; return toast('There must be at least one administrator.'); }
    if (t.checked) list.push(who.id);
    st.admins = list; save(); sync(); refreshNav(); render();
    if (typeof window.renderSidebarUser === 'function') window.renderSidebarUser();
    return toast(who.name + (t.checked ? ' is now an administrator.' : ' is now an employee.'));
  }
  if (t.id === 'hc-from' || t.id === 'hc-to' || t.id === 'hc-emp' || t.id === 'hc-pol') { hc[t.id.slice(3)] = t.value; return hcPreview(); }
  if (t.id === 't-self') { if (!isAdmin()) return; st.settings.selfApprove = t.checked; save(); return toast('Saved.'); }
  if (t.id === 'em-remind-days' || t.id === 'em-upcoming-days' || t.id === 'em-digest-day') { if (!isAdmin()) return; var key = { 'em-remind-days': 'remindAfter', 'em-upcoming-days': 'upcomingDays', 'em-digest-day': 'digestDay' }[t.id]; st.settings[key] = Math.max(0, parseInt(t.value, 10) || 0); save(); return toast('Saved.'); }
  if (t.dataset.emOn) { if (!isAdmin()) return; emCfg().events[t.dataset.emOn].on = t.checked; save(); renderEmailPreview(); if (t.checked && /^(reminder|upcoming|digest)$/.test(t.dataset.emOn)) setTimeout(function () { timeoffPost('timeofftrigger', {}); }, 1500); return toast('Saved.'); }
  if (t.dataset.emTo) { if (!isAdmin()) return; var pr = t.dataset.emTo.split(':'); emCfg().events[pr[0]][pr[1]] = t.checked; save(); renderEmailPreview(); return toast('Saved.'); }
  if (t.dataset.emField) { if (!isAdmin()) return; var fl = emCfg().fields[emAud], fk = t.dataset.emField; if (t.checked) { if (fl.indexOf(fk) < 0) fl.push(fk); } else emCfg().fields[emAud] = fl.filter(function (x) { return x !== fk; }); save(); return renderEmailPreview(); }
  if (t.id === 'em-evt') { emEvt = t.value; return rTOSettings(); }
  if (t.id === 'hol-year') { holYear = +t.value; return rTOSettings(); }
  if (t.id === 't-ysm' || t.id === 't-ysd') { st.settings.ysM = +$('t-ysm').value; st.settings.ysD = +$('t-ysd').value; save(); return toast('Saved.'); }
  if (t.id === 't-offrom' || t.id === 't-ofto') {   // v28: optional office hours
    if (!isAdmin()) return;
    var of = (($('t-offrom') && $('t-offrom').value) || '').slice(0, 5), ot = (($('t-ofto') && $('t-ofto').value) || '').slice(0, 5);
    if (!of && !ot) { delete st.settings.officeFrom; delete st.settings.officeTo; save(); return toast('Office hours cleared.'); }
    if (!/^\d\d:\d\d$/.test(of) || !/^\d\d:\d\d$/.test(ot)) return toast('Enter both an opening and a closing time.');
    if (tminS(ot) <= tminS(of)) return toast('The closing time must be after the opening time.');
    st.settings.officeFrom = of; st.settings.officeTo = ot; save(); return toast('Saved.');
  }
  if (t.id === 't-minstaff') { if (!isAdmin()) return; st.settings.minStaff = covMinOf(t.value); t.value = st.settings.minStaff; save(); return toast('Saved.'); }   // v26
  if (t.id === 't-hrs') { var v = parseFloat(t.value); if (v > 0) { st.settings.hours = v; save(); toast('Saved.'); } return; }
  if (t.id === 'g-name') { st.settings.name = t.value; save(); return toast('Saved.'); }
  if (t.id === 'cal-month') { calMonth = t.value; return rCalendar(); }
  if (t.dataset.calpol) { calHidePol[t.dataset.calpol] = !t.checked; return rCalendar(); }
  if (t.dataset.calstat) { calHideStat[t.dataset.calstat] = !t.checked; return rCalendar(); }
  if (t.id === 'to-f-pol') { histPol = t.value; return rApprovals(); }
  if (t.id === 'to-f-stat') { histStat = t.value; return rApprovals(); }
  if (t.id === 'to-f-emp') { histEmp = t.value; return rApprovals(); }
});

st = normalize(seed());
/* v19: refresh in the background on every page (not only Time Off and Overview) about every 45 seconds while open,
   and right away when the window comes back into view. */
setInterval(function () { if (!document.hidden && !(window.OfficeHubStampFresh && window.OfficeHubStampFresh())) refreshRemote(false); }, 45000);   // v21: skipped while the Hub's quick change check is working
document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshRemote(false); });
window.addEventListener('focus', function () { refreshRemote(false); });

window.OfficeTimeOff = {
  /** Called by the Hub after it knows who you are and who is on the board. Starts loading Time Off data. */
  ready: function () { sync(); refreshNav(); loadRemote(); },
  /** v24: hand over the Time Off data that came with the Hub's one-trip answer (call before ready). */
  prime: function (cfg, r) { if (cfg && r && !SYNC.loaded && !SYNC.loading) { SYNC.cfg = cfg; SYNC.pre = { has: !!r.has, staged: !!r.staged, rev: Number(r.rev) || 0, body: r.has ? String(r.body || '') : '', hash: r.hash || '' }; } },
  /** Called by the Hub's showSection for every section change. */
  show: function (name) {
    cur = SECTIONS[name] ? name : null;
    if (name === 'settings') { sync(); var slot = $('to-ics-slot'); if (slot) slot.innerHTML = icsCard(); return; }
    if (name === 'overview') { refreshRemote(false); return; }
    if (!cur) return;
    sync(); refreshNav();
    if (SYNC.loaded && ADMIN_ONLY[cur] && !isAdmin()) { go('to-mine'); return; }
    render();
    refreshRemote(false);
    var main = $('main'); if (main) main.scrollTop = 0;
  },
  isAdminMember: function (m) { return isAdminMember(m); },
  /** v30: District Days from the District Day planner (read-only, never saved). Redraws the calendar when the list changes. */
  setPlannerDays: function (list) {
    if (!plannerDdSet(list)) return;
    if (cur && SYNC.loaded && !editingNow()) { try { render(); } catch (e) {} }
  },
  /** v19: lets the Hub's own refresh timer use the same pull. */
  refresh: function (force) { return refreshRemote(!!force); },
  /** Overview: the People's availability card. */
  availHtml: function () {
    if (!SYNC.loaded || SYNC.failed || SYNC.off) return '<div class="card"><h2>Availability</h2><p class="muted">' + (SYNC.loaded ? esc(storageMsg()) : 'Loading…') + '</p></div>';
    sync(); HM = holidayMap(); return availCard();
  },
  requestedSection: function () {
    var m = String(location.search || '').match(/[?&]section=(to-[a-z]+)/);
    return m && SECTIONS[m[1]] ? m[1] : null;
  },
  /** Assigned to-dos (Overview). Kept with Time Off data so they are office-wide. */
  loaded: function () { return SYNC.loaded && !SYNC.failed && !SYNC.off; },
  tasks: function () { if (!Array.isArray(st.tasks)) st.tasks = []; return st.tasks; },
  setTasks: function (list) { st.tasks = Array.isArray(list) ? list : []; return save(); }
};

/* ---------- v20: District Days (made like a custom holiday; shown on the calendar, Office Hub phone app Today and District Day tabs) ---------- */
function ddList() { return Array.isArray(st.districtDays) ? st.districtDays : []; }
function ddEnd(x) { return (x.end && x.end >= x.date) ? x.end : x.date; }
function ddAt(s) { var f = null; ddList().forEach(function (x) { if (!f && x && x.date && x.date <= s && ddEnd(x) >= s) f = x; }); return f || plannerDdAt(s); }   // v30: + District Day planner days (Hub days first)
/* v30: District Days from the Trello District Day planner (Phone Addon v16). Shown on the calendar only, with the same navy bar.
   Kept outside st, so they are never saved with Time Off data and never appear in the editable District Days list above. */
var PLANNER_DD = { list: [], json: '[]', byDate: {} };
function plannerDdSet(list) {
  var clean = (Array.isArray(list) ? list : []).filter(function (p) { return p && /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')); })
    .map(function (p) { return { date: String(p.date), title: String(p.title || '').slice(0, 80), fin: p.fin ? 1 : 0, staff: ddStaffOf(p.staff) }; });   // v37: + staff (Who's coming)
  var j = JSON.stringify(clean);
  if (j === PLANNER_DD.json) return false;
  var by = {};
  clean.forEach(function (p) { by[p.date] = { id: 'pl-' + p.date, date: p.date, end: '', name: p.title || 'District Day', note: 'From the District Day planner' + (p.fin ? '' : ' (draft)'), src: 'planner', fin: p.fin, staff: p.staff }; });   // v31: keep fin (planned vs finalized); v37: + staff
  PLANNER_DD = { list: clean, json: j, byDate: by };
  return true;
}
function plannerDdAt(s) { return PLANNER_DD.byDate[s] || null; }
function ddPlanned(x) { return !!(x && x.src === 'planner' && !x.fin); }   // v31: a planner day that is not finalized yet
/* v37: people checked in the planner's "Who's coming" ([{id, name}]); display only, never saved */
function ddStaffOf(v) { return (Array.isArray(v) ? v : []).filter(function (p) { return p && p.id; }).map(function (p) { return { id: String(p.id), name: String(p.name || '').slice(0, 80) }; }).slice(0, 20); }
function ddStaffOn(s) { var p = plannerDdAt(s); return p && p.staff ? p.staff : []; }
function ddWith(x) { var l = (x && x.staff) || (x && x.date ? ddStaffOn(x.date) : []); var n = l.map(function (p) { return p.name || emp(p.id).name; }).filter(Boolean); return n.length ? 'With: ' + n.join(', ') : ''; }
function ddTipText(x) { return ['District Day' + (x.name && x.name !== 'District Day' ? ': ' + x.name : ''), ddWith(x), x.note || '', x.end && x.end > x.date ? fShort(x.date) + ' – ' + fShort(x.end) : ''].filter(Boolean).join('\n'); }
function ddCardHtml() {
  var T = todayStr(), list = ddList().filter(function (x) { return x && x.date && ddEnd(x) >= addDays(T, -60); }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var h = '<div class="card"><div class="card-head"><h2>District Days</h2><button type="button" class="primary" id="dd-add">+ Add District Day</button></div>' +
    '<p class="muted" style="margin:0 0 8px">Mark days Calvin is out in the district. They show on the Calendar for everyone and on the Today screen of the Office Hub phone app. A District Day is not a holiday: the office stays open and nobody’s time off changes.</p>' +
    '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>District Day</th><th>Date</th><th>Note</th><th></th></tr></thead><tbody>';
  list.forEach(function (x) {
    h += '<tr><td><b>' + esc(x.name || 'District Day') + '</b></td><td>' + (x.end && x.end > x.date ? fRange(x.date, x.end) : fLong(x.date)) + '</td><td class="sub">' + esc(x.note || '') + '</td><td class="acts">' + iconBtn('dd-edit', x.id, 'Edit District Day', ICO_EDIT) + iconBtn('dd-del', x.id, 'Delete District Day', ICO_DEL, true) + '</td></tr>';
  });
  if (!list.length) h += '<tr><td colspan="4" class="sub">No District Days yet.</td></tr>';
  return h + '</tbody></table></div></div>';
}
function ddDialog(id) {
  var x = id ? ddList().filter(function (d) { return d.id === id; })[0] : { name: 'District Day', date: '', end: '', note: '' };
  if (!x) return;
  modal(id ? 'Edit District Day' : 'Add District Day',
    '<div class="field"><label for="dd-name">Name</label><input id="dd-name" type="text" maxlength="80" value="' + esc(x.name || '') + '" placeholder="e.g. Northwoods District Day"></div>' +
    '<div class="field-row"><div class="field"><label for="dd-date">Date</label><input id="dd-date" type="date" value="' + esc(x.date || '') + '"></div><div class="field"><label for="dd-end">End date <span class="opt">(optional)</span></label><input id="dd-end" type="date" value="' + esc(x.end || '') + '"></div></div>' +
    '<div class="field"><label for="dd-note">Note <span class="opt">(optional, e.g. towns)</span></label><input id="dd-note" type="text" maxlength="200" value="' + esc(x.note || '') + '" placeholder="e.g. Rhinelander and Merrill"></div>' +
    '<p class="muted small-note">Leave End date blank for a one-day District Day.</p>',
    'Save', function () {
      var nm = $('dd-name').value.trim() || 'District Day', dt = $('dd-date').value, en = $('dd-end').value, note = $('dd-note').value.trim();
      if (!dt) return 'Pick a date.';
      if (en && en < dt) return 'The end date must be on or after the start date.';
      if (en === dt) en = '';
      if (!Array.isArray(st.districtDays)) st.districtDays = [];
      if (id) { x.name = nm; x.date = dt; x.end = en; x.note = note; }
      else st.districtDays.push({ id: uid(), date: dt, end: en, name: nm, note: note });
      save(); render();
      toast('District Day saved: ' + nm + ', ' + (en ? fRange(dt, en) : fLong(dt)) + '.');
    });
}
})();
