/* global TrelloPowerUp, Docs */
/** Connector: one board-header button that opens the fullscreen Office Hub window. */
/* v24: Trello can ask for the header button again and again (board redraws, reconnects). Reuse the answer for 60 seconds. */
var ALERT_MEMO = { at: 0, id: '', p: null };
function loadMemo(t, boardId) {
  var now = Date.now();
  if (ALERT_MEMO.p && ALERT_MEMO.id === boardId && now - ALERT_MEMO.at < 60000) return ALERT_MEMO.p;
  var p = Docs.loadForAlerts(t, boardId);
  ALERT_MEMO = { at: now, id: boardId, p: p };
  p.then(null, function () { if (ALERT_MEMO.p === p) ALERT_MEMO = { at: 0, id: '', p: null }; });
  return p;
}
/* Our own card priority (replaces the ROKDAI Power-Up): one value per card, saved with the card, shown as a badge */
var PRIO_COLOR = { High: 'red', Medium: 'orange', Low: 'green' };
function prioValue(t) {   // a finished card counts as no priority (and its saved value is cleared)
  return Promise.all([t.get('card', 'shared', 'prio'), t.card('dueComplete')]).then(function (r) {
    if (r[0] && r[1] && r[1].dueComplete) { try { t.remove('card', 'shared', 'prio').catch(function () {}); } catch (e) {} return ''; }
    return r[0];
  });
}
function prioBadges(t) {
  return prioValue(t).then(function (p) {
    return PRIO_COLOR[p] ? [{ text: p + ' Priority', color: PRIO_COLOR[p], refresh: 10 }] : [];
  }).catch(function () { return []; });
}
var PRIO_PING = 'https://callahan-office.calvin-callahan.workers.dev/prio-sort';
function pingSort() { try { fetch(PRIO_PING, { method: 'POST', mode: 'no-cors', body: '{"ping":1}' }).catch(function () {}); } catch (e) {} }   // tells the office server to sort the lists right now
function sortAfter(t2) {   // after a priority changes, put that card's list back in priority order
  pingSort();
  return Promise.resolve().then(function () { return t2.card('idList'); }).then(function (c) { return autoSort(t2, c && c.idList, true); }).catch(function () {});
}
function prioPopup(t) {
  return t.get('card', 'shared', 'prio').then(function (cur) {
    var items = ['High', 'Medium', 'Low'].map(function (v) {
      return { text: (cur === v ? '✓ ' : '') + v, callback: function (t2) { return t2.set('card', 'shared', 'prio', v).then(function () { return sortAfter(t2); }).then(function () { return t2.closePopup(); }); } };
    });
    items.push({ text: 'None', callback: function (t2) { return t2.remove('card', 'shared', 'prio').then(function () { return sortAfter(t2); }).then(function () { return t2.closePopup(); }); } });
    return t.popup({ title: 'Office Priority', items: items });
  });
}
var PRIO_ORDER = { High: 1, Medium: 2, Low: 3 };
/* Keep priority order in the To Do List and the Doing/Working on List: High, Medium, Low, none. Runs when the board loads and when a priority is changed.
   Only moves cards when the list is out of order, only for someone who has tapped Allow for the Hub, and keeps the current order inside each group. */
var SORT_KEY = '8a19043424d943ac923ce1fcafef9976';
var SORT_LIST_RX = [/^\s*to[\s-]*do( list)?\s*$/i, /doing|working on/i];
var SORT_STATE = { at: 0, busy: false };
function sortApi(token, method, path) {
  return fetch('https://api.trello.com/1/' + path + (path.indexOf('?') > 0 ? '&' : '?') + 'key=' + SORT_KEY + '&token=' + encodeURIComponent(token), { method: method })
    .then(function (r) { if (!r.ok) throw new Error('Trello ' + r.status); return r.json(); });
}
function autoSort(t, onlyListId, force) {
  var now = Date.now();
  if (SORT_STATE.busy || (!force && now - SORT_STATE.at < 45000)) return Promise.resolve(0);
  SORT_STATE.busy = true; SORT_STATE.at = now;
  var token, moved = 0;
  return Promise.resolve().then(function () {
    var rest = (typeof t.getRestApi === 'function') ? t.getRestApi() : null;
    if (!rest) return null;
    return Promise.resolve(rest.isAuthorized()).then(function (ok) { return ok ? rest.getToken() : null; });
  }).then(function (tk) {
    if (!tk) return 0;
    token = tk;
    return Promise.all([t.lists('id', 'name'), t.cards('id', 'idList', 'pos', 'closed', 'dueComplete')]).then(function (r) {
      var targets = {};
      (r[0] || []).forEach(function (l) { if (l && (!onlyListId || l.id === onlyListId) && SORT_LIST_RX.some(function (rx) { return rx.test(l.name || ''); })) targets[l.id] = 1; });
      var byList = {};
      (r[1] || []).forEach(function (c) { if (c && !c.closed && targets[c.idList]) (byList[c.idList] = byList[c.idList] || []).push(c); });
      var jobs = Object.keys(byList).map(function (lid) {
        var cards = byList[lid].sort(function (a, b) { return a.pos - b.pos; });
        if (cards.length < 2) return null;
        return Promise.all(cards.map(function (c, i) {
          return Promise.resolve().then(function () { return t.get(c.id, 'shared', 'prio'); }).catch(function () { return ''; }).then(function (v) { return { id: c.id, rank: (c.dueComplete ? 4 : PRIO_ORDER[v] || 4), i: i }; });
        })).then(function (rows) {
          var want = rows.slice().sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
          var inOrder = want.every(function (w, i) { return w.id === rows[i].id; });
          if (inOrder) return null;
          var chain = Promise.resolve();
          want.forEach(function (w, i) { chain = chain.then(function () { moved++; return sortApi(token, 'PUT', 'cards/' + encodeURIComponent(w.id) + '?pos=' + ((i + 1) * 16384)); }); });
          return chain;
        });
      }).filter(Boolean);
      return Promise.all(jobs).then(function () { return moved; });
    });
  }).catch(function () { return 0; }).then(function (n) { SORT_STATE.busy = false; return n; });
}
TrelloPowerUp.initialize({
  /* list menu: "Sort by priority" puts High first, then Medium, Low, then cards with no priority (cards keep their order within each group) */
  'list-sorters': function () {
    return [{
      text: 'Priority (High to Low)',
      callback: function (t, opts) {
        var cards = (opts && opts.cards) || [];
        return Promise.all(cards.map(function (c, i) {
          return Promise.resolve().then(function () { return t.get(c.id, 'shared', 'prio'); }).catch(function () { return ''; }).then(function (v) { return { id: c.id, rank: (c.dueComplete ? 4 : PRIO_ORDER[v] || 4), i: i }; });
        })).then(function (rows) {
          rows.sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
          return { sortedIds: rows.map(function (r) { return r.id; }) };
        });
      }
    }];
  },
  'card-badges': prioBadges,
  'card-detail-badges': function (t) {
    return prioValue(t).then(function (p) {
      return [{ text: PRIO_COLOR[p] ? p + ' Priority' : 'Priority: None', color: PRIO_COLOR[p] || null, callback: prioPopup }];   // every card gets it; click it to change (default None)
    }).catch(function () { return []; });
  },
  'card-buttons': function () {
    return [{ icon: Docs.iconUrl(), text: 'Office Priority', callback: prioPopup }];
  },
  'board-buttons': function (t) {
    autoSort(t);   // keeps the To Do and Doing lists in priority order (does nothing unless they are out of order)
    var fallback = [{
      icon: Docs.iconUrl(),
      text: 'Office Hub',
      condition: 'always',
      callback: openModal
    }];
    function openModal(t2, section) {
      var url = './documents.html?v=' + Docs.ASSET_VERSION;
      if (section && section !== 'announcements') url += '&section=' + encodeURIComponent(section);
      return t2.modal({
        url: url,
        fullscreen: true,
        title: 'Office Hub'
      });
    }
    return Docs.whoAmI(t).then(function (me) {
      var id = me && me.id;
      var boardId = Docs.boardIdOf(t);
      return loadMemo(t, boardId).then(function (state) {
        var recs = state.records;
        var info = Docs.maybeAlert(t, recs, id, boardId);
        // Announcements is the default page. Open All Documents only when the
        // board notice was a document alert (no unacked bulletin taking priority).
        var unacked = Docs.unackedBulletins(recs, id);
        var section = (!unacked.length && info && info.message) ? 'docs' : '';
        return [{
          icon: Docs.iconUrl(),
          text: Docs.buttonTextFor(recs, id),
          condition: 'always',
          callback: function (t2) { return openModal(t2, section); }
        }];
      });
    }).catch(function () { return fallback; });
  }
}, { appKey: '8a19043424d943ac923ce1fcafef9976', appName: 'Office Hub' });
