/* dc-lite: a small runtime that renders the portfolio's page templates in a normal browser.
   Each page holds its markup in <template id="dc-tpl"> and its logic in <script type="text/x-dc">. */
(function () {
  'use strict';
  var HOLE = /\{\{\s*([^}]*?)\s*\}\}/g;
  var ASSETS = window.__ASSETS || {};
  var comp = null, root = null, compiled = null, queued = false, pendingRefs = [];

  function fixAssets(s) {
    if (typeof s !== 'string' || s.indexOf('/_blob/') < 0) return s;
    return s.replace(/\/_blob\/([0-9a-f]{32})/g, function (m, id) { return ASSETS[id] || m; });
  }

  // ---------- template compile ----------
  function parts(str) {
    var out = [], last = 0, m; HOLE.lastIndex = 0;
    while ((m = HOLE.exec(str))) { if (m.index > last) out.push(str.slice(last, m.index)); out.push({ e: m[1] }); last = HOLE.lastIndex; }
    if (last < str.length) out.push(str.slice(last));
    return out;
  }
  function hasHole(str) { HOLE.lastIndex = 0; return HOLE.test(str); }

  var CID = 0;
  function compile(node) {
    if (node.nodeType === 3) {
      var t = node.data;
      return hasHole(t) ? { k: 'tx', id: ++CID, p: parts(t) } : { k: 'tx', id: ++CID, s: true, v: t };
    }
    if (node.nodeType !== 1) return null;
    var tag = node.localName;
    var kids = compileKids(node);
    if (tag === 'sc-for') return { k: 'for', list: (node.getAttribute('list') || '').replace(/^\{\{\s*|\s*\}\}$/g, ''), as: node.getAttribute('as') || 'item', kids: kids };
    if (tag === 'sc-if') return { k: 'if', val: (node.getAttribute('value') || '').replace(/^\{\{\s*|\s*\}\}$/g, ''), kids: kids };
    var c = { k: 'el', id: ++CID, tag: tag, ns: node.namespaceURI, attrs: [], ev: [], ref: null, kids: kids };
    var dyn = false;
    for (var i = 0; i < node.attributes.length; i++) {
      var a = node.attributes[i], n = a.name, v = a.value;
      if (n.indexOf('hint-') === 0) continue;
      if (n === 'ref') { c.ref = v.replace(/^\{\{\s*|\s*\}\}$/g, ''); dyn = true; continue; }
      if (/^on[a-z]/.test(n) && hasHole(v)) {
        var type = n.slice(2), cap = false;
        if (/capture$/.test(type)) { cap = true; type = type.slice(0, -7); }
        c.ev.push({ type: type, cap: cap, e: v.replace(/^\{\{\s*|\s*\}\}$/g, '') }); dyn = true; continue;
      }
      if (hasHole(v)) { var p = parts(v); c.attrs.push({ n: n, p: p, single: p.length === 1 && typeof p[0] === 'object' }); dyn = true; }
      else c.attrs.push({ n: n, s: fixAssets(v) });
    }
    c.s = !dyn && kids.every(function (k) { return k.s; });
    return c;
  }
  function compileKids(node) {
    var src = node.localName === 'template' ? node.content : node, out = [];
    for (var ch = src.firstChild; ch; ch = ch.nextSibling) { var c = compile(ch); if (c) out.push(c); }
    return out;
  }

  // ---------- evaluate ----------
  function lookup(expr, scope) {
    if (expr === 'true') return true; if (expr === 'false') return false;
    if (expr === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return +expr;
    var q = expr.match(/^'(.*)'$|^"(.*)"$/); if (q) return q[1] != null ? q[1] : q[2];
    var path = expr.split('.'), head = path[0], v;
    for (var i = scope.length - 1; i >= 0; i--) { if (scope[i] && Object.prototype.hasOwnProperty.call(scope[i], head)) { v = scope[i][head]; break; } }
    for (var j = 1; j < path.length && v != null; j++) v = v[path[j]];
    return v;
  }
  function str(v) { return v == null || v === false ? '' : String(v); }

  function render(cs, scope, out, keys, path) {
    path = path || '';
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (c.k === 'tx' || c.k === 'el') keys.push(c.id + path);
      if (c.k === 'tx') { out.push(c.s ? c : { k: 'tx', v: c.p.map(function (p) { return typeof p === 'string' ? p : str(lookup(p.e, scope)); }).join('') }); continue; }
      if (c.k === 'if') { if (lookup(c.val, scope)) render(c.kids, scope, out, keys, path); continue; }
      if (c.k === 'for') {
        var list = lookup(c.list, scope) || [];
        for (var j = 0; j < list.length; j++) { var o = {}; o[c.as] = list[j]; render(c.kids, scope.concat([o]), out, keys, path + '/' + j); }
        continue;
      }
      if (c.s) { if (!c.v) c.v = mkStatic(c); out.push(c.v); continue; }
      var v = { k: 'el', tag: c.tag, ns: c.ns, attrs: {}, ev: {}, ref: null, kids: [], keys: [] };
      for (var a = 0; a < c.attrs.length; a++) {
        var at = c.attrs[a];
        if (at.s != null) { v.attrs[at.n] = at.s; continue; }
        if (at.single) {
          var val = lookup(at.p[0].e, scope);
          if (val == null || val === false) continue;
          if (val === true) { v.attrs[at.n] = /^(aria-|data-)/.test(at.n) ? 'true' : ''; continue; }
          v.attrs[at.n] = fixAssets(String(val));
        } else v.attrs[at.n] = fixAssets(at.p.map(function (p) { return typeof p === 'string' ? p : str(lookup(p.e, scope)); }).join(''));
      }
      for (var e = 0; e < c.ev.length; e++) { var ev = c.ev[e]; v.ev[ev.type + (ev.cap ? '!' : '')] = lookup(ev.e, scope); }
      if (c.ref) v.ref = lookup(c.ref, scope);
      render(c.kids, scope, v.kids, v.keys, '');
      out.push(v);
    }
    return out;
  }
  function mkStatic(c) {
    var v = { k: 'el', tag: c.tag, ns: c.ns, attrs: {}, ev: {}, ref: null, kids: [], keys: [] };
    c.attrs.forEach(function (a) { v.attrs[a.n] = a.s; });
    render(c.kids, [], v.kids, v.keys, '');
    return v;
  }

  // ---------- patch ----------
  function create(v) {
    if (v.k === 'tx') { var t = document.createTextNode(v.v); t.__v = v; return t; }
    var el = v.ns && v.ns !== 'http://www.w3.org/1999/xhtml' ? document.createElementNS(v.ns, v.tag) : document.createElement(v.tag);
    el.__a = {};
    applyAttrs(el, v); applyEvents(el, v);
    for (var i = 0; i < v.kids.length; i++) { var ch = create(v.kids[i]); ch.__k = v.keys[i]; el.appendChild(ch); }
    if (typeof v.ref === 'function') { el.__ref = v.ref; pendingRefs.push([v.ref, el]); }
    el.__v = v;
    return el;
  }
  function applyAttrs(el, v) {
    var old = el.__a, nw = v.attrs, k;
    for (k in nw) if (old[k] !== nw[k]) {
      try { el.setAttribute(k, nw[k]); } catch (e) {}
      if (k === 'value' && 'value' in el) el.value = nw[k];
      if (k === 'checked') el.checked = true;
    }
    for (k in old) if (!(k in nw)) { el.removeAttribute(k); if (k === 'checked') el.checked = false; }
    el.__a = nw;
  }
  function applyEvents(el, v) {
    el.__e = v.ev;
    if (!el.__l) el.__l = {};
    for (var key in v.ev) {
      if (el.__l[key]) continue;
      el.__l[key] = true;
      (function (key) {
        var cap = key.charAt(key.length - 1) === '!', type = cap ? key.slice(0, -1) : key;
        el.addEventListener(type, function (e) { var h = el.__e && el.__e[key]; if (typeof h === 'function') h.call(comp, e); },
          { capture: cap, passive: type === 'scroll' || type === 'wheel' ? true : undefined });
      })(key);
    }
  }
  function same(node, v) {
    if (v.k === 'tx') return node.nodeType === 3;
    return node.nodeType === 1 && node.__v && node.__v.tag === v.tag;
  }
  function update(node, v) {
    if (node.__v === v) return;
    if (v.k === 'tx') { if (node.data !== v.v) node.data = v.v; node.__v = v; return; }
    applyAttrs(node, v); applyEvents(node, v);
    if (node.__ref !== v.ref) {
      if (typeof node.__ref === 'function') node.__ref(null);
      node.__ref = v.ref;
      if (typeof v.ref === 'function') pendingRefs.push([v.ref, node]);
    }
    patchKids(node, v.kids, v.keys);
    node.__v = v;
  }
  function destroy(node) {
    if (node.nodeType !== 1) return;
    if (typeof node.__ref === 'function') { try { node.__ref(null); } catch (e) {} }
    for (var c = node.firstChild; c; c = c.nextSibling) destroy(c);
  }
  function patchKids(parent, vk, keys) {
    var map = new Map(), c;
    for (c = parent.firstChild; c; c = c.nextSibling) if (c.__k != null && !map.has(c.__k)) map.set(c.__k, c);
    var ref = parent.firstChild;
    for (var i = 0; i < vk.length; i++) {
      var v = vk[i], k = keys[i], n = map.get(k);
      if (n && same(n, v)) { map.delete(k); update(n, v); } else { n = create(v); }
      n.__k = k;
      if (n === ref) ref = ref.nextSibling; else parent.insertBefore(n, ref);
    }
    while (ref) { var nx = ref.nextSibling; parent.removeChild(ref); destroy(ref); ref = nx; }
  }

  function draw() {
    queued = false;
    var vals = comp.renderVals ? comp.renderVals() : {};
    var rk = []; patchKids(root, render(compiled, [vals], [], rk, ''), rk);
    var refs = pendingRefs; pendingRefs = [];
    for (var i = 0; i < refs.length; i++) { try { refs[i][0](refs[i][1]); } catch (e) { console.error(e); } }
  }
  function schedule() { if (queued || !root) return; queued = true; Promise.resolve().then(draw); }

  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (u, cb) {
    var p = typeof u === 'function' ? u(this.state, this.props) : u;
    if (p) this.state = Object.assign({}, this.state, p);
    schedule();
    if (typeof cb === 'function') Promise.resolve().then(function () { Promise.resolve().then(cb); });
  };
  DCLogic.prototype.forceUpdate = function () { schedule(); };
  window.DCLogic = DCLogic;

  function boot() {
    var tpl = document.getElementById('dc-tpl'), scr = document.querySelector('script[type="text/x-dc"]');
    root = document.getElementById('dc-root');
    compiled = compileKids(tpl);
    var props = {};
    try { var dp = JSON.parse(scr.getAttribute('data-props') || '{}'); for (var k in dp) if (k.charAt(0) !== '$' && dp[k] && 'default' in dp[k]) props[k] = dp[k]['default']; } catch (e) {}
    var Cls = new Function('DCLogic', scr.textContent + '\n;return Component;')(DCLogic);
    comp = new Cls(props);
    if (!comp.props) comp.props = props;
    if (!comp.state) comp.state = {};
    draw();
    if (comp.componentDidMount) comp.componentDidMount();
    window.addEventListener('pagehide', function () { if (comp.componentWillUnmount) comp.componentWillUnmount(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
