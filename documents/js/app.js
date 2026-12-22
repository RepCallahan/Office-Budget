/* global TrelloPowerUp, Docs */
'use strict';
var TRELLO_KEY = '8a19043424d943ac923ce1fcafef9976'; // public Power-Up API key (not a secret)
var t = TrelloPowerUp.iframe({ appKey: TRELLO_KEY, appName: 'Office Hub' });

var state = null;      // { records, admin, cardIds, ... }
var me = null;         // { id, name, username } or null
var members = [];      // board members (avatars, signed-by, and admin ack lists)
var canWrite = true;
var store = Docs.createStore(t, {
  canWrite: function () { return canWrite; },
  link: function () { return (typeof OfficeCloud !== 'undefined' && OfficeCloud.rememberedUrl) ? OfficeCloud.rememberedUrl() : ''; }
});
var query = '';
var catFilter = '';
var editId = null;     // id of document being edited, or null when adding
var signId = null;     // id of document being signed
var deleteId = null;
var confirmKind = 'doc'; // 'doc' | 'ann'
var viewId = null;     // id of document open in the in-app viewer
var toastTimer = null;
var staffEmails = {};          // memberId -> email, from the last successful get
var staffEmailPromptOpen = false;
var LEGIS_DOMAIN = '@legis.wisconsin.gov';
var membershipSource = 'board'; // 'workspace' when Trello provides it, else 'board'
var purgeKeepMembers = [];


function $(id) { return document.getElementById(id); }
function text(el, s) { el.textContent = s == null ? '' : String(s); return el; }
function el(tag, cls, s) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (s != null) n.textContent = s;
  return n;
}
function isAdmin() {
  // Administrators are managed in Time Off › Settings › Team (the office owner is always one).
  if (window.OfficeTimeOff && window.OfficeTimeOff.isAdminMember) return window.OfficeTimeOff.isAdminMember(me);
  return Docs.isAdmin(me, state && state.admin);
}

function findMember(id, name) {
  var i, m;
  if (id) {
    for (i = 0; i < members.length; i++) if (members[i].id === id) return members[i];
  }
  if (name) {
    var want = String(name).toLowerCase();
    for (i = 0; i < members.length; i++) if (String(members[i].name || '').toLowerCase() === want) return members[i];
  }
  return null;
}
function avatarColor(key) {
  var colors = ['#1b365d', '#2a4a73', '#0f4c5c', '#2f5d50', '#3d4e6b'];
  var s = String(key || ''), n = 0, i;
  for (i = 0; i < s.length; i++) n = ((n * 31) + s.charCodeAt(i)) >>> 0;
  return colors[n % colors.length];
}
function avatarEl(person, cls) {
  person = person || {};
  var id = person.id || person.memberId || '';
  var name = person.name || person.memberName || person.fullName || '';
  var m = findMember(id, name) || {};
  var url = person.avatarUrl || m.avatarUrl || '';
  var initials = person.initials || m.initials || Docs.initialsOf(name || m.name || '');
  var label = name || m.name || '';
  var wrap = el('span', 'avatar-wrap' + (cls ? ' ' + cls : ''));
  function fallback() {
    var s = el('span', 'avatar avatar-fallback', initials || '?');
    s.style.background = avatarColor(id || label);
    if (label) { s.title = label; s.setAttribute('aria-label', label); }
    else s.setAttribute('aria-hidden', 'true');
    return s;
  }
  if (url) {
    var img = el('img', 'avatar');
    img.src = url;
    img.alt = label;
    if (label) img.title = label;
    img.addEventListener('error', function () {
      if (img.parentNode) img.parentNode.replaceChild(fallback(), img);
    });
    wrap.appendChild(img);
  } else {
    wrap.appendChild(fallback());
  }
  return wrap;
}
function textAct(label, cls, onClick) {
  var b = el('button', 'text-act' + (cls ? ' ' + cls : ''), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function submitBtn(event) {
  var form = event && event.target;
  return (event && event.submitter) || (form && form.querySelector ? form.querySelector('button[type="submit"]') : null);
}
function isBusy(btn) { return !!(btn && btn.getAttribute('data-busy') === '1'); }
function withDots(btn, promise) {
  if (!btn) return promise;
  var label = btn.innerHTML;
  var wasDisabled = btn.disabled;
  var box = btn.getBoundingClientRect();
  btn.setAttribute('data-busy', '1');
  btn.setAttribute('aria-busy', 'true');
  if (box.width) btn.style.width = box.width + 'px';
  if (box.height) btn.style.height = box.height + 'px';
  btn.classList.add('is-saving');
  btn.disabled = true;
  btn.innerHTML = '<span class="saving-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="sr-only">Saving…</span>';
  function done() {
    btn.innerHTML = label;
    btn.style.width = '';
    btn.style.height = '';
    btn.classList.remove('is-saving');
    btn.removeAttribute('aria-busy');
    btn.removeAttribute('data-busy');
    btn.disabled = wasDisabled;
  }
  return Promise.resolve(promise).then(function (v) { done(); return v; }, function (e) { done(); throw e; });
}
function hideLoader() {
  var loader = $('app-loader');
  if (!loader || loader.classList.contains('is-done')) return;
  loader.classList.add('is-done');
  setTimeout(function () { if (loader.parentNode) loader.parentNode.removeChild(loader); }, 400);
}

/* ---------- dates ---------- */
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(ymd) {
  var m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1];
}
function fmtStamp(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return fmtDate(iso);
  return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}
function fmtStampTime(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return fmtDate(iso);
  var h = d.getHours(), mi = d.getMinutes();
  return fmtStamp(iso) + ' at ' + (h % 12 || 12) + ':' + (mi < 10 ? '0' : '') + mi + ' ' + (h < 12 ? 'AM' : 'PM');
}

/* ---------- UI helpers ---------- */
function toast(msg) {
  var n = $('toast');
  text(n, msg); n.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { n.hidden = true; }, 2200);
}
function showBanner(msg) {
  var b = $('banner');
  if (!msg) { b.hidden = true; return; }
  text(b, msg); b.hidden = false;
}
function svg(path) {
  var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', '16'); s.setAttribute('height', '16'); s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.9');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path); s.appendChild(p);
  return s;
}
function iconBtn(cls, label, path, fn) {
  var b = el('button', 'icon-btn ' + cls);
  b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
  b.appendChild(svg(path));
  b.addEventListener('click', fn);
  return b;
}
var PEN = 'M4 20h4L19 9l-4-4L4 16z';
var TRASH = 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13';

/* ---------- signed-in member (sidebar) ---------- */
function renderSidebarUser() {
  var box = $('sidebar-user');
  if (!box) return;
  if (!me || !me.id) { box.hidden = true; return; }
  var m = findMember(me.id, me.name) || {};
  var person = { id: me.id, name: me.name || m.name || '', avatarUrl: me.avatarUrl || m.avatarUrl || '', initials: me.initials || m.initials || '' };
  var slot = $('sidebar-user-av');
  slot.textContent = '';
  slot.appendChild(avatarEl(person, 'sidebar-user-avatar'));
  text($('sidebar-user-name'), person.name || 'Trello member');
  text($('sidebar-user-sub'), isAdmin() ? 'Administrator' : 'Staff');
  box.hidden = false;
}

/* ---------- navigation ---------- */
function showSection(name) {
  closeViewer();
  document.querySelectorAll('.nav-btn').forEach(function (b) {
    var on = b.getAttribute('data-section') === name;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-section-panel]').forEach(function (s) {
    s.hidden = s.getAttribute('data-section-panel') !== name;
  });
  if (name === 'settings') renderSettings();
  if (name === 'announcements') renderAnnouncements();
  if (name === 'overview') renderOverview();
  if (window.OfficeTimeOff) window.OfficeTimeOff.show(name); // Time Off
}
document.querySelectorAll('.nav-btn').forEach(function (b) {
  b.addEventListener('click', function () { showSection(b.getAttribute('data-section')); });
});

/* ---------- in-app document viewer ---------- */
function fillViewerSign(d) {
  var slot = $('viewer-sign');
  if (!slot) return;
  slot.textContent = '';
  if (!d || !d.sign) return;
  if (!me) {
    slot.appendChild(el('span', 'need', 'Cannot tell who you are in Trello, so signing is off.'));
    return;
  }
  var mine = Docs.findSig(state.records, d.id, me.id, d.version);
  if (mine) {
    slot.appendChild(el('span', 'signed-note', '✓ You signed on ' + fmtStampTime(mine.at)));
    return;
  }
  if (!Docs.mustSign(d, me.id)) return;
  slot.appendChild(el('span', 'need', 'Signature needed'));
  var sb = el('button', 'ghost sign-btn', 'Sign');
  sb.type = 'button';
  sb.addEventListener('click', function () { openSign(d.id); });
  slot.appendChild(sb);
}

function openViewer(d) {
  if (!d) return;
  var preview = Docs.previewUrl(d.url);
  var pdf = preview ? null : Docs.dropboxPdfUrl(d.url);
  if (!preview && !pdf) {
    window.open(d.url, '_blank', 'noopener,noreferrer');
    return;
  }
  viewId = d.id;
  text($('viewer-title'), d.title);
  $('viewer-frame').title = d.title;
  $('viewer-frame').hidden = !!pdf;
  $('viewer-frame').src = preview || 'about:blank';
  PdfView.close();
  if (pdf) PdfView.open($('viewer-pdf'), pdf, d.url);
  var ext = $('viewer-external');
  ext.href = d.url;
  fillViewerSign(d);
  $('doc-viewer').hidden = false;
  $('main').classList.add('is-viewing');
  if (typeof t.sizeTo === 'function') { try { t.sizeTo('#app'); } catch (e) {} }
}

function closeViewer() {
  if (!viewId && $('doc-viewer') && $('doc-viewer').hidden) return;
  viewId = null;
  var frame = $('viewer-frame');
  if (frame) frame.src = 'about:blank';
  PdfView.close();
  if ($('doc-viewer')) $('doc-viewer').hidden = true;
  if ($('main')) $('main').classList.remove('is-viewing');
}

$('viewer-back').addEventListener('click', function () { closeViewer(); });

/* ---------- list ---------- */
function renderChips() {
  var wrap = $('chips');
  wrap.textContent = '';
  [''].concat(Docs.CATEGORIES).forEach(function (c) {
    var b = el('button', 'chip' + (catFilter === c ? ' is-active' : ''), c || 'All');
    b.type = 'button';
    b.addEventListener('click', function () { catFilter = c; renderChips(); renderList(); });
    wrap.appendChild(b);
  });
}

function sigLine(s, showTyped) {
  var who = s.memberName || s.typed;
  var line = who + ', ' + fmtStampTime(s.at);
  if (showTyped && s.typed && s.typed.toLowerCase() !== (s.memberName || '').toLowerCase()) line += ' (typed: ' + s.typed + ')';
  return line;
}

function signerAvatars(d) {
  var current = Docs.sigsOf(state.records, d.id, d.version).filter(function (s) {
    return Docs.mustSign(d, s.memberId);
  });
  if (!current.length) return null;
  var row = el('div', 'sig-avatars');
  current.forEach(function (s) {
    var who = s.memberName || s.typed || 'Someone';
    var when = fmtStampTime(s.at);
    var tip = who + ' signed: ' + when;
    var item = el('div', 'sig-person');
    item.title = tip;
    item.setAttribute('data-tip', tip);
    item.setAttribute('tabindex', '0');
    item.setAttribute('aria-label', tip);
    item.appendChild(avatarEl({ id: s.memberId, name: s.memberName || s.typed }));
    item.querySelectorAll('[title]').forEach(function (n) { n.removeAttribute('title'); });
    var mark = el('span', 'ack-check', '✓');
    mark.setAttribute('aria-hidden', 'true');
    item.appendChild(mark);
    var tipEl = el('span', 'sig-tip');
    tipEl.setAttribute('aria-hidden', 'true');
    tipEl.appendChild(document.createTextNode(who + ' signed:'));
    tipEl.appendChild(el('br'));
    tipEl.appendChild(document.createTextNode(when));
    item.appendChild(tipEl);
    row.appendChild(item);
  });
  return row;
}

function entry(d) {
  var box = el('div', 'entry');
  var top = el('div', 'entry-top');
  var main = el('div', 'e-main');
  var tr = el('div', 'e-titlerow');
  tr.appendChild(el('span', 'e-title', d.title));
  if (d.cat) tr.appendChild(el('span', 'badge', d.cat));
  if (d.sign && d.version > 1) tr.appendChild(el('span', 'badge ver', 'Version ' + d.version));
  main.appendChild(tr);
  if (d.desc) main.appendChild(el('div', 'e-desc', d.desc));
  var meta = 'Added ' + fmtDate(d.date);
  if (d.updated) meta += ' · Updated ' + fmtDate(d.updated);
  main.appendChild(el('div', 'e-meta', meta));
  if (d.sign && isAdmin()) {
    var av = signerAvatars(d);
    if (av) main.appendChild(av);
  }
  top.appendChild(main);

  var side = el('div', 'e-side');
  var btns = el('div', 'e-btns');
  if (d.sign) {
    var mine = me ? Docs.findSig(state.records, d.id, me.id, d.version) : null;
    if (!me) {
      btns.appendChild(el('span', 'need', 'Cannot tell who you are in Trello, so signing is off.'));
    } else if (!mine && Docs.mustSign(d, me.id)) {
      btns.appendChild(el('span', 'need', 'Signature needed'));
      var sb = el('button', 'ghost big sign-btn', 'Sign');
      sb.type = 'button';
      sb.addEventListener('click', function () { openSign(d.id); });
      btns.appendChild(sb);
    }
  }
  var open = el('a', 'primary big', 'Open');
  open.href = d.url; open.target = '_blank'; open.rel = 'noopener noreferrer';
  open.addEventListener('click', function (e) {
    if (Docs.previewUrl(d.url) || Docs.dropboxPdfUrl(d.url)) { e.preventDefault(); openViewer(d); }
  });
  btns.appendChild(open);
  side.appendChild(btns);
  if (d.sign && me) {
    var mine2 = Docs.findSig(state.records, d.id, me.id, d.version);
    if (mine2) side.appendChild(el('div', 'signed-note', '✓ You signed on ' + fmtStampTime(mine2.at)));
  }
  var icons = el('div', 'icon-row');
  icons.appendChild(iconBtn('', 'Edit', PEN, function () { openForm(d.id); }));
  icons.appendChild(iconBtn('del', 'Delete', TRASH, function () { askDelete(d.id); }));
  side.appendChild(icons);
  top.appendChild(side);
  box.appendChild(top);
  return box;
}

function renderList() {
  var list = $('list');
  list.textContent = '';
  var docs = Docs.docsOf(state.records);
  text($('side-count'), docs.length + (docs.length === 1 ? ' document' : ' documents'));
  var q = query.trim().toLowerCase();
  var shown = docs.filter(function (d) {
    if (catFilter && d.cat !== catFilter) return false;
    if (!q) return true;
    return (d.title + ' ' + d.desc + ' ' + d.cat).toLowerCase().indexOf(q) >= 0;
  });
  if (!shown.length) {
    var e = el('div', 'empty');
    e.appendChild(el('strong', null, docs.length ? 'No matching documents' : 'No documents yet'));
    e.appendChild(document.createTextNode(docs.length ? 'Try a different search.' : 'Click “+ Add document” to add the first one.'));
    list.appendChild(e);
  } else {
    shown.forEach(function (d) { list.appendChild(entry(d)); });
  }
  renderBanners();
  renderBulletins();
}

function renderBanners() {
  var cap = Docs.capacity(state);
  var ban = $('banner');
  if (state.cloudError) {
    showBanner('Office Hub could not move to office storage yet, so it is still using Trello and works as before. ' + Docs.saveErrorMessage(state.cloudError));
    if (ban) ban.className = 'banner is-full';
  } else if (state.missing > 0) showBanner(Docs.missingMessage());
  else if (cap.full) showBanner(Docs.needCardMessage(cap.nextTitle));
  else if (cap.warn && cap.google) showBanner('Office storage is ' + cap.percent + '% full. Room for about ' + cap.roomFor + ' more items.');
  else if (cap.warn) showBanner('Storage is ' + cap.percent + '% full. Soon you will need to add a card named “' + cap.nextTitle + '” to an open list (never archived).');
  else showBanner('');
}

/* ---------- settings ---------- */
function renderSettings() {
  var cap = Docs.capacity(state);
  var google = !!(state && state.google);
  var fill = $('meter-fill');
  fill.style.width = Math.max(2, cap.percent) + '%';
  fill.classList.toggle('is-warn', cap.warn || cap.full);
  text($('meter-text'), Docs.storageLineText(cap));
  text($('meter-room'), 'Room for about ' + cap.roomFor + ' more documents, signatures, or announcements.');
  if ($('meter-cards')) {
    $('meter-cards').hidden = google;
    if (!google) {
      text($('meter-cards'), state.cardIds.length
        ? 'Storage cards found: ' + state.cardNames.join('; ')
        : 'No storage cards yet. They are only needed when this board-level space fills up. Then add a card named “' + cap.nextTitle + '”.');
    }
  }
  if ($('storage-card-note')) $('storage-card-note').hidden = google;
  text($('ver'), Docs.ASSET_VERSION);
  if (window.OfficeCloud && OfficeCloud.showInfo) OfficeCloud.showInfo('Version 42 (' + Docs.ASSET_VERSION + ')');   // v42: App information box
  if ($('about-text')) {
    text($('about-text'), google
      ? 'Documents open from their shared links. Titles, links, signatures, and announcements are kept in office storage, and only people with access to this board can open them. Staff see only their own signature and acknowledgements. That is hidden from view, not encrypted.'
      : 'Documents open from their shared links. This app only keeps the titles, links, signatures, and announcements, and stores them on this Trello board. Staff see only their own signature and acknowledgements. That is hidden from view, not encrypted: someone technical with board access could read the raw Trello data.');
  }

  var actions = $('admin-actions');
  actions.textContent = '';
  var stored = state.admin;
  var adminNow = isAdmin();
  var msg;
  if (adminNow) msg = 'You are the document admin. Only you can see who has signed, mark a document as updated, and delete a document that has signatures.';
  else if (stored) msg = 'The document admin is ' + (stored[1] || 'set') + '. You can see and sign documents, but only the admin sees who has signed.';
  else msg = 'No document admin is set yet. The admin is the person who sees who has signed. Calvin should set this first.';
  if (stored && adminNow && stored[0] !== (me && me.id)) msg += ' (Admin on file: ' + (stored[1] || 'someone else') + '.)';
  text($('admin-text'), msg);

  function adminBtn(label, cls, pair, doneMsg) {
    var b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', function () {
      if (isBusy(b)) return;
      withDots(b, Docs.mutate(t, function (recs) { return recs; }, function () { return pair; }).then(function (s) {
        state = s; renderAll(); renderSettings(); toast(doneMsg);
      })).catch(function (err) { toast(Docs.saveErrorMessage(err)); });
    });
    actions.appendChild(b);
  }
  if (me && !stored) adminBtn('Make me the document admin', 'primary', [me.id, me.name], 'You are now the admin');
  else if (me && Docs.nameMatchesAdmin(me) && (!stored || stored[0] !== me.id)) adminBtn('Take over as admin', 'primary', [me.id, me.name], 'You are now the admin');
  else if (me && stored && stored[0] === me.id) adminBtn('Step down as admin', 'ghost', null, 'Admin cleared');

  renderStaffEmailSettings();
  renderDemoRemovalCard();
  renderSettingsForRole(); // staff see only their own items
}
/* Settings is for everyone. Staff see their Outlook calendar link and their own announcement email;
   administrators also see the office-wide settings. */
function renderSettingsForRole() {
  var admin = isAdmin();
  document.querySelectorAll('[data-section-panel="settings"] [data-admin-only]').forEach(function (n) { n.hidden = !admin; });
  text($('settings-sub'), admin ? 'Your calendar link, plus office-wide settings for administrators.' : 'Your Outlook calendar link and your notification email.');
  var card = $('my-email-card');
  if (!card) return;
  card.hidden = !me; // v16: shown to staff and admins
  ppLoad(false);     // v19: phone notification settings (card stays hidden unless the phone add-on answers)
  if (card.hidden) return;
  var cur = splitEmail(staffEmailOf(me.id));
  $('my-email-local').value = cur.kind === 'legis' ? cur.local : '';
  text($('my-email-current'), cur.kind === 'legis' ? 'Saved: ' + cur.email : cur.kind === 'other' ? 'Saved now: ' + cur.email + '. Save your office address above to replace it.' : 'No email saved yet.');
  text($('my-email-error'), '');
}
(function bindMyEmail() {
  var form = $('my-email-form');
  if (!form) return;
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var input = $('my-email-local'), err = $('my-email-error'), btn = $('my-email-save');
    var v = validateLocalPart(input.value);
    if (v.error) { text(err, v.error); input.focus(); return; }
    text(err, '');
    if (isBusy(btn)) return;
    withDots(btn, saveStaffEmail(me.id, v.email, false).then(function (res) {
      if (!res || !res.ok) { text(err, 'Could not save your email. Try again.'); return; }
      toast('Email saved');
      renderSettingsForRole();
    })).catch(function () { text(err, 'Could not save your email. Try again.'); });
  });
  var sysBtn = $('sysadmin-open');
  if (sysBtn) sysBtn.addEventListener('click', function () { window.open('https://callahan-office.calvin-callahan.workers.dev/administrator', '_blank', 'noopener,noreferrer'); });
  var link = $('to-admin-link');
  if (link) link.addEventListener('click', function () { showSection('to-settings'); });
})();

/* ---------- v19: phone notification settings (read and saved by the phone add-on in the Office Budget email script) ---------- */
var PP = { view: null, loaded: 0, dirty: false, busy: false, tried: false };
var PP_EVENTS = [
  { k: 'ann', label: 'New announcements' },
  { k: 'req', label: 'Time off requests waiting for approval', admin: true },
  { k: 'dec', label: 'Time off approved or not approved' },
  { k: 'ovr', label: 'Time off an admin enters for you' },
  { k: 'rem', label: 'Reminders (time off tomorrow, please read)' }
];
var PP_LEVELS = { regular: 'Regular', urgent: 'Urgent', silent: 'Silent' };
function ppCall(payload) {
  if (!me || typeof OfficeCloud === 'undefined' || !OfficeCloud.getConfig) return Promise.resolve(null);
  return OfficeCloud.getConfig(t).then(function (cfg) {
    if (!cfg || !OfficeCloud.isOn(cfg) || !cfg.u || !cfg.s) return null;
    payload.a = 'hub.prefs'; payload.key = cfg.s; payload.actorId = me.id;
    // The "OFFICEPHONE1:" start means the script treats this as a phone-add-on request only; without the add-on it is ignored.
    return (OfficeCloud.fetchFor ? OfficeCloud.fetchFor(cfg.u, payload, { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: 'OFFICEPHONE1:' + JSON.stringify(payload) }) : fetch(cfg.u, { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: 'OFFICEPHONE1:' + JSON.stringify(payload) }))   // v38
      .then(function (r) { return r.text(); }).then(function (txt) { try { return JSON.parse(txt); } catch (e) { return null; } }).catch(function () { return null; });
  }).catch(function () { return null; });
}
function ppOpt(v, label, cur) { var o = el('option', null, label); o.value = v; if (v === cur) o.selected = true; return o; }
function ppRender() {
  var card = $('push-prefs-card'), dcard = $('push-defaults-card');
  if (!card || !dcard) return;
  var v = PP.view, ok = !!(v && v.ok && me);
  card.hidden = !ok; dcard.hidden = !(ok && v.admin);
  if (!ok) return;
  var admin = !!v.admin, allow = !!v.allow;
  text($('pp-intro'), (v.devices ? 'Notifications are on for your phone. ' : 'Notifications are not on for your phone yet: open the Office Hub app on your phone, tap the gear, then Turn on notifications. ') +
    (allow ? 'Choose what you get below.' : 'Your office admin set these for everyone, so they can’t be changed here.'));
  if (!PP.dirty) {
    var rows = $('pp-rows'); rows.textContent = '';
    PP_EVENTS.forEach(function (ev) {
      if (ev.admin && !admin) return;
      if (!v.defaults[ev.k]) return;   // older Phone Addon: no such alert
      var d = v.defaults[ev.k], mine = v.mine[ev.k] || {}, cur = '';
      if (mine.on === false) cur = 'off'; else if (mine.lvl) cur = mine.lvl; else if (mine.on === true) cur = d.lvl;
      var row = el('div', 'pp-row'), lab = el('label', null, ev.label); lab.setAttribute('for', 'pp-' + ev.k);
      var sel = el('select'); sel.id = 'pp-' + ev.k; sel.disabled = !allow; sel.dataset.ev = ev.k;
      sel.appendChild(ppOpt('', 'Office default (' + (d.on ? PP_LEVELS[d.lvl] : 'Off') + ')', cur));
      sel.appendChild(ppOpt('off', 'Off', cur)); Object.keys(PP_LEVELS).forEach(function (k) { sel.appendChild(ppOpt(k, PP_LEVELS[k], cur)); });
      sel.addEventListener('change', function () { PP.dirty = true; });
      row.appendChild(lab); row.appendChild(sel); rows.appendChild(row);
    });
    $('pp-qh').checked = !!v.mine.qh; $('pp-qf').value = v.mine.qf || '21:00'; $('pp-qt').value = v.mine.qt || '07:00';
    ['pp-qh', 'pp-qf', 'pp-qt'].forEach(function (id) { $(id).disabled = !allow; });
    $('pp-quiet-wrap').hidden = false;
  }
  $('pp-save').disabled = !allow; $('pp-reset').disabled = !allow;
  if (admin) {
    var dr = $('pd-rows'); if (!PP.dDirty) {
      dr.textContent = '';
      PP_EVENTS.forEach(function (ev) {
        if (!v.defaults[ev.k]) return;
        var d = v.defaults[ev.k], cur = d.on ? d.lvl : 'off';
        var row = el('div', 'pp-row'), lab = el('label', null, ev.label); lab.setAttribute('for', 'pd-' + ev.k);
        var sel = el('select'); sel.id = 'pd-' + ev.k; sel.dataset.ev = ev.k;
        sel.appendChild(ppOpt('off', 'Off', cur)); Object.keys(PP_LEVELS).forEach(function (k) { sel.appendChild(ppOpt(k, PP_LEVELS[k], cur)); });
        sel.addEventListener('change', function () { PP.dDirty = true; });
        row.appendChild(lab); row.appendChild(sel); dr.appendChild(row);
      });
      $('pd-allow').checked = !!v.allow;
    }
  }
}
function ppLoad(force) {
  if (!me) return;
  if (!force && PP.tried && Date.now() - PP.loaded < 20000) { ppRender(); return; }
  PP.tried = true; PP.loaded = Date.now();
  ppCall({ op: 'get' }).then(function (res) { PP.view = (res && res.ok) ? res : null; ppRender(); });
}
function ppSend(payload, btn, errId, done) {
  if (PP.busy) return; PP.busy = true; text($(errId), '');
  withDots(btn, ppCall(payload).then(function (res) {
    if (res && res.ok) { PP.view = res; done(); ppRender(); toast('Saved'); return; }
    text($(errId), res && res.code === 'LOCKED_BY_ADMIN' ? 'Your office admin set these for everyone.' : 'Could not save. Try again.');
  })).catch(function () { text($(errId), 'Could not save. Try again.'); }).then(function () { PP.busy = false; });
}
(function bindPushPrefs() {
  if (!$('pp-save')) return;
  $('pp-save').addEventListener('click', function () {
    var prefs = {};
    PP_EVENTS.forEach(function (ev) {
      var sel = $('pp-' + ev.k); if (!sel) return;
      var v = sel.value; prefs[ev.k] = v === '' ? null : (v === 'off' ? { on: false } : { on: true, lvl: v });
    });
    prefs.qh = $('pp-qh').checked; prefs.qf = $('pp-qf').value || '21:00'; prefs.qt = $('pp-qt').value || '07:00';
    ppSend({ op: 'set', prefs: prefs }, $('pp-save'), 'pp-error', function () { PP.dirty = false; });
  });
  $('pp-reset').addEventListener('click', function () {
    var prefs = {}; PP_EVENTS.forEach(function (ev) { prefs[ev.k] = null; }); prefs.qh = false;
    ppSend({ op: 'set', prefs: prefs }, $('pp-reset'), 'pp-error', function () { PP.dirty = false; });
  });
  $('pp-qh').addEventListener('change', function () { PP.dirty = true; });
  $('pp-qf').addEventListener('change', function () { PP.dirty = true; });
  $('pp-qt').addEventListener('change', function () { PP.dirty = true; });
  $('pd-save').addEventListener('click', function () {
    var d = { allow: $('pd-allow').checked };
    PP_EVENTS.forEach(function (ev) { if (!$('pd-' + ev.k)) return; var v = $('pd-' + ev.k).value; d[ev.k] = v === 'off' ? { on: false } : { on: true, lvl: v }; });
    ppSend({ op: 'setDefaults', defaults: d }, $('pd-save'), 'pd-error', function () { PP.dDirty = false; PP.dirty = false; });
  });
  $('pd-allow').addEventListener('change', function () { PP.dDirty = true; });
})();

/* ---------- v19: background refresh (announcements appear without reloading) ---------- */
var POLL = { busy: false, last: Date.now() };
function pollEditing() {
  var ids = ['form-overlay', 'sign-overlay', 'bull-form-overlay', 'task-overlay', 'confirm-overlay', 'staff-email-overlay', 'to-ov', 'ann5-overlay', 'sig5-overlay'];
  for (var i = 0; i < ids.length; i++) { var n = $(ids[i]); if (n && !n.hidden) return true; }
  var a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
  return !!(document.querySelector('[data-busy="1"]') || PP.dirty || PP.dDirty);
}
function unackedIds(s) { return me && s ? Docs.unackedBulletins(s.records, me.id).map(function (b) { return b.id; }) : []; }
function pollNow(force) {
  if (document.hidden || POLL.busy || !state || !me || store.mode() !== 'google') return;
  if (!force && Date.now() - POLL.last < 20000) return;
  if (pollEditing()) return;
  POLL.busy = true; POLL.last = Date.now();
  store.load().then(function (s) {
    if (!s || pollEditing()) return;                                   // started typing while it loaded: leave everything alone
    if (JSON.stringify([s.records, s.admin]) === JSON.stringify([state.records, state.admin])) return;
    var before = unackedIds(state), added = unackedIds(s).filter(function (id) { return before.indexOf(id) < 0; });
    var popOpen = !$('bulletin-overlay').hidden, curId = popOpen && popQueue[popIndex] ? popQueue[popIndex].id : '';
    if (added.length && !popOpen) { skipPop = false; popShown = false; }  // the existing popup shows the new announcement
    refresh(s);
    if (added.length && popOpen) {                                      // popup already open: add the new one to the end of it
      popQueue = Docs.unackedBulletins(state.records, me.id);
      var at = -1; popQueue.forEach(function (b, i) { if (b.id === curId) at = i; });
      popIndex = at >= 0 ? at : 0; showPop();
    }
    if (!$('settings-sub') || !document.querySelector('[data-section-panel="settings"]:not([hidden])')) return;
    renderSettings();
  }).catch(function () {}).then(function () { POLL.busy = false; });
}
setInterval(function () { pollNow(false); if (window.OfficeTimeOff && window.OfficeTimeOff.refresh) window.OfficeTimeOff.refresh(false); }, 45000);
document.addEventListener('visibilitychange', function () { if (!document.hidden) { pollNow(false); if (window.OfficeTimeOff && window.OfficeTimeOff.refresh) window.OfficeTimeOff.refresh(false); } });
window.addEventListener('focus', function () { pollNow(false); });

/* ---------- staff announcement emails + member purge ---------- */
function staffEmailOf(id) {
  return (id && staffEmails && staffEmails[id]) ? String(staffEmails[id]) : '';
}
function splitEmail(email) {
  var e = String(email || '').trim();
  var d = LEGIS_DOMAIN;
  if (e.length > d.length && e.slice(-d.length).toLowerCase() === d) {
    return { kind: 'legis', local: e.slice(0, e.length - d.length), email: e };
  }
  if (e) return { kind: 'other', email: e };
  return { kind: 'empty' };
}
function validateLocalPart(local) {
  var s = String(local == null ? '' : local).trim();
  if (!s) return { error: 'Enter the part before @legis.wisconsin.gov.' };
  if (/\s/.test(s) || s.indexOf('@') !== -1) return { error: 'Enter only the part before the @, with no spaces.' };
  if (!/^[A-Za-z0-9._%+-]+$/.test(s)) return { error: 'That does not look like a valid email name.' };
  return { email: s + LEGIS_DOMAIN };
}
function validateFullEmail(email) {
  var s = String(email == null ? '' : email).trim();
  if (!s || /\s/.test(s) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    return { error: 'Enter a valid email address.' };
  }
  return { email: s };
}
function applyStaffEmailResult(res) {
  if (res && res.ok && res.emails && typeof res.emails === 'object') staffEmails = res.emails;
}
function staffEmailApiThen(fn) {
  if (window.__staffEmailApi) return Promise.resolve().then(function () { return fn(window.__staffEmailApi); });
  if (typeof OfficeCloud === 'undefined' || !OfficeCloud.getConfig) return Promise.resolve(null);
  return OfficeCloud.getConfig(t).then(function (cfg) {
    if (!cfg || !OfficeCloud.isOn(cfg) || !cfg.u || !cfg.s) return null;
    var url = cfg.u;
    var key = cfg.s;
    var api = {
      get: function (opts) {
        return Docs.postOfficeRequest(url, { mode: 'hubstaffemails', key: key, actorId: opts.actorId, admin: !!opts.admin });
      },
      save: function (opts) {
        return Docs.postOfficeRequest(url, {
          mode: 'hubstaffemailsave', key: key, actorId: opts.actorId, admin: !!opts.admin,
          memberId: opts.memberId, email: opts.email || ''
        });
      },
      prune: function (opts) {
        return Docs.postOfficeRequest(url, {
          mode: 'hubmemberpurge', key: key, actorId: opts.actorId, admin: true,
          memberIds: opts.memberIds || [], members: opts.members || []
        });
      }
    };
    return fn(api);
  }).catch(function () { return null; });
}
function loadStaffEmails() {
  if (!me) return Promise.resolve();
  return staffEmailApiThen(function (api) {
    if (!api) return null;
    return api.get({ actorId: me.id, admin: isAdmin() });
  }).then(function (res) {
    if (res && res.ok) applyStaffEmailResult(res);
  }).catch(function () {});
}
function saveStaffEmail(memberId, email, isAdminSave) {
  return staffEmailApiThen(function (api) {
    if (!api) return { ok: false, code: 'NO_SCRIPT' };
    return api.save({ actorId: me && me.id, admin: !!isAdminSave, memberId: memberId, email: email || '' });
  }).then(function (res) {
    if (res && res.ok) {
      if (!email) delete staffEmails[memberId];
      else staffEmails[memberId] = email;
    }
    return res || { ok: false };
  });
}
function emailSplitRow(localValue) {
  var split = el('div', 'email-split');
  var input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.value = localValue || '';
  input.setAttribute('aria-label', 'The part before @legis.wisconsin.gov');
  var domain = el('span', 'email-domain', LEGIS_DOMAIN);
  domain.setAttribute('aria-hidden', 'true');
  split.appendChild(input);
  split.appendChild(domain);
  split._input = input;
  return split;
}
function staffEmailRow(m) {
  var row = el('div', 'staff-email-row');
  row.appendChild(el('div', 'staff-email-name', m.name || 'Member'));
  var parsed = splitEmail(staffEmailOf(m.id));
  var err = el('div', 'error');
  var actions = el('div', 'row-actions');
  var otherInput = null;
  var split = null;
  if (parsed.kind === 'other') {
    var field = el('div', 'field');
    var lab = document.createElement('label');
    lab.textContent = 'Email (not a legis.wisconsin.gov address)';
    otherInput = document.createElement('input');
    otherInput.type = 'text';
    otherInput.autocomplete = 'off';
    otherInput.spellcheck = false;
    otherInput.value = parsed.email;
    field.appendChild(lab);
    field.appendChild(otherInput);
    row.appendChild(field);
  } else {
    split = emailSplitRow(parsed.kind === 'legis' ? parsed.local : '');
    row.appendChild(split);
  }
  row.appendChild(err);
  function onSave(btn) {
    if (isBusy(btn)) return;
    var v;
    if (otherInput) v = validateFullEmail(otherInput.value);
    else v = validateLocalPart(split._input.value);
    if (v.error) { text(err, v.error); return; }
    text(err, '');
    withDots(btn, saveStaffEmail(m.id, v.email, true).then(function (res) {
      if (!res || !res.ok) { text(err, 'Could not save that email. Try again.'); throw new Error('save'); }
      toast('Email saved');
      renderStaffEmailSettings();
    })).catch(function () {});
  }
  function onDelete(btn) {
    if (isBusy(btn)) return;
    text(err, '');
    withDots(btn, saveStaffEmail(m.id, '', true).then(function (res) {
      if (!res || !res.ok) { text(err, 'Could not delete that email. Try again.'); throw new Error('del'); }
      toast('Email removed');
      renderStaffEmailSettings();
    })).catch(function () {});
  }
  actions.appendChild(textAct('Save', '', function (ev) { onSave(ev.currentTarget); }));
  if (parsed.kind !== 'empty') {
    actions.appendChild(textAct('Delete', 'del', function (ev) { onDelete(ev.currentTarget); }));
  }
  row.appendChild(actions);
  return row;
}
function renderStaffEmailSettings() {
  var card = $('staff-emails-card');
  if (!card) return;
  var show = isAdmin();
  card.hidden = !show;
  if (!show) return;
  var list = $('staff-emails-list');
  if (!list) return;
  list.textContent = '';
  (members || []).forEach(function (m) { list.appendChild(staffEmailRow(m)); });
}
function renderDemoRemovalCard() {
  var card = $('demo-removal-card');
  if (!card) return;
  var info = window.__demoRemoval;
  if (!info || !isAdmin()) { card.hidden = true; return; }
  card.hidden = false;
  var gone = $('demo-removal-gone');
  var kept = $('demo-removal-kept');
  if (gone) text(gone, info.gone || '');
  if (kept) text(kept, info.kept || '');
}
function runMemberPurge(keepMembers) {
  var list = keepMembers || members || [];
  var ids = list.map(function (m) { return m && m.id; }).filter(Boolean);
  if (!ids.length) return Promise.resolve();   // v24: never clean up against an empty people list
  if (state && state.google) {
    return staffEmailApiThen(function (api) {
      if (!api || !api.prune) return null;
      return api.prune({ actorId: me && me.id, memberIds: ids, members: list });
    }).then(function (res) {
      if (res && res.ok) applyStaffEmailResult(res);
      return store.load().then(function (s) { state = s; });
    }).catch(function () {});
  }
  var local = Docs.purgeMemberPersonalData(state.records || [], state.admin, ids, list);
  var after = Promise.resolve();
  if (local.changed) {
    after = Docs.mutate(t, function (recs, fresh) {
      return Docs.purgeMemberPersonalData(recs, fresh.admin, ids, list).records;
    }, function () { return local.admin; }).then(function (s) { state = s; });
  }
  return after.then(function () {
    return staffEmailApiThen(function (api) {
      if (!api || !api.prune) return null;
      return api.prune({ actorId: me && me.id, memberIds: ids, members: list });
    });
  }).then(function (res) {
    if (res && res.ok) applyStaffEmailResult(res);
  }).catch(function () {});
}
function setStaffEmailPromptOpen(open) {
  staffEmailPromptOpen = !!open;
  var overlay = $('staff-email-overlay');
  var app = $('app');
  if (overlay) overlay.hidden = !open;
  if (app) {
    if (open) {
      app.classList.add('is-email-locked');
      app.setAttribute('inert', '');
      app.setAttribute('aria-hidden', 'true');
    } else {
      app.classList.remove('is-email-locked');
      app.removeAttribute('inert');
      app.removeAttribute('aria-hidden');
    }
  }
  if (open) {
    var input = $('staff-email-local');
    var err = $('staff-email-error');
    if (err) text(err, '');
    if (input) { input.value = ''; setTimeout(function () { try { input.focus(); } catch (e) {} }, 0); }
  }
}
function maybePromptStaffEmail() {
  if (!me || staffEmailOf(me.id)) return;
  staffEmailApiThen(function (api) { return api; }).then(function (api) {
    if (!api) return;
    if (staffEmailOf(me.id) || staffEmailPromptOpen) return;
    setStaffEmailPromptOpen(true);
  }).catch(function () {});
}
(function bindStaffEmailPrompt() {
  var form = $('staff-email-form');
  var overlay = $('staff-email-overlay');
  if (!form || !overlay) return;
  overlay.addEventListener('click', function (ev) { ev.stopPropagation(); });
  form.addEventListener('click', function (ev) { ev.stopPropagation(); });
  document.addEventListener('keydown', function (ev) {
    if (!staffEmailPromptOpen) return;
    if (ev.key === 'Escape' || ev.key === 'Esc') {
      ev.preventDefault();
      ev.stopPropagation();
    }
  }, true);
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var input = $('staff-email-local');
    var err = $('staff-email-error');
    var v = validateLocalPart(input && input.value);
    if (v.error) { if (err) text(err, v.error); if (input) input.focus(); return; }
    if (err) text(err, '');
    var btn = $('staff-email-save');
    if (isBusy(btn)) return;
    withDots(btn, saveStaffEmail(me.id, v.email, isAdmin()).then(function (res) {
      if (!res || !res.ok) { if (err) text(err, 'Could not save your email. Try again.'); throw new Error('save'); }
      setStaffEmailPromptOpen(false);
      toast('Email saved');
      if (isAdmin()) renderStaffEmailSettings();
      popShown = false;
      renderBulletins();
    })).catch(function () {});
  });
})();

/* ---------- storage plumbing ---------- */
function guardWrite() {
  if (!canWrite) { toast('You do not have permission to change this board.'); return false; }
  return true;
}
function refresh(s) {
  state = s;
  renderAll();
  if (viewId) {
    var d = null;
    Docs.docsOf(state.records).forEach(function (x) { if (x.id === viewId) d = x; });
    if (d) fillViewerSign(d);
    else closeViewer();
  }
}
function renderAll() { renderList(); renderAnnouncements(); renderOverviewAnn(); renderTodo(); }

/* ---------- v16: Overview (availability | private to-do list, announcements below) ---------- */
/* v17: the to-do list is generated, not typed by staff. It lists documents the member must sign, live
   announcements they still need to acknowledge, and to-dos an admin assigned to them. Sign/acknowledge items
   check off on their own; an assigned to-do is checked off by the person it is assigned to.
   Assigned to-dos are office-wide and saved with the Time Off data in the Hub's office storage. */
var taskEditId = null;
function tasks() { return (window.OfficeTimeOff && window.OfficeTimeOff.tasks) ? window.OfficeTimeOff.tasks() : []; }
function tasksSave(a) {
  if (!window.OfficeTimeOff || !window.OfficeTimeOff.setTasks) return false;
  return window.OfficeTimeOff.setTasks(a);
}
function memberById(id) { var m = null; (members || []).forEach(function (x) { if (x.id === id) m = x; }); return m || { id: id, name: 'Member' }; }
function fmtDue(due) {
  if (!due) return '';
  var p = due.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2]);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
function isOverdue(due) { if (!due) return false; var t = new Date(); var ts = t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); return due < ts; }
/* v29: Trello cards assigned to the signed-in person show in their to-do list (read-only; they leave the list when completed, archived or deleted in Trello) */
var myCards = [];
var doneListId = '';
function trelloAuthed(rest) {
  return Promise.resolve(rest.isAuthorized()).then(function (ok) { return ok ? true : Promise.resolve(rest.authorize({ scope: 'read,write', expiration: 'never' })).then(function () { return Promise.resolve(rest.isAuthorized()); }); });
}
/* v31: a to-do that has its own Trello card leaves the Assigned list as soon as the card is finished (marked complete on the board) */
function dropFinishedCardTasks(ids) {
  var all = tasks(); if (!all.length || !ids.length) return;
  var keep = all.filter(function (k) { return !(k.cardId && ids.indexOf(k.cardId) >= 0); });
  if (keep.length !== all.length) { tasksSave(keep); renderTodo(); }
}
function reconcileCardTasks(raw, names) {
  var mine = tasks().filter(function (k) { return k.cardId; }); if (!mine.length || !raw.length) return;   // an empty answer from Trello never removes anything
  var byId = {}; raw.forEach(function (c) { if (c && c.id) byId[c.id] = c; });
  var gone = [];
  mine.forEach(function (k) {
    var c = byId[k.cardId];
    if (!c || c.closed || c.dueComplete) gone.push(k.cardId);   // finished, archived or deleted on the board (completed cards get archived, so they no longer appear); an empty answer from Trello is ignored above
  });
  dropFinishedCardTasks(gone);
}
/* v32: ticking a card off asks the office server to mark it complete (so staff never see a Trello Allow prompt, and the Administrator's Activity log records who did it).
   If the server cannot do it, the old way (Trello Allow, then mark it here) still works. */
function serverCardDone(card) {
  if (!me || !me.id || typeof OfficeCloud === 'undefined' || !OfficeCloud.getConfig) return Promise.resolve(null);
  return OfficeCloud.getConfig(t).then(function (cfg) {
    if (!cfg || !OfficeCloud.isOn(cfg) || !cfg.u || !cfg.s) return null;
    var url; try { url = new URL('/card-done', cfg.u).href; } catch (e) { return null; }
    return fetch(url, { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: cfg.s, card: card.id, member: me.id }) })
      .then(function (r) { return r.json(); }).catch(function () { return null; });
  }).catch(function () { return null; });
}
function completeCard(card) {
  return serverCardDone(card).then(function (r) { return (r && r.ok) ? true : completeCardViaTrello(card); });
}
function completeCardViaTrello(card) {
  var rest = (typeof t.getRestApi === 'function') ? t.getRestApi() : null;
  if (!rest) return Promise.reject(new Error('no rest'));
  return trelloAuthed(rest).then(function (ok) {
    if (!ok) throw new Error('not allowed');
    return Promise.resolve(rest.getToken());
  }).then(function (token) {
    var q = 'dueComplete=true' + (card.due ? '' : '&due=' + encodeURIComponent(new Date().toISOString().replace(/\.\d{3}Z$/, '.042Z'))); // the .042 marks a due date the Hub added only so Trello can mark the card complete; it is never shown // Trello can only mark a card complete if it has a due date, so a card without one gets today as its due date
    return fetch('https://api.trello.com/1/cards/' + encodeURIComponent(card.id) + '?key=' + TRELLO_KEY + '&token=' + encodeURIComponent(token) + '&' + q, { method: 'PUT' }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); });
  });
}
/* v30: assigning a to-do also makes a Trello card: title, note as description, due date, link (attachment and in the description), the people on the card and an optional Priority (Trello Custom Fields) */
function tkUrl(v) { return v && typeof v === 'object' ? String(v.url || '') : String(v || ''); }   // older to-dos saved the link as an object
function trelloApi(token, method, path, body) {
  var url = 'https://api.trello.com/1/' + path + (path.indexOf('?') > 0 ? '&' : '?') + 'key=' + TRELLO_KEY + '&token=' + encodeURIComponent(token);
  var init = { method: method };
  if (body) { init.headers = { 'Content-Type': 'application/json' }; init.body = JSON.stringify(body); }
  return fetch(url, init).then(function (r) { if (!r.ok) throw new Error('Trello ' + r.status); return r.json(); });
}
function taskDueIso(d) { var p = String(d || '').split('-'); if (p.length !== 3) return ''; var x = new Date(+p[0], +p[1] - 1, +p[2], 17, 0, 0, 0); return isNaN(x.getTime()) ? '' : x.toISOString(); }
function savePriority(cardId, prio) {
  var tries = 0, why = '';
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function attempt() {
    tries++;
    return Promise.resolve().then(function () { return t.set(cardId, 'shared', 'prio', prio); })
      .then(function () { return t.get(cardId, 'shared', 'prio'); })
      .then(function (v) { if (v === prio) return { ok: true, why: '' }; why = 'Trello did not confirm it'; return again(); })
      .catch(function (e) { why = String((e && (e.message || e.name)) || e || 'error').slice(0, 80); return again(); });
  }
  function again() { return tries >= 5 ? { ok: false, why: why } : wait(1800).then(attempt); }
  return attempt();
}
function createTaskCard(task, prio) {
  var rest = (typeof t.getRestApi === 'function') ? t.getRestApi() : null;
  if (!rest) return;
  var token, boardId, cardId = '', prioOk = true, prioWhy = '';
  return trelloAuthed(rest).then(function (ok) {
    if (!ok) throw new Error('not allowed');
    return Promise.resolve(rest.getToken());
  }).then(function (tk) {
    token = tk;
    var ctx = (typeof t.getContext === 'function') ? t.getContext() : {};
    boardId = ctx && ctx.board;
    if (!boardId) throw new Error('no board');
    return trelloApi(token, 'GET', 'boards/' + encodeURIComponent(boardId) + '/lists?filter=open&fields=name');
  }).then(function (ls) {
    ls = Array.isArray(ls) ? ls : [];
    var pick = null;
    ls.forEach(function (l) { if (!pick && /^\s*to[\s-]*do( list)?\s*$/i.test(l.name || '')) pick = l; });
    if (!pick) ls.forEach(function (l) { if (!pick && /to[\s-]*do/i.test(l.name || '')) pick = l; });
    if (!pick) pick = ls[0];
    if (!pick) throw new Error('no list');
    var tu = tkUrl(task.url);
    var desc = (task.note || '') + (tu ? ((task.note ? '\n\n' : '') + 'Link: ' + tu) : '');
    var body = { idList: pick.id, name: task.title, desc: desc, idMembers: (task.assignees || []).join(','), pos: 'top' };
    var due = taskDueIso(task.due); if (due) body.due = due;
    return trelloApi(token, 'POST', 'cards', body);
  }).then(function (c) {
    cardId = c.id;
    var steps = [];
    var have = (c.idMembers || []).slice();   // Trello sometimes keeps only some of a list of people sent with a new card, so add anyone it missed one by one
    (task.assignees || []).forEach(function (mid) {
      if (have.indexOf(mid) >= 0) return;
      steps.push(trelloApi(token, 'POST', 'cards/' + encodeURIComponent(cardId) + '/idMembers', { value: mid }).catch(function () { return trelloApi(token, 'POST', 'cards/' + encodeURIComponent(cardId) + '/idMembers', { value: mid }).catch(function () {}); }));
    });
    if (tkUrl(task.url)) steps.push(trelloApi(token, 'POST', 'cards/' + encodeURIComponent(cardId) + '/attachments', { url: tkUrl(task.url), name: task.title }).catch(function () {}));
    if (prio) steps.push(savePriority(cardId, prio).then(function (r) { prioOk = r.ok; prioWhy = r.why; }));   // our own priority (shows as a badge on the card); retried because Trello can take a few seconds to know a card made through its back door
    return Promise.all(steps).then(function () { try { fetch('https://callahan-office.calvin-callahan.workers.dev/prio-sort', { method: 'POST', mode: 'no-cors', body: '{"ping":1}' }).catch(function () {}); } catch (e) {} return c; });   // the office server sorts the lists right away
  }).then(function (c) {
    var all = tasks(); all.forEach(function (k) { if (k.id === task.id) { k.cardId = c.id; k.cardUrl = c.shortUrl || c.url || ''; if (prio) k.prio = prio; } });
    tasksSave(all); renderTodo(); loadMyCards();
    toast(prio && !prioOk ? 'Trello card made, but the priority could not be saved on it' + (prioWhy ? ' (' + prioWhy + ')' : '') + '. Use the Priority button inside the card.' : 'Trello card made');
  }).catch(function (e) {
    toast('To-do saved, but the Trello card could not be made (' + String(e && e.message || 'error') + ').');
  });
}
function localDay(iso) { var d = new Date(iso); if (isNaN(d.getTime())) return ""; return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
var PRIO_RANK = { High: 1, Medium: 2, Low: 3 };
function loadMyCards() {
  if (!me || !me.id || !t || typeof t.cards !== "function") return Promise.resolve();
  var cards = Promise.resolve().then(function () { return t.cards("id", "name", "closed", "members", "due", "dueComplete", "url", "idList"); }).catch(function () { return []; });
  var lists = Promise.resolve().then(function () { return typeof t.lists === "function" ? t.lists("id", "name") : []; }).catch(function () { return []; });
  return Promise.all([cards, lists]).then(function (r) {
    var names = {}; (Array.isArray(r[1]) ? r[1] : []).forEach(function (l) { if (l && l.id) names[l.id] = l.name; });
    reconcileCardTasks(Array.isArray(r[0]) ? r[0] : [], names);
    var skip = (state && state.cardIds) || [];
    doneListId = '';
    (Array.isArray(r[1]) ? r[1] : []).forEach(function (l) { if (l && l.id && /^\s*(done|completed?|finished)\s*$/i.test(l.name || '') && !doneListId) doneListId = l.id; });
    var out = [];
    (Array.isArray(r[0]) ? r[0] : []).forEach(function (c) {
      if (!c || c.closed || c.dueComplete || skip.indexOf(c.id) >= 0) return;
      var ids = (c.members || []).map(function (m) { return m && (m.id || m); }).concat(c.idMembers || []);
      if (ids.indexOf(me.id) < 0) return;
      var ln = names[c.idList] || "";
      if (/^\s*(done|completed?|finished)\s*$/i.test(ln)) return;
      out.push({ id: c.id, name: c.name || "Untitled card", due: (c.due && !/\.042Z$/.test(c.due)) ? localDay(c.due) : "", list: ln, url: c.url || "" });
    });
    return Promise.all(out.map(function (c) {
      return Promise.resolve().then(function () { return t.get(c.id, 'shared', 'prio'); }).then(function (v) { c.prio = PRIO_RANK[v] ? v : ''; }).catch(function () { c.prio = ''; });
    })).then(function () {
      out.sort(function (a, b) { return (PRIO_RANK[a.prio] || 9) - (PRIO_RANK[b.prio] || 9); });   // High first, then Medium, Low, no priority (stable)
      var before = JSON.stringify(myCards);
      myCards = out;
      if (JSON.stringify(out) !== before) renderTodo();
    });
  }).catch(function () {});
}
setInterval(function () { if (!document.hidden && me) loadMyCards(); }, 120000);
document.addEventListener("visibilitychange", function () { if (!document.hidden && me) loadMyCards(); });
function myTodoItems() {
  var out = [];
  if (!me || !me.id || !state) return out;
  Docs.docsOf(state.records).forEach(function (d) {
    if (!d.sign || !Docs.mustSign(d, me.id)) return;
    var signed = !!Docs.findSig(state.records, d.id, me.id, d.version);
    out.push({ kind: 'sign', key: 'd' + d.id, title: 'Sign: ' + d.title, sub: signed ? 'Signed' : 'Document' + (d.version > 1 ? ' · updated, please sign again' : ''), done: signed, doc: d });
  });
  Docs.bulletinsOf(state.records, false).forEach(function (b) {
    if (!Docs.isLive(b)) return;
    var acked = !!Docs.findAck(state.records, b.id, me.id);
    out.push({ kind: 'ack', key: 'b' + b.id, title: 'Acknowledge: ' + b.title, sub: acked ? 'Acknowledged' : 'Office Announcement', done: acked, ann: b });
  });
  tasks().forEach(function (k) {
    if ((k.assignees || []).indexOf(me.id) < 0) return;
    if (k.cardId) return;   // this to-do has its own Trello card, which shows in the list below
    var done = !!(k.done && k.done[me.id]);
    var bits = [];
    if (k.due) bits.push((isOverdue(k.due) && !done ? 'Overdue · ' : '') + 'Due ' + fmtDue(k.due));
    bits.push('From ' + memberById(k.by).name);
    out.push({ kind: 'task', key: 't' + k.id, title: k.title, note: k.note, sub: bits.join(' · '), overdue: isOverdue(k.due) && !done, done: done, task: k });
  });
  myCards.forEach(function (c) {
    var bits = ["Trello card"];
    if (c.list) bits.push(c.list);
    if (c.due) bits.push((isOverdue(c.due) ? "Overdue · " : "") + "Due " + fmtDue(c.due));
    out.push({ kind: "card", key: "c" + c.id, title: c.name, sub: bits.join(" · "), overdue: isOverdue(c.due), done: false, card: c, prio: c.prio || '' });
  });
  return out.filter(function (x) { return !x.done; }); // v18: done items leave your list
}
function renderTodo() {
  var ul = $('todo-list'); if (!ul) return;
  var admin = isAdmin();
  $('todo-assign').hidden = !admin;
  ul.textContent = '';
  if (!me || !me.id) { ul.appendChild(el('li', 'todo-empty', 'Open Office Hub from Trello to see your to-do list.')); return; }
  var items = myTodoItems(), open = items.filter(function (x) { return !x.done; }).length;
  if (!items.length) {
    var em = el('li', 'todo-empty todo-allclear');
    em.appendChild(el('span', 'todo-allclear-ico', '✓'));
    em.appendChild(el('strong', null, 'You’re all caught up'));
    em.appendChild(el('span', null, 'Nothing to sign, acknowledge, or fill out right now. New items will show up here.'));
    ul.appendChild(em);
  }
  items.forEach(function (it) {
    var li = el('li', 'todo-item' + (it.done ? ' done' : '') + (it.overdue ? ' overdue' : ''));
    var box = el('span', 'todo-mark tm-' + it.kind);
    if (it.kind === 'task') {
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = it.done; cb.setAttribute('aria-label', 'Mark done: ' + it.title);
      cb.addEventListener('change', function () {
        var all = tasks(); all.forEach(function (k) { if (k.id === it.task.id) { k.done = k.done || {}; if (cb.checked) k.done[me.id] = new Date().toISOString(); else delete k.done[me.id]; } });
        tasksSave(all); renderTodo(); toast('Done. Removed from your list.');
      });
      box.appendChild(cb);
    } else if (it.kind === 'card') {
      var cb2 = el('input'); cb2.type = 'checkbox'; cb2.setAttribute('aria-label', 'Mark complete on the board: ' + it.title);
      cb2.addEventListener('change', function () {
        if (!cb2.checked) return;
        cb2.disabled = true;
        completeCard(it.card).then(function () {
          myCards = myCards.filter(function (x) { return x.id !== it.card.id; });
          dropFinishedCardTasks([it.card.id]);
          renderTodo(); toast('Done. Marked complete on the board.');
        }).catch(function (e) {
          cb2.checked = false; cb2.disabled = false;
          var m = String(e && e.message || '');
          toast(m === 'not allowed' ? 'Trello was not allowed to change this card. Tap the box again and choose Allow.' : 'Could not mark it complete. Try again, or finish it in Trello.');
        });
      });
      box.appendChild(cb2);
    } else {
      var c = el('span', 'todo-auto' + (it.done ? ' on' : ''), it.done ? '✓' : ''); c.setAttribute('aria-hidden', 'true'); box.appendChild(c);
    }
    li.appendChild(box);
    var body = el('div', 'todo-body');
    var tt = el('div', 'todo-text', it.title);
    if (it.prio) tt.appendChild(el('span', 'prio-chip prio-' + it.prio.toLowerCase(), it.prio + ' Priority'));
    body.appendChild(tt);
    if (it.note) body.appendChild(el('div', 'todo-note', it.note));
    body.appendChild(el('div', 'todo-sub' + (it.overdue ? ' red' : ''), it.sub));
    li.appendChild(body);
    var acts = el('span', 'todo-acts');
    if (it.kind === 'sign') {
      acts.appendChild(textAct('Open', '', function () { openViewer(it.doc); }));
      if (!it.done) { var sb = el('button', 'ghost sm', 'Sign'); sb.type = 'button'; sb.addEventListener('click', function () { openSign(it.doc.id); }); acts.appendChild(sb); }
    } else if (it.kind === 'ack') {
      acts.appendChild(textAct('View', '', function () { showSection('announcements'); }));
      if (!it.done) { var ab = el('button', 'ghost sm', 'Acknowledge'); ab.type = 'button'; ab.addEventListener('click', function () { acknowledge(it.ann.id, null, ab); }); acts.appendChild(ab); }
    } else if (it.kind === "card") {
      var oc = el("button", "ghost sm", "Open card"); oc.type = "button";
      oc.addEventListener("click", function () { try { if (typeof t.showCard === "function") { t.showCard(it.card.id); return; } } catch (e) {} if (it.card.url) window.open(it.card.url, "_blank", "noopener"); });
      acts.appendChild(oc);
    } else if (tkUrl(it.task.url)) {
      var a = el('a', 'text-act', 'Open link'); a.href = tkUrl(it.task.url); a.target = '_blank'; a.rel = 'noopener noreferrer'; acts.appendChild(a);
    }
    li.appendChild(acts);
    ul.appendChild(li);
  });
  text($('todo-count'), open ? open + ' to do' : '');
  renderAssigned();
}
function renderAssigned() {
  var wrap = $('todo-admin'), ul = $('todo-assigned'); if (!wrap || !ul) return;
  wrap.hidden = !isAdmin(); if (wrap.hidden) return;
  ul.textContent = '';
  var list = tasks();
  if (!list.length) { ul.appendChild(el('li', 'todo-empty', 'No assigned to-dos. Use “+ Assign to-do” to add one for specific staff.')); return; }
  list.forEach(function (k) {
    var li = el('li', 'todo-item assigned');
    var body = el('div', 'todo-body');
    body.appendChild(el('div', 'todo-text', k.title));
    var n = (k.assignees || []).length, d = (k.assignees || []).filter(function (id) { return k.done && k.done[id]; }).length;
    if (k.cardId) {   // has its own Trello card: progress is followed on the board, so no done / pending status here
      var tt = body.firstChild;
      var pc = el('span', 'prio-chip', ''); pc.hidden = true; tt.appendChild(pc);
      Promise.resolve().then(function () { return t.get(k.cardId, 'shared', 'prio'); }).then(function (v) {
        if (PRIO_RANK[v]) { pc.className = 'prio-chip prio-' + v.toLowerCase(); pc.textContent = v + ' Priority'; pc.hidden = false; }
        else if (k.prio) { pc.className = 'prio-chip prio-none'; pc.textContent = 'Priority not saved'; pc.hidden = false; }
      }).catch(function () {});
    }
    body.appendChild(el('div', 'todo-sub', (k.cardId ? 'On the Trello board' : d + ' of ' + n + ' done') + (k.due ? ' · Due ' + fmtDue(k.due) : '')));
    var ppl = el('div', 'todo-people');
    (k.assignees || []).forEach(function (id) {
      var ok = !!(k.done && k.done[id]);
      if (k.cardId) {
        var pchip = el('span', 'todo-person'); pchip.appendChild(avatarEl(memberById(id), 'todo-av')); pchip.appendChild(el('span', null, memberById(id).name)); ppl.appendChild(pchip); return;
      }
      var chip = el('span', 'todo-person' + (ok ? ' ok' : ''));
      chip.appendChild(avatarEl(memberById(id), 'todo-av'));
      chip.appendChild(el('span', null, memberById(id).name + (ok ? ' ✓' : ' · pending')));
      chip.title = ok ? 'Done ' + new Date(k.done[id]).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not done yet';
      ppl.appendChild(chip);
    });
    body.appendChild(ppl);
    li.appendChild(body);
    var acts = el('span', 'todo-acts');
    if (k.cardId) acts.appendChild(textAct('Open card', '', function () { try { if (typeof t.showCard === 'function') { t.showCard(k.cardId); return; } } catch (e) {} if (k.cardUrl) window.open(k.cardUrl, '_blank', 'noopener'); }));
    acts.appendChild(textAct('Edit', '', function () { openTaskForm(k.id); }));
    acts.appendChild(textAct('Delete', 'del', function () { tasksSave(tasks().filter(function (x) { return x.id !== k.id; })); renderTodo(); toast('To-do deleted'); }));
    li.appendChild(acts);
    ul.appendChild(li);
  });
}
function openTaskForm(id) {
  if (!isAdmin()) return;
  var k = null; tasks().forEach(function (x) { if (x.id === id) k = x; });
  taskEditId = k ? k.id : null;
  text($('task-form-title'), k ? 'Edit to-do' : 'Assign a to-do');
  text($('tk-save'), k ? 'Save' : 'Assign');
  $('tk-title').value = k ? k.title : ''; $('tk-note').value = k ? (k.note || '') : ''; $('tk-due').value = k ? (k.due || '') : ''; $('tk-url').value = k ? tkUrl(k.url) : '';
  var box = $('tk-people'); box.textContent = '';
  (members || []).forEach(function (m) {
    var lab = el('label', 'check tk-person');
    var cb = el('input'); cb.type = 'checkbox'; cb.value = m.id; cb.checked = !!(k && k.assignees.indexOf(m.id) >= 0);
    lab.appendChild(cb); lab.appendChild(avatarEl(m, 'todo-av')); lab.appendChild(el('span', null, m.name || 'Member'));
    box.appendChild(lab);
  });
  if ($('tk-prio')) { $('tk-prio').value = ''; $('tk-prio-wrap').hidden = !!k; }   // priority is set when the to-do is first assigned (it makes the Trello card)
  text($('task-form-error'), '');
  $('task-overlay').hidden = false;
  setTimeout(function () { $('tk-title').focus(); }, 0);
}
if ($('task-form')) {
  $('todo-assign').addEventListener('click', function () { openTaskForm(null); });
  $('tk-cancel').addEventListener('click', function () { $('task-overlay').hidden = true; });
  $('task-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var title = $('tk-title').value.trim(), url = $('tk-url').value.trim();
    var who = Array.prototype.map.call($('tk-people').querySelectorAll('input:checked'), function (x) { return x.value; });
    if (!title) { text($('task-form-error'), 'Enter the to-do.'); $('tk-title').focus(); return; }
    if (!who.length) { text($('task-form-error'), 'Pick at least one person.'); return; }
    if (url) { var nu = Docs.normalizeUrl(url); if (!nu || nu.error || !nu.url) { text($('task-form-error'), (nu && nu.error) || 'Enter a full link that starts with https://'); return; } url = nu.url; }
    if (!window.OfficeTimeOff || !window.OfficeTimeOff.loaded()) { text($('task-form-error'), 'Office Hub storage isn’t ready yet. Try again in a moment.'); return; }
    var all = tasks();
    if (taskEditId) all.forEach(function (k) { if (k.id === taskEditId) { k.title = title; k.note = $('tk-note').value.trim(); k.due = $('tk-due').value; k.url = url; k.assignees = who; Object.keys(k.done || {}).forEach(function (id) { if (who.indexOf(id) < 0) delete k.done[id]; }); } });
    var newTask = null;
    if (!taskEditId) { newTask = { id: 'tk' + Date.now(), title: title, note: $('tk-note').value.trim(), due: $('tk-due').value, url: url, assignees: who, done: {}, by: me && me.id, created: new Date().toISOString() }; all.unshift(newTask); }
    var prio = $('tk-prio') ? $('tk-prio').value : '';
    tasksSave(all); $('task-overlay').hidden = true; renderTodo();
    if (newTask) createTaskCard(newTask, prio);
    toast(taskEditId ? 'To-do saved' : 'To-do assigned to ' + who.length + (who.length === 1 ? ' person' : ' people'));
    taskEditId = null;
  });
}
function renderOverviewAnn() {
  var wrap = $('ov-ann-list'); if (!wrap || !state) return;
  wrap.textContent = '';
  var list = Docs.bulletinsOf(state.records, false).filter(function (b) { return !Docs.isScheduled(b); });
  var live = list.filter(function (b) { return Docs.isLive(b); });
  var show = (live.length ? live : list).slice(0, 3);
  if (!show.length) {
    var empty = el('div', 'empty'); empty.appendChild(el('strong', null, 'No announcements yet'));
    empty.appendChild(document.createTextNode('When the office posts an announcement, it will show up here.'));
    wrap.appendChild(empty); return;
  }
  show.forEach(function (b) { wrap.appendChild(announcementEl(b)); });
}
function renderOverview() {
  var d = new Date();
  text($('ov-sub'), (me && me.name ? 'Hi ' + String(me.name).split(/\s+/)[0] + ' · ' : '') + d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
  var av = $('ov-avail');
  if (av && window.OfficeTimeOff && window.OfficeTimeOff.availHtml) av.innerHTML = window.OfficeTimeOff.availHtml();
  renderTodo(); renderAnnouncements(); renderOverviewAnn();
}

/* ---------- add / edit ---------- */
function openForm(id) {
  editId = id || null;
  var d = null;
  if (id) {
    Docs.docsOf(state.records).forEach(function (x) { if (x.id === id) d = x; });
    if (!d) return;
  }
  text($('form-title'), d ? 'Edit document' : 'Add document');
  $('f-title').value = d ? d.title : '';
  $('f-url').value = d ? d.url : '';
  $('f-desc').value = d ? d.desc : '';
  $('f-cat').value = d ? d.cat : '';
  $('f-sign').checked = d ? d.sign : false;
  var locked = !!(d && Docs.hasSigs(state.records, d.id) && !isAdmin());
  $('f-sign').disabled = locked;
  $('f-sign-note').hidden = !locked;
  fillSignerFields(d, locked);
  $('f-bump').checked = false;
  $('f-bump-wrap').hidden = !(d && d.sign && isAdmin());
  text($('form-error'), '');
  $('form-overlay').hidden = false;
  $('f-title').focus();
}
function fillSignerFields(d, locked) {
  var list = $('f-signers-list');
  if (list) {
    list.textContent = '';
    members.forEach(function (m) {
      var lab = el('label', 'check');
      var cb = el('input');
      cb.type = 'checkbox';
      cb.id = 'f-sm-' + m.id;
      cb.checked = !!(d && d.signers && d.signers !== 'everyone' && d.signers.indexOf(m.id) >= 0);
      cb.disabled = !!locked;
      lab.appendChild(cb);
      lab.appendChild(el('span', null, m.name || m.fullName || m.id));
      list.appendChild(lab);
    });
  }
  var some = !!(d && d.sign && d.signers && d.signers !== 'everyone');
  if ($('f-sign-who-all')) { $('f-sign-who-all').checked = !some; $('f-sign-who-all').disabled = !!locked; }
  if ($('f-sign-who-some')) { $('f-sign-who-some').checked = some; $('f-sign-who-some').disabled = !!locked; }
  bindSignerFields();
}
function readSigners() {
  if (!$('f-sign') || !$('f-sign').checked) return 'everyone';
  if ($('f-sign-who-some') && $('f-sign-who-some').checked) {
    return members.filter(function (m) { return $('f-sm-' + m.id) && $('f-sm-' + m.id).checked; }).map(function (m) { return m.id; });
  }
  return 'everyone';
}
function bindSignerFields() {
  var on = $('f-sign') && $('f-sign').checked;
  if ($('f-signers-wrap')) $('f-signers-wrap').hidden = !on;
  var some = on && $('f-sign-who-some') && $('f-sign-who-some').checked;
  if ($('f-signers-list')) $('f-signers-list').hidden = !some;
}
function closeForm() { $('form-overlay').hidden = true; editId = null; }

(function buildCats() {
  var sel = $('f-cat');
  var none = el('option', null, 'None'); none.value = '';
  sel.appendChild(none);
  Docs.CATEGORIES.forEach(function (c) { var o = el('option', null, c); o.value = c; sel.appendChild(o); });
})();

$('btn-add').addEventListener('click', function () { if (guardWrite()) openForm(null); });
$('f-cancel').addEventListener('click', closeForm);
if ($('f-sign')) $('f-sign').addEventListener('change', bindSignerFields);
['f-sign-who-all', 'f-sign-who-some'].forEach(function (id) {
  if ($(id)) $(id).addEventListener('change', bindSignerFields);
});

$('doc-form').addEventListener('submit', function (e) {
  e.preventDefault();
  var btn = submitBtn(e);
  if (isBusy(btn)) return;
  if (!guardWrite()) return;
  var title = $('f-title').value.trim();
  if (!title) { text($('form-error'), 'Please enter a title.'); return; }
  var u = Docs.normalizeUrl($('f-url').value);
  if (u.error) { text($('form-error'), u.error); return; }
  var desc = $('f-desc').value.trim();
  var cat = $('f-cat').value;
  var sign = $('f-sign').checked;
  var bump = !$('f-bump-wrap').hidden && $('f-bump').checked && isAdmin();
  var id = editId;
  var admin = isAdmin();
  var signers = 'everyone';
  if (sign) {
    signers = readSigners();
    if (signers !== 'everyone' && !signers.length) {
      text($('form-error'), 'Pick at least one person, or choose everyone on the board.');
      return;
    }
  }
  withDots(btn, Docs.mutate(t, function (recs) {
    if (id) {
      var at = -1;
      recs.forEach(function (r, k) { if (r[0] === 'd' && r[1] === id) at = k; });
      if (at < 0) return null;
      var old = recs[at];
      var keepSign = (!admin && Docs.hasSigs(recs, id)) ? true : sign;
      var version = Number(old[8]) || 1, updated = old[9] || '';
      if (bump) { version += 1; updated = Docs.today(); }
      recs[at] = Docs.docRecord({ id: id, title: title, url: u.url, desc: desc, date: old[5], sign: keepSign, cat: cat, version: version, updated: updated, signers: keepSign ? signers : 'everyone' });
    } else {
      recs.push(Docs.docRecord({ title: title, url: u.url, desc: desc, sign: sign, cat: cat, signers: sign ? signers : 'everyone' }));
    }
    return recs;
  }).then(function (s) {
    closeForm(); refresh(s);
    toast(bump ? 'Saved. The people who must sign will be asked to sign again.' : 'Saved');
  })).catch(function (err) { text($('form-error'), Docs.saveErrorMessage(err)); });
});

/* ---------- sign ---------- */
function openSign(id) {
  var d = null;
  Docs.docsOf(state.records).forEach(function (x) { if (x.id === id) d = x; });
  if (!d || !me) return;
  if (!Docs.mustSign(d, me.id)) return;
  signId = id;
  text($('sign-title'), 'Sign: ' + d.title);
  $('s-name').value = '';
  text($('sign-error'), '');
  $('sign-overlay').hidden = false;
  $('s-name').focus();
}
function closeSign() { $('sign-overlay').hidden = true; signId = null; }
$('s-cancel').addEventListener('click', closeSign);

$('sign-form').addEventListener('submit', function (e) {
  e.preventDefault();
  if (v5SignSubmit(e)) return;   // v20: drawn signature + signed PDF (Phone Addon v5)
  var btn = submitBtn(e);
  if (isBusy(btn)) return;
  if (!guardWrite() || !me) return;
  var typed = $('s-name').value.trim().replace(/\s+/g, ' ');
  if (typed.length < 3) { text($('sign-error'), 'Please type your full name.'); return; }
  var id = signId;
  var seenVersion = null;
  Docs.docsOf(state.records).forEach(function (x) { if (x.id === id) seenVersion = x.version; });
  var problem = '';
  withDots(btn, Docs.mutate(t, function (recs) {
    var cur = null;
    Docs.docsOf(recs).forEach(function (x) { if (x.id === id) cur = x; });
    if (!cur) { problem = 'This document was removed.'; return null; }
    if (cur.version !== seenVersion) { problem = 'This document was just updated. Close this window, reopen it, and read the new version first.'; return null; }
    if (Docs.findSig(recs, id, me.id, cur.version)) { problem = 'You have already signed this document.'; return null; }
    if (!Docs.mustSign(cur, me.id)) { problem = 'You are not required to sign this document.'; return null; }
    recs.push(Docs.sigRecord(id, me, typed, cur.version));
    return recs;
  }).then(function (s) {
    closeSign(); refresh(s);
    toast(problem || 'Signed. Thank you.');
  })).catch(function (err) { text($('sign-error'), Docs.saveErrorMessage(err)); });
});

/* ---------- delete ---------- */
function askDelete(id) {
  if (!guardWrite()) return;
  var d = null;
  Docs.docsOf(state.records).forEach(function (x) { if (x.id === id) d = x; });
  if (!d) return;
  if (Docs.hasSigs(state.records, id) && !isAdmin()) {
    toast('Only the document admin can delete a document that has signatures.');
    return;
  }
  confirmKind = 'doc';
  deleteId = id;
  text($('confirm-title'), 'Delete this document?');
  text($('confirm-text'), '“' + d.title + '” will be removed for everyone on this board' + (Docs.hasSigs(state.records, id) ? ', along with all of its signatures and signature history' : '') + '. The linked file itself is not touched. This cannot be undone.');
  $('confirm-overlay').hidden = false;
}

function askDeleteAnnouncement(id) {
  if (!isAdmin() || !guardWrite()) return;
  var b = null;
  Docs.bulletinsOf(state.records, false).forEach(function (x) { if (x.id === id) b = x; });
  if (!b) return;
  confirmKind = 'ann';
  deleteId = id;
  text($('confirm-title'), 'Delete this announcement?');
  text($('confirm-text'), '“' + b.title + '” will be removed for everyone on this board, along with who has acknowledged it' + (Docs.isLive(b) ? '. It will also stop popping up' : (Docs.isScheduled(b) ? '. It will not be posted.' : '')) + '. This cannot be undone.');
  $('confirm-overlay').hidden = false;
}
$('c-cancel').addEventListener('click', function () { $('confirm-overlay').hidden = true; deleteId = null; });
$('c-ok').addEventListener('click', function () {
  var btn = $('c-ok');
  if (isBusy(btn)) return;
  var id = deleteId;
  var kind = confirmKind;
  var admin = isAdmin();
  var problem = '';
  withDots(btn, Docs.mutate(t, function (recs) {
    if (kind === 'ann') {
      if (!admin) { problem = 'Only the admin can delete an announcement.'; return null; }
      return Docs.removeAnnouncement(recs, id);
    }
    if (!admin && Docs.hasSigs(recs, id)) { problem = 'Only the document admin can delete a document that has signatures.'; return null; }
    return recs.filter(function (r) { return !((r[0] === 'd' && r[1] === id) || (r[0] === 's' && r[1] === id)); });
  }).then(function (s) {
    $('confirm-overlay').hidden = true; deleteId = null; refresh(s); toast(problem || 'Deleted');
    if (kind === 'ann') cancelScheduledAnnouncement(id);
  })).catch(function (err) { $('confirm-overlay').hidden = true; toast(Docs.saveErrorMessage(err)); });
});

/* ---------- search / keys ---------- */
$('search').addEventListener('input', function () { query = $('search').value; renderList(); });
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (staffEmailPromptOpen) return;
  if (!$('confirm-overlay').hidden) $('confirm-overlay').hidden = true;
  else if (!$('bull-form-overlay').hidden) closeBullForm();
  else if (!$('bulletin-overlay').hidden) $('bp-later').click();
  else if (!$('sign-overlay').hidden) closeSign();
  else if (!$('form-overlay').hidden) closeForm();
  else if (viewId) closeViewer();
});



/* ---------- bulletins ---------- */
var bulletinEditId = null;
var popQueue = [];
var popIndex = 0;
var skipPop = false;
var popShown = false;

function renderBulletins() {
  /* Announcements stay on the Announcements page (and the board popup).
     Do not paint banners on All Documents. */
  var wrap = $('bulletin-banners');
  if (wrap) wrap.textContent = '';
  if ($('btn-bulletin')) $('btn-bulletin').hidden = !isAdmin();
  var list = me ? Docs.unackedBulletins(state.records, me.id) : [];
  if (!skipPop && !popShown && list.length && !staffEmailPromptOpen && staffEmailOf(me && me.id)) {
    popShown = true; openBulletinPop(list);
  }
}

function bannerEl(b) {
  var box = el('div', 'bulletin-banner');
  box.appendChild(el('p', 'bb-kicker', 'Office Announcement'));
  box.appendChild(el('h3', null, b.title));
  if (b.message) box.appendChild(el('div', 'bb-msg', b.message));
  var acts = el('div', 'bb-actions');
  if (b.url) {
    var a = el('a', 'primary', 'Click here');
    a.href = b.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    acts.appendChild(a);
  }
  var ack = el('button', 'ghost', 'Acknowledge');
  ack.type = 'button';
  ack.addEventListener('click', function () { acknowledge(b.id, null, ack); });
  acts.appendChild(ack);
  box.appendChild(acts);
  return box;
}

function openBulletinPop(list) {
  popQueue = list; popIndex = 0;
  showPop();
}
function showPop() {
  var b = popQueue[popIndex];
  if (!b) { $('bulletin-overlay').hidden = true; return; }
  text($('bp-title'), b.title);
  text($('bp-msg'), b.message || '');
  var link = $('bp-link');
  if (b.url) { link.href = b.url; link.hidden = false; }
  else { link.hidden = true; }
  $('bulletin-overlay').hidden = false;
}
function closePop() { $('bulletin-overlay').hidden = true; }
$('bp-later').addEventListener('click', function () {
  popIndex += 1;
  if (popIndex < popQueue.length) showPop();
  else { skipPop = true; closePop(); }
});
$('bp-ack').addEventListener('click', function () {
  var b = popQueue[popIndex];
  if (!b) { closePop(); return; }
  acknowledge(b.id, function () {
    popIndex += 1;
    if (popIndex < popQueue.length) showPop();
    else closePop();
  }, $('bp-ack'));
});

function acknowledge(id, then, btn) {
  if (!guardWrite() || !me) return;
  if (isBusy(btn)) return;
  var problem = '';
  withDots(btn, Docs.mutate(t, function (recs) {
    if (Docs.findAck(recs, id, me.id)) return recs;
    recs.push(Docs.ackRecord(id, me));
    return recs;
  }).then(function (s) {
    refresh(s);
    toast(problem || 'Acknowledged');
    if (then) then();
  })).catch(function (err) { toast(Docs.saveErrorMessage(err)); });
}


function postToOfficeScript(item) {
  function go(url, key) {
    if (!url || !key || !item || !item.id) return;
    var opts = {};
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') opts.sendBeacon = navigator.sendBeacon.bind(navigator);
    if (typeof fetch === 'function') opts.fetch = fetch;
    if (typeof Blob === 'function') opts.Blob = Blob;
    Docs.postOfficeNotification(url, key, item, opts);
  }
  if (typeof OfficeCloud === 'undefined' || typeof OfficeCloud.getConfig !== 'function') return;
  OfficeCloud.getConfig(t).then(function (cfg) {
    if (cfg && OfficeCloud.isOn(cfg)) go(cfg.u, cfg.s);
  }).catch(function () {});
}
function notifyOfficeAnnouncement(item) {
  item = item || {};
  item.mode = 'hubAnnouncement';
  postToOfficeScript(item);
}
function scheduleOfficeAnnouncement(item) {
  item = item || {};
  item.mode = 'hubSchedule';
  postToOfficeScript(item);
}
function cancelScheduledAnnouncement(id) {
  if (!id) return;
  postToOfficeScript({ id: id, mode: 'hubScheduleCancel' });
}
function readScheduleFields() {
  var dateEl = $('b-date');
  var timeEl = $('b-time');
  var dateStr = dateEl ? String(dateEl.value || '').trim() : '';
  var timeStr = timeEl ? String(timeEl.value || '').trim() : '';
  if (!dateStr && !timeStr) return { ok: true, scheduledAt: '', date: null };
  if (!dateStr || !timeStr) return { ok: false, error: 'Enter both a date and a time, or leave both blank to post now.' };
  var when = Docs.parseChicagoDateTime(dateStr, timeStr);
  if (!when) return { ok: false, error: 'That date or time is not valid.' };
  if (when.getTime() <= Date.now() + 30000) {
    return { ok: false, error: 'That time has already passed. Leave the date and time blank to post now, or pick a later time.' };
  }
  return { ok: true, scheduledAt: when.toISOString(), date: when };
}

function openBullForm(id) {
  if (!isAdmin()) return;
  bulletinEditId = id || null;
  var b = null;
  if (id) Docs.bulletinsOf(state.records).forEach(function (x) { if (x.id === id) b = x; });
  var scheduled = !!(b && Docs.isScheduled(b));
  var live = !!(b && Docs.isLive(b));
  text($('bull-form-title'), b ? 'Edit announcement' : 'Post announcement');
  $('b-title').value = b ? b.title : '';
  $('b-msg').value = b ? b.message : '';
  $('b-url').value = b ? b.url : '';
  if ($('b-notify-office-wrap')) $('b-notify-office-wrap').hidden = !!(id && !scheduled);
  if ($('b-notify-office')) $('b-notify-office').checked = b ? (b.notifyOffice !== false) : true;
  if ($('b-sched-wrap')) $('b-sched-wrap').hidden = live;
  if ($('b-date')) $('b-date').value = '';
  if ($('b-time')) $('b-time').value = '';
  if (scheduled && b.scheduledAt) {
    var parts = Docs.chicagoYmdHm(new Date(b.scheduledAt));
    if ($('b-date')) $('b-date').value = parts.date;
    if ($('b-time')) $('b-time').value = parts.time;
  }
  if ($('b-post-now')) $('b-post-now').hidden = !scheduled;
  text($('bull-form-error'), '');
  $('bull-form').querySelector('button[type=submit]').textContent = b ? 'Save' : 'Post';
  $('bull-form-overlay').hidden = false;
  $('b-title').focus();
}
function closeBullForm() { $('bull-form-overlay').hidden = true; bulletinEditId = null; }
$('btn-bulletin').addEventListener('click', function () { if (guardWrite()) openBullForm(null); });
$('b-cancel').addEventListener('click', closeBullForm);
function readBulletinForm() {
  var title = $('b-title').value.trim();
  if (!title) return { error: 'Please enter a title.' };
  var message = $('b-msg').value.trim();
  if (!message) return { error: 'Please enter a message.' };
  if (message.length > Docs.MAX.message) return { error: 'That message is too long.' };
  var url = $('b-url').value.trim();
  if (url) {
    var u = Docs.normalizeUrl(url);
    if (u.error) return { error: u.error };
    url = u.url;
  }
  return { title: title, message: message, url: url };
}
function saveBulletin(opts) {
  opts = opts || {};
  var parsed = readBulletinForm();
  if (parsed.error) { text($('bull-form-error'), parsed.error); return; }
  var id = bulletinEditId;
  var existing = null;
  if (id) Docs.bulletinsOf(state.records).forEach(function (x) { if (x.id === id) existing = x; });
  var notifyOffice = existing && Docs.isLive(existing)
    ? !!existing.notifyOffice
    : (!$('b-notify-office') || $('b-notify-office').checked);
  var scheduledAt = '';
  var active = Docs.BULLETIN_LIVE;
  if (existing && Docs.isLive(existing) && !opts.postNow) {
    active = Docs.BULLETIN_LIVE;
    scheduledAt = existing.scheduledAt || '';
  } else if (opts.postNow) {
    active = Docs.BULLETIN_LIVE;
    scheduledAt = '';
  } else {
    var sched = readScheduleFields();
    if (!sched.ok) { text($('bull-form-error'), sched.error); return; }
    if (sched.scheduledAt) {
      active = Docs.BULLETIN_SCHEDULED;
      scheduledAt = sched.scheduledAt;
    }
  }
  var btn = opts.btn;
  if (btn && isBusy(btn)) return;
  if (!guardWrite() || !isAdmin()) return;
  var queued = null;
  var wasScheduled = !!(existing && Docs.isScheduled(existing));
  withDots(btn, Docs.mutate(t, function (recs) {
    if (id) {
      var at = -1;
      recs.forEach(function (r, k) { if (r[0] === 'b' && r[1] === id) at = k; });
      if (at < 0) return null;
      recs[at] = Docs.bulletinRecord({
        id: id, title: parsed.title, message: parsed.message, url: parsed.url,
        date: recs[at][5], active: active,
        authorId: recs[at][7], authorName: recs[at][8], created: recs[at][9],
        scheduledAt: scheduledAt, notifyOffice: notifyOffice
      });
      queued = { id: id, title: parsed.title, message: parsed.message, url: parsed.url, scheduledAt: scheduledAt, notifyOffice: notifyOffice };
    } else {
      var rec = Docs.bulletinRecord({
        title: parsed.title, message: parsed.message, url: parsed.url, active: active,
        authorId: me && me.id, authorName: me && me.name,
        scheduledAt: scheduledAt, notifyOffice: notifyOffice
      });
      queued = { id: rec[1], title: rec[2], message: rec[3], url: rec[4], scheduledAt: scheduledAt, notifyOffice: notifyOffice };
      recs.push(rec);
    }
    return recs;
  }).then(function (s) {
    closeBullForm();
    if (active === Docs.BULLETIN_LIVE) { skipPop = false; popShown = false; }
    refresh(s);
    if (active === Docs.BULLETIN_SCHEDULED) {
      toast(id ? 'Schedule saved' : 'Announcement scheduled');
      if (queued) scheduleOfficeAnnouncement(queued);
    } else {
      toast(opts.postNow ? 'Announcement posted' : (id ? 'Saved' : 'Announcement posted'));
      if (wasScheduled) cancelScheduledAnnouncement(queued && queued.id);
      if (notifyOffice && queued && (opts.postNow || !id || wasScheduled)) notifyOfficeAnnouncement(queued);
    }
  })).catch(function (err) { text($('bull-form-error'), Docs.saveErrorMessage(err)); });
}
$('bull-form').addEventListener('submit', function (e) {
  e.preventDefault();
  saveBulletin({ btn: submitBtn(e) });
});
if ($('b-post-now')) $('b-post-now').addEventListener('click', function () {
  saveBulletin({ btn: $('b-post-now'), postNow: true });
});

function endBulletin(id, btn) {
  if (!isAdmin() || !guardWrite()) return;
  if (isBusy(btn)) return;
  withDots(btn, Docs.mutate(t, function (recs) {
    recs.forEach(function (r, k) {
      if (r[0] === 'b' && r[1] === id && Docs.bulletinActiveOf(r[6]) === Docs.BULLETIN_LIVE) {
        recs[k] = Docs.bulletinRecord({
          id: r[1], title: r[2], message: r[3], url: r[4], date: r[5], active: 0,
          authorId: r[7], authorName: r[8], created: r[9],
          scheduledAt: r[10] || '', notifyOffice: r[11]
        });
      }
    });
    return recs;
  }).then(function (s) { refresh(s); toast('Announcement ended'); })
    ).catch(function (err) { toast(Docs.saveErrorMessage(err)); });
}
function postScheduledNow(id, btn) {
  if (!isAdmin() || !guardWrite()) return;
  if (btn && isBusy(btn)) return;
  var queued = null;
  withDots(btn, Docs.mutate(t, function (recs) {
    recs.forEach(function (r, k) {
      if (r[0] === 'b' && r[1] === id && Docs.bulletinActiveOf(r[6]) === Docs.BULLETIN_SCHEDULED) {
        recs[k] = Docs.bulletinRecord({
          id: r[1], title: r[2], message: r[3], url: r[4], date: r[5], active: 1,
          authorId: r[7], authorName: r[8], created: r[9],
          scheduledAt: '', notifyOffice: r[11]
        });
        queued = { id: r[1], title: r[2], message: r[3], url: r[4], notifyOffice: !!r[11] };
      }
    });
    return recs;
  }).then(function (s) {
    skipPop = false; popShown = false; refresh(s); toast('Announcement posted');
    cancelScheduledAnnouncement(id);
    if (queued && queued.notifyOffice) notifyOfficeAnnouncement(queued);
  })).catch(function (err) { toast(Docs.saveErrorMessage(err)); });
}

function renderAnnouncements() {
  var wrap = $('announcements-list');
  var badge = $('ann-nav-count');
  if ($('btn-bulletin')) $('btn-bulletin').hidden = !isAdmin();
  var unacked = me ? Docs.unackedBulletins(state.records, me.id) : [];
  if (badge) {
    if (unacked.length) { text(badge, String(unacked.length)); badge.hidden = false; }
    else { badge.hidden = true; }
  }
  if (!wrap) return;
  wrap.textContent = '';
  var list = Docs.bulletinsOf(state.records, false);
  if (!isAdmin()) list = list.filter(function (b) { return !Docs.isScheduled(b); });
  if (!list.length) {
    var empty = el('div', 'empty');
    empty.appendChild(el('strong', null, 'No announcements yet'));
    empty.appendChild(document.createTextNode(isAdmin() ? 'Click “+ Post announcement” to post the first one. It will pop up for everyone on the board until they acknowledge it.' : 'When the office posts an announcement, it will show up here.'));
    wrap.appendChild(empty);
    return;
  }
  list.forEach(function (b) { wrap.appendChild(announcementEl(b)); });
}

function announcementEl(b) {
  var acked = me ? Docs.findAck(state.records, b.id, me.id) : null;
  var live = Docs.isLive(b);
  var scheduled = Docs.isScheduled(b);
  var box = el('div', 'ann-card' + (scheduled ? ' scheduled' : (live ? '' : ' ended')) + (live && me && !acked ? ' needs-ack' : ''));
  var top = el('div', 'ann-top');
  var kick = el('div', 'ann-kicker-row');
  kick.appendChild(avatarEl({ id: b.authorId, name: b.authorName }, 'poster-avatar'));
  kick.appendChild(el('p', 'ann-heading', scheduled ? 'Scheduled' : (live ? 'Office Announcement' : 'Ended')));
  top.appendChild(kick);
  if (isAdmin()) {
    var adminActs = el('div', 'ann-admin-acts');
    if (live && me && !acked) {
      adminActs.appendChild(textAct('Acknowledge', '', function (ev) { acknowledge(b.id, null, ev.currentTarget); }));
    }
    if (live) {
      adminActs.appendChild(textAct('Edit', '', function () { openBullForm(b.id); }));
      adminActs.appendChild(textAct('End', 'del', function (ev) { endBulletin(b.id, ev.currentTarget); }));
    } else if (scheduled) {
      adminActs.appendChild(textAct('Edit', '', function () { openBullForm(b.id); }));
      adminActs.appendChild(textAct('Post now', '', function (ev) { postScheduledNow(b.id, ev.currentTarget); }));
    }
    adminActs.appendChild(textAct('Delete', 'del', function () { askDeleteAnnouncement(b.id); }));
    top.appendChild(adminActs);
  }
  box.appendChild(top);
  box.appendChild(el('h3', null, b.title));
  if (b.message) box.appendChild(el('div', 'bb-msg', b.message));
  var meta = el('p', 'e-meta');
  var when = b.created ? fmtStamp(b.created) : fmtDate(b.date);
  var who = b.authorName || '';
  meta.textContent = who ? (when + ' · ' + who) : when;
  box.appendChild(meta);
  if (scheduled && b.scheduledAt) {
    box.appendChild(el('p', 'ann-sched', 'Scheduled for ' + Docs.formatChicagoStamp(b.scheduledAt) + ' (US Central)'));
  }
  var acts = el('div', 'bb-actions');
  if (b.url && !scheduled) {
    var a = el('a', 'primary', 'Click here');
    a.href = b.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    acts.appendChild(a);
  }
  if (!isAdmin() && live && me && !acked) {
    var ack = el('button', 'ghost', 'Acknowledge');
    ack.type = 'button';
    ack.addEventListener('click', function () { acknowledge(b.id, null, ack); });
    acts.appendChild(ack);
  } else if (acked && !isAdmin()) {
    box.appendChild(el('p', 'ann-acked', 'You acknowledged on ' + fmtStampTime(acked.at)));
  }
  if (acts.childNodes.length) box.appendChild(acts);
  if (isAdmin() && !scheduled) {
    var ad = el('div', 'acks');
    var acks = Docs.acksOf(state.records, b.id);
    ad.appendChild(el('h4', null, 'Acknowledged by'));
    if (!acks.length) ad.appendChild(el('div', 'none quiet', 'No one has acknowledged this yet.'));
    else {
      var row = el('div', 'ack-avatars');
      acks.forEach(function (k) {
        var item = el('div', 'ack-person');
        var tip = (k.memberName || 'Someone') + ', ' + fmtStampTime(k.at);
        item.title = tip;
        item.appendChild(avatarEl({ id: k.memberId, name: k.memberName }));
        var mark = el('span', 'ack-check', '✓');
        mark.setAttribute('aria-hidden', 'true');
        item.appendChild(mark);
        var sr = el('span', 'sr-only', tip);
        item.appendChild(sr);
        row.appendChild(item);
      });
      ad.appendChild(row);
    }
    box.appendChild(ad);
  }
  return box;
}


if ($('cloud-form')) $('cloud-form').addEventListener('submit', function (e) {   // v42: the form is gone (office storage is set up automatically)
  e.preventDefault();
  text($('cloud-error'), '');
  var btn = submitBtn(e);
  if (isBusy(btn)) return;
  withDots(btn, store.setLink($('cloud-url').value).then(function () {
    return store.load();
  }).then(function (s) {
    state = s;
    renderAll();
    renderSettings();
    if (store.mode() === 'google') { $('cloud-url').value = ''; toast('Moved to office storage'); }
    else if (store.error()) text($('cloud-error'), Docs.saveErrorMessage(store.error()));
  }).catch(function (err) {
    text($('cloud-error'), Docs.saveErrorMessage(err));
  }));
});

/* ---------- v24: one trip to the office script (Phone Addon v9 "boot") ----------
   Before this, the Hub asked the office script for the Hub data, staff emails, a cleanup, the Hub data again, Time Off
   and the announcement states one after another. Now it asks once (hub.v5 boot), at the same time as Trello answers
   who you are and who is on the board. Everything is fresh from the office script. If the script is older, or the
   answer is not usable, it falls back to exactly the old steps. */
var BOOT = null;
function bootFetch(cfg, who, keep) {
  var payload = { a: 'hub.v5', op: 'boot', key: cfg.s, actorId: who.id,
    ids: keep.map(function (m) { return m && m.id; }).filter(Boolean),
    members: keep.map(function (m) { return { id: m.id, name: m.name, fullName: m.fullName, username: m.username }; }) };
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 20000) : null;
  var opts = { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: 'OFFICEPHONE1:' + JSON.stringify(payload) };
  if (ctl) opts.signal = ctl.signal;
  return (OfficeCloud.fetchFor ? OfficeCloud.fetchFor(cfg.u, payload, opts) : fetch(cfg.u, opts)).then(function (r) { return r.text(); })   // v38
    .then(function (txt) { try { return JSON.parse(txt); } catch (e) { return null; } })
    .catch(function () { return null; })
    .then(function (b) { if (timer) clearTimeout(timer); return b; });
}
function bootAll() {
  var cfgP = (typeof OfficeCloud !== 'undefined' && OfficeCloud.getConfig) ? OfficeCloud.getConfig(t).catch(function () { return null; }) : Promise.resolve(null);
  var rest = Promise.all([Docs.whoAmI(t), Docs.boardMembers(t), Docs.workspaceOrBoardMembers(t)]);
  return Promise.all([cfgP, rest]).then(function (r) {
    var cfg = r[0], who = r[1][0], mem = r[1][1] || [], roster = r[1][2] || { source: 'board', members: mem };
    function legacy() { return store.load().then(function (s) { return [s, who, r[1][1], r[1][2]]; }); }
    if (window.__noBoot || window.__staffEmailApi || !cfg || typeof OfficeCloud === 'undefined' || !OfficeCloud.isOn(cfg) || !cfg.u || !cfg.s || !who || !who.id || !store.prime) return legacy();
    var keep = (roster.members && roster.members.length) ? roster.members : mem;
    return bootFetch(cfg, who, keep).then(function (b) {
      if (!b || !b.ok || !b.hub || !b.hub.ok || !b.emails || typeof b.emails !== 'object') return legacy();
      var s;
      try { s = store.prime(cfg, b.hub); } catch (e) { return legacy(); }
      b.cfg = cfg; BOOT = b;
      if (b.cal && b.cal.base) window.OH_CAL = { base: String(b.cal.base) };   // v25: calendar links go through the office Worker
      if (Array.isArray(b.plannerDays)) plannerDays(b.plannerDays);   // v30: District Day planner days for the calendar
      return [s, who, r[1][1], r[1][2]];
    });
  });
}
function bgPurge() {   // the "people who left" cleanup: only when the script said it has something to remove
  if (!BOOT || !BOOT.purge || !BOOT.purge.needed || !(isAdmin() && canWrite)) return;
  var keep = purgeKeepMembers && purgeKeepMembers.length ? purgeKeepMembers : members;
  if (!keep || !keep.length) return;
  runMemberPurge(keep).then(function () { if (!pollEditing()) renderAll(); });
}

/* ---------- start ---------- */
t.render(function () {
  canWrite = typeof t.memberCanWriteToModel === 'function' ? t.memberCanWriteToModel('board') : true;
  renderChips();
  return bootAll().then(function (res) {
    state = res[0]; me = res[1]; members = res[2] || [];
    var roster = res[3] || { source: 'board', members: members };
    membershipSource = roster.source || 'board';
    purgeKeepMembers = (roster.members && roster.members.length) ? roster.members : members;
    text($('ver'), Docs.ASSET_VERSION);
    window.__membershipSource = membershipSource;
    var first = Promise.resolve();
    // The first time Calvin (name contains "Callahan") opens the app, remember him as the admin.
    if (me && !state.admin && Docs.nameMatchesAdmin(me) && canWrite && state.missing === 0) {
      first = Docs.mutate(t, function (recs) { return recs; }, function () { return [me.id, me.name]; })
        .then(function (s) { state = s; }).catch(function () {});
    }
    return first;
  }).then(function () {
    var due = Docs.promoteDueScheduled(state.records || []);
    if (due.length && canWrite) {
      var released = due.map(function (id) {
        var found = null;
        Docs.bulletinsOf(state.records, false).forEach(function (b) { if (b.id === id) found = b; });
        return found;
      }).filter(Boolean);
      return Docs.mutate(t, function (recs) {
        Docs.promoteDueScheduled(recs);
        return recs;
      }).then(function (s) {
        state = s;
        released.forEach(function (b) {
          if (b.notifyOffice) notifyOfficeAnnouncement(b);
        });
      }).catch(function () {});
    }
  }).then(function () {
    if (BOOT) { applyStaffEmailResult({ ok: true, emails: BOOT.emails }); return; }   // v24: came with the one-trip answer; the cleanup (if any) runs after the screen is up
    return loadStaffEmails().then(function () {
      if (isAdmin() && canWrite) {
        return runMemberPurge(purgeKeepMembers && purgeKeepMembers.length ? purgeKeepMembers : members);
      }
    });
  }).then(function () {
    if (me) Docs.rememberOpen(t, state.records, me.id);
    renderAll();
    loadMyCards();
    renderSidebarUser(); // signed-in member at the bottom of the sidebar
    if (BOOT && BOOT.to && BOOT.to.ok && window.OfficeTimeOff && window.OfficeTimeOff.prime) window.OfficeTimeOff.prime(BOOT.cfg, BOOT.to);
    if (window.OfficeTimeOff) window.OfficeTimeOff.ready(); // Time Off: loads office-wide data from office storage
    showSection((window.OfficeTimeOff && window.OfficeTimeOff.requestedSection()) || Docs.requestedSection());
    hideLoader();
    maybePromptStaffEmail();
    if (BOOT && BOOT.v5 && BOOT.v5.ok && BOOT.v5.ann) v5Prime(BOOT.v5); else v5Load(true);   // v20 (v24: usually already in the one-trip answer)
    bgPurge();
  }).catch(function (err) {
    hideLoader();
    showBanner(err && err.cloud ? Docs.saveErrorMessage(err) : 'Could not load documents. Close and reopen this window.');
    var ban = $('banner');
    if (ban) { ban.className = 'banner is-full'; ban.hidden = false; }
  });
});

/* ---------- v20: read receipts, "I've read this", pin, Email / Phone choices, drawn signatures (Phone Addon v5) ---------- */
/* Everything below is optional: when the office script has no v5 Phone Addon, these calls answer nothing and the Hub works as before. */
var V5 = { ok: false, st: null, loaded: 0, busy: false, readSent: {} };
function hv5(op, extra) {
  if (!me || typeof OfficeCloud === 'undefined' || !OfficeCloud.getConfig) return Promise.resolve(null);
  return OfficeCloud.getConfig(t).then(function (cfg) {
    if (!cfg || !OfficeCloud.isOn(cfg) || !cfg.u || !cfg.s) return null;
    var payload = { a: 'hub.v5', op: op, key: cfg.s, actorId: me.id };
    Object.keys(extra || {}).forEach(function (k) { payload[k] = extra[k]; });
    return (OfficeCloud.fetchFor ? OfficeCloud.fetchFor(cfg.u, payload, { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: 'OFFICEPHONE1:' + JSON.stringify(payload) }) : fetch(cfg.u, { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: 'OFFICEPHONE1:' + JSON.stringify(payload) }))   // v38
      .then(function (r) { return r.text(); }).then(function (txt) { try { return JSON.parse(txt); } catch (e) { return null; } }).catch(function () { return null; });
  }).catch(function () { return null; });
}
function v5Load(force) {
  if (!me || V5.busy) return Promise.resolve(V5.st);
  if (!force && V5.loaded && Date.now() - V5.loaded < 15000) return Promise.resolve(V5.st);
  V5.busy = true;
  return hv5('state').then(function (res) {
    V5.busy = false; V5.loaded = Date.now();
    var was = V5.ok;
    V5.ok = !!(res && res.ok && res.ann); V5.st = V5.ok ? res : null;
    if (V5.ok || was) { renderAll(); v5MarkShown(); if (document.querySelector('[data-section-panel="settings"]:not([hidden])')) v5RenderOffice(); }
    return V5.st;
  }, function () { V5.busy = false; return null; });
}
function v5Ann(id) { return (V5.ok && V5.st.ann[id]) || null; }
function v5Pinned(id) { return !!(V5.ok && V5.st.pin && V5.st.pin === id); }
function v5MarkRead(ids) {
  if (!V5.ok || !me) return;
  ids = ids.filter(function (id) { var a = v5Ann(id); return a && !a.read && !V5.readSent[id]; });
  if (!ids.length) return;
  ids.forEach(function (id) { V5.readSent[id] = 1; });
  hv5('ann.read', { ids: ids }).then(function (r) { if (r && r.ok) ids.forEach(function (id) { var a = v5Ann(id); if (a) a.read = true; }); else ids.forEach(function (id) { delete V5.readSent[id]; }); });
}
function v5MarkShown() {   // announcements on screen right now count as opened
  if (!V5.ok || !state || document.hidden) return;
  var panel = document.querySelector('[data-section-panel="announcements"]:not([hidden]), [data-section-panel="overview"]:not([hidden])');
  if (!panel) return;
  var ids = [];
  panel.querySelectorAll('.ann-card[data-ann-id]').forEach(function (n) { if (!n.classList.contains('scheduled')) ids.push(n.getAttribute('data-ann-id')); });
  v5MarkRead(ids);
}
function v5Ack(id, btn) {
  if (!me || isBusy(btn)) return;
  var hasK = Docs.findAck(state.records, id, me.id);
  var go = hv5('ann.ack', { id: id, name: me.name }).then(function (r) {
    if (!r || !r.ok) throw new Error('v5');
    var a = v5Ann(id); if (a) { a.acked = true; a.reack = false; a.read = true; }
  });
  withDots(btn, go.then(function () {
    if (!hasK) acknowledge(id, null, null);
    else { renderAll(); toast('Thanks. Your confirmation was saved.'); }
    v5Load(true);
  })).catch(function () { toast('Could not save. Try again.'); });
}
function v5Stats(b, box) {
  var a = v5Ann(b.id); if (!a || !isAdmin() || Docs.isScheduled(b) || a.of == null) return;
  var row = el('div', 'v5-stats');
  var line = 'Opened by ' + a.reads + ' of ' + a.of + (a.ack ? ' · Confirmed ' + a.acks + ' of ' + a.of + (a.v > 1 ? ' (version ' + a.v + ')' : '') : '');
  row.appendChild(el('span', null, line));
  row.appendChild(textAct(a.ack ? 'Details and report' : 'Details', '', function () { v5OpenDetail(b.id); }));
  box.appendChild(row);
}
var announcementElV19 = announcementEl;
announcementEl = function (b) {
  var box = announcementElV19(b);
  box.setAttribute('data-ann-id', b.id);
  if (!V5.ok) return box;
  var a = v5Ann(b.id), live = Docs.isLive(b), pinned = v5Pinned(b.id) && live;
  if (pinned) {
    box.classList.add('v5-pinned');
    var head = box.querySelector('.ann-heading'); if (head) head.textContent = 'Pinned · ' + head.textContent;
  }
  if (isAdmin() && live) {
    var acts = box.querySelector('.ann-admin-acts');
    if (acts) acts.insertBefore(textAct(pinned ? 'Unpin' : 'Pin', '', function (ev) { v5Pin(pinned ? '' : b.id, ev.currentTarget); }), acts.firstChild);
  }
  if (a && a.ack && live && me) {
    var old = box.querySelector('.bb-actions .ghost'); // the v19 "Acknowledge" button (staff)
    var oldAdmin = null; box.querySelectorAll('.ann-admin-acts .text-act').forEach(function (n) { if (n.textContent === 'Acknowledge') oldAdmin = n; });
    if (old && old.textContent === 'Acknowledge') old.remove();
    if (oldAdmin) oldAdmin.remove();
    var done = box.querySelector('.ann-acked'); if (done) done.remove();
    var need = el('div', 'v5-ack' + (a.acked ? ' is-done' : ''));
    if (a.acked) need.appendChild(el('p', 'ann-acked', '✓ You confirmed you read this' + (a.v > 1 ? ' (version ' + a.v + ')' : '') + '.'));
    else {
      need.appendChild(el('p', 'v5-ack-note', a.reack ? 'This announcement was updated. Please read it again and confirm.' : 'Please confirm you have read this.'));
      var btn = el('button', 'primary', 'I’ve read this'); btn.type = 'button';
      btn.addEventListener('click', function () { v5Ack(b.id, btn); });
      need.appendChild(btn);
      box.classList.add('needs-ack');
    }
    var before = box.querySelector('.acks') || null;
    box.insertBefore(need, before);
  }
  v5Stats(b, box);
  return box;
};
var renderAnnouncementsV19 = renderAnnouncements;
renderAnnouncements = function () {
  renderAnnouncementsV19();
  var wrap = $('announcements-list');
  if (!wrap || !V5.ok || !V5.st.pin) return;
  var p = wrap.querySelector('.ann-card[data-ann-id="' + V5.st.pin + '"]');
  if (p && p.classList.contains('v5-pinned') && wrap.firstChild !== p) wrap.insertBefore(p, wrap.firstChild);
};
function v5Pin(id, btn) {
  if (!isAdmin()) return;
  withDots(btn, hv5('ann.pin', { id: id }).then(function (r) {
    if (!r || !r.ok) { toast('Could not save. Try again.'); return; }
    toast(id ? 'Pinned to the top' : 'Unpinned'); return v5Load(true);
  }));
}
var showPopV19 = showPop;
showPop = function () {
  showPopV19();
  var b = popQueue[popIndex], a = b && v5Ann(b.id);
  text($('bp-ack'), a && a.ack ? 'I’ve read this' : 'Acknowledge');
  if (b) v5MarkRead([b.id]);
};
var acknowledgeV19 = acknowledge;
acknowledge = function (id, then, btn) {
  var a = v5Ann(id);
  if (a && a.ack && !a.acked) hv5('ann.ack', { id: id, name: me && me.name }).then(function (r) { if (r && r.ok) { a.acked = true; a.reack = false; renderAll(); } });
  if (a) v5MarkRead([id]);
  return acknowledgeV19(id, then, btn);
};

/* the post / edit form: Email and Phone notification are separate choices */
var openBullFormV19 = openBullForm;
openBullForm = function (id) {
  openBullFormV19(id);
  var b = null; if (id) Docs.bulletinsOf(state.records).forEach(function (x) { if (x.id === id) b = x; });
  var live = !!(b && Docs.isLive(b)), a = id ? v5Ann(id) : null;
  var on = V5.ok;
  $('b5-push-wrap').hidden = !on; $('b5-opts').hidden = !on;
  text($('b5-notify-label'), on ? (live ? 'Let staff know about this change' : 'Let staff know') : '');
  $('b5-notify-head').hidden = !on;
  text($('b-notify-office-text'), on ? 'Email' : 'Notify office');
  if (on) {
    $('b-notify-office-wrap').hidden = false;                       // v20: editing can email / notify again (off unless ticked)
    if (live) { $('b-notify-office').checked = false; $('b5-push').checked = false; }
    else $('b5-push').checked = a ? !!a.p : true;
    $('b5-ack').checked = !!(a && a.ack); $('b5-pin').checked = v5Pinned(id);
    if ($('b29-urgent')) { $('b29-urgent').checked = !!(id && a && a.u); $('b29-urgent-wrap').hidden = !on; }   // v29: Urgent, off by default for new announcements
  }
};
var saveBulletinV19 = saveBulletin;
saveBulletin = function (opts) {
  opts = opts || {};
  var id = bulletinEditId, existing = null;
  if (id) Docs.bulletinsOf(state.records).forEach(function (x) { if (x.id === id) existing = x; });
  var wasLive = !!(existing && Docs.isLive(existing)), wasSched = !!(existing && Docs.isScheduled(existing));
  if (!V5.ok) return saveBulletinV19(opts);
  var choice = { email: $('b-notify-office').checked, push: $('b5-push').checked, ack: $('b5-ack').checked, pin: $('b5-pin').checked, urgent: !!($('b29-urgent') && $('b29-urgent').checked) };   // v29
  V5.pending = { choice: choice, editId: id, wasLive: wasLive, wasSched: wasSched, title: $('b-title').value.trim(), t: Date.now(), before: Docs.bulletinsOf(state.records).map(function (x) { return x.id; }) };
  V5.beacon = { push: choice.push, urgent: !!choice.urgent, t: Date.now() };   // v29
  if (wasLive) $('b-notify-office').checked = !!existing.notifyOffice;   // the record keeps its original Email flag; the edit email is sent below
  saveBulletinV19(opts);
  if (wasLive) $('b-notify-office').checked = choice.email;
};
function v5AfterBulletinSave(s) {   // called by refresh() once the save landed
  var p = V5.pending; if (!p || !s) return;
  if (Date.now() - p.t > 30000) { V5.pending = null; return; }
  var id = p.editId;
  if (!id) { Docs.bulletinsOf(s.records).forEach(function (x) { if (p.before.indexOf(x.id) < 0 && x.title === p.title) id = x.id; }); }
  if (!id) return;
  V5.pending = null;
  if (!id) return;
  var isNew = !p.editId || p.wasSched;
  hv5('ann.save', { id: id, isNew: isNew, email: p.choice.email, push: p.choice.push, ack: p.choice.ack, pin: p.choice.pin, urgent: !!p.choice.urgent }).then(function (r) {
    if (r && r.ok) { if (p.wasLive && (p.choice.email || p.choice.push)) toast('Saved. Staff were told about the change.'); v5Load(true); }
    else if (r) toast('Saved, but the notification step reported a problem (' + (r.code || 'ERROR') + ').');
  });
}
var postToOfficeScriptV19 = postToOfficeScript;
postToOfficeScript = function (item) {   // the email message tells the script whether a phone notification was chosen
  var b = V5.beacon;
  if (b && item && (item.mode === 'hubAnnouncement' || item.mode === 'hubSchedule')) { if (Date.now() - b.t < 30000) { item.push = b.push; if (b.urgent != null) item.urgent = !!b.urgent; } V5.beacon = null; }
  return postToOfficeScriptV19(item);
};
var refreshV19 = refresh;
refresh = function (s) { refreshV19(s); v5AfterBulletinSave(s); };

/* read / confirmed detail, reminders and the PDF for HR */
function v5OpenDetail(id) {
  var ov = $('ann5-overlay'); text($('ann5-title'), 'Loading…'); $('ann5-body').textContent = ''; text($('ann5-error'), '');
  $('ann5-remind').hidden = true; $('ann5-pdf').hidden = true; ov.hidden = false; V5.detailId = id;
  hv5('ann.detail', { id: id }).then(function (r) {
    if (!r || !r.ok) { text($('ann5-title'), 'Announcement'); text($('ann5-error'), 'Could not load the details. Try again.'); return; }
    var d = r.detail, done = d.rows.filter(function (x) { return x.acked; }).length, opened = d.rows.filter(function (x) { return x.read; }).length;
    text($('ann5-title'), d.title);
    text($('ann5-sub'), (d.ack ? 'Confirmed ' + done + ' of ' + d.rows.length + ' · ' : '') + 'Opened by ' + opened + ' of ' + d.rows.length + (d.v > 1 ? ' · version ' + d.v : '') + ' · times are US Central');
    var tbl = el('table', 'v5-tbl'), thead = el('thead'), hr = el('tr');
    // v27: Acknowledged = the card's "Acknowledged by" data (Docs.acksOf), shown even when "Ask staff to confirm" is off.
    var kAck = {}, kList = [];
    try { Docs.acksOf(state.records || [], id).forEach(function (k) { var m = String(k.memberId || ''); if (m && !kAck[m]) { kAck[m] = k; kList.push(k); } }); } catch (eK) { kAck = {}; kList = []; }
    var listed = {}; d.rows.forEach(function (x) { listed[String(x.emp)] = 1; });
    var extraK = kList.filter(function (k) { return !listed[String(k.memberId || '')]; });   // e.g. the admin who posted it: added below the list, not counted
    ['Name', 'Opened', 'Acknowledged', d.ack ? 'Confirmed (I’ve read this)' : ''].forEach(function (h) { if (h) hr.appendChild(el('th', null, h)); });
    thead.appendChild(hr); tbl.appendChild(thead);
    var tb = el('tbody');
    d.rows.forEach(function (x) {
      var tr = el('tr');
      tr.appendChild(el('td', 'who', x.name));
      tr.appendChild(el('td', x.read ? '' : 'v5-none', x.read ? fmtStampTime(x.read) : 'Not yet'));
      var isAdm27 = false; try { isAdm27 = !!(OfficeTimeOff && OfficeTimeOff.isAdminMember && OfficeTimeOff.isAdminMember({ id: x.emp })); } catch (eA) {}
      if (isAdm27) { var ab = el('span', 'badge v27-adm', 'Admin'); tr.firstChild.appendChild(document.createTextNode(' ')); tr.firstChild.appendChild(ab); }
      var ka = kAck[String(x.emp)];
      tr.appendChild(el('td', ka ? 'v5-yes' : 'v5-none', ka ? (ka.at ? fmtStampTime(ka.at) : 'Acknowledged') : 'Not yet'));
      if (d.ack) {
        var c = x.acked ? fmtStampTime(x.acked) + (x.ackName && x.ackName !== x.name ? ' (' + x.ackName + ')' : '') : (x.older ? 'Confirmed version ' + x.older.v + ' only' : 'Not yet');
        tr.appendChild(el('td', x.acked ? 'v5-yes' : 'v5-none', c));
      }
      tb.appendChild(tr);
    });
    extraK.forEach(function (k) {
      var tr = el('tr', 'v27-extra');
      var td = el('td', 'who', k.memberName || 'Someone'); td.appendChild(document.createTextNode(' '));
      var exAdm = false; try { exAdm = !!(OfficeTimeOff && OfficeTimeOff.isAdminMember && OfficeTimeOff.isAdminMember({ id: k.memberId })); } catch (eB) {}
      var bg = el('span', 'badge', exAdm ? 'Admin · not in the count' : 'Not in the count'); bg.title = 'Posted this announcement or isn’t on the staff list, so not part of the opened and confirmed counts'; td.appendChild(bg);
      tr.appendChild(td);
      tr.appendChild(el('td', 'v5-none', '—'));
      tr.appendChild(el('td', 'v5-yes', k.at ? fmtStampTime(k.at) : 'Acknowledged'));
      if (d.ack) tr.appendChild(el('td', 'v5-none', '—'));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb); $('ann5-body').appendChild(tbl);
    $('ann5-remind').hidden = !d.ack || done === d.rows.length; $('ann5-pdf').hidden = !d.ack;
  });
}
function v5Download(name, b64, type) {
  var bin = atob(b64), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  var url = URL.createObjectURL(new Blob([arr], { type: type || 'application/pdf' }));
  var a = document.createElement('a'); a.href = url; a.download = name || 'Office Hub.pdf'; document.body.appendChild(a); a.click();
  setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 4000);
}
(function bindV5Detail() {
  if (!$('ann5-overlay')) return;
  $('ann5-close').addEventListener('click', function () { $('ann5-overlay').hidden = true; });
  $('ann5-remind').addEventListener('click', function () {
    var b = $('ann5-remind'); if (isBusy(b)) return;
    withDots(b, hv5('ann.remind', { id: V5.detailId }).then(function (r) {
      if (!r || !r.ok) { text($('ann5-error'), 'Could not send the reminder. Try again.'); return; }
      toast(r.sent ? 'Reminder sent to ' + r.sent + (r.sent === 1 ? ' person' : ' people') + ' who haven’t confirmed.' : 'No one to remind (everyone confirmed, or their phones have notifications off).');
    }));
  });
  $('ann5-pdf').addEventListener('click', function () {
    var b = $('ann5-pdf'); if (isBusy(b)) return;
    withDots(b, hv5('ann.export', { id: V5.detailId }).then(function (r) {
      if (!r || !r.ok || !r.b64) { text($('ann5-error'), 'Could not make the PDF. Try again.'); return; }
      v5Download(r.name, r.b64); toast(r.url ? 'PDF downloaded. A copy is also in the locked Office Hub Drive folder.' : 'PDF downloaded.');
    }));
  });
})();

/* drawn signatures (mouse or trackpad) */
function v5SigPad(canvas) {
  var ctx = canvas.getContext('2d'), dpr = Math.min(2, window.devicePixelRatio || 1), drawn = false, last = null, box = null;
  function size() { var r = canvas.getBoundingClientRect(); canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1f3a'; ctx.fillStyle = '#0b1f3a'; ctx.lineWidth = 2.4; }
  function pt(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function grow(p) { if (!box) box = { a: p.x, b: p.y, c: p.x, d: p.y }; box.a = Math.min(box.a, p.x); box.b = Math.min(box.b, p.y); box.c = Math.max(box.c, p.x); box.d = Math.max(box.d, p.y); }
  function changed() { canvas.dispatchEvent(new Event('sigchange')); }
  canvas.onpointerdown = function (e) { e.preventDefault(); try { canvas.setPointerCapture(e.pointerId); } catch (x) {} last = pt(e); grow(last); ctx.beginPath(); ctx.arc(last.x, last.y, 1.1, 0, 7); ctx.fill(); drawn = true; };
  canvas.onpointermove = function (e) { if (!last) return; e.preventDefault(); var p = pt(e), mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 }; ctx.beginPath(); ctx.moveTo(last.mx || last.x, last.my || last.y); ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y); ctx.stroke(); p.mx = mid.x; p.my = mid.y; last = p; grow(p); };
  canvas.onpointerup = canvas.onpointercancel = canvas.onpointerleave = function () { if (last) { last = null; changed(); } };
  return {
    size: size,
    empty: function () { return !drawn || !box || (box.c - box.a < 12 && box.d - box.b < 12); },
    clear: function () { ctx.clearRect(0, 0, canvas.width, canvas.height); drawn = false; box = null; changed(); },
    png: function () {
      var pad = 8, x = Math.max(0, (box.a - pad) * dpr), y = Math.max(0, (box.b - pad) * dpr), w = Math.min(canvas.width - x, (box.c - box.a + pad * 2) * dpr), h = Math.min(canvas.height - y, (box.d - box.b + pad * 2) * dpr);
      var out = document.createElement('canvas'); out.width = Math.round(w); out.height = Math.round(h);
      out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    }
  };
}
var openSignV19 = openSign;
openSign = function (id) {
  openSignV19(id);
  var on = V5.ok && !$('sign-overlay').hidden;
  $('s5-pad-wrap').hidden = !on;
  text($('s-name-label'), on ? 'Printed name' : 'Type your full name');
  text($('s-note'), on ? 'Your drawn signature, printed name, date and time are saved with this version of the document, and a signed copy is kept by the office. You will be asked to sign again only if the office updates this document.' : 'Your signature is saved with today\'s date and time. You cannot undo it. You will be asked to sign again only if the office updates this document.');
  text($('s-submit'), on ? 'Submit' : 'Sign');
  if (on) { if (!V5.pad) { V5.pad = v5SigPad($('s5-pad')); $('s5-pad').addEventListener('sigchange', function () { $('s5-hint').hidden = !V5.pad.empty(); }); $('s5-clear').addEventListener('click', function () { V5.pad.clear(); }); } V5.pad.size(); V5.pad.clear(); if (me && me.name) $('s-name').value = String(me.name).replace(/^(Rep\.|Sen\.)\s+/i, ''); }
};
function v5SignSubmit(e) {   // returns true when it handled the submit
  if (!V5.ok || $('s5-pad-wrap').hidden) return false;
  var btn = submitBtn(e);
  if (isBusy(btn) || !guardWrite() || !me) return true;
  var typed = $('s-name').value.trim().replace(/\s+/g, ' ');
  if (typed.length < 3) { text($('sign-error'), 'Please type your full name.'); return true; }
  if (V5.pad.empty()) { text($('sign-error'), 'Please sign in the box with your mouse or trackpad.'); return true; }
  var id = signId, ver = 1;
  Docs.docsOf(state.records).forEach(function (x) { if (x.id === id) ver = x.version; });
  text($('sign-error'), '');
  withDots(btn, hv5('sig.submit', { docId: id, name: typed, image: V5.pad.png(), v: ver, memberName: me.name }).then(function (r) {
    if (!r || !r.ok) {
      text($('sign-error'), r && r.code === 'DOC_CHANGED' ? 'This document was just updated. Close this window, reopen it, and read the new version first.' : r && r.code === 'NOT_REQUIRED' ? 'You are not required to sign this document.' : 'Could not save your signature. Try again.');
      return;
    }
    closeSign();
    return store.load().then(function (s) { if (s) refresh(s); v5Load(true); toast(r.already ? 'You have already signed this document.' : 'Signed. Thank you. Your signed copy is saved.'); });
  }));
  return true;
}
function v5MyCopy(d) {
  if (!V5.ok || !me) return null;
  var mine = (V5.st.mySigned || []).filter(function (x) { return x.docId === d.id; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; })[0];
  if (!mine) return null;
  return textAct('View my signed copy', '', function (ev) { v5File(d.id, '', mine.v, ev.currentTarget); });
}
function v5File(docId, emp, v, btn) {
  withDots(btn, hv5('sig.file', { docId: docId, emp: emp || '', v: v || 0, kind: 'pdf' }).then(function (r) {
    if (!r || !r.ok) { toast('Could not open the signed copy.'); return; }
    if (r.type === 'text/html') {   // v41: a signed record page (Cloudflare signing): shown in a new tab; downloaded if the browser blocks the tab
      var hb = atob(r.b64), ha = new Uint8Array(hb.length); for (var hi = 0; hi < hb.length; hi++) ha[hi] = hb.charCodeAt(hi);
      var hu = URL.createObjectURL(new Blob([ha], { type: 'text/html' })), hw = window.open(hu, '_blank');
      if (hw) { setTimeout(function () { URL.revokeObjectURL(hu); }, 120000); return; }
      URL.revokeObjectURL(hu);
    }
    v5Download(r.name, r.b64, r.type);
  }));
}
var entryV19 = entry;
entry = function (d) {
  var box = entryV19(d);
  if (!V5.ok || !d.sign) return box;
  var side = box.querySelector('.e-side'), icons = box.querySelector('.icon-row');
  var row = el('div', 'v5-doc-acts');
  var my = v5MyCopy(d); if (my) row.appendChild(my);
  if (isAdmin()) row.appendChild(textAct('Signed records', '', function () { v5OpenSigs(d.id, d.title); }));
  if (row.childNodes.length && side) side.insertBefore(row, icons);
  return box;
};
function v5OpenSigs(docId, title) {
  var ov = $('sig5-overlay'); text($('sig5-title'), 'Signed records: ' + title); text($('sig5-sub'), 'Loading…'); $('sig5-body').textContent = ''; ov.hidden = false;
  hv5('sig.list').then(function (r) {
    var d = r && r.ok ? r.docs.filter(function (x) { return x.docId === docId; })[0] : null;
    if (!d) { text($('sig5-sub'), 'Could not load the records. Try again.'); return; }
    text($('sig5-sub'), d.signed + ' of ' + d.of + ' signed version ' + d.v + ' · times are US Central · signed copies are kept by the office (older PDFs are in the locked “Office Hub Signed Records (locked)” Drive folder)');
    var tbl = el('table', 'v5-tbl'), hr = el('tr'), thead = el('thead');
    ['Name', 'Signed', 'Printed name', 'How', ''].forEach(function (h) { hr.appendChild(el('th', null, h)); });
    thead.appendChild(hr); tbl.appendChild(thead);
    var tb = el('tbody');
    d.people.forEach(function (p) {
      var tr = el('tr');
      tr.appendChild(el('td', 'who', p.name));
      tr.appendChild(el('td', p.signed ? 'v5-yes' : 'v5-none', p.signed ? fmtStampTime(p.at) : (p.history && p.history.length ? 'Signed an older version only' : 'Not yet')));
      tr.appendChild(el('td', null, p.printed || ''));
      tr.appendChild(el('td', null, p.how === 'line' ? 'Drawn, on the signature line' : p.how === 'end' ? 'Drawn, signature block at the end' : p.how === 'page' ? 'Drawn, signature page added' : p.how === 'record' ? 'Drawn, signed record kept' : p.how === 'typed' ? 'Typed (before v20)' : ''));
      var td = el('td', 'acts');
      if (p.hasPdf) td.appendChild(textAct(p.how === 'record' ? 'View record' : 'Download PDF', '', function (ev) { v5File(docId, p.emp, d.v, ev.currentTarget); }));
      if (p.changed) td.appendChild(el('span', 'v5-warn', ' The Drive document changed after this signature.'));
      tr.appendChild(td); tb.appendChild(tr);
    });
    tbl.appendChild(tb); $('sig5-body').appendChild(tbl);
  });
}
if ($('sig5-close')) $('sig5-close').addEventListener('click', function () { $('sig5-overlay').hidden = true; });

/* settings: office quiet hours and how long staff phones stay unlocked */
function v5RenderOffice() {
  var card = $('push-office-card'); if (!card) return;
  var on = V5.ok && isAdmin() && V5.st.admin; card.hidden = !on; if (!on || V5.officeDirty) return;
  var c = V5.st.cfg || {};
  $('pd5-qh').checked = c.qh !== false; $('pd5-qf').value = c.qf || '21:00'; $('pd5-qt').value = c.qt || '07:00'; $('pd5-days').value = c.staffDays || 30;
  if ($('pd5-admin-days')) {   // v37b: admin unlock days (0 = Every time, the default)
    var ad = Math.round(Number(c.adminDays)) || 0; ad = ad >= 1 && ad <= 90 ? ad : 0;
    $('pd5-admin-every').checked = !ad; $('pd5-admin-days').value = String(ad || 1); $('pd5-admin-days-wrap').hidden = !ad;
  }
}
(function bindV5Office() {
  if (!$('pd5-save')) return;
  if ($('pd5-admin-every')) $('pd5-admin-every').addEventListener('change', function () { $('pd5-admin-days-wrap').hidden = $('pd5-admin-every').checked; });   // v37b
  ['pd5-qh', 'pd5-qf', 'pd5-qt', 'pd5-days', 'pd5-admin-days', 'pd5-admin-every'].forEach(function (id) { if ($(id)) $(id).addEventListener('change', function () { V5.officeDirty = true; }); });
  $('pd5-save').addEventListener('click', function () {
    var days = Math.round(Number($('pd5-days').value));
    if (!(days >= 1 && days <= 90)) { text($('pd5-error'), 'Choose between 1 and 90 days.'); return; }
    var adminDays = 0;   // v37b
    if ($('pd5-admin-days') && !$('pd5-admin-every').checked) {
      adminDays = Math.round(Number($('pd5-admin-days').value));
      if (!(adminDays >= 1 && adminDays <= 90)) { text($('pd5-error'), 'Choose between 1 and 90 days for admins, or tick Every time.'); return; }
    }
    text($('pd5-error'), '');
    var b = $('pd5-save'); if (isBusy(b)) return;
    withDots(b, hv5('cfg.set', { cfg: { qh: $('pd5-qh').checked, qf: $('pd5-qf').value || '21:00', qt: $('pd5-qt').value || '07:00', staffDays: days, adminDays: adminDays } }).then(function (r) {   // v37b: + adminDays
      if (!r || !r.ok) { text($('pd5-error'), 'Could not save. Try again.'); return; }
      V5.officeDirty = false; if (V5.st) V5.st.cfg = r.cfg; toast('Saved');
    }));
  });
})();
var renderSettingsForRoleV19 = renderSettingsForRole;
renderSettingsForRole = function () { renderSettingsForRoleV19(); v5Load(false).then(v5RenderOffice); };
var showSectionV19 = showSection;
showSection = function (name) { showSectionV19(name); if (name === 'announcements' || name === 'overview') setTimeout(v5MarkShown, 600); };
setInterval(function () { if (!document.hidden && me && !pollEditing()) v5Load(false); }, 45000);
document.addEventListener('visibilitychange', function () { if (!document.hidden) { v5Load(false); setTimeout(v5MarkShown, 800); } });

/* ---------- v21: faster Hub ----------
   1. Changes (post, edit, end, delete, acknowledge, sign, documents) show right away and save in the background, one after another.
      If a save fails, nothing is lost: the change stays on screen and the warning banner says "Didn't save … click to try again".
   2. A phone notification for a new announcement is sent by the office script itself (Phone Addon v6), so it no longer depends on
      this window staying open. The read-receipt / pin step (ann.save) is retried until it lands, even after the Hub is reopened.
   3. Every 15 seconds the Hub asks the script one tiny question ("did anything change?") and reloads only the part that changed.
   With an older office script none of the new calls answer and the Hub behaves exactly as v20. */
var OPT = { n: 0, chain: Promise.resolve(), open: [], failed: [], last: null };
function v21Board() { try { return (t.getContext && t.getContext().board) || ''; } catch (e) { return ''; } }
function v21Get(k) { try { return JSON.parse(localStorage.getItem(k + ':' + v21Board()) || 'null'); } catch (e) { return null; } }
function v21Set(k, v) { try { if (v == null || (v.length === 0)) localStorage.removeItem(k + ':' + v21Board()); else localStorage.setItem(k + ':' + v21Board(), JSON.stringify(v)); } catch (e) {} }
function optKey(r) { return (r && (r[0] === 'b' || r[0] === 'd')) ? r[0] + '|' + r[1] : JSON.stringify(r); }
function optDiff(before, after) {
  var bm = {}, am = {}, add = [], put = [], del = [];
  before.forEach(function (r) { bm[optKey(r)] = r; });
  after.forEach(function (r) { var k = optKey(r); am[k] = 1; if (!(k in bm)) add.push(r); else if (JSON.stringify(bm[k]) !== JSON.stringify(r)) put.push(r); });
  before.forEach(function (r) { var k = optKey(r); if (!am[k]) del.push(k); });
  return { add: add, put: put, del: del };
}
function optApply(recs, p) {   // replays a change on the newest saved copy (safe to run twice)
  var gone = {}, kids = {};
  p.del.forEach(function (k) { gone[k] = 1; var m = /^([bd])\|(.*)$/.exec(k); if (m) kids[(m[1] === 'b' ? 'k' : 's') + '|' + m[2]] = 1; });
  var out = recs.filter(function (r) { return !gone[optKey(r)] && !kids[r[0] + '|' + r[1]]; }), at = {};
  out.forEach(function (r, i) { at[optKey(r)] = i; });
  p.put.forEach(function (r) { var k = optKey(r); if (k in at) out[at[k]] = r; });       // someone else deleted it: leave it deleted
  p.add.forEach(function (r) { var k = optKey(r); if (!(k in at)) { out.push(r); at[k] = out.length - 1; } });
  return out;
}
function optLabel(p) {
  var all = p.add.concat(p.put), kinds = {};
  all.forEach(function (r) { kinds[r[0]] = 1; });
  if (kinds.b) return 'the announcement';
  if (kinds.d) return 'the document';
  if (kinds.k) return 'your acknowledgment';
  if (kinds.s) return 'your signature';
  if (p.del.length) return 'the delete';
  return 'your change';
}
function optSaveList() { v21Set('officehub.v21.unsaved', OPT.open.map(function (j) { return { patch: j.patch, held: j.held, label: j.label, at: j.at }; })); }
function optNote() {
  var b = $('banner'); if (!b) return;
  if (!OPT.failed.length) { if (b.dataset.v21) { delete b.dataset.v21; b.style.cursor = ''; b.hidden = true; } return; }
  var one = OPT.failed.length === 1;
  b.className = 'banner'; b.dataset.v21 = '1'; b.style.cursor = 'pointer';
  text(b, 'Didn’t save ' + (one ? OPT.failed[0].label : OPT.failed.length + ' changes') + '. Click here to try again.'); b.hidden = false;
}
var mutateV20 = Docs.mutate;
Docs.mutate = function (tt, fn, adminFn) {
  if (adminFn || !state || !state.records || store.mode() !== 'google') return mutateV20(tt, fn, adminFn);   // admin setup and local mode: as before
  var before = state.records, out = fn(JSON.parse(JSON.stringify(before)), state);      // a separate copy: some changes edit records in place
  if (out === null) return Promise.resolve(state);                                     // refused (the message comes from the caller)
  var patch = optDiff(before, out);
  if (!patch.add.length && !patch.put.length && !patch.del.length) return Promise.resolve(state);
  var shown = {}; Object.keys(state).forEach(function (k) { shown[k] = state[k]; }); shown.records = out; shown.v21shown = 1;
  optQueue({ patch: patch, held: [], label: optLabel(patch), at: Date.now() });
  return Promise.resolve(shown);
};
function optQueue(job) {
  OPT.n++; OPT.last = job; OPT.open.push(job); optSaveList();
  OPT.chain = OPT.chain.then(function () {
    return mutateV20(t, function (recs) { return optApply(recs, job.patch); });
  }).then(function (s) {
    OPT.n--; job.done = true;
    OPT.open = OPT.open.filter(function (j) { return j !== job; }); optSaveList();
    job.held.forEach(function (item) { postToOfficeScriptV19(item); }); job.held = [];   // email / phone messages go only after the save landed
    if (!OPT.n) { refresh(s); optNote(); }
  }, function (err) {
    OPT.n--; job.err = String((err && (err.code || err.message)) || err); OPT.failed.push(job); optSaveList(); optNote();
    if (!OPT.n) { POLL.last = 0; setTimeout(function () { pollNow(true); }, 50); }
  });
}
function optRetry() {
  if (!OPT.failed.length || !state) return;
  var jobs = OPT.failed; OPT.failed = []; optNote();
  OPT.open = OPT.open.filter(function (j) { return jobs.indexOf(j) < 0; });
  var recs = state.records.slice();
  jobs.forEach(function (j) { recs = optApply(recs, j.patch); });
  var shown = {}; Object.keys(state).forEach(function (k) { shown[k] = state[k]; }); shown.records = recs; shown.v21shown = 1;
  jobs.forEach(function (j) { j.done = false; optQueue(j); });
  refresh(shown); toast('Saving…');
}
if ($('banner')) $('banner').addEventListener('click', function () { if ($('banner').dataset.v21) optRetry(); });
window.addEventListener('beforeunload', function (e) { if (OPT.n) { e.preventDefault(); e.returnValue = ''; } });
var pollEditingV20 = pollEditing;
pollEditing = function () { return OPT.n > 0 || pollEditingV20(); };   // never reload over a change that is still saving
var postToOfficeScriptV20 = postToOfficeScript;
postToOfficeScript = function (item) {
  var job = OPT.last;
  if (!job || job.done || !OPT.n || !item) return postToOfficeScriptV20(item);
  var b = V5.beacon;                                                                     // same Phone flag rule as v20
  if (b && (item.mode === 'hubAnnouncement' || item.mode === 'hubSchedule')) { if (Date.now() - b.t < 30000) { item.push = b.push; if (b.urgent != null) item.urgent = !!b.urgent; } V5.beacon = null; }
  job.held.push(item); optSaveList();
};
var refreshV20b = refresh;
refresh = function (s) {
  if (s && s.records && OPT.failed.length && !s.v21shown) {                             // newer copy from the server: unsaved changes stay on screen
    var c = {}; Object.keys(s).forEach(function (k) { c[k] = s[k]; });
    OPT.failed.forEach(function (j) { c.records = optApply(c.records, j.patch); }); c.v21shown = 1; s = c;
  }
  refreshV20b(s); if (OPT.failed.length) optNote();
};

/* the read-receipt / pin step: sent once the announcement is saved, retried until the script answers */
var ANNQ = { list: v21Get('officehub.v21.annsave') || [], busy: false, timer: 0, tries: 0 };
v5AfterBulletinSave = function (s) {
  var p = V5.pending; if (!p || !s || OPT.n > 0 || OPT.failed.length) return;          // waits until the save really landed
  var id = p.editId, b = null;
  if (!id) Docs.bulletinsOf(s.records).forEach(function (x) { if (p.before.indexOf(x.id) < 0 && x.title === p.title) id = x.id; });
  if (!id) { if (Date.now() - p.t > 120000) V5.pending = null; return; }
  V5.pending = null;
  var isNew = !p.editId || p.wasSched;
  Docs.bulletinsOf(s.records).forEach(function (x) { if (x.id === id) b = x; });
  if (isNew && b && Docs.isLive(b) && p.choice.push && !p.choice.email)                 // Phone without Email: the script sends the notification itself
    postToOfficeScriptV19({ id: id, title: b.title, message: b.message, url: b.url, mode: 'hubAnnouncement', notifyOffice: false, push: true, urgent: !!p.choice.urgent });
  ANNQ.list = ANNQ.list.filter(function (x) { return x.id !== id; });
  ANNQ.list.push({ id: id, isNew: isNew, email: p.choice.email, push: p.choice.push, ack: p.choice.ack, pin: p.choice.pin, urgent: !!p.choice.urgent, wasLive: p.wasLive, at: Date.now() });
  v21Set('officehub.v21.annsave', ANNQ.list); ANNQ.tries = 0; annSend();
};
function annSend() {
  clearTimeout(ANNQ.timer);
  ANNQ.list = ANNQ.list.filter(function (x) { return Date.now() - x.at < 86400000; });
  if (ANNQ.busy || !ANNQ.list.length) { v21Set('officehub.v21.annsave', ANNQ.list); return; }
  if (!me) { ANNQ.timer = setTimeout(annSend, 3000); return; }
  ANNQ.busy = true;
  var x = ANNQ.list[0];
  hv5('ann.save', { id: x.id, isNew: x.isNew, email: x.email, push: x.push, ack: x.ack, pin: x.pin, urgent: !!x.urgent }).then(function (r) {
    ANNQ.busy = false;
    if (!r) {                                                                            // no answer: try again (1 s, 2 s, 5 s, 15 s, then every 30 s)
      ANNQ.timer = setTimeout(annSend, [1000, 2000, 5000, 15000][ANNQ.tries++] || 30000); return;
    }
    ANNQ.tries = 0; ANNQ.list = ANNQ.list.filter(function (y) { return y !== x; }); v21Set('officehub.v21.annsave', ANNQ.list);
    if (r.ok) { if (x.wasLive && (x.email || x.push)) toast('Saved. Staff were told about the change.'); v5Load(true); }
    else if (r.code !== 'NOT_FOUND') toast('Saved, but the notification step reported a problem (' + (r.code || 'ERROR') + ').');
    if (ANNQ.list.length) annSend();
  });
}

/* v30: District Days from the Trello District Day planner (Phone Addon v16). Read-only: handed to the Time Off calendar,
   never saved. With an older office script nothing arrives and the calendar shows the Hub's District Days only, as before. */
function plannerDays(list) {
  window.OH_PLANNER_DD = list;
  if (window.OfficeTimeOff && window.OfficeTimeOff.setPlannerDays) window.OfficeTimeOff.setPlannerDays(list);
}

/* cheap change checks: one small answer instead of three full reloads */
var STAMP = { last: null, ok: false, at: 0, busy: false };
function stampCheck() {
  if (STAMP.busy || document.hidden || !me || !state || store.mode() !== 'google' || STAMP.off) return;
  STAMP.busy = true;
  hv5('stamp').then(function (r) {
    STAMP.busy = false;
    STAMP.fail = (r && r.ok && r.hub) ? 0 : (STAMP.fail || 0) + 1;
    if (!r || !r.ok || !r.hub) { if (r && !r.ok && r.code) STAMP.off = true; STAMP.ok = false; return; }   // older office script: the 45-second reloads carry on
    if (Array.isArray(r.pd)) plannerDays(r.pd);   // v30: a new, moved or deleted planner day shows within about 15 seconds
    var was = STAMP.last; STAMP.last = r; STAMP.ok = true; STAMP.at = Date.now();
    if (!was) return;
    if (r.hub !== was.hub) pollNow(true);
    if (r.to !== was.to && window.OfficeTimeOff && window.OfficeTimeOff.refresh) window.OfficeTimeOff.refresh(true);
    if (r.x !== was.x || r.hub !== was.hub) v5Load(true);
  }, function () { STAMP.busy = false; STAMP.fail = (STAMP.fail || 0) + 1; });
}
function stampFresh() { return STAMP.ok && Date.now() - STAMP.at < 60000; }
window.OfficeHubStampFresh = stampFresh;   // Time Off skips its own 45-second reload while this works
var pollNowV20 = pollNow;
pollNow = function (force) { if (!force && stampFresh()) return; return pollNowV20(force); };
var v5LoadV20 = v5Load;
v5Load = function (force) {
  if (!force && V5.loaded && stampFresh()) return Promise.resolve(V5.st);
  return v5LoadV20(force).then(function (st) {   // an announcement popup that opened before this answer came gets its right button label
    var ov = $('bulletin-overlay'), bb = ov && !ov.hidden && popQueue[popIndex], a = bb && v5Ann(bb.id);
    if (bb) text($('bp-ack'), a && a.ack ? 'I’ve read this' : 'Acknowledge');
    return st;
  });
};
setInterval(function () { stampCheckPaced(); }, 15000);   // v24: backs off after failures, slows down when nobody is using the window
document.addEventListener('visibilitychange', function () { if (!document.hidden) setTimeout(stampCheck, 300); });
window.addEventListener('focus', function () { setTimeout(stampCheck, 300); });

/* reopened after a change did not finish saving: say so (and let the person save it with one click) */
(function v21Resume() {
  var saved = v21Get('officehub.v21.unsaved') || [];
  function go() {
    if (!state || !me) { setTimeout(go, 1000); return; }
    if (saved.length) {
      saved.forEach(function (j) { j.held = j.held || []; OPT.failed.push(j); OPT.open.push(j); });
      optNote();
    }
    if (ANNQ.list.length) annSend();
    stampCheck();
  }
  setTimeout(go, 1500);
})();

/* ---------- v23: Phone app pairing codes (Phone Addon v8) ----------
   Settings > "Phone app: add a phone" (administrators): pick a staff member, make a short code like 482-913
   (works once, 24 hours), then copy or email the setup steps. With an older office script the card stays hidden. */
var PC8 = { list: null, busy: false, last: null };
var PC8_APP_LINK = 'https://repcallahan.github.io/District-Day/app/';
function pc8Render() {
  var card = $('phone-code-card'); if (!card) return;
  var on = V5.ok && isAdmin() && V5.st && V5.st.admin;
  if (!on) { card.hidden = true; return; }
  if (PC8.list) { card.hidden = false; return; }
  if (PC8.busy) return;
  PC8.busy = true;
  hv5('phone.list').then(function (r) {
    PC8.busy = false;
    if (!r || !r.ok || !Array.isArray(r.staff)) { card.hidden = true; return; }
    PC8.list = r.staff; pc8Fill(); card.hidden = false;
  }, function () { PC8.busy = false; });
}
function pc8Fill() {
  var sel = $('pc8-emp'), cur = sel.value;
  sel.innerHTML = '';
  PC8.list.forEach(function (s) {
    var o = document.createElement('option'); o.value = s.emp;
    o.textContent = s.name + (s.phones ? ' (' + s.phones + (s.phones === 1 ? ' phone' : ' phones') + ')' : '');
    sel.appendChild(o);
  });
  if (cur) sel.value = cur;
}
function pc8Until(ms) {
  try {
    return new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
  } catch (e) { return fmtStampTime(new Date(ms).toISOString()); }
}
function pc8Message(r) {
  var first = String(r.name || '').split(/\s+/)[0] || '';
  return (first ? 'Hi ' + first + ', here' : 'Here') + ' is how to set up the Office Hub app on your iPhone:\n' +
    '1. Open this link in Safari: ' + PC8_APP_LINK + '\n' +
    '2. Tap Share, then Add to Home Screen.\n' +
    '3. Open Office Hub from your Home Screen and enter this pairing code: ' + r.code + '\n' +
    '4. Choose a 4-digit PIN.\n' +
    'The code works once and expires in ' + (r.hours || 24) + ' hours.';
}
function pc8Show(r) {
  text($('pc8-name'), 'Code for ' + r.name);
  text($('pc8-code'), r.code);
  text($('pc8-until'), 'Works once, until ' + pc8Until(r.exp) + '.');
  $('pc8-msg').value = pc8Message(r);
  $('pc8-out').hidden = false;
}
function pc8Copy() {
  var ta = $('pc8-msg'), msg = ta.value;
  function fallback() { try { ta.focus(); ta.select(); document.execCommand('copy'); toast('Copied'); } catch (e) { toast('Select the text and copy it'); } }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg).then(function () { toast('Copied'); }, fallback);
  else fallback();
}
function pc8Mail() {
  if (!PC8.last) return;
  var to = staffEmailOf(PC8.last.emp) || '';
  var href = 'mailto:' + encodeURIComponent(to).replace(/%40/g, '@') + '?subject=' + encodeURIComponent('Office Hub phone app') + '&body=' + encodeURIComponent($('pc8-msg').value);
  var a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
}
(function bindPc8() {
  if (!$('pc8-go')) return;
  $('pc8-go').addEventListener('click', function () {
    var b = $('pc8-go'), emp = $('pc8-emp').value; if (isBusy(b) || !emp) return;
    text($('pc8-error'), '');
    withDots(b, hv5('phone.code', { emp: emp, admin: $('pc8-admin').checked }).then(function (r) {
      if (!r || !r.ok) { text($('pc8-error'), r && r.code === 'NO_PERSON' ? 'That person is not on the board anymore.' : 'Could not make a code. Try again.'); return; }
      r.emp = emp; PC8.last = r; pc8Show(r);
    }));
  });
  $('pc8-emp').addEventListener('change', function () { $('pc8-out').hidden = true; PC8.last = null; });
  $('pc8-copy').addEventListener('click', pc8Copy);
  $('pc8-mail').addEventListener('click', pc8Mail);
})();
var v5RenderOfficeV22 = v5RenderOffice;
v5RenderOffice = function () { v5RenderOfficeV22(); pc8Render(); };
var renderSettingsForRoleV22 = renderSettingsForRole;
renderSettingsForRole = function () { renderSettingsForRoleV22(); v5Load(false).then(pc8Render); };

/* ---------- v24: one-trip load helpers, calmer background checks ---------- */
function v5Prime(res) {   // the announcement states that came with the one-trip answer (same as a v5Load answer)
  V5.loaded = Date.now();
  V5.ok = !!(res && res.ok && res.ann); V5.st = V5.ok ? res : null;
  if (V5.ok) {
    renderAll(); v5MarkShown();
    if (document.querySelector('[data-section-panel="settings"]:not([hidden])')) v5RenderOffice();
    var ov = $('bulletin-overlay'), bb = ov && !ov.hidden && popQueue[popIndex], a = bb && v5Ann(bb.id);
    if (bb) text($('bp-ack'), a && a.ack ? 'I’ve read this' : 'Acknowledge');
  }
}
var PACE = { n: 0, skip: 0, at: Date.now() };
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
  document.addEventListener(ev, function () { PACE.at = Date.now(); }, { passive: true, capture: true });
});
function stampCheckPaced() {
  var f = STAMP.fail || 0;
  if (f && PACE.skip++ < Math.min(8, f * 2)) return;   // after failures: wait 30 s, 60 s ... up to 2 minutes between tries
  PACE.skip = 0;
  if (Date.now() - PACE.at > 300000 && (++PACE.n % 3) !== 0) return;   // nobody has touched the window for 5 minutes: every 45 seconds
  stampCheck();
}
