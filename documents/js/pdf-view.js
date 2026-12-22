/* Shows a PDF inside the document viewer (used for Dropbox links).
   The file goes straight from Dropbox to the browser; nothing is stored.
   Pages are drawn with PDF.js (js/pdfjs), loaded only when a PDF is opened. */
(function () {
  'use strict';
  var HERE = document.currentScript.src.replace(/[^\/]*$/, '');
  var LIB = HERE + 'pdfjs/';
  var MAX_WIDTH = 1000;      // widest a page is shown at normal size
  var MAX_PIXELS = 16000000; // iPhone and iPad refuse larger drawings
  var current = null;

  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt) n.textContent = txt;
    return n;
  }

  function close() {
    var v = current;
    current = null;
    if (!v) return;
    v.abort.abort();
    if (v.seen) v.seen.disconnect();
    if (v.task) v.task.destroy();
    v.box.hidden = true;
    v.box.textContent = '';
  }

  function fail(v, link) {
    if (current !== v) return;
    v.box.textContent = '';
    var m = el('div', 'pdf-note');
    m.appendChild(el('strong', null, 'This document can’t be shown here.'));
    m.appendChild(el('p', null, 'The Dropbox link may be limited to certain people, or it may have been removed.'));
    var a = el('a', 'primary big', 'Open in Dropbox');
    a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer';
    m.appendChild(a);
    v.box.appendChild(m);
  }

  function isPdf(bytes) {
    return String.fromCharCode.apply(null, bytes.subarray(0, 1024)).indexOf('%PDF-') >= 0;
  }

  function open(box, url, link) {
    close();
    var v = current = { box: box, abort: new AbortController(), zoom: 1 };
    box.hidden = false;
    box.textContent = '';
    box.appendChild(el('div', 'pdf-note', 'Opening document…'));
    var lib = import(LIB + 'pdf.min.mjs');
    var file = fetch(url, { signal: v.abort.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    });
    return Promise.all([lib, file]).then(function (got) {
      if (current !== v) return;
      var bytes = new Uint8Array(got[1]);
      if (!isPdf(bytes)) throw new Error('not a PDF');   // a sign-in or password page
      got[0].GlobalWorkerOptions.workerSrc = LIB + 'pdf.worker.min.mjs';
      v.task = got[0].getDocument({ data: bytes, standardFontDataUrl: LIB + 'standard_fonts/', wasmUrl: LIB + 'wasm/' });
      return v.task.promise.then(function (doc) { return show(v, doc); });
    }).catch(function () { fail(v, link); });
  }

  function show(v, doc) {
    var jobs = [];
    for (var i = 1; i <= doc.numPages; i++) jobs.push(doc.getPage(i));
    return Promise.all(jobs).then(function (pages) {
      if (current !== v) return;
      v.box.textContent = '';
      var bar = el('div', 'pdf-zoom');
      [['−', 'Zoom out', 0.8], ['+', 'Zoom in', 1.25]].forEach(function (z) {
        var b = el('button', 'ghost', z[0]);
        b.type = 'button'; b.title = z[1]; b.setAttribute('aria-label', z[1]);
        b.addEventListener('click', function () {
          v.zoom = Math.min(3, Math.max(0.5, v.zoom * z[2]));
          layout();
        });
        bar.appendChild(b);
      });
      v.box.appendChild(bar);
      var sheets = pages.map(function (page, n) {
        var c = el('canvas', 'pdf-page');
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', 'Page ' + (n + 1) + ' of ' + pages.length);
        v.box.appendChild(c);
        return { page: page, canvas: c, near: false, drawn: 0, job: null };
      });

      function draw(s) {
        if (!s.near || s.drawn === s.width) return;
        if (s.job) s.job.cancel();
        var base = s.page.getViewport({ scale: 1 });
        var scale = s.width / base.width * (window.devicePixelRatio || 1);
        scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
        var view = s.page.getViewport({ scale: scale });
        var fresh = document.createElement('canvas');   // drawn aside, so the page never flashes blank
        fresh.width = Math.floor(view.width);
        fresh.height = Math.floor(view.height);
        var width = s.width;
        var job = s.job = s.page.render({ canvas: fresh, viewport: view });
        job.promise.then(function () {
          if (current !== v || s.job !== job) return;
          s.job = null;
          if (!s.near) return;
          s.canvas.width = fresh.width;
          s.canvas.height = fresh.height;
          s.canvas.getContext('2d').drawImage(fresh, 0, 0);
          s.drawn = width;
        }).catch(function () { if (s.job === job) s.job = null; });
      }
      function release(s) {   // free the memory of pages far from view
        if (s.job) { s.job.cancel(); s.job = null; }
        s.drawn = 0;
        s.canvas.width = s.canvas.height = 1;
      }
      function layout() {
        var place = v.box.scrollTop / v.box.scrollHeight;   // stay on the same page when the size changes
        var fit = Math.min(MAX_WIDTH, v.box.clientWidth - 24);
        sheets.forEach(function (s) {
          var base = s.page.getViewport({ scale: 1 });
          s.width = Math.max(100, Math.round(fit * v.zoom));
          s.canvas.style.width = s.width + 'px';
          s.canvas.style.height = Math.round(s.width * base.height / base.width) + 'px';
          draw(s);
        });
        v.box.scrollTop = place * v.box.scrollHeight;
      }

      layout();
      v.seen = new IntersectionObserver(function (list) {
        list.forEach(function (e) {
          var s = sheets.filter(function (x) { return x.canvas === e.target; })[0];
          s.near = e.isIntersecting;
          if (s.near) draw(s); else release(s);
        });
      }, { root: v.box, rootMargin: '800px 0px' });
      sheets.forEach(function (s) { v.seen.observe(s.canvas); });
      v.layout = layout;
    });
  }

  var timer = null;
  window.addEventListener('resize', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { if (current && current.layout) current.layout(); }, 150);
  });

  window.PdfView = { open: open, close: close };
})();
