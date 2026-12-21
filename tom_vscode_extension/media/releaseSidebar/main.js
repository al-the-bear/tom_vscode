// @ts-nocheck
/*
 * The @TOM RELEASE views below RELEASES (src/handlers/releaseSidebarViews-handler.ts), one page per view, `__INIT__.mode`:
 *   release       RELEASE — the selected release's header: product, version, kind, line, base, the light; the path as
 *                 a compact step bar with the position; the gates passed and pending; the buttons.
 *   changeSet     CHANGE SET — one row per change item: id, title, category, status, the trace strip (specified,
 *                 CodeSpecs, test, implemented, verified) with its time; a row opens the RELEASE EXPLORER at it.
 *   dependencies  DEPENDENCIES — per provider (`<product>@<quest>`, its kind) its dependency changes with status and
 *                 state, needed by contract / implementation against the provider's release, at risk; the last double
 *                 check's findings and *Check dependencies* (tomAi_checkDependencies); a provider opens the RELEASE EXPLORER at it.
 *   todos         RELEASE TODOS — the release todo's phases with their groups, each with status and light, todos
 *                 counted; a node and Edit… open the RELEASE TODOS page at that node.
 * Without a selected release: what the state says and the releases in work to pick one.
 * Posts: ready, refresh, pick {ref, quest}, openExplorer, openPrm, openFolder, openTodos {node?}, openProcess,
 * openItem {id}, openProvider {id}.
 */
(function () {
    'use strict';
    var vscode = acquireVsCodeApi();
    var init = window.__INIT__ || {};
    var mode = init.mode || 'release';
    var root = document.getElementById('root');
    var state = null;

    function esc(v) {
        return String(v === undefined || v === null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function lightClass(l) { return 'light light-' + (l === 'needs-you' ? 'needsYou' : esc(l || 'idle')); }
    function light(l, label) { return '<span class="' + lightClass(l) + '">' + esc(label || (l === 'needs-you' ? 'needs you' : l) || 'idle') + '</span>'; }
    function btn(type, label, data, enabled) {
        var attrs = '';
        Object.keys(data || {}).forEach(function (k) { attrs += ' data-' + k + '="' + esc(data[k]) + '"'; });
        return '<button class="act" data-type="' + type + '"' + attrs + (enabled === false ? ' disabled' : '') + '>' + esc(label) + '</button>';
    }

    function empty(e) {
        var html = '<div class="note">' + esc(e.text) + '</div>';
        (e.picks || []).forEach(function (p) {
            html += '<div class="pick"><a class="pick-link" data-ref="' + esc(p.ref) + '" data-quest="' + esc(p.quest) + '">' + esc(p.ref) + '</a> '
                + light(p.light, p.lightLabel) + (p.position ? ' <span class="muted">' + esc(p.position) + '</span>' : '') + '</div>';
        });
        return html;
    }

    function headLine(r) {
        var h = r.header;
        return '<div class="head"><span class="ref">' + esc(h.product) + '@' + esc(h.version) + '</span> ' + light(h.light, h.lightLabel)
            + (h.atRiskReasons && h.atRiskReasons.length ? ' <span class="risk">at risk</span>' : '') + '</div>';
    }

    function marks(r) {
        var h = r.header;
        var html = '';
        if (h.notOnThisMachine) { html += '<div class="note">Not on this machine: ' + esc(h.notOnThisMachine) + ' is not cloned here.</div>'; }
        if (h.error) { html += '<div class="note error">The release document (PRM) cannot be read: ' + esc(h.error.message) + '</div>'; }
        return html;
    }

    function release(r) {
        var h = r.header;
        var facts = [esc(h.productName), h.kind ? 'kind ' + esc(h.kind) : '', h.line ? 'line ' + esc(h.line) : '', h.base ? 'base ' + esc(h.base) : '', esc(h.status)].filter(Boolean);
        var html = headLine(r) + '<div class="facts">' + facts.join(' · ') + '</div>' + marks(r);
        (h.reasons || []).forEach(function (x) { html += '<div class="muted">' + esc(x) + '</div>'; });
        if (h.steps && h.steps.length) {
            html += '<div class="steps">' + h.steps.map(function (st) {
                return '<span class="step ' + esc(st.state) + (st.gate ? ' gate' : '') + '" title="' + esc(st.phase + ' › ' + st.step + (st.gate ? ' (gate)' : '')) + '"></span>';
            }).join('') + '</div>';
        }
        html += '<div class="facts">' + (h.position ? 'at ' + esc(h.position) : 'no position (no release todo process)') + '</div>';
        html += '<div class="gates">Gates passed: ' + (r.gates.passed.length ? esc(r.gates.passed.join(', ')) : '—') + '</div>';
        html += '<div class="gates">Gates pending: ' + (r.gates.pending.length ? esc(r.gates.pending.join(', ')) : '—') + '</div>';
        html += '<div class="buttons">' + btn('openExplorer', 'Open explorer') + btn('openPrm', 'Open PRM', null, h.buttons.openPrm)
            + btn('openFolder', 'Open folder', null, h.buttons.openFolder) + btn('openTodos', 'Open release todos', null, r.hasReleaseTodo)
            + btn('openProcess', 'Open release process', null, r.hasReleaseTodo) + '</div>';
        return html;
    }

    var TRACE = [['specified', 'S'], ['codeSpecs', 'C'], ['test', 'T'], ['implemented', 'I'], ['verified', 'V']];
    var MARK = { yes: '✓', no: '✗', notApplicable: '–', notAvailable: '·', unknown: '?' };

    function changeSet(r) {
        var html = headLine(r) + marks(r);
        if (!r.changeSet) { return html + '<div class="note">' + esc(r.unavailable || 'No change set.') + '</div>'; }
        if (!r.changeSet.length) { return html + '<div class="muted">The change set is empty.</div>'; }
        r.changeSet.forEach(function (c) {
            var trace = '<span class="trace" title="' + esc(c.traceAt ? 'trace of ' + c.traceAt : 'no trace yet (:spec-trace)') + '">' + TRACE.map(function (t) {
                var m = c.trace[t[0]];
                return '<span class="mark ' + esc(m) + '" title="' + esc(t[0] + ': ' + m) + '">' + esc(t[1]) + MARK[m] + '</span>';
            }).join('') + '</span>';
            html += '<div class="row item" data-id="' + esc(c.id) + '"><span class="id">' + esc(c.id) + '</span><span class="title">' + esc(c.title) + '</span>'
                + '<span class="chip">' + esc(c.category || '?') + '</span><span class="chip">' + esc(c.status || '?') + '</span>' + trace + '</div>';
        });
        var at = r.changeSet.map(function (c) { return c.traceAt; }).filter(Boolean).sort().pop();
        return html + '<div class="muted">' + (at ? 'Trace of ' + esc(at) : 'No trace yet (:spec-trace)') + '</div>';
    }

    function dependencies(r) {
        var html = headLine(r) + marks(r);
        if (!r.dependencies) { return html + '<div class="note">' + esc(r.unavailable || 'No dependencies.') + '</div>'; }
        var d = r.dependencies;
        if (!d.providers.length) { html += '<div class="muted">No providers.</div>'; }
        d.providers.forEach(function (p) {
            html += '<div class="provider"><span class="name" data-id="' + esc(p.id) + '">' + esc(p.ref) + '</span> <span class="chip">' + esc(p.kind || 'kind ?') + '</span></div>';
            if (!p.changes.length) { html += '<div class="change muted">No dependency changes.</div>'; }
            p.changes.forEach(function (c) {
                html += '<div class="change' + (c.atRisk ? ' risk' : '') + '">' + esc(c.id) + ' ' + esc(c.title) + ' — ' + esc(c.status || '?') + (c.state ? ' / ' + esc(c.state) : '')
                    + ' · by contract ' + esc(c.byContract || '—') + ' · by implementation ' + esc(c.byImplementation || '—')
                    + ' · provider release ' + esc(c.providerRelease || '—') + (c.atRisk ? ' <b>at risk</b>' : '') + '</div>';
            });
        });
        // The dependency double check (tomAi_checkDependencies, 10_rcy12); its result is shown below once it ran.
        html += '<div class="actions">' + btn('checkDependencies', 'Check dependencies') + '</div>';
        if (!d.findings.length) { html += '<div class="muted">No double check yet.</div>'; }
        d.findings.forEach(function (f) { html += '<div class="muted">' + esc(f.check) + ' at ' + esc(f.at) + ': ' + f.count + ' finding(s)</div>'; });
        return html;
    }

    function todos(r) {
        var html = headLine(r);
        var t = r.todos;
        if (!t) { return html + '<div class="muted">No release todo.</div>'; }
        if (t.error) { return html + '<div class="note">' + esc(t.error) + '</div>'; }
        html += '<div class="node root" data-key="' + esc(t.root.key) + '">' + esc(t.root.title) + ' <span class="chip">' + esc(t.root.status) + '</span></div>';
        if (!t.phases.length) { html += '<div class="muted">No release phase todos yet.</div>'; }
        t.phases.forEach(function (ph) {
            html += '<div class="node phase" data-key="' + esc(ph.key) + '">' + (ph.light ? light(ph.light) + ' ' : '') + esc(ph.releasePhase ? ph.releasePhase + ': ' : '') + esc(ph.title)
                + ' <span class="chip">' + esc(ph.status) + '</span><span class="count">' + ph.done + '/' + ph.todos + ' todos</span></div>';
            if (ph.hold) { html += '<div class="hold">' + esc(ph.hold) + '</div>'; }
            ph.groups.forEach(function (g) {
                html += '<div class="node group" data-key="' + esc(g.key) + '">' + (g.light ? light(g.light) + ' ' : '') + esc(g.title)
                    + (g.otherQuest ? ' <span class="muted">(' + esc(g.otherQuest) + ')</span>' : '') + ' <span class="chip">' + esc(g.status) + '</span><span class="count">' + g.done + '/' + g.todos + ' todos</span></div>';
            });
        });
        if (t.missingPhases.length) { html += '<div class="muted">No release phase todo yet for: ' + esc(t.missingPhases.join(', ')) + '</div>'; }
        return html + '<div class="buttons">' + btn('openTodos', 'Edit…') + '</div>';
    }

    function render() {
        if (!state) { return; }
        if (state.empty) { root.innerHTML = empty(state.empty); return; }
        var r = state.release;
        root.innerHTML = mode === 'changeSet' ? changeSet(r) : mode === 'dependencies' ? dependencies(r) : mode === 'todos' ? todos(r) : release(r);
    }

    root.addEventListener('click', function (e) {
        var t = e.target;
        var b = t.closest ? t.closest('button.act') : null;
        if (b) { if (!b.disabled) { vscode.postMessage({ type: b.dataset.type }); } return; }
        var pick = t.closest ? t.closest('a.pick-link') : null;
        if (pick) { vscode.postMessage({ type: 'pick', ref: pick.dataset.ref, quest: pick.dataset.quest }); return; }
        var item = t.closest ? t.closest('.row.item') : null;
        if (item) { vscode.postMessage({ type: 'openItem', id: item.dataset.id }); return; }
        var provider = t.closest ? t.closest('.provider .name') : null;
        if (provider) { vscode.postMessage({ type: 'openProvider', id: provider.dataset.id }); return; }
        var node = t.closest ? t.closest('.node[data-key]') : null;
        if (node) { vscode.postMessage({ type: 'openTodos', node: node.dataset.key }); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'state') { state = msg.state; render(); }
    });

    vscode.postMessage({ type: 'ready' });
})();
