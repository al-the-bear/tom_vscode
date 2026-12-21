// @ts-nocheck
/*
 * The RELEASE LINES page (src/handlers/releaseLines-handler.ts): one product's lines drawn by the shared drawing
 * (media/shared/releaseLinesDraw.js) — a lane per line, the releases as points, bars and hollow dots, the take-ins
 * and replays as arrows, the stages under their releases — then the stages planned in no release and the deferred
 * features, and the time of the consolidation the delivered stages come from.
 * Posts: ready, refresh, consolidate, openRelease {ref}.
 */
(function () {
    'use strict';
    var vscode = acquireVsCodeApi();
    var root = document.getElementById('root');
    var lines = null;
    var answer = null;

    function esc(v) {
        return String(v === undefined || v === null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function source(l) {
        var html = '<div class="source muted">';
        if (l.consolidation) {
            html += 'Delivered stages from the consolidation of major ' + esc(l.consolidation.major === null ? '?' : l.consolidation.major)
                + ', ' + esc(l.consolidation.at.replace('T', ' ').slice(0, 16)) + '.';
        } else {
            html += 'No consolidation yet: delivered stages from the delivery records.';
        }
        html += l.stagePlan ? ' Stage plan from the Blueprint of ' + esc(l.stagePlan.release) + '.' : ' No Blueprint read: no stage plan.';
        return html + '</div>';
    }

    function later(l) {
        var unplanned = l.stages.filter(function (s) { return !s.on; });
        var html = '';
        if (unplanned.length) {
            html += '<h3>Stages planned in no release</h3><ul class="later stages">' + unplanned.map(function (s) {
                return '<li data-id="' + esc(s.id) + '">' + esc(s.id) + ' ' + esc(s.name) + (s.features.length ? ' — ' + esc(s.features.join(', ')) : '') + '</li>';
            }).join('') + '</ul>';
        }
        if (l.deferredFeatures.length) {
            html += '<h3>Deferred features</h3><ul class="later deferred">' + l.deferredFeatures.map(function (f) {
                return '<li data-id="' + esc(f.id) + '">' + esc(f.id) + ' ' + esc(f.name) + '</li>';
            }).join('') + '</ul>';
        }
        return html;
    }

    function render() {
        if (!lines) { return; }
        var l = lines;
        var html = '<div class="bar"><strong>' + esc(l.name) + '</strong><span class="muted">' + esc(l.ref) + '</span>'
            + '<button class="consolidate">Consolidate</button><button class="refresh">↻</button>'
            + '<span class="legend"><span>● released</span><span>▬ in work</span><span>○ planned</span><span>→ take-in / replay</span></span></div>';
        if (answer) { html += '<div class="answer' + (answer.ok ? '' : ' fail') + '">' + esc(answer.action) + ': ' + esc(answer.text) + '</div>'; }
        html += source(l);
        if (!l.lanes.length) {
            root.innerHTML = html + '<div class="muted">No releases of ' + esc(l.ref) + ' yet.</div>' + later(l);
            return;
        }
        root.innerHTML = html + '<div class="canvas"></div>' + later(l);
        window.tomReleaseLines.draw(root.querySelector('.canvas'), l, { width: Math.max(700, root.clientWidth || 900) });
    }

    root.addEventListener('click', function (e) {
        var t = e.target;
        if (t.classList && t.classList.contains('refresh')) { vscode.postMessage({ type: 'refresh' }); return; }
        if (t.classList && t.classList.contains('consolidate')) { vscode.postMessage({ type: 'consolidate' }); return; }
        var point = t.closest ? t.closest('g.point') : null;
        if (point) { vscode.postMessage({ type: 'openRelease', ref: point.getAttribute('data-ref') }); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'lines') { lines = msg.lines; render(); }
        else if (msg.type === 'answer') { answer = { action: msg.action, ok: msg.ok, text: msg.text }; render(); }
        else if (msg.type === 'empty') { lines = null; root.innerHTML = '<div class="muted">' + esc(msg.text) + '</div>'; }
    });

    vscode.postMessage({ type: 'ready' });
})();
