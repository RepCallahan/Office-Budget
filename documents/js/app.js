/* global TrelloPowerUp, Docs */
'use strict';
var t = TrelloPowerUp.iframe();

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
function isAdmin() { return Docs.isAdmin(me, state && state.admin); }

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
  if (!preview) {
    window.open(d.url, '_blank', 'noopener,noreferrer');
    return;
  }
  viewId = d.id;
  text($('viewer-title'), d.title);
  $('viewer-frame').title = d.title;
  $('viewer-frame').src = preview;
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
    if (Docs.previewUrl(d.url)) { e.preventDefault(); openViewer(d); }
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
    showBanner('Office Hub could not move to Google storage yet, so it is still using Trello and works as before. ' + Docs.saveErrorMessage(state.cloudError));
    if (ban) ban.className = 'banner is-full';
  } else if (state.missing > 0) showBanner(Docs.missingMessage());
  else if (cap.full) showBanner(Docs.needCardMessage(cap.nextTitle));
  else if (cap.warn && cap.google) showBanner('Google storage is ' + cap.percent + '% full. Room for about ' + cap.roomFor + ' more items.');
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
  if ($('cloud-status')) {
    text($('cloud-status'), google
      ? 'Documents, signatures, and announcements are stored in Google.'
      : 'Data is still on Trello. If you have already opened Office Budget on this computer, Office Hub will pick up the script link and move by itself. Otherwise paste the same Apps Script link (the Webhook URL from Office Budget’s Settings) and click Save link.');
  }
  if ($('cloud-form')) $('cloud-form').hidden = google || !canWrite;
  if ($('about-text')) {
    text($('about-text'), google
      ? 'Documents live on Google Drive. Titles, links, signatures, and announcements are stored in Google, in the Office Budget Email script, and only people with access to this board can open them. Staff see only their own signature and acknowledgements. That is hidden from view, not encrypted.'
      : 'Documents live on Google Drive. This app only keeps the titles, links, signatures, and announcements, and stores them on this Trello board. Staff see only their own signature and acknowledgements. That is hidden from view, not encrypted: someone technical with board access could read the raw Trello data.');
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
}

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
function renderAll() { renderList(); renderAnnouncements(); }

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
  text($('confirm-text'), '“' + d.title + '” will be removed for everyone on this board' + (Docs.hasSigs(state.records, id) ? ', along with all of its signatures and signature history' : '') + '. The file in Google Drive is not touched. This cannot be undone.');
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


$('cloud-form').addEventListener('submit', function (e) {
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
    if (store.mode() === 'google') { $('cloud-url').value = ''; toast('Moved to Google'); }
    else if (store.error()) text($('cloud-error'), Docs.saveErrorMessage(store.error()));
  }).catch(function (err) {
    text($('cloud-error'), Docs.saveErrorMessage(err));
  }));
});

/* ---------- start ---------- */
t.render(function () {
  canWrite = typeof t.memberCanWriteToModel === 'function' ? t.memberCanWriteToModel('board') : true;
  renderChips();
  return Promise.all([store.load(), Docs.whoAmI(t), Docs.boardMembers(t), Docs.workspaceOrBoardMembers(t)]).then(function (res) {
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
    return loadStaffEmails().then(function () {
      if (isAdmin() && canWrite) {
        return runMemberPurge(purgeKeepMembers && purgeKeepMembers.length ? purgeKeepMembers : members);
      }
    });
  }).then(function () {
    if (me) Docs.rememberOpen(t, state.records, me.id);
    renderAll();
    showSection(Docs.requestedSection());
    hideLoader();
    maybePromptStaffEmail();
  }).catch(function (err) {
    hideLoader();
    showBanner(err && err.cloud ? Docs.saveErrorMessage(err) : 'Could not load documents. Close and reopen this window.');
    var ban = $('banner');
    if (ban) { ban.className = 'banner is-full'; ban.hidden = false; }
  });
});
