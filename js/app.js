/* global TrelloPowerUp, BudgetSync */

var t = TrelloPowerUp.iframe();
var currentBudget = null;
var editingId = null;
var originalBy = '';
var currentMemberName = 'you';
var canWrite = true;

var viewSetup = document.getElementById('view-setup');
var viewBudget = document.getElementById('view-budget');
var currentSection = 'overview';

BudgetSync.applyTheme(t);

// Reads and saves go through the store: Google storage once this board has been
// moved (automatically, on first open), Trello until then.
var store = BudgetSync.createStore(t, { canWrite: function () { return canWrite; } });

// Google problems get their own clear message; everything else keeps the old text.
function errText(e, fallback) {
  return e && e.cloud ? BudgetSync.saveErrorMessage(e) : fallback;
}

function showCloudError(e) {
  var box = document.getElementById('cloud-error');
  if (!box) return;
  box.hidden = !e;
  text(box, !e ? '' : (e.cloud ? BudgetSync.saveErrorMessage(e) : 'Could not load the budget. Close and reopen Office Budget.'));
}

// Fullscreen t.modal iframes are already sized by Trello. t.sizeTo() here can
// collapse the iframe to 0 height in Safari when 100%/100dvh is measured too
// early, leaving a blank window until a click. Force a reflow/paint instead.
function kickPaint() {
  var root = document.documentElement;
  var body = document.body;
  if (!root || !body) return;
  void root.offsetWidth;
  requestAnimationFrame(function () {
    void body.offsetHeight;
    requestAnimationFrame(function () {
      void body.offsetHeight;
    });
  });
}

/* ---------- saving dots ----------
 * While a save is on its way to Google, the clicked button shows three small
 * animated dots, keeps its size, and is disabled so it cannot be pressed twice.
 * The label comes back when the save finishes or fails (errors show as before).
 */
function submitBtn(event) {
  var form = event && event.target;
  return (event && event.submitter) || (form && form.querySelector ? form.querySelector('button[type="submit"]') : null);
}

function isBusy(btn) {
  return !!(btn && btn.getAttribute('data-busy') === '1');
}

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
    if (typeof afterSaveButton === 'function') afterSaveButton(btn);
  }
  return Promise.resolve(promise).then(function (v) { done(); return v; }, function (e) { done(); throw e; });
}

// Re-apply the normal enabled/disabled rules (e.g. Send update now needs a link).
function afterSaveButton() {
  if (currentBudget) renderSettings(currentBudget);
}

function showView(name) {
  viewSetup.hidden = name !== 'setup';
  viewBudget.hidden = name !== 'budget';
  kickPaint();
}

function placeExpenseForm(section) {
  var panel = document.getElementById('expense-panel');
  var slot = document.getElementById(section === 'expenses' ? 'form-slot-expenses' : 'form-slot-overview');
  if (panel && slot && panel.parentNode !== slot) slot.appendChild(panel);
}

function showSection(name) {
  var allowed = { overview: true, budget: true, expenses: true, reports: true, settings: true };
  if (!allowed[name]) name = 'overview';
  currentSection = name;
  document.querySelectorAll('.nav-btn[data-section]').forEach(function (btn) {
    var on = btn.getAttribute('data-section') === name;
    btn.classList.toggle('is-active', on);
    if (on) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  document.querySelectorAll('.app-section').forEach(function (section) {
    section.hidden = section.getAttribute('data-section-panel') !== name;
    section.classList.toggle('is-active', !section.hidden);
  });
  if (name === 'overview' || name === 'expenses') placeExpenseForm(name);
  if (name === 'reports' && currentBudget) renderReport(currentBudget);
  kickPaint();
}

function text(node, value) {
  if (node) node.textContent = value == null ? '' : String(value);
}

function moneyReport(value) {
  var num = Number(value);
  if (!isFinite(num)) num = 0;
  var negative = num < 0;
  var formatted = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return (negative ? '-$' : '$') + formatted;
}

function longDate(iso) {
  if (!iso) return '';
  var parts = String(iso).split('-');
  if (parts.length !== 3) return String(iso);
  var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var m = parseInt(parts[1], 10);
  var d = parseInt(parts[2], 10);
  if (!m || m < 1 || m > 12) return String(iso);
  return months[m - 1] + ' ' + d + ', ' + parts[0];
}

function generatedStamp() {
  var d = new Date();
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) +
    ' at ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function el(tag, attrs, children) {
  var node = document.createElement(tag);
  if (attrs) {
    Object.keys(attrs).forEach(function (key) {
      if (key === 'className') node.className = attrs[key];
      else if (key === 'text') node.textContent = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
  }
  (children || []).forEach(function (child) {
    if (child == null || child === '') return;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  });
  return node;
}

var expOther = document.getElementById('exp-other');
document.getElementById('exp-category').addEventListener('change', function () { updateCategoryHint(); });

function packedFromForm(value) {
  var catVal = String(value || '');
  if (!catVal) return '';
  if (catVal === BudgetSync.UNPLANNED || BudgetSync.isCustomPacked(catVal)) return catVal;
  if (/^\d+$/.test(catVal)) {
    var n = parseInt(catVal, 10);
    if (n >= 0 && n < BudgetSync.CATEGORIES.length) return n;
  }
  return catVal;
}

function fillCategorySelect(budget, selectedPacked) {
  var select = document.getElementById('exp-category');
  if (!select) return;
  var current = selectedPacked;
  if (current === undefined || current === null) current = packedFromForm(select.value);
  select.textContent = '';
  select.appendChild(el('option', { value: '', text: 'Choose a category' }));
  var planned = BudgetSync.sortPlanned((budget && budget.c) || []);
  planned.forEach(function (cat) {
    select.appendChild(el('option', { value: BudgetSync.packCustomId(cat.id), text: cat.name }));
  });
  select.appendChild(el('option', { value: BudgetSync.UNPLANNED, text: 'Other / Unplanned' }));
  var linked = (current !== '' && current != null) ? BudgetSync.resolvePlannedCategory(current, budget) : null;
  if (linked) current = BudgetSync.packCustomId(linked.id);
  if (current !== '' && current != null && current !== BudgetSync.UNPLANNED && !BudgetSync.isCustomPacked(current)) {
    var label = BudgetSync.categoryLabel(current, budget) || String(current);
    select.appendChild(el('option', { value: String(current), text: label + ' (from earlier expenses)' }));
  } else if (BudgetSync.isCustomPacked(current) && !BudgetSync.findPlanned(budget, BudgetSync.customIdFromPacked(current))) {
    select.appendChild(el('option', { value: String(current), text: (BudgetSync.categoryLabel(current, budget) || 'Category') + ' (from earlier expenses)' }));
  }
  if (current !== '' && current != null) select.value = String(current);
  if (expOther) {
    expOther.hidden = true;
    expOther.value = '';
  }
  updateCategoryHint();
}

function svgIcon(name, size) {
  var paths = {
    plus: 'M12 5v14M5 12h14',
    edit: 'M4 20h4l10.5-10.5a2.12 2.12 0 0 0-3-3L5 17v3zM13.5 6.5l4 4',
    trash: 'M4 7h16M9 7V5h6v2M8 7l1 12h6l1-12'
  };
  var ns = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(ns, 'svg');
  var dim = String(size || 16);
  svg.setAttribute('width', dim);
  svg.setAttribute('height', dim);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  var d = paths[name] || paths.plus;
  var path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.appendChild(path);
  return svg;
}

function setFormHeading(label, kind) {
  var heading = document.getElementById('form-heading');
  heading.textContent = '';
  heading.appendChild(svgIcon(kind === 'edit' ? 'edit' : 'plus', 16));
  heading.appendChild(document.createTextNode(label));
}

function resetExpenseForm() {
  editingId = null;
  originalBy = '';
  setFormHeading('Add expense', 'plus');
  document.getElementById('expense-form').reset();
  document.getElementById('exp-date').value = BudgetSync.todayISO();
  fillCategorySelect(currentBudget, '');
  document.getElementById('exp-cancel').hidden = true;
  document.getElementById('exp-delete').hidden = true;
  document.getElementById('exp-save').textContent = 'Save expense';
  text(document.getElementById('exp-by'), currentMemberName);
  BudgetSync.showError(document.getElementById('exp-error'), '');
}

function startEdit(item) {
  editingId = item.id;
  originalBy = item.by || '';
  setFormHeading('Edit expense', 'edit');
  document.getElementById('exp-date').value = item.date;
  document.getElementById('exp-desc').value = item.desc;
  document.getElementById('exp-amount').value = item.amount;
  fillCategorySelect(currentBudget, item.catPacked != null && item.catPacked !== '' ? item.catPacked : BudgetSync.packCategory(item));
  document.getElementById('exp-cancel').hidden = false;
  document.getElementById('exp-delete').hidden = false;
  document.getElementById('exp-save').textContent = 'Save changes';
  text(document.getElementById('exp-by'), originalBy || currentMemberName);
  BudgetSync.showError(document.getElementById('exp-error'), '');
  document.getElementById('expense-form').scrollIntoView({ block: 'nearest' });
}

function renderBanners(budget) {
  var box = document.getElementById('banners');
  box.textContent = '';
  var left = BudgetSync.leftOf(budget);
  var info = BudgetSync.storageInfo(budget);
  if (left < 0) {
    box.appendChild(el('div', { className: 'banner banner-over', text: 'Overspent by ' + BudgetSync.formatMoney(Math.abs(left)) + '.' }));
  }
  if (info.needCard) box.appendChild(el('div', { className: 'banner banner-over', text: BudgetSync.needCardMessage(info.nextTitle) }));
  else if (info.full) box.appendChild(el('div', { className: 'banner banner-over', text: BudgetSync.fullMessage() }));
  else if (info.needSetup) box.appendChild(el('div', { className: 'banner banner-warn', text: BudgetSync.setupCardMessage() }));
  else if (info.warn) box.appendChild(el('div', { className: 'banner banner-warn', text: BudgetSync.warnMessage(info) }));
  if (info.cloudError) {
    box.appendChild(el('div', { className: 'banner banner-over', text: 'Office Budget could not move to office storage yet, so it is still using Trello and works as before. ' + BudgetSync.saveErrorMessage(info.cloudError) }));
  }
  if (info.missing && info.missing.length) {
    box.appendChild(el('div', { className: 'banner banner-warn', text: 'A Budget Storage card could not be read. If you archived it, that is okay. If expenses are missing, open Menu → Archived items, send the “Budget Storage” card back to the board, and reopen Office Budget. Do not delete those cards.' }));
  }
}

function renderSummary(budget) {
  var spent = BudgetSync.spentOf(budget);
  var left = BudgetSync.leftOf(budget);
  var over = left < 0;
  var remainPct = BudgetSync.percentRemaining(budget);
  var usedPct = (Number(budget.t) || 0) > 0 ? Math.round((spent / budget.t) * 100) : 0;
  text(document.getElementById('hero-left'), BudgetSync.formatMoney(left));
  text(document.getElementById('hero-spent'), BudgetSync.formatMoney(spent));
  text(document.getElementById('hero-remain'), remainPct + '%');
  text(document.getElementById('hero-total'), BudgetSync.formatMoney(budget.t));
  text(document.getElementById('hero-period'), BudgetSync.formatPeriod(budget.p).replace(/^Period:\s*/, ''));
  var leftMetric = document.getElementById('hero-left').closest('.metric');
  var remainMetric = document.getElementById('hero-remain').closest('.metric');
  if (leftMetric) leftMetric.className = 'metric' + (over ? ' is-over' : '');
  if (remainMetric) remainMetric.className = 'metric' + (over ? ' is-over' : '');
  var bar = document.getElementById('hero-bar');
  var nearLimit = over || usedPct >= 96;
  bar.className = 'used-bar' + (nearLimit ? (over ? ' is-over' : ' is-warn') : '');
  bar.style.width = Math.max(0, Math.min(100, over ? 100 : usedPct)) + '%';
  var usedLabel = document.getElementById('hero-used');
  usedLabel.className = 'used-label' + (nearLimit ? (over ? ' is-over' : ' is-warn') : '');
  text(usedLabel, (over ? usedPct : Math.max(0, usedPct)) + '% used');
  var starting = BudgetSync.effectiveStartingOf(budget);
  var logged = BudgetSync.loggedSpentOf(budget);
  var sub = document.getElementById('expense-sub');
  if (starting && logged) text(sub, 'Includes ' + BudgetSync.formatMoney(starting) + ' already spent, plus ' + BudgetSync.formatMoney(logged) + ' logged here.');
  else if (starting) text(sub, 'Includes ' + BudgetSync.formatMoney(starting) + ' already spent.');
  else if (logged) text(sub, BudgetSync.formatMoney(logged) + ' logged here.');
  else text(sub, 'No spending logged yet.');
  text(document.getElementById('expense-heading'), budget.e.length === 1 ? '1 expense' : budget.e.length + ' expenses');
}


// 20261212d: Expenses by category. Each category row opens to list the expenses in it (date, what it was for, who entered it,
// amount). Read-only, nothing saved. Open/closed state is kept for this visit only.
var openExpenseCats = {};
function renderExpensesByCategory(budget) {
  var host = document.getElementById('expense-categories');
  if (!host) return;
  host.textContent = '';
  var sum = BudgetSync.expensesByCategory(budget);
  if (!sum.rows.length) {
    host.appendChild(el('p', { className: 'empty-table', text: 'No expenses logged yet.' }));
    return;
  }
  var allOpen = sum.rows.every(function (row) { return openExpenseCats[row.label]; });
  var toggleAll = el('button', { type: 'button', className: 'ghost-btn', text: allOpen ? 'Collapse all' : 'Expand all' });
  toggleAll.addEventListener('click', function () {
    sum.rows.forEach(function (row) { openExpenseCats[row.label] = !allOpen; });
    renderExpensesByCategory(budget);
  });
  host.appendChild(el('div', { className: 'cat-tools' }, [toggleAll]));
  var body = [];
  sum.rows.forEach(function (row, i) {
    var open = !!openExpenseCats[row.label];
    var btn = el('button', { type: 'button', className: 'cat-toggle', 'aria-expanded': open ? 'true' : 'false', 'data-cat': String(i) }, [
      el('span', { className: 'cat-chev', 'aria-hidden': 'true', text: open ? '▾' : '▸' }),
      el('span', { text: row.label })
    ]);
    btn.addEventListener('click', function () {
      openExpenseCats[row.label] = !openExpenseCats[row.label];
      renderExpensesByCategory(budget);
      var again = document.querySelector('#expense-categories [data-cat="' + i + '"]');
      if (again) again.focus();
    });
    body.push(el('tr', { className: 'cat-head-row' }, [
      el('td', null, [btn]),
      el('td', { className: 'num', text: String(row.count) }),
      el('td', { className: 'num', text: BudgetSync.formatMoney(row.amount) }),
      el('td', { className: 'num', text: row.share + '%' })
    ]));
    if (open) {
      // Same table, same columns and look: one plain row per expense under its category.
      row.items.forEach(function (item) {
        var what = (item.date ? BudgetSync.formatDate(item.date) + ' · ' : '') + (item.desc || '(no description)') + (item.by ? ' · ' + item.by : '');
        body.push(el('tr', { className: 'cat-item-row' }, [
          el('td', { className: 'cat-item-what', text: what }),
          el('td', null),
          el('td', { className: 'num', text: BudgetSync.formatMoney(item.amount) }),
          el('td', null)
        ]));
      });
    }
  });
  body.push(el('tr', { className: 'cat-total-row' }, [
    el('td', null, [el('strong', { text: 'Total' })]),
    el('td', { className: 'num' }, [el('strong', { text: String(sum.count) })]),
    el('td', { className: 'num' }, [el('strong', { text: BudgetSync.formatMoney(sum.total) })]),
    el('td', { className: 'num' }, [el('strong', { text: sum.total > 0 ? '100%' : '0%' })])
  ]));
  host.appendChild(el('table', { className: 'expenses expenses-by-category' }, [
    el('thead', null, [el('tr', null, [
      el('th', { text: 'Category' }),
      el('th', { className: 'num', text: 'Expenses' }),
      el('th', { className: 'num', text: 'Total spent' }),
      el('th', { className: 'num', text: 'Share' })
    ])]),
    el('tbody', null, body)
  ]));
}

function renderCategories(budget) {
  renderExpensesByCategory(budget);
}

/* 20261212f Planned categories: one table. Type each planned amount in place, then press Save changes once.
   Same data as before (planned amount, group, name); nothing is written until Save. */
var pp = {
  cats: [], groups: [], newGroups: [], removed: [], total: 0, savedTotal: 0,
  open: {}, filter: 'all', q: '', addTo: null, built: false, refs: {}, grefs: {}
};
var PP_COLORS = ['#1b365d', '#047857', '#d97706', '#0e7490', '#5b7ea8', '#be185d', '#65a30d', '#b45309', '#0369a1', '#7a5c3e', '#9ca3af'];
var PP_UNITEMIZED = 'Other / unitemized';

function ppParse(v) {
  var n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.]/g, ''));
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
function ppFmtIn(n) {
  return n ? n.toLocaleString('en-US', { minimumFractionDigits: (n % 1 ? 2 : 0), maximumFractionDigits: 2 }) : '';
}
function ppDirty(c) { return c.isNew || c.planned !== c.saved || c.name !== c.savedName || c.g !== c.savedG; }
function ppDirtyCount() {
  var n = pp.removed.length + pp.newGroups.length + (pp.total !== pp.savedTotal ? 1 : 0);
  pp.cats.forEach(function (c) { if (ppDirty(c)) n += 1; });
  return n;
}
function ppStatus(c) {
  if (c.planned <= 0) return c.spent > 0 ? 'unplanned' : 'none';
  var p = c.spent / c.planned;
  return p > 1 ? 'over' : (Math.round(p * 100) >= 96 ? 'warn' : 'ok');
}
function ppShow(c) {
  var s = ppStatus(c);
  if (pp.filter === 'noplan' && c.planned > 0) return false;
  if (pp.filter === 'near' && s !== 'warn') return false;
  if (pp.filter === 'over' && s !== 'over') return false;
  if (pp.q && c.name.toLowerCase().indexOf(pp.q) < 0) return false;
  return true;
}
function ppById(id) {
  for (var i = 0; i < pp.cats.length; i++) if (pp.cats[i].id === id) return pp.cats[i];
  return null;
}
function ppNameTaken(name, exceptId) {
  var low = name.toLowerCase();
  return pp.cats.some(function (c) { return c.id !== exceptId && c.name.toLowerCase() === low; });
}
function ppLoad(budget) {
  var track = BudgetSync.plannedTracking(budget);
  var names = (budget.g || []).slice();
  pp.groups = names;
  pp.newGroups = [];
  pp.removed = [];
  pp.cats = track.categories.map(function (r) {
    var gn = r.group >= 0 && names[r.group] ? names[r.group] : '';
    return { id: String(r.id), name: r.name, planned: r.planned, spent: r.spent, g: gn, saved: r.planned, savedName: r.name, savedG: gn, isNew: false };
  });
  pp.total = pp.savedTotal = track.biennium;
  pp.track = track;
}
function ppMergeSpent(budget) {
  var track = BudgetSync.plannedTracking(budget);
  pp.track = track;
  track.categories.forEach(function (r) {
    var c = ppById(String(r.id));
    if (c) c.spent = r.spent;
  });
}

function ppMoneyCell(n) { return BudgetSync.formatMoney(n); }

function ppUsedNode(c) {
  var s = ppStatus(c);
  var frag = document.createDocumentFragment();
  var bar = el('div', { className: 'pp-bar' });
  var label = '';
  var cls = '';
  if (s === 'none') label = 'No amount yet';
  else if (s === 'unplanned') { var i0 = el('i', { className: 'is-over' }); i0.style.width = '100%'; bar.appendChild(i0); label = 'Spent, not planned'; cls = ' is-over'; }
  else {
    var pct = Math.round(c.spent / c.planned * 100);
    var i1 = el('i', { className: s === 'ok' ? '' : (s === 'warn' ? 'is-warn' : 'is-over') });
    i1.style.width = Math.min(100, pct) + '%';
    bar.appendChild(i1);
    label = s === 'over' ? 'Over by ' + ppMoneyCell(c.spent - c.planned) : pct + '% used';
    cls = s === 'warn' ? ' is-warn' : (s === 'over' ? ' is-over' : '');
  }
  frag.appendChild(bar);
  frag.appendChild(el('div', { className: 'pp-used' + cls, text: label }));
  return frag;
}
function ppLeftNode(c) {
  if (c.planned <= 0) return el('span', { className: 'pp-used', text: '—' });
  var l = c.planned - c.spent;
  return el('span', { className: l < 0 ? 'pp-neg' : '', text: ppMoneyCell(l) });
}
function ppUpdateRow(c) {
  var r = pp.refs[c.id];
  if (!r) return;
  r.row.className = 'pp-item pp-row' + (ppDirty(c) ? ' is-dirty' : '');
  r.left.textContent = '';
  r.left.appendChild(ppLeftNode(c));
  r.used.textContent = '';
  r.used.appendChild(ppUsedNode(c));
}
function ppGroupTotals(name) {
  var p = 0, s = 0, n = 0;
  pp.cats.forEach(function (c) { if (c.g === name) { p += c.planned; s += c.spent; n += 1; } });
  return { p: p, s: s, n: n };
}

function ppSummary() {
  var tp = 0, ts = 0;
  pp.cats.forEach(function (c) { tp += c.planned; ts += c.spent; });
  tp = Math.round(tp * 100) / 100;
  var un = Math.round((pp.total - tp) * 100) / 100;
  text(document.getElementById('plan-biennium'), BudgetSync.formatMoney(pp.total));
  text(document.getElementById('plan-total'), BudgetSync.formatMoney(tp));
  var u = document.getElementById('plan-unallocated');
  text(u, BudgetSync.formatMoney(un));
  u.className = 'metric-value pill ' + (un < 0 ? 'pill-red is-over' : 'pill-green');
  var warn = document.getElementById('plan-warn');
  if (un < 0) {
    warn.hidden = false;
    text(warn, 'Planned categories add up to ' + BudgetSync.formatMoney(tp) + ', which is ' + BudgetSync.formatMoney(Math.abs(un)) + ' more than the biennium budget.');
  } else { warn.hidden = true; text(warn, ''); }
  text(document.getElementById('pp-t-planned'), BudgetSync.formatMoney(tp));
  text(document.getElementById('pp-t-spent'), BudgetSync.formatMoney(ts));
  text(document.getElementById('pp-t-left'), BudgetSync.formatMoney(tp - ts));
  var bar = document.getElementById('pp-alloc-bar');
  var leg = document.getElementById('pp-alloc-legend');
  bar.textContent = ''; leg.textContent = '';
  var den = Math.max(pp.total, tp) || 1;
  var names = pp.groups.concat(['']);
  names.forEach(function (g, i) {
    var t = ppGroupTotals(g);
    if (t.p <= 0) return;
    var color = g === '' ? PP_COLORS[PP_COLORS.length - 1] : PP_COLORS[i % (PP_COLORS.length - 1)];
    var seg = el('i', { title: (g || 'No group') + ' ' + BudgetSync.formatMoney(t.p) });
    seg.style.width = (t.p / den * 100) + '%';
    seg.style.background = color;
    bar.appendChild(seg);
    var dot = el('b'); dot.style.background = color;
    leg.appendChild(el('span', null, [dot, (g || 'No group') + ' ' + BudgetSync.formatMoney(t.p)]));
  });
  if (un > 0) {
    var dot2 = el('b', { className: 'pp-dot-un' });
    leg.appendChild(el('span', null, [dot2, 'Unallocated ' + BudgetSync.formatMoney(un)]));
  }
  pp.groups.concat(['']).forEach(function (g) {
    var ref = pp.grefs[g];
    if (!ref) return;
    var t = ppGroupTotals(g);
    ref.p.textContent = BudgetSync.formatMoney(t.p);
    ref.s.textContent = BudgetSync.formatMoney(t.s);
    ref.l.textContent = t.p ? BudgetSync.formatMoney(t.p - t.s) : '';
  });
  var n = canWrite ? ppDirtyCount() : 0;
  document.getElementById('pp-savebar').hidden = n === 0;
  text(document.getElementById('pp-sb-n'), n);
  text(document.getElementById('pp-sb-t'), n === 1 ? 'unsaved change' : 'unsaved changes');
}

function ppCloseMenus() {
  Array.prototype.slice.call(document.querySelectorAll('.pp-menu')).forEach(function (m) { m.remove(); });
}

function ppRow(c) {
  var input = el('input', { type: 'text', inputmode: 'decimal', placeholder: '0', 'aria-label': 'Planned amount for ' + c.name });
  input.value = ppFmtIn(c.planned);
  if (!canWrite) input.readOnly = true;
  input.addEventListener('focus', function () { input.value = c.planned ? String(c.planned) : ''; input.select(); });
  input.addEventListener('input', function () { c.planned = ppParse(input.value); ppUpdateRow(c); ppSummary(); });
  input.addEventListener('blur', function () { input.value = ppFmtIn(c.planned); });
  input.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var all = Array.prototype.slice.call(document.querySelectorAll('#pp-body .pp-amt input'));
    var i = all.indexOf(input);
    if (all[i + 1]) all[i + 1].focus();
  });
  var amt = el('div', { className: 'pp-amt' }, [el('span', { text: '$', 'aria-hidden': 'true' }), input]);
  var left = el('div', { className: 'pp-num pp-c-left' });
  var used = el('div', { className: 'pp-c-used' });
  var menuCell = el('div', { className: 'pp-kw' });
  if (canWrite) {
    var k = el('button', { type: 'button', className: 'pp-kebab', 'aria-label': 'More for ' + c.name, 'aria-haspopup': 'menu', text: '⋯' });
    k.addEventListener('click', function (e) {
      e.stopPropagation();
      var had = menuCell.querySelector('.pp-menu');
      ppCloseMenus();
      if (had) return;
      var m = el('div', { className: 'pp-menu', role: 'menu' });
      [['Rename', function () { ppRenameDialog(c); }], ['Move to group', function () { ppMoveDialog(c); }], ['Delete', function () { ppDelete(c); }, 'pp-del']].forEach(function (it) {
        var b = el('button', { type: 'button', role: 'menuitem', className: it[2] || '', text: it[0] });
        b.addEventListener('click', function (ev) { ev.stopPropagation(); ppCloseMenus(); it[1](); });
        m.appendChild(b);
      });
      menuCell.appendChild(m);
    });
    menuCell.appendChild(k);
  }
  var row = el('div', { className: 'pp-item pp-row', role: 'row' }, [
    el('div', { className: 'pp-nm', text: c.name }), amt,
    el('div', { className: 'pp-num pp-c-spent', text: ppMoneyCell(c.spent) }), left, used, menuCell
  ]);
  pp.refs[c.id] = { row: row, left: left, used: used };
  ppUpdateRow(c);
  return row;
}

function ppGroupHead(name) {
  var open = pp.open[name] !== false;
  var t = ppGroupTotals(name);
  var btn = el('button', { type: 'button', className: 'pp-gt', 'aria-expanded': open ? 'true' : 'false' }, [
    el('span', { className: 'pp-chev', 'aria-hidden': 'true', text: open ? '▾' : '▸' }),
    name || 'No group',
    el('span', { className: 'pp-gn', text: String(t.n) })
  ]);
  btn.addEventListener('click', function () { pp.open[name] = !open; ppRender(); });
  var p = el('div', { className: 'pp-num pp-sub', text: BudgetSync.formatMoney(t.p) });
  var s = el('div', { className: 'pp-num pp-sub pp-c-spent', text: BudgetSync.formatMoney(t.s) });
  var l = el('div', { className: 'pp-num pp-sub pp-c-left', text: t.p ? BudgetSync.formatMoney(t.p - t.s) : '' });
  pp.grefs[name] = { p: p, s: s, l: l };
  return el('div', { className: 'pp-grp' }, [el('div', null, [btn]), p, s, l, el('div', { className: 'pp-c-used' }), el('div')]);
}

function ppRender() {
  var body = document.getElementById('pp-body');
  body.textContent = '';
  pp.refs = {}; pp.grefs = {};
  var any = false;
  pp.groups.concat(['']).forEach(function (g) {
    var all = pp.cats.filter(function (c) { return c.g === g; });
    var vis = all.filter(ppShow);
    if (g === '' && !all.length) return;
    if (!vis.length && (pp.filter !== 'all' || pp.q)) return;
    any = true;
    body.appendChild(ppGroupHead(g));
    if (pp.open[g] === false) return;
    vis.forEach(function (c) { body.appendChild(ppRow(c)); });
    if (!canWrite) return;
    if (pp.addTo === g) {
      var nm = el('input', { type: 'text', id: 'pp-n-name', maxlength: '40', placeholder: 'Category name', 'aria-label': 'Category name' });
      var am = el('input', { type: 'text', id: 'pp-n-amt', inputmode: 'decimal', placeholder: 'Planned $', 'aria-label': 'Planned amount' });
      var ok = el('button', { type: 'button', className: 'primary', text: 'Add' });
      var no = el('button', { type: 'button', className: 'ghost-btn', text: 'Cancel' });
      var err = el('span', { className: 'pp-err', role: 'alert' });
      var go = function () {
        var name = nm.value.trim();
        if (!name) { err.textContent = 'Enter a name.'; nm.focus(); return; }
        if (ppNameTaken(name, '')) { err.textContent = 'That category already exists.'; return; }
        pp.cats.push({ id: 'new' + (++ppSeq), name: name, planned: ppParse(am.value), spent: 0, g: g, saved: 0, savedName: name, savedG: g, isNew: true });
        pp.addTo = null; ppRender();
      };
      ok.addEventListener('click', go);
      no.addEventListener('click', function () { pp.addTo = null; ppRender(); });
      [nm, am].forEach(function (i) { i.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } }); });
      body.appendChild(el('div', { className: 'pp-addrow' }, [nm, am, ok, no, err]));
      setTimeout(function () { nm.focus(); }, 0);
    } else if (pp.filter === 'all' && !pp.q) {
      var link = el('button', { type: 'button', className: 'pp-addlink', text: '+ Add category' + (g ? ' to ' + g : '') });
      link.addEventListener('click', function () { pp.addTo = g; ppRender(); });
      body.appendChild(link);
    }
  });
  if (!any) body.appendChild(el('div', { className: 'pp-empty', text: pp.cats.length ? 'Nothing matches. Clear the search or choose All.' : 'No categories yet. Choose + Add category.' }));
  ppSummary();
}
var ppSeq = 0;

/* small dialog */
function ppDialog(title, lead, fields, buttons) {
  var ov = document.getElementById('pp-ov');
  ov.textContent = '';
  var dlg = el('div', { className: 'pp-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [el('h3', { text: title })]);
  if (lead) dlg.appendChild(el('p', { text: lead }));
  fields.forEach(function (f) { dlg.appendChild(f); });
  var err = el('p', { className: 'pp-err', role: 'alert' });
  dlg.appendChild(err);
  var acts = el('div', { className: 'pp-acts' });
  buttons.forEach(function (b) {
    var btn = el('button', { type: 'button', className: b.primary ? 'primary' : 'ghost-btn', text: b.t });
    btn.addEventListener('click', function () {
      var msg = b.fn ? b.fn() : '';
      if (msg) { err.textContent = msg; return; }
      ppCloseDialog();
    });
    acts.appendChild(btn);
  });
  dlg.appendChild(acts);
  ov.appendChild(dlg);
  ov.hidden = false;
  var first = dlg.querySelector('input,select');
  if (first) first.focus();
  dlg.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); var p = acts.querySelector('.primary'); if (p) p.click(); }
  });
}
function ppCloseDialog() {
  var ov = document.getElementById('pp-ov');
  ov.hidden = true; ov.textContent = '';
}
function ppField(label, control) {
  var id = 'pp-f-' + (++ppSeq);
  control.id = id;
  return el('div', { className: 'field' }, [el('label', { for: id, text: label }), control]);
}
function ppGroupSelect(sel) {
  var s = el('select');
  s.appendChild(el('option', { value: '', text: 'No group' }));
  pp.groups.forEach(function (g) { var o = el('option', { value: g, text: g }); if (g === sel) o.selected = true; s.appendChild(o); });
  return s;
}
function ppAddDialog(pre) {
  var nm = el('input', { type: 'text', maxlength: '40', placeholder: 'e.g. Facebook ads' });
  var am = el('input', { type: 'text', inputmode: 'decimal', placeholder: '0.00' });
  var gs = ppGroupSelect('');
  nm.value = (pre && pre.name) || '';
  am.value = pre && pre.amount ? String(pre.amount) : '';
  ppDialog('Add category', '', [ppField('Category name', nm), ppField('Planned amount', am), ppField('Group', gs)], [
    { t: 'Cancel' },
    { t: 'Add category', primary: true, fn: function () {
      var name = nm.value.trim();
      if (!name) return 'Enter a category name.';
      if (ppNameTaken(name, '')) return 'That category already exists.';
      pp.cats.push({ id: 'new' + (++ppSeq), name: name, planned: ppParse(am.value), spent: 0, g: gs.value, saved: 0, savedName: name, savedG: gs.value, isNew: true });
      pp.open[gs.value] = true;
      ppRender();
      return '';
    } }
  ]);
}
function ppRenameDialog(c) {
  var nm = el('input', { type: 'text', maxlength: '40' });
  nm.value = c.name;
  ppDialog('Rename category', '', [ppField('Name', nm)], [
    { t: 'Cancel' },
    { t: 'Rename', primary: true, fn: function () {
      var name = nm.value.trim();
      if (!name) return 'Enter a category name.';
      if (ppNameTaken(name, c.id)) return 'That category already exists.';
      c.name = name; ppRender(); return '';
    } }
  ]);
}
function ppMoveDialog(c) {
  var gs = ppGroupSelect(c.g);
  ppDialog('Move “' + c.name + '”', '', [ppField('Group', gs)], [
    { t: 'Cancel' },
    { t: 'Move', primary: true, fn: function () { c.g = gs.value; pp.open[c.g] = true; ppRender(); return ''; } }
  ]);
}
function ppGroupDialog() {
  var nm = el('input', { type: 'text', maxlength: '48', placeholder: 'e.g. Events' });
  ppDialog('Add group', 'A group keeps related categories together and shows a subtotal.', [ppField('Group name', nm)], [
    { t: 'Cancel' },
    { t: 'Add group', primary: true, fn: function () {
      var name = nm.value.trim();
      if (!name) return 'Enter a group name.';
      if (pp.groups.some(function (g) { return g.toLowerCase() === name.toLowerCase(); })) return 'That group already exists.';
      pp.groups.push(name); pp.newGroups.push(name); pp.open[name] = true;
      ppRender(); return '';
    } }
  ]);
}
function ppTotalDialog() {
  var am = el('input', { type: 'text', inputmode: 'decimal' });
  am.value = String(pp.total);
  ppDialog('Biennium budget', 'The total for the two-year period. You can also change it in Settings.', [ppField('Biennium budget', am)], [
    { t: 'Cancel' },
    { t: 'Update', primary: true, fn: function () {
      var v = ppParse(am.value);
      if (v <= 0) return 'Enter an amount above zero.';
      pp.total = v; ppSummary(); return '';
    } }
  ]);
}
function ppDelete(c) {
  var message = c.spent
    ? '“' + c.name + '” has expenses totaling ' + BudgetSync.formatMoney(c.spent) + '. Delete this planned category? Those expenses will be kept and shown as unplanned under the name “' + c.name + '”.'
    : 'Delete the planned category “' + c.name + '”?';
  if (!window.confirm(message)) return;
  pp.cats = pp.cats.filter(function (x) { return x !== c; });
  if (!c.isNew) pp.removed.push(c.id);
  ppRender();
}

function ppSave(btn) {
  if (!canWrite || !ppDirtyCount() || isBusy(btn)) return;
  withDots(btn, store.load().then(function (budget) {
    if (!budget) throw new Error('NO_BUDGET');
    var b = budget;
    var gnames = (b.g || []).slice();
    var gi = function (name) {
      if (!name) return -1;
      var i = gnames.indexOf(name);
      if (i < 0) { gnames.push(name); i = gnames.length - 1; }
      return i;
    };
    pp.newGroups.forEach(gi);
    pp.removed.forEach(function (id) { b = BudgetSync.deletePlannedCategory(b, id); });
    pp.cats.forEach(function (c) {
      if (!ppDirty(c)) return;
      b = BudgetSync.upsertPlannedCategory(b, { id: c.isNew ? '' : c.id, name: c.name, planned: c.planned, group: gi(c.g) });
    });
    var extras = {};
    if (gnames.length !== (b.g || []).length) extras.g = gnames;
    if (pp.total !== pp.savedTotal) extras.t = pp.total;
    if (Object.keys(extras).length) b = BudgetSync.withMeta(b, extras);
    return store.save(b);
  }).then(function () {
    pp.built = false;   // rebuild from what was saved
    return refresh();
  }).catch(function (e) {
    if (e && e.code === 'DUP') return window.alert('Not saved: two categories have the same name. Rename one and press Save changes again.');
    if (e && e.code === 'NAME') return window.alert('Not saved: a category has no name.');
    if (e && (e.code === 'FULL' || e.code === 'NEED_CARD')) return window.alert(BudgetSync.saveErrorMessage(e));
    window.alert(errText(e, 'Could not save. Your changes are still here; please try again.'));
  }));
}
function ppDiscard() {
  if (!ppDirtyCount()) return;
  if (!window.confirm('Discard all changes? Amounts, names, and added or deleted categories go back to the last saved version.')) return;
  pp.built = false;
  if (currentBudget) renderPlan(currentBudget);
}
function ppReset() { pp.built = false; pp.addTo = null; }

function ppRenderUnplanned(budget) {
  var host = document.getElementById('plan-unplanned');
  host.textContent = '';
  var track = pp.track;
  if (!track.unplannedSpent) {
    host.appendChild(el('p', { className: 'hint', text: 'No unplanned expenses this period. New expenses can use Other / Unplanned, and older state-report categories stay listed here.' }));
    return;
  }
  var hint = BudgetSync.formatMoney(track.unplannedSpent) + ' without a planned amount.';
  if (track.unitemized) {
    hint = BudgetSync.formatMoney(track.unitemized) + ' is Other / unitemized — the part of already-spent not assigned to a category.';
    if (track.unplannedLogged) hint += ' Another ' + BudgetSync.formatMoney(track.unplannedLogged) + ' was logged without a planned category.';
  }
  host.appendChild(el('p', { className: 'hint', text: hint }));
  var rows = el('div', { className: 'pp-unp' });
  track.unplannedGroups.forEach(function (row) {
    var kids = [el('div', { className: 'pp-unp-name', text: row.label }), el('div', { className: 'pp-unp-amt', text: BudgetSync.formatMoney(row.amount) })];
    if (canWrite && row.label !== PP_UNITEMIZED) {
      var b = el('button', { type: 'button', className: 'ghost-btn', text: 'Plan it' });
      b.addEventListener('click', function () { ppAddDialog({ name: String(row.label).slice(0, 40), amount: row.amount }); });
      kids.push(b);
    }
    rows.appendChild(el('div', { className: 'pp-unp-row' }, kids));
  });
  host.appendChild(rows);
}

function renderPlan(budget) {
  if (!pp.built || !ppDirtyCount()) { ppLoad(budget); pp.built = true; }
  else ppMergeSpent(budget);
  ppRender();
  ppRenderUnplanned(budget);
  var add = document.getElementById('pp-add-cat');
  var addG = document.getElementById('pp-add-group');
  var ed = document.getElementById('pp-bi-edit');
  [add, addG, ed].forEach(function (b) { if (b) b.hidden = !canWrite; });
}

(function ppWire() {
  document.getElementById('pp-add-cat').addEventListener('click', function () { ppAddDialog(null); });
  document.getElementById('pp-add-group').addEventListener('click', ppGroupDialog);
  document.getElementById('pp-bi-edit').addEventListener('click', ppTotalDialog);
  document.getElementById('pp-search').addEventListener('input', function () { pp.q = this.value.trim().toLowerCase(); ppRender(); });
  Array.prototype.slice.call(document.querySelectorAll('#pp-chips .pp-chip')).forEach(function (b) {
    b.addEventListener('click', function () {
      pp.filter = b.getAttribute('data-f');
      Array.prototype.slice.call(document.querySelectorAll('#pp-chips .pp-chip')).forEach(function (x) { x.classList.toggle('is-on', x === b); });
      ppRender();
    });
  });
  document.getElementById('pp-toggle').addEventListener('click', function () {
    var anyOpen = pp.groups.concat(['']).some(function (g) { return pp.open[g] !== false; });
    pp.groups.concat(['']).forEach(function (g) { pp.open[g] = !anyOpen; });
    this.textContent = anyOpen ? 'Expand all' : 'Collapse all';
    ppRender();
  });
  document.getElementById('pp-save').addEventListener('click', function () { ppSave(this); });
  document.getElementById('pp-discard').addEventListener('click', ppDiscard);
  document.addEventListener('click', ppCloseMenus);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { ppCloseMenus(); ppCloseDialog(); } });
  document.getElementById('pp-ov').addEventListener('click', function (e) { if (e.target === this) ppCloseDialog(); });
})();

function renderExpenseTable(wrap, list, emptyText) {
  wrap.textContent = '';
  if (!list.length) {
    wrap.appendChild(el('div', { className: 'empty-table', text: emptyText }));
    return;
  }
  var body = el('tbody');
  list.forEach(function (item) {
    var actions = el('td', { className: 'actions' });
    if (canWrite) {
      var editBtn = el('button', { className: 'row-btn', type: 'button', 'aria-label': 'Edit' });
      editBtn.appendChild(svgIcon('edit', 14));
      editBtn.appendChild(document.createTextNode('Edit'));
      editBtn.addEventListener('click', function () { startEdit(item); });
      var delBtn = el('button', { className: 'row-btn danger', type: 'button', 'aria-label': 'Delete' });
      delBtn.appendChild(svgIcon('trash', 14));
      delBtn.appendChild(document.createTextNode('Delete'));
      delBtn.addEventListener('click', function () { deleteExpense(item, delBtn); });
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
    }
    body.appendChild(el('tr', null, [
      el('td', { text: BudgetSync.formatDate(item.date) }),
      el('td', { text: item.desc || '' }),
      el('td', { text: item.cat || '' }),
      el('td', { className: 'num', text: BudgetSync.formatMoney(item.amount) }),
      el('td', { text: item.by || '' }),
      actions
    ]));
  });
  wrap.appendChild(el('table', { className: 'expenses' }, [
    el('thead', null, [el('tr', null, [
      el('th', { text: 'Date' }),
      el('th', { text: 'Description' }),
      el('th', { text: 'Category' }),
      el('th', { className: 'num', text: 'Amount' }),
      el('th', { text: 'Entered by' }),
      el('th', { text: '' })
    ])]),
    body
  ]));
}

function renderExpenses(budget) {
  var wrap = document.getElementById('expense-table-wrap');
  var list = BudgetSync.sortExpenses(budget.e);
  renderExpenseTable(wrap, list, 'No expenses logged in this period yet. Use the form on the right to add the first one.');
}

function renderRecent(budget) {
  var wrap = document.getElementById('recent-table-wrap');
  if (!wrap) return;
  var list = BudgetSync.sortExpenses(budget.e).slice(0, 5);
  renderExpenseTable(wrap, list, 'No expenses logged in this period yet. Use the form on the right to add the first one.');
}

function renderSettings(budget) {
  document.getElementById('set-total').value = budget.t;
  document.getElementById('set-starting').value = budget.s;
  var periodStart = budget.p || BudgetSync.currentBienniumStart();
  text(document.getElementById('set-period-start'), BudgetSync.formatDate(periodStart));
  text(document.getElementById('set-period-end'), BudgetSync.formatDate(BudgetSync.nextBienniumStart(periodStart)));
  document.getElementById('rollup-btn').disabled = !canWrite || !(budget.e && budget.e.length);
    document.getElementById('remove-btn').hidden = !canWrite;
  document.getElementById('exp-save').disabled = !canWrite;
  var info = BudgetSync.storageInfo(budget);
  var storage = document.getElementById('storage-line');
  storage.className = 'storage' + (info.full ? ' is-full' : info.warn ? ' is-warn' : '');
  text(storage, BudgetSync.storageLineText(info));
  var storageHelp = document.getElementById('storage-help');
  if (storageHelp) storageHelp.hidden = !!info.google;
  var ver = document.getElementById('app-version');
  if (ver) text(ver, 'Version ' + BudgetSync.ASSET_VERSION);
  if (window.OfficeCloud && OfficeCloud.showInfo) OfficeCloud.showInfo('Version ' + BudgetSync.ASSET_VERSION);   // 20261212c: App information (version + last refresh)
  var restoreBtn = document.getElementById('restore-cats-btn');
  if (restoreBtn) restoreBtn.disabled = !canWrite;
  if (info.full || info.needCard) document.getElementById('exp-save').disabled = true;
  var status = document.getElementById('webhook-status');
  if (status) {
    var statusParts = [];
    var statusInfo = webhookStatus || (budget.n ? { at: budget.n, ok: !!budget.o, kind: 'snapshot' } : null);
    if (statusInfo && statusInfo.at) {
      var when = BudgetSync.formatDateTimeChicago(statusInfo.at);
      if (statusInfo.kind === 'email') {
        statusParts.push(statusInfo.ok ? ('Last update sent ' + when + '.') : ('Last update try failed ' + when + '.'));
      } else {
        statusParts.push(statusInfo.ok ? ('Last snapshot saved ' + when + '.') : ('Last snapshot try failed ' + when + '.'));
      }
    }
    statusParts.push('On the last day of the month, the office emails the latest snapshot. Expenses entered after the last open will not be in that email until someone opens the app.');
    text(status, statusParts.join(' '));
  }
  var hookSave = document.getElementById('webhook-save');
  var hookSend = document.getElementById('webhook-send');
  if (hookSave) hookSave.disabled = !canWrite;
  if (hookSend) hookSend.disabled = !canWrite;
}

function renderBudget(budget) {
  currentBudget = budget;
  renderSummary(budget);
  renderBanners(budget);
  renderCategories(budget);
  renderPlan(budget);
  renderExpenses(budget);
  renderRecent(budget);
  renderOverview(budget);
  renderSettings(budget);
  fillCategorySelect(budget, editingId && document.getElementById('exp-category').value ? packedFromForm(document.getElementById('exp-category').value) : '');
  if (currentSection === 'reports') renderReport(budget);
  if (!editingId) {
    if (!document.getElementById('exp-date').value) {
      document.getElementById('exp-date').value = BudgetSync.todayISO();
    }
    text(document.getElementById('exp-by'), currentMemberName);
  }
}

var webhookStatus = null;

var snapshotScheduler = BudgetSync.createSnapshotScheduler({
  delay: 800,
  post: function () {
    var budget = currentBudget;
    if (!budget) return;   // 20261212c: always sent to the Callahan Office server
    var month = BudgetSync.chicagoYearMonth();
    var payload = BudgetSync.buildMonthlyPayload(budget, month, currentMemberName, 'snapshot');
    // Do not write pluginData after a snapshot. A save would fire t.render,
    // which used to refresh and queue another snapshot in a tight loop.
    BudgetSync.postWebhook('', payload).then(function () {
      webhookStatus = { at: Date.now(), ok: true, month: month, kind: 'snapshot' };
      if (currentBudget) renderSettings(currentBudget);
    }).catch(function (e) {
      webhookStatus = { at: Date.now(), ok: false, kind: 'snapshot' };
      if (currentBudget) renderSettings(currentBudget);
    });
  }
});

function queueSnapshot(reason) {
  if (!currentBudget) return;
  snapshotScheduler.queue(reason);
}

function showLoadedBudget(budget) {
  currentBudget = budget;
  showView('budget');
  renderBudget(budget);
  showSection(currentSection);
  queueSnapshot('open');
  return Promise.resolve();
}

function showAppToast(message, kind) {
  var box = document.getElementById('app-toast');
  if (!box) {
    window.alert(message);
    return;
  }
  box.className = 'banner ' + (kind === 'over' ? 'banner-over' : 'banner-warn');
  box.hidden = !message;
  text(box, message || '');
}

function maybeSeedCategories(budget) {
  if (!budget || !canWrite) return Promise.resolve(budget);
  var seeded = BudgetSync.ensureOfficeCategories(budget);
  var relinked = BudgetSync.relinkExpenses(seeded.budget);
  if (!seeded.changed && !relinked.changed) return Promise.resolve(budget);
  return store.save(relinked.budget).then(function () {
    return store.load();
  }).catch(function (err) {
    showAppToast(
      (err && (err.cloud || err.code === 'FULL' || err.code === 'NEED_CARD')) ? BudgetSync.saveErrorMessage(err) : 'Could not save the office categories. Please try again.',
      err && err.cloud ? 'over' : 'warn'
    );
    return budget;
  });
}

function refresh() {
  return store.load().then(function (budget) {
    showCloudError(null);
    currentBudget = budget;
    if (!budget) {
      showView('setup');
      document.getElementById('setup-total').value = BudgetSync.DEFAULT_TOTAL;
      return;
    }
    return maybeSeedCategories(budget).then(showLoadedBudget);
  }, function (e) {
    // Google could not be read. Never show the empty setup form here (that could
    // start a new budget) and never fall back to writing Trello.
    showCloudError(e || {});
    if (!currentBudget) {
      viewSetup.hidden = true;
      viewBudget.hidden = true;
    }
  }).then(function () {
    kickPaint();
    hideLoader();
  }, function (e) {
    hideLoader();
    throw e;
  });
}

// Fade out the inline loading screen once the first load has rendered (or failed).
function hideLoader() {
  var loader = document.getElementById('app-loader');
  if (!loader || loader.classList.contains('is-done')) return;
  loader.classList.add('is-done');
  setTimeout(function () {
    if (loader.parentNode) loader.parentNode.removeChild(loader);
    kickPaint();
  }, 400);
}

function deleteExpense(item, btn) {
  if (!canWrite) return;
  if (!window.confirm('Delete “' + item.desc + '”? This cannot be undone.')) return;
  if (isBusy(btn)) return;
  withDots(btn, store.load().then(function (budget) {
    if (!budget) return;
    return store.save(BudgetSync.deleteExpense(budget, item.id)).then(function () {
      if (editingId === item.id) resetExpenseForm();
      return refresh().then(function () {
        queueSnapshot('expense');
      });
    });
  }).catch(function (e) {
    window.alert(errText(e, 'Could not delete that expense. Please try again.'));
  }));
}

document.getElementById('setup-form').addEventListener('submit', function (event) {
  event.preventDefault();
  var err = document.getElementById('setup-error');
  BudgetSync.showError(err, '');
  var total = BudgetSync.parseMoney(document.getElementById('setup-total').value);
  var startingRaw = document.getElementById('setup-starting').value;
  var starting = startingRaw.trim() === '' ? 0 : BudgetSync.parseMoney(startingRaw);
  if (!isFinite(total) || total < 0) {
    BudgetSync.showError(err, 'Enter a biennium budget of zero or more.');
    return;
  }
  if (!isFinite(starting) || starting < 0) {
    BudgetSync.showError(err, 'Enter an already-spent amount of zero or more.');
    return;
  }
  if (isBusy(submitBtn(event))) return;
  withDots(submitBtn(event), store.save(BudgetSync.emptyBudget(total, starting)).then(refresh).catch(function (e) {
    BudgetSync.showError(err, errText(e, 'Could not save the budget. Please try again.'));
  }));
});

document.getElementById('expense-form').addEventListener('submit', function (event) {
  event.preventDefault();
  var err = document.getElementById('exp-error');
  BudgetSync.showError(err, '');
  var date = (document.getElementById('exp-date').value || '').trim();
  var desc = (document.getElementById('exp-desc').value || '').trim();
  var amount = BudgetSync.parseMoney(document.getElementById('exp-amount').value);
  var catPacked = packedFromForm(document.getElementById('exp-category').value);
  if (!date) return BudgetSync.showError(err, 'Please pick a date.');
  if (!desc) return BudgetSync.showError(err, 'Please enter a short description.');
  if (catPacked === '') return BudgetSync.showError(err, 'Please choose a category.');
  if (!isFinite(amount) || amount <= 0) return BudgetSync.showError(err, 'Enter an amount greater than zero.');

  if (isBusy(submitBtn(event))) return;
  withDots(submitBtn(event), store.load().then(function (budget) {
    if (!budget) throw new Error('NO_BUDGET');
    var expense = {
      id: editingId || BudgetSync.newId(),
      date: date,
      desc: desc,
      catPacked: catPacked,
      amount: amount,
      by: editingId ? (originalBy || currentMemberName) : currentMemberName
    };
    return store.save(BudgetSync.upsertExpense(budget, expense));
  }).then(function () {
    resetExpenseForm();
    return refresh().then(function () {
      queueSnapshot('expense');
    });
  }).catch(function (e) {
    if (e && (e.code === 'FULL' || e.code === 'NEED_CARD' || (e.message && String(e.message).indexOf('4096') !== -1))) {
      BudgetSync.showError(err, BudgetSync.saveErrorMessage(e));
      return;
    }
    BudgetSync.showError(err, errText(e, 'Could not save this expense. Please try again.'));
  }));
});

document.getElementById('exp-cancel').addEventListener('click', resetExpenseForm);

document.getElementById('exp-delete').addEventListener('click', function () {
  if (!editingId || !currentBudget) return;
  var item = BudgetSync.findExpense(currentBudget, editingId);
  if (item) deleteExpense(item, document.getElementById('exp-delete'));
});

document.getElementById('settings-form').addEventListener('submit', function (event) {
  event.preventDefault();
  var err = document.getElementById('set-error');
  BudgetSync.showError(err, '');
  var total = BudgetSync.parseMoney(document.getElementById('set-total').value);
  var starting = BudgetSync.parseMoney(document.getElementById('set-starting').value);
  if (!isFinite(total) || total < 0) return BudgetSync.showError(err, 'Enter a biennium budget of zero or more.');
  if (!isFinite(starting) || starting < 0) return BudgetSync.showError(err, 'Enter an already-spent amount of zero or more.');
  if (isBusy(submitBtn(event))) return;
  withDots(submitBtn(event), store.load().then(function (budget) {
    if (!budget) throw new Error('NO_BUDGET');
    return store.save(BudgetSync.withMeta(budget, { t: total, s: starting }));
  }).then(refresh).catch(function (e) {
    if (e && (e.code === 'FULL' || e.code === 'NEED_CARD')) return BudgetSync.showError(err, BudgetSync.saveErrorMessage(e));
    BudgetSync.showError(err, errText(e, 'Could not save settings. Please try again.'));
  }));
});

document.getElementById('rollup-btn').addEventListener('click', function () {
  if (!currentBudget || !currentBudget.e.length) return;
  var logged = BudgetSync.loggedSpentOf(currentBudget);
  var nextSpent = BudgetSync.spentOf(currentBudget);
  var ok = window.confirm(
    'Add the ' + currentBudget.e.length + ' logged expense' + (currentBudget.e.length === 1 ? '' : 's') +
    ' (' + BudgetSync.formatMoney(logged) + ') into Already spent, and clear the expense list? ' +
    'Spent will stay ' + BudgetSync.formatMoney(nextSpent) + '. This cannot be undone.'
  );
  if (!ok) return;
  if (isBusy(document.getElementById('rollup-btn'))) return;
  withDots(document.getElementById('rollup-btn'), store.save(BudgetSync.rollUp(currentBudget)).then(function () {
    resetExpenseForm();
    return refresh();
  }).catch(function (e) {
    window.alert(errText(e, 'Could not roll up expenses. Please try again.'));
  }));
});

/* ---------- Overview: attention, groups, money vs time (20261212g) ---------- */
function dayNum(iso) {
  var p = String(iso || '').split('-');
  if (p.length !== 3) return NaN;
  return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5;
}

function ovGoBudget(filter) {
  pp.filter = filter || 'all';
  Array.prototype.slice.call(document.querySelectorAll('#pp-chips .pp-chip')).forEach(function (x) {
    x.classList.toggle('is-on', x.getAttribute('data-f') === pp.filter);
  });
  showSection('budget');
  ppRender();
}

function ovBar(pct, cls) {
  return el('div', { className: 'gbar', 'aria-hidden': 'true' }, [
    el('i', { className: cls || '', style: 'width:' + Math.max(0, Math.min(100, pct)) + '%' })
  ]);
}

function renderOverview(budget) {
  var attn = document.getElementById('ov-attn');
  if (!attn) return;
  var track = BudgetSync.plannedTracking(budget);
  var money = BudgetSync.formatMoney;
  var start = budget.p || BudgetSync.currentBienniumStart();
  var end = BudgetSync.nextBienniumStart(start);
  var days = Math.round(dayNum(end) - dayNum(BudgetSync.todayISO()));

  /* needs your attention */
  var overs = track.categories.filter(function (c) { return c.status === 'over'; });
  var near = track.categories.filter(function (c) { return c.status === 'warn'; });
  var items = [];
  if (overs.length) {
    items.push({ dot: 'red', title: overs.length + (overs.length === 1 ? ' category is' : ' categories are') + ' over plan',
      sub: overs.slice(0, 3).map(function (c) { return c.name + ' by ' + money(c.spent - c.planned); }).join(', ') + (overs.length > 3 ? ' and ' + (overs.length - 3) + ' more' : ''),
      link: 'See in Budget', fn: function () { ovGoBudget('over'); } });
  }
  if (near.length) {
    items.push({ dot: 'red', title: near.length + (near.length === 1 ? ' category is' : ' categories are') + ' nearly used',
      sub: '96% or more of the planned amount is spent', link: 'See in Budget', fn: function () { ovGoBudget('near'); } });
  }
  if (track.unplannedSpent > 0) {
    items.push({ dot: 'blue', title: money(track.unplannedSpent) + ' is not on a planned category',
      sub: 'Spending that is not assigned to a planned category', link: 'See in Budget', fn: function () { ovGoBudget('all'); } });
  }
  if (days > 0 && days <= 90) {
    items.push({ dot: 'green', title: 'New biennium starts ' + BudgetSync.formatDate(end) + ' (' + days + (days === 1 ? ' day)' : ' days)'),
      sub: 'Save the session report, then reset for the next session', link: 'Open Reports', fn: function () { showSection('reports'); } });
  } else if (days <= 0) {
    items.push({ dot: 'green', title: 'A new biennium has started',
      sub: 'Save the session report, then reset for the next session', link: 'Open Reports', fn: function () { showSection('reports'); } });
  }
  attn.textContent = '';
  attn.appendChild(el('div', { className: 'ov-h' }, [el('h2', { text: 'Needs your attention' })]));
  if (!items.length) {
    attn.appendChild(el('p', { className: 'empty-table', text: 'Nothing needs attention right now.' }));
  } else {
    var ul = el('ul', { className: 'attn' });
    items.forEach(function (it) {
      var b = el('button', { type: 'button', className: 'link', text: it.link });
      b.addEventListener('click', it.fn);
      ul.appendChild(el('li', null, [
        el('span', { className: 'dot ' + it.dot }),
        el('div', { className: 'tx' }, [el('b', { text: it.title }), el('span', { className: 'muted', text: it.sub })]),
        b
      ]));
    });
    attn.appendChild(ul);
  }

  /* where the money is going */
  var gh = document.getElementById('ov-groups');
  gh.textContent = '';
  var gb = el('button', { type: 'button', className: 'ghost-btn', text: 'Open Budget' });
  gb.addEventListener('click', function () { ovGoBudget('all'); });
  gh.appendChild(el('div', { className: 'ov-h' }, [
    el('div', null, [el('h2', { text: 'Where the money is going' }), el('p', { className: 'col-sub', text: 'Spent against the planned amount, by group.' })]),
    gb
  ]));
  var order = [], by = {};
  track.categories.forEach(function (c) {
    var key = c.groupName || 'No group';
    if (!by[key]) { by[key] = { name: key, p: 0, s: 0 }; order.push(key); }
    by[key].p += c.planned; by[key].s += c.spent;
  });
  if (!order.length) {
    gh.appendChild(el('p', { className: 'empty-table', text: 'No planned categories yet. Plan them on the Budget page.' }));
  } else {
    var gl = el('div', { className: 'gl' });
    order.sort(function (a, b) { return (a === 'No group') - (b === 'No group'); });
    order.forEach(function (k) {
      var g = by[k];
      var pct = g.p > 0 ? Math.round(g.s / g.p * 100) : (g.s > 0 ? 100 : 0);
      var cls = g.s > g.p ? 'over' : (pct >= 96 ? 'warn' : '');
      var row = el('div', { className: 'gl-row', role: 'button', tabindex: '0' }, [
        el('div', null, [el('div', { className: 'gl-n', text: g.name }), el('div', { className: 'gl-s', text: pct + '% used' })]),
        ovBar(pct, cls),
        el('div', { className: 'gl-amt' }, [document.createTextNode(money(g.s)), el('span', { text: 'of ' + money(g.p) })])
      ]);
      row.addEventListener('click', function () { ovGoBudget('all'); });
      row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ovGoBudget('all'); } });
      gl.appendChild(row);
    });
    gh.appendChild(gl);
  }

  /* money vs time */
  var pace = document.getElementById('ov-pace');
  pace.textContent = '';
  var total = dayNum(end) - dayNum(start);
  var elapsed = dayNum(BudgetSync.todayISO()) - dayNum(start);
  var timePct = total > 0 ? Math.max(0, Math.min(100, Math.round(elapsed / total * 100))) : 0;
  var spent = BudgetSync.spentOf(budget), t = Number(budget.t) || 0;
  var moneyPct = t > 0 ? Math.max(0, Math.round(spent / t * 100)) : 0;
  var diff = moneyPct - timePct;
  var weeks = Math.max(1, (dayNum(end) - dayNum(BudgetSync.todayISO())) / 7);
  var left = BudgetSync.leftOf(budget);
  var msg = diff > 5 ? ['warn', 'Spending is ahead of the calendar: more of the budget is used than time has passed.']
    : diff < -5 ? ['ok', 'Spending is behind the calendar: there is room to spare.']
    : ['ok', 'On pace: about as much of the budget is used as time has passed.'];
  var wrap = el('div', { className: 'pace' }, [
    el('h2', { text: 'Money vs time' }),
    el('div', { className: 'row' }, [el('div', { className: 'lab' }, [el('span', { text: 'Time passed' }), el('b', { text: timePct + '%' })]), ovBar(timePct, 'faint')]),
    el('div', { className: 'row' }, [el('div', { className: 'lab' }, [el('span', { text: 'Budget used' }), el('b', { text: moneyPct + '%' })]), ovBar(moneyPct, moneyPct > 100 ? 'over' : (diff > 5 ? 'warn' : ''))]),
    el('div', { className: 'msg ' + msg[0], text: msg[1] })
  ]);
  if (days > 0) {
    wrap.appendChild(el('p', { className: 'week', text: left > 0
      ? 'About ' + money(left / weeks) + ' per week left to spend until ' + BudgetSync.formatDate(end) + '.'
      : 'The budget is fully used with ' + days + (days === 1 ? ' day' : ' days') + ' left.' }));
  }
  pace.appendChild(wrap);
  updateCategoryHint();
}

function updateCategoryHint() {
  var hint = document.getElementById('exp-cat-hint');
  var sel = document.getElementById('exp-category');
  if (!hint || !sel || !currentBudget) return;
  var v = sel.value;
  hint.textContent = '';
  if (!v || v === BudgetSync.UNPLANNED) return;
  var linked = BudgetSync.resolvePlannedCategory(v, currentBudget);
  if (!linked) return;
  var row = BudgetSync.plannedTracking(currentBudget).categories.filter(function (c) { return String(c.id) === String(linked.id); })[0];
  if (!row || row.status === 'none') return;
  hint.textContent = row.left >= 0 ? BudgetSync.formatMoney(row.left) + ' left in this category' : 'Already over plan by ' + BudgetSync.formatMoney(-row.left);
}

/* ---------- Reports: options, preview, CSV, close-out (20261212g) ---------- */
var rp = { sec: { highlights: true, plan: true, bycat: true, list: true, sign: false }, range: 'all', sort: 'date', printed: false, checked: false };
var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function rpMonthLabel(ym) { return MONTH_NAMES[parseInt(ym.slice(5, 7), 10) - 1] + ' ' + ym.slice(0, 4); }

function rpFillRange(budget) {
  var sel = document.getElementById('rp-range');
  var months = {};
  (budget.e || []).forEach(function (x) { if (x.date) months[String(x.date).slice(0, 7)] = true; });
  var keys = Object.keys(months).sort().reverse();
  if (rp.range !== 'all' && !months[rp.range]) rp.range = 'all';
  sel.textContent = '';
  sel.appendChild(el('option', { value: 'all', text: 'The whole period' }));
  keys.forEach(function (k) { sel.appendChild(el('option', { value: k, text: rpMonthLabel(k) })); });
  sel.value = rp.range;
}

function rpExpenses(budget) {
  return BudgetSync.sortExpenses(budget.e).filter(function (x) { return rp.range === 'all' || String(x.date).slice(0, 7) === rp.range; });
}

function rpSorted(list) {
  var out = list.slice();
  if (rp.sort === 'cat') out.sort(function (a, b) { return String(a.cat || '').localeCompare(String(b.cat || '')) || (a.date < b.date ? 1 : -1); });
  else if (rp.sort === 'by') out.sort(function (a, b) { return String(a.by || '').localeCompare(String(b.by || '')) || (a.date < b.date ? 1 : -1); });
  return out;
}

function rpSteps() {
  var s1 = document.getElementById('st1'), s2 = document.getElementById('st2'), s3 = document.getElementById('st3');
  s1.classList.toggle('done', rp.printed);
  text(document.getElementById('st1t'), rp.printed ? 'Done. Keep the PDF with your office records.' : 'Press Print / Save as PDF above.');
  s2.classList.toggle('done', rp.checked);
  document.getElementById('st2c').checked = rp.checked;
  s3.classList.remove('done');
  document.getElementById('confirm-reset-btn').disabled = !(canWrite && rp.printed && rp.checked);
}

function rpTable(headers, bodyRows, footRow, cls) {
  var parts = [el('thead', null, [el('tr', null, headers.map(function (h) {
    return el('th', { className: h.num ? 'num' : '', text: h.t });
  }))]), el('tbody', null, bodyRows)];
  if (footRow) parts.push(el('tfoot', null, [footRow]));
  return el('table', cls ? { className: cls } : null, parts);
}

function renderReport(budget) {
  var reportEl = document.getElementById('report');
  reportEl.textContent = '';
  if (!budget) {
    reportEl.appendChild(el('p', { className: 'empty', text: 'No budget is set up on this board yet.' }));
    return;
  }
  rpFillRange(budget);
  text(document.getElementById('rp-close-sub'), 'A new biennium starts ' + BudgetSync.formatDate(BudgetSync.nextBienniumStart(budget.p || BudgetSync.currentBienniumStart())) + '. Do these in order. The reset clears expenses and spending, and keeps every category.');
  rpSteps();
  var money = moneyReport;
  var spent = BudgetSync.spentOf(budget), left = BudgetSync.leftOf(budget);
  var pct = BudgetSync.percentRemaining(budget);
  var today = BudgetSync.todayISO();
  var periodStart = budget.p || BudgetSync.currentBienniumStart();
  var track = BudgetSync.plannedTracking(budget);
  var list = rpExpenses(budget);
  var rangeBudget = Object.assign({}, budget, { e: list });
  var rangeTxt = rp.range === 'all' ? 'the whole period' : rpMonthLabel(rp.range);
  var listTotal = list.reduce(function (a, x) { return a + (Number(x.amount) || 0); }, 0);
  document.title = 'AD35 Office Budget Report — ' + longDate(today);

  reportEl.appendChild(el('header', { className: 'letterhead' }, [
    el('p', { className: 'district', text: 'Assembly District 35' }),
    el('p', { className: 'name', text: 'Calvin Callahan' }),
    el('p', { className: 'title', text: 'Office Budget' })
  ]));
  reportEl.appendChild(el('dl', { className: 'meta' }, [
    el('dt', { text: 'Session period' }), el('dd', { text: longDate(periodStart) + ' – ' + longDate(today) }),
    el('dt', { text: 'Generated' }), el('dd', { text: generatedStamp() })
  ]));
  reportEl.appendChild(el('h2', { text: 'Budget summary' }));
  reportEl.appendChild(el('table', { className: 'totals' }, [el('tbody', null, [
    el('tr', null, [el('th', { text: 'Biennium budget' }), el('td', { className: 'num', text: money(budget.t) })]),
    el('tr', null, [el('th', { text: 'Already spent' }), el('td', { className: 'num', text: money(BudgetSync.effectiveStartingOf(budget)) })]),
    el('tr', null, [el('th', { text: 'Expenses logged this period' }), el('td', { className: 'num', text: money(BudgetSync.loggedSpentOf(budget)) })]),
    el('tr', { className: 'grand' }, [el('th', { text: 'Total spent' }), el('td', { className: 'num', text: money(spent) })]),
    el('tr', { className: 'grand' }, [el('th', { text: 'Total remaining' }), el('td', { className: 'num', text: money(left) })]),
    el('tr', null, [el('th', { text: 'Percent remaining' }), el('td', { className: 'num', text: pct + '%' })])
  ])]));

  if (rp.sec.highlights) {
    reportEl.appendChild(el('h2', { text: 'Highlights' }));
    var overs = track.categories.filter(function (c) { return c.status === 'over'; });
    if (overs.length) {
      reportEl.appendChild(el('p', { className: 'callout' }, [
        el('b', { text: overs.length + (overs.length === 1 ? ' category finished over plan: ' : ' categories finished over plan: ') }),
        document.createTextNode(overs.map(function (c) { return c.name + ' (' + money(c.spent - c.planned) + ')'; }).join(', '))
      ]));
    } else {
      reportEl.appendChild(el('p', { className: 'callout blue', text: 'No planned category is over its planned amount.' }));
    }
    if (track.categories.length) {
      reportEl.appendChild(el('p', { className: 'callout blue', text: 'Planned categories add up to ' + money(track.totalPlanned) + ' of the ' + money(budget.t) + ' biennium budget.' +
        (track.overPlanned ? ' That is ' + money(Math.abs(track.unallocated)) + ' more than the budget.' : ' ' + money(track.unallocated) + ' was not planned.') }));
    }
    if (track.unplannedSpent > 0) {
      reportEl.appendChild(el('p', { className: 'callout amber', text: money(track.unplannedSpent) + ' of spending is not assigned to a planned category.' }));
    }
  }

  if (rp.sec.plan) {
    if (track.categories.length) {
      reportEl.appendChild(el('h2', { text: 'Planned vs spent' }));
      var body = [], order = [], groups = {};
      track.categories.forEach(function (c) {
        var k = c.groupName || '';
        if (!groups[k]) { groups[k] = []; order.push(k); }
        groups[k].push(c);
      });
      order.sort(function (a, b) { return (a === '') - (b === ''); });
      order.forEach(function (k) {
        var cs = groups[k], p = 0, s = 0;
        cs.forEach(function (c) { p += c.planned; s += c.spent; });
        if (k !== '' || order.length > 1) {
          body.push(el('tr', { className: 'grp' }, [el('td', { text: k || 'No group' }), el('td', { className: 'num', text: money(p) }), el('td', { className: 'num', text: money(s) }), el('td', { className: 'num' + (p - s < 0 ? ' is-over' : ''), text: money(p - s) })]));
        }
        cs.forEach(function (c) {
          var isOver = c.status === 'over';
          var nameCell = el('td', { text: c.name });
          if (isOver) nameCell.appendChild(el('span', { className: 'tag', text: 'Over' }));
          body.push(el('tr', null, [nameCell, el('td', { className: 'num', text: money(c.planned) }), el('td', { className: 'num', text: money(c.spent) }),
            el('td', { className: 'num' + (isOver ? ' is-over' : ''), text: c.status === 'none' ? '—' : money(c.left) })]));
        });
      });
      if (track.unplannedSpent) {
        body.push(el('tr', null, [el('td', { text: 'Unplanned / unitemized' }), el('td', { className: 'num', text: money(0) }), el('td', { className: 'num', text: money(track.unplannedSpent) }), el('td', { className: 'num', text: '—' })]));
      }
      reportEl.appendChild(rpTable([{ t: 'Category' }, { t: 'Planned', num: 1 }, { t: 'Spent', num: 1 }, { t: 'Left', num: 1 }], body,
        el('tr', null, [el('td', { text: 'Total' }), el('td', { className: 'num', text: money(track.totalPlanned) }), el('td', { className: 'num', text: money(spent) }), el('td', { className: 'num', text: '' })]), 'plan-table'));
      var planNote = 'Spent amounts include any amounts carried in for a category plus expenses logged this period.';
      if (track.unitemized) planNote += ' The ' + money(track.unitemized) + ' gap between the already-spent total from the state report and the amounts carried in by category is listed as unitemized.';
      if (track.overPlanned) planNote += ' Planned categories exceed the biennium budget by ' + money(Math.abs(track.unallocated)) + '.';
      reportEl.appendChild(el('p', { className: 'note', text: planNote }));
    }
  }

  if (rp.sec.bycat) {
    reportEl.appendChild(el('h2', { text: 'Expenses by category' }));
    var bc = BudgetSync.expensesByCategory(rangeBudget);
    if (!bc.rows.length) {
      reportEl.appendChild(el('p', { className: 'empty', text: 'No expenses were logged in ' + rangeTxt + '.' }));
    } else {
      reportEl.appendChild(el('p', { className: 'note', text: 'Expenses logged in ' + rangeTxt + '.' }));
      reportEl.appendChild(rpTable([{ t: 'Category' }, { t: 'Expenses', num: 1 }, { t: 'Total', num: 1 }],
        bc.rows.map(function (r) { return el('tr', null, [el('td', { text: r.label }), el('td', { className: 'num', text: String(r.count) }), el('td', { className: 'num', text: money(r.amount) })]); }),
        el('tr', null, [el('td', { text: 'Total' }), el('td', { className: 'num', text: String(bc.count) }), el('td', { className: 'num', text: money(bc.total) })])));
    }
  }

  if (rp.sec.list) {
    reportEl.appendChild(el('h2', { text: 'Expense list' }));
    if (!list.length) {
      reportEl.appendChild(el('p', { className: 'empty', text: 'No expenses were logged in ' + rangeTxt + '.' }));
    } else {
      reportEl.appendChild(rpTable([{ t: 'Date' }, { t: 'Description' }, { t: 'Category' }, { t: 'Amount', num: 1 }, { t: 'Entered by' }],
        rpSorted(list).map(function (x) {
          return el('tr', null, [el('td', { text: BudgetSync.formatDate(x.date) }), el('td', { text: x.desc || '' }), el('td', { text: x.cat || '' }), el('td', { className: 'num', text: money(x.amount) }), el('td', { text: x.by || '' })]);
        }),
        el('tr', null, [el('td', { text: 'Total' }), el('td', { text: '' }), el('td', { text: '' }), el('td', { className: 'num', text: money(listTotal) }), el('td', { text: '' })])));
    }
  }

  if (rp.sec.sign) {
    reportEl.appendChild(el('div', { className: 'signline' }, [el('div', { text: 'Reviewed by' }), el('div', { text: 'Date' })]));
  }
  reportEl.appendChild(el('p', { className: 'note', text: 'Generated from Budget Sync on the Callahan Office board. This is an office record of the biennium budget and expenses logged in Trello as of ' + longDate(today) + '.' }));
}

function csvCell(v) {
  var s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   /* stop spreadsheet formulas */
  return '"' + s.replace(/"/g, '""') + '"';
}

document.getElementById('csv-btn').addEventListener('click', function () {
  if (!currentBudget) return;
  var errBox = document.getElementById('report-error');
  try {
    var rows = [['Date', 'Description', 'Category', 'Amount', 'Entered by']];
    rpSorted(rpExpenses(currentBudget)).forEach(function (x) {
      rows.push([x.date, x.desc || '', x.cat || '', Number(x.amount || 0).toFixed(2), x.by || '']);
    });
    var csv = rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'AD35-office-budget-expenses.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    BudgetSync.showError(errBox, '');
  } catch (e) {
    BudgetSync.showError(errBox, 'Could not make the spreadsheet file here. Try opening the budget in its own browser tab.');
  }
});

document.getElementById('section-reports').addEventListener('change', function (e) {
  var t = e.target;
  if (t.matches('[data-sec]')) { rp.sec[t.getAttribute('data-sec')] = t.checked; renderReport(currentBudget); }
  else if (t.id === 'rp-range') { rp.range = t.value; renderReport(currentBudget); }
  else if (t.id === 'rp-sort') { rp.sort = t.value; renderReport(currentBudget); }
  else if (t.id === 'st2c') { rp.checked = t.checked; rpSteps(); }
});

document.getElementById('print-btn').addEventListener('click', function () {
  window.print();
  rp.printed = true;
  rpSteps();
});

document.getElementById('confirm-reset-btn').addEventListener('click', function () {
  if (!currentBudget || !canWrite) return;
  var btn = this;
  var start = BudgetSync.periodStartForReset(currentBudget);
  var ul = el('ul', { className: 'pp-list' }, [
    el('li', { text: 'Clears all logged expenses and the already-spent total' }),
    el('li', { text: 'Clears spending carried in on each category' }),
    el('li', { text: 'Keeps every category, group and planned amount, and the biennium budget' })
  ]);
  ppDialog('Reset for next session?', 'This starts the new period on ' + BudgetSync.formatDate(start) + '. It cannot be undone.', [ul], [
    { t: 'Cancel' },
    { t: 'Reset now', primary: true, fn: function () {
      if (isBusy(btn)) return '';
      withDots(btn, store.save(BudgetSync.startNewPeriod(currentBudget)).then(function () {
        rp.printed = false; rp.checked = false;
        resetExpenseForm();
        ppReset();
        document.title = 'Office Budget';
        showSection('overview');
        return refresh();
      }).catch(function (e) {
        BudgetSync.showError(document.getElementById('report-error'), errText(e, 'Could not reset the budget. Please try again.'));
      }));
      return '';
    } }
  ]);
});

document.getElementById('remove-btn').addEventListener('click', function () {
  if (!window.confirm('Remove the budget from this board? Expense history will be deleted.')) return;
  if (isBusy(document.getElementById('remove-btn'))) return;
  withDots(document.getElementById('remove-btn'), store.remove().then(function () {
    resetExpenseForm();
    return refresh();
  }).catch(function (e) {
    window.alert(errText(e, 'Could not remove the budget. Please try again.'));
  }));
});


document.querySelectorAll('.nav-btn[data-section]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    showSection(btn.getAttribute('data-section'));
  });
});

var viewAll = document.getElementById('view-all-expenses');
if (viewAll) {
  viewAll.addEventListener('click', function () {
    showSection('expenses');
  });
}


document.getElementById('restore-cats-btn').addEventListener('click', function () {
  if (!canWrite || !currentBudget) return;
  var ok = window.confirm(
    'Restore the office categories? Existing categories are kept and not duplicated. For this session, starting spend is filled in only on categories that have no spending yet.'
  );
  if (!ok) return;
  if (isBusy(document.getElementById('restore-cats-btn'))) return;
  withDots(document.getElementById('restore-cats-btn'), store.load().then(function (budget) {
    if (!budget) return;
    var restored = BudgetSync.ensureOfficeCategories(budget, { force: true });
    var relinked = BudgetSync.relinkExpenses(restored.budget);
    return store.save(relinked.budget).then(function () {
      ppReset();
      return refresh();
    });
  }).catch(function (err) {
    if (err && (err.code === 'FULL' || err.code === 'NEED_CARD')) window.alert(BudgetSync.saveErrorMessage(err));
    else window.alert(errText(err, 'Could not restore the office categories. Please try again.'));
  }));
});


document.getElementById('webhook-form').addEventListener('submit', function (event) { event.preventDefault(); });   // 20261212c: no link to save

document.getElementById('webhook-send').addEventListener('click', function () {
  var err = document.getElementById('webhook-error');
  BudgetSync.showError(err, '');
  if (!currentBudget) return;
  var month = BudgetSync.chicagoYearMonth();
  var payload = BudgetSync.buildMonthlyPayload(currentBudget, month, currentMemberName, 'email');
  var url = '';   // 20261212c: the Callahan Office server
  if (isBusy(document.getElementById('webhook-send'))) return;
  withDots(document.getElementById('webhook-send'), BudgetSync.postWebhook(url, payload).then(function () {
    webhookStatus = { at: Date.now(), ok: true, month: month, kind: 'email' };
    renderSettings(currentBudget);
  }).catch(function (e) {
    webhookStatus = { at: Date.now(), ok: false, kind: 'email' };
    BudgetSync.showError(err, 'The update could not be sent. Try again in a minute.');
    renderSettings(currentBudget);
  }));
});


window.addEventListener('pageshow', kickPaint);
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible') kickPaint();
});

t.render(function () {
  canWrite = typeof t.memberCanWriteToModel === 'function' ? t.memberCanWriteToModel('board') : true;
  return t.member('fullName', 'username').then(function (member) {
    currentMemberName = (member && (member.fullName || member.username)) || 'you';
    return refresh();
  }).catch(function (e) {
    return refresh();
  });
});
