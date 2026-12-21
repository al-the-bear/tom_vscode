// @ts-nocheck
/*
 * The @TOM PRODUCT views (src/handlers/productSidebarViews-handler.ts), one page per view, `__INIT__.mode`:
 *   product     PRODUCT — the product picker; the selected product's name, description, <product>@<quest>, folder
 *               (revealed in the Explorer; *not on this machine*), projects; its releases in work (light, position),
 *               planned and the last released (a click selects the release and focuses @TOM RELEASE); the buttons
 *               Start release…, Release planning, Release lines, Manage….
 *   candidates  CANDIDATES — the product's candidates by candidate status (proposed, accepted, …) and category, each
 *               stage group and the deferred group folded; each row with title, category, source badge, blocked mark,
 *               the release whose change set holds it, Show in release planning and Show in todo panel; Add to
 *               candidates, Open release planning.
 * Posts: ready, refresh, pickProduct {ref}, openRelease {ref, quest}, revealFolder {folder}, startRelease, releasePlanning,
 * releaseLines, manage; add, openPlanning, showInPlanning {member}, showInTodoPanel {record}. The state's `note` {ok, text}
 * is the last action's answer.
 */
(function () {
    'use strict';
    var vscode = acquireVsCodeApi();
    var init = window.__INIT__ || {};
    var mode = init.mode || 'product';
    var root = document.getElementById('root');
    var state = null;
    /** Sections unfolded or folded by hand, by key (the state's default otherwise). */
    var foldedByHand = {};

    function esc(v) {
        return String(v === undefined || v === null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function btn(type, label, data, enabled, title) {
        var attrs = '';
        Object.keys(data || {}).forEach(function (k) { attrs += ' data-' + k + '="' + esc(data[k]) + '"'; });
        return '<button class="act" data-type="' + type + '"' + attrs + (enabled === false ? ' disabled' : '') + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(label) + '</button>';
    }
    function note(s) { return s.note ? '<div class="note ' + (s.note.ok ? 'ok' : 'refused') + '">' + esc(s.note.text) + '</div>' : ''; }

    function picker(s) {
        if (!s.picker || !s.picker.length) { return ''; }
        var any = s.picker.some(function (p) { return p.selected; });
        return '<div class="picker"><span class="muted">Product</span><select class="pick">' + (any ? '' : '<option value="">— pick a product —</option>')
            + s.picker.map(function (p) { return '<option value="' + esc(p.ref) + '"' + (p.selected ? ' selected' : '') + '>' + esc(p.name) + ' (' + esc(p.ref) + ')</option>'; }).join('')
            + '</select></div>';
    }

    function relRow(r) {
        var parts = ['<span>' + esc(r.version) + '</span>'];
        if (r.kind) { parts.push('<span class="muted">' + esc(r.kind) + '</span>'); }
        parts.push('<span class="light light-' + esc(r.light) + '">' + esc(r.lightLabel) + '</span>');
        if (r.position) { parts.push('<span class="muted">' + esc(r.position) + '</span>'); }
        return '<div class="rel" data-ref="' + esc(r.ref) + '" data-quest="' + esc(r.quest) + '">' + parts.join(' ') + '</div>';
    }

    function product(s) {
        var html = picker(s) + note(s);
        if (s.empty) { return html + '<div class="note">' + esc(s.empty.text) + '</div>'; }
        var p = s.product;
        html += '<div><span class="name">' + esc(p.name) + '</span> <span class="chip">' + esc(p.ref) + '</span></div>';
        if (p.description) { html += '<div class="facts">' + esc(p.description) + '</div>'; }
        html += '<div class="facts">Folder: ' + (p.folder ? '<a class="link folder" data-folder="' + esc(p.folder) + '">' + esc(p.folder) + '</a>' : '<span class="muted">none (no specification)</span>')
            + (p.notOnThisMachine ? ' <span class="chip">not on this machine</span> <span class="muted">(' + esc(p.notOnThisMachine) + ')</span>' : '') + '</div>';
        html += '<div class="facts">Projects: ' + (p.projects.length ? esc(p.projects.join(', ')) : '<span class="muted">none</span>') + '</div>';
        html += '<h4>In work</h4>' + (p.inWork.length ? p.inWork.map(relRow).join('') : '<div class="muted">No release in work.</div>');
        html += '<h4>Planned</h4>' + (p.planned.length ? p.planned.map(relRow).join('') : '<div class="muted">None planned.</div>');
        html += '<h4>Released</h4>' + (p.lastReleased ? relRow(p.lastReleased) + (p.releasedTotal > 1 ? '<div class="muted">' + (p.releasedTotal - 1) + ' earlier (RELEASES)</div>' : '') : '<div class="muted">Nothing released yet.</div>');
        html += '<div class="buttons">'
            + btn('startRelease', 'Start release…', null, s.buttons.startRelease, s.buttons.startRelease ? '' : 'Comes with tomAi_startRelease')
            + btn('releasePlanning', 'Release planning')
            + btn('releaseLines', 'Release lines', null, s.buttons.releaseLines, s.buttons.releaseLines ? '' : 'Comes with the release lines page')
            + btn('manage', 'Manage…', null, true, 'PRODUCT MANAGEMENT, the product selected') + '</div>';
        return html;
    }

    var SOURCE = { own: 'own', request: 'request', issue: 'issue', feature: 'feature' };

    function candidateRow(r) {
        return '<div class="row" data-member="' + esc(r.member) + '"><span class="title">' + esc(r.title) + '</span>'
            + '<span class="chip">' + esc(r.category) + ' ' + esc(r.categoryName) + '</span>'
            + '<span class="chip src-' + esc(r.source) + '"' + (r.sourceDetail ? ' title="' + esc(r.sourceDetail) + '"' : '') + '>' + esc(SOURCE[r.source] || r.source) + '</span>'
            + (r.blockedBy.length ? '<span class="blocked" title="blocked by ' + esc(r.blockedBy.join(', ')) + '">blocked</span>' : '')
            + (r.release ? '<span class="chip">planned into ' + esc(r.release) + '</span>' : '')
            + (r.problems.length ? '<span class="blocked">' + esc(r.problems.join(', ')) + '</span>' : '')
            + '<span class="actions">' + btn('showInPlanning', 'Show in release planning', { member: r.member })
            + (r.record ? btn('showInTodoPanel', 'Show in todo panel', { record: r.record }) : '') + '</span></div>';
    }

    function candidates(s) {
        var html = note(s);
        if (s.empty && s.empty.kind !== 'noCandidates') { return html + '<div class="note">' + esc(s.empty.text) + '</div>'; }
        html += '<div class="buttons">' + btn('add', 'Add to candidates') + btn('openPlanning', 'Open release planning') + btn('refresh', '↻') + '</div>';
        if (s.empty) { return html + '<div class="note">' + esc(s.empty.text) + '</div>'; }
        s.sections.forEach(function (sec) {
            var folded = foldedByHand.hasOwnProperty(sec.key) ? foldedByHand[sec.key] : sec.folded;
            html += '<div class="section' + (folded ? ' folded' : '') + '" data-key="' + esc(sec.key) + '"><div class="head">' + (folded ? '▸ ' : '▾ ') + esc(sec.title) + ' <span class="chip">' + sec.count + '</span></div><div class="body">';
            sec.groups.forEach(function (g) {
                html += '<div class="cat">' + esc(g.category) + ' — ' + esc(g.categoryName) + '</div>' + g.rows.map(candidateRow).join('');
            });
            html += '</div></div>';
        });
        return html;
    }

    function render() {
        if (!state) { return; }
        root.innerHTML = mode === 'candidates' ? candidates(state) : product(state);
    }

    root.addEventListener('click', function (e) {
        var t = e.target;
        var b = t.closest ? t.closest('button.act') : null;
        if (b) {
            if (b.disabled) { return; }
            var d = b.dataset;
            var msg = { type: d.type };
            if (d.member) { msg.member = d.member; }
            if (d.record) { msg.record = d.record; }
            vscode.postMessage(msg);
            return;
        }
        var head = t.closest ? t.closest('.section > .head') : null;
        if (head) {
            var sec = head.parentNode;
            foldedByHand[sec.dataset.key] = !sec.classList.contains('folded');
            render();
            return;
        }
        var folder = t.closest ? t.closest('a.folder') : null;
        if (folder) { vscode.postMessage({ type: 'revealFolder', folder: folder.dataset.folder }); return; }
        var rel = t.closest ? t.closest('.rel') : null;
        if (rel) { vscode.postMessage({ type: 'openRelease', ref: rel.dataset.ref, quest: rel.dataset.quest }); }
    });

    root.addEventListener('change', function (e) {
        var sel = e.target.closest ? e.target.closest('select.pick') : null;
        if (sel && sel.value) { vscode.postMessage({ type: 'pickProduct', ref: sel.value }); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'state') { state = msg.state; render(); }
    });

    vscode.postMessage({ type: 'ready' });
})();
