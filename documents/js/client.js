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
function prioBadges(t) {
  return t.get('card', 'shared', 'prio').then(function (p) {
    return PRIO_COLOR[p] ? [{ text: p + ' Priority', color: PRIO_COLOR[p], refresh: 10 }] : [];
  }).catch(function () { return []; });
}
function prioPopup(t) {
  return t.get('card', 'shared', 'prio').then(function (cur) {
    var items = ['High', 'Medium', 'Low'].map(function (v) {
      return { text: (cur === v ? '✓ ' : '') + v, callback: function (t2) { return t2.set('card', 'shared', 'prio', v).then(function () { return t2.closePopup(); }); } };
    });
    items.push({ text: 'None', callback: function (t2) { return t2.remove('card', 'shared', 'prio').then(function () { return t2.closePopup(); }); } });
    return t.popup({ title: 'Office Priority', items: items });
  });
}
var PRIO_ORDER = { High: 1, Medium: 2, Low: 3 };
TrelloPowerUp.initialize({
  /* list menu: "Sort by priority" puts High first, then Medium, Low, then cards with no priority (cards keep their order within each group) */
  'list-sorters': function () {
    return [{
      text: 'Priority (High to Low)',
      callback: function (t, opts) {
        var cards = (opts && opts.cards) || [];
        return Promise.all(cards.map(function (c, i) {
          return Promise.resolve().then(function () { return t.get(c.id, 'shared', 'prio'); }).catch(function () { return ''; }).then(function (v) { return { id: c.id, rank: PRIO_ORDER[v] || 4, i: i }; });
        })).then(function (rows) {
          rows.sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
          return { sortedIds: rows.map(function (r) { return r.id; }) };
        });
      }
    }];
  },
  'card-badges': prioBadges,
  'card-detail-badges': function (t) {
    return t.get('card', 'shared', 'prio').then(function (p) {
      return [{ text: PRIO_COLOR[p] ? p + ' Priority' : 'Priority: None', color: PRIO_COLOR[p] || null, callback: prioPopup }];   // every card gets it; click it to change (default None)
    }).catch(function () { return []; });
  },
  'card-buttons': function () {
    return [{ icon: Docs.iconUrl(), text: 'Office Priority', callback: prioPopup }];
  },
  'board-buttons': function (t) {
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
