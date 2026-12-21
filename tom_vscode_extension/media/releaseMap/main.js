// @ts-nocheck
/*
 * The WORKSPACE RELEASE MAP (src/handlers/releaseMap-handler.ts): the map of utils/releaseMap.ts drawn as an SVG —
 * nodes in their columns (what a node needs stands left of it), edges coloured by state (agreed, open, at risk,
 * refused), a cycle's nodes and edges and a deadline conflict highlighted — and below it the edges as a table.
 * Filters: *Planned releases* and the quest (the host builds the map again), the product (this page dims the others).
 * Posts: ready, refresh, options {includePlanned, quest}, openNode {id}, openEdge {id}.
 */
(function () {
    'use strict';
    var vscode = acquireVsCodeApi();
    var root = document.getElementById('root');
    var NS = 'http://www.w3.org/2000/svg';
    var state = null;
    var product = '';
    var COL_W = 230;
    var ROW_H = 64;
    var NODE_W = 180;
    var NODE_H = 40;

    function esc(v) {
        return String(v === undefined || v === null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function xOf(n) { return 20 + n.column * COL_W; }
    function yOf(n) { return 20 + n.row * ROW_H; }

    function bar(s) {
        var quests = s.quests.map(function (q) { return '<option value="' + esc(q) + '"' + (s.options.quest === q ? ' selected' : '') + '>' + esc(q) + '</option>'; }).join('');
        var products = s.map.products.map(function (p) { return '<option value="' + esc(p) + '"' + (product === p ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('');
        return '<div class="bar"><label><input type="checkbox" class="planned"' + (s.options.includePlanned ? ' checked' : '') + '> Planned releases</label>'
            + '<label>Quest <select class="quest"><option value="">every quest</option>' + quests + '</select></label>'
            + '<label>Product <select class="product"><option value="">every product</option>' + products + '</select></label>'
            + '<button class="refresh">↻</button>'
            + '<span class="legend"><span class="state-agreed">agreed</span><span class="state-open">open</span><span class="state-atRisk">at risk</span><span class="state-refused">refused</span></span></div>';
    }

    function warnings(m) {
        var html = '';
        m.cycles.forEach(function (c) { html += '<div class="warn cycle">Cycle: ' + esc(c.join(' → ')) + ' (broken at its latest edge to lay it out)</div>'; });
        m.deadlineConflicts.forEach(function (d) { html += '<div class="warn deadline">Deadline conflict: ' + esc(d.release) + ' needs ' + esc(d.provider) + ' by ' + esc(d.neededBy) + ', planned ' + esc(d.available) + '</div>'; });
        return html;
    }

    function table(m) {
        if (!m.edges.length) { return '<div class="muted">No edges: the releases in work depend on nothing across quests.</div>'; }
        return '<table class="edges"><tr><th>From</th><th>To</th><th>Kind</th><th>Entry</th><th>State</th><th>Needed by</th><th>Planned</th></tr>' + m.edges.map(function (e) {
            return '<tr class="edge-row" data-id="' + esc(e.id) + '"><td>' + esc(e.from) + '</td><td>' + esc(e.to) + '</td><td>' + esc(e.kind) + '</td><td>' + esc(e.label) + '</td>'
                + '<td class="state-' + esc(e.state) + '">' + esc(e.state) + (e.deadlineConflict ? ' (deadline)' : '') + (e.cycle ? ' (cycle)' : '') + '</td>'
                + '<td>' + esc(e.neededBy || '—') + '</td><td>' + esc(e.available || '—') + '</td></tr>';
        }).join('') + '</table>';
    }

    function el(name, attrs) {
        var e = document.createElementNS(NS, name);
        Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
        return e;
    }

    function draw(m) {
        var box = root.querySelector('.canvas');
        var rows = m.nodes.reduce(function (r, n) { return Math.max(r, n.row + 1); }, 1);
        var svg = el('svg', { width: String(40 + Math.max(1, m.columns) * COL_W), height: String(40 + rows * ROW_H) });
        var byId = {};
        m.nodes.forEach(function (n) { byId[n.id] = n; });
        var onCycle = {};
        m.cycles.forEach(function (c) { c.forEach(function (id) { onCycle[id] = true; }); });
        m.edges.forEach(function (e) {
            var a = byId[e.from]; var b = byId[e.to];
            if (!a || !b) { return; }
            var x1 = xOf(a) + (a.column <= b.column ? NODE_W : 0); var y1 = yOf(a) + NODE_H / 2;
            var x2 = xOf(b) + (a.column <= b.column ? 0 : NODE_W); var y2 = yOf(b) + NODE_H / 2;
            if (a.column === b.column) { x1 = xOf(a) + NODE_W; x2 = xOf(b) + NODE_W; }
            var mid = (x1 + x2) / 2 + (a.column === b.column ? 40 : 0);
            var d = 'M' + x1 + ',' + y1 + ' C' + mid + ',' + y1 + ' ' + mid + ',' + y2 + ' ' + x2 + ',' + y2;
            var cls = 'edge kind-' + e.kind + ' state-' + e.state + (e.cycle ? ' cycle' : '') + (e.broken ? ' broken' : '');
            var path = el('path', { d: d, class: cls, 'data-id': e.id });
            var hit = el('path', { d: d, class: 'edge hit', 'data-id': e.id });
            var title = el('title', {}); title.textContent = e.kind + ': ' + e.label + ' (' + e.state + ')';
            hit.appendChild(title);
            svg.appendChild(path); svg.appendChild(hit);
        });
        m.nodes.forEach(function (n) {
            var dim = product && n.product && n.product !== product;
            var g = el('g', { class: 'node ' + n.kind + (onCycle[n.id] ? ' onCycle' : '') + (dim ? ' hidden' : ''), 'data-id': n.id, transform: 'translate(' + xOf(n) + ',' + yOf(n) + ')' });
            g.appendChild(el('rect', { width: String(NODE_W), height: String(NODE_H), rx: '4' }));
            if (n.light) { g.appendChild(el('circle', { cx: '10', cy: '12', r: '4', class: 'light-' + n.light })); }
            var t1 = el('text', { x: '18', y: '16' }); t1.textContent = n.label; g.appendChild(t1);
            var t2 = el('text', { x: '8', y: '32', class: 'sub' }); t2.textContent = [n.quest, n.status && n.status !== 'inWork' ? n.status : '', n.position || ''].filter(Boolean).join(' · '); g.appendChild(t2);
            svg.appendChild(g);
        });
        box.appendChild(svg);
    }

    function render() {
        if (!state) { return; }
        var m = state.map;
        if (!m.nodes.length) {
            root.innerHTML = bar(state) + '<div class="muted">No release in work' + (state.options.quest ? ' in quest ' + esc(state.options.quest) : '') + '.</div>';
            return;
        }
        root.innerHTML = bar(state) + warnings(m) + '<div class="canvas"></div>' + table(m);
        draw(m);
    }

    function options() {
        var planned = root.querySelector('input.planned');
        var quest = root.querySelector('select.quest');
        vscode.postMessage({ type: 'options', includePlanned: !!(planned && planned.checked), quest: quest ? quest.value : '' });
    }

    root.addEventListener('change', function (e) {
        var t = e.target;
        if (t.classList.contains('planned') || t.classList.contains('quest')) { options(); return; }
        if (t.classList.contains('product')) { product = t.value; render(); }
    });

    root.addEventListener('click', function (e) {
        var t = e.target;
        if (t.classList && t.classList.contains('refresh')) { vscode.postMessage({ type: 'refresh' }); return; }
        var edge = t.closest ? t.closest('[data-id].edge, tr.edge-row') : null;
        if (edge) { vscode.postMessage({ type: 'openEdge', id: edge.getAttribute('data-id') }); return; }
        var node = t.closest ? t.closest('g.node') : null;
        if (node) { vscode.postMessage({ type: 'openNode', id: node.getAttribute('data-id') }); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'map') { state = { map: msg.map, options: msg.options || {}, quests: msg.quests || [] }; render(); }
        else if (msg.type === 'empty') { state = null; root.innerHTML = '<div class="muted">' + esc(msg.text) + '</div>'; }
    });

    vscode.postMessage({ type: 'ready' });
})();
