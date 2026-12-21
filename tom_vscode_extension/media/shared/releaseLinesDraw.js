// @ts-nocheck
// The release lines drawing (release_cycles 10_rcy9) — the one implementation of the RELEASE LINES page
// (media/releaseLines/main.js) and the RELEASE EXPLORER's line strip (media/releaseExplorer/main.js), both of which
// load this file first. It draws the lines of utils/releaseLines.ts as an SVG:
//
//   - a lane per line (production first), labelled at the left;
//   - a released release a filled dot at its date, a release in work a bar from its start to today, a planned one a
//     hollow dot at its planned date; a release without a date after the dated ones of its lane;
//   - an arrow per take-in, replay and owed replay, from the giving release to the receiving one;
//   - the stages under the release they stand on (delivered ones filled, planned ones dashed).
//
// tomReleaseLines.draw(box, data, opts) appends the SVG to `box`: data {lanes, arrows, stages?, now, range};
// opts {width?, compact?, highlight?}. Every release is a `g.point[data-ref]` the page wires its click to.
(function () {
    'use strict';
    var NS = 'http://www.w3.org/2000/svg';
    var LABEL_W = 70;
    var LANE_H = 64;
    var DAY = 86400000;

    function el(name, attrs) {
        var e = document.createElementNS(NS, name);
        Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
        return e;
    }
    function text(x, y, s, cls) {
        var t = el('text', { x: String(x), y: String(y) });
        if (cls) { t.setAttribute('class', cls); }
        t.textContent = s;
        return t;
    }
    function ms(d) { var v = Date.parse(d); return isNaN(v) ? undefined : v; }

    function draw(box, data, opts) {
        opts = opts || {};
        var width = opts.width || 900;
        var from = ms(data.range.from) || Date.now();
        var to = Math.max(ms(data.range.to) || from, from + 30 * DAY);
        var undatedSlots = 0;
        data.lanes.forEach(function (l) {
            var n = l.points.filter(function (p) { return !p.date && !p.start; }).length;
            undatedSlots = Math.max(undatedSlots, n);
        });
        var plot = width - LABEL_W - 40 - undatedSlots * 50;
        function xOf(d) { return LABEL_W + 10 + ((ms(d) - from) / (to - from)) * Math.max(plot, 100); }
        var pos = {};
        var svg = el('svg', { width: String(width), height: String(20 + data.lanes.length * LANE_H + (opts.compact ? 0 : 20)), class: 'release-lines' });
        data.lanes.forEach(function (lane, i) {
            var y = 30 + i * LANE_H;
            var g = el('g', { class: 'lane kind-' + lane.kind, 'data-line': lane.line });
            g.appendChild(el('line', { x1: String(LABEL_W), y1: String(y), x2: String(width - 10), y2: String(y), class: 'lane-axis' }));
            g.appendChild(text(4, y + 4, lane.line, 'lane-label'));
            var undated = 0;
            lane.points.forEach(function (p) {
                var anchor = p.date || p.start;
                var x = anchor ? xOf(anchor) : width - 30 - (undatedSlots - undated++) * 50 + 25;
                var pg = el('g', { class: 'point ' + p.status + (opts.highlight === p.ref ? ' current' : ''), 'data-ref': p.ref });
                if (p.status === 'inWork') {
                    var end = xOf(data.now);
                    pg.appendChild(el('rect', { x: String(x), y: String(y - 6), width: String(Math.max(end - x, 8)), height: '12', rx: '3', class: 'bar light-' + p.light }));
                    pos[p.ref] = { x: Math.max(end, x + 8), y: y };
                } else {
                    pg.appendChild(el('circle', { cx: String(x), cy: String(y), r: '6', class: 'dot' }));
                    pos[p.ref] = { x: x, y: y };
                }
                pg.appendChild(text(x - 10, y - 12, p.version, 'version'));
                var t = el('title', {});
                t.textContent = p.ref + ' — ' + p.status + (p.date ? ' ' + p.date : '') + (p.start ? ' from ' + p.start : '') + (p.tag ? ' (' + p.tag + ')' : '');
                pg.appendChild(t);
                g.appendChild(pg);
            });
            svg.appendChild(g);
        });
        data.arrows.forEach(function (a) {
            var f = pos[a.from]; var t = pos[a.to];
            if (!f || !t) { return; }
            var mid = (f.y + t.y) / 2;
            var p = el('path', { d: 'M' + f.x + ',' + f.y + ' C' + f.x + ',' + mid + ' ' + t.x + ',' + mid + ' ' + t.x + ',' + t.y, class: 'arrow kind-' + a.kind, 'data-id': a.id, 'marker-end': 'url(#lines-arrowhead)' });
            var tt = el('title', {}); tt.textContent = a.kind + ' ' + a.entry + ': ' + a.from + ' → ' + a.to;
            p.appendChild(tt);
            svg.appendChild(p);
        });
        if (!opts.compact) {
            var placed = {};
            (data.stages || []).forEach(function (s) {
                if (!s.on || !pos[s.on]) { return; }
                var at = pos[s.on];
                var k = placed[s.on] = (placed[s.on] || 0) + 1;
                var sg = el('g', { class: 'stage ' + s.state, 'data-id': s.id });
                sg.appendChild(text(at.x - 10, at.y + 14 + k * 12, '◆ ' + s.name));
                var st = el('title', {}); st.textContent = s.id + ' ' + s.name + ' — ' + s.state + (s.deliveredBy ? ' by ' + s.deliveredBy : '') + (s.features.length ? '\n' + s.features.join(', ') : '');
                sg.appendChild(st);
                svg.appendChild(sg);
            });
        }
        var defs = el('defs', {});
        var marker = el('marker', { id: 'lines-arrowhead', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' });
        marker.appendChild(el('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead' }));
        defs.appendChild(marker);
        svg.insertBefore(defs, svg.firstChild);
        box.appendChild(svg);
        return svg;
    }

    window.tomReleaseLines = { draw: draw };
})();
