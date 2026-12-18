// @ts-nocheck
// RELEASE TODOS — host: src/handlers/releaseTodos-handler.ts; the tree: src/utils/releaseTodosTree.ts.
// The host posts { type: 'tree', header, tree, refused? } (refused: { key, reason } — shown on that node) or
// { type: 'empty', text }. This script draws the tree (each node folds; completed and cancelled nodes hide with the
// toggle) and posts the edits, which the host checks and turns into tool calls:
//   { type: 'ready' }, { type: 'refresh' }, { type: 'openProcess' };
//   { type: 'addPhaseTodo', releasePhase }, { type: 'removePhaseTodo', phaseTodo };
//   { type: 'addMember', parent } (the host asks which), { type: 'remove', parent, members };
//   { type: 'workType', node } (the host offers the processes), { type: 'move', member, to };
//   { type: 'reorder', parent, phase, members } (a member dropped on a sibling of its phase);
//   { type: 'open', key } (the todo editor), { type: 'show', key } (the todo panel).
(function () {
    var vscode = acquireVsCodeApi();
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var root = document.getElementById('root');
    var state = null;
    var folded = {};
    var hideDone = false;
    var selected = {};
    var drag = null;
    var nodes = {};

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function btn(cls, label, title, data) {
        var attrs = '';
        Object.keys(data || {}).forEach(function (k) { attrs += ' data-' + k + '="' + esc(data[k]) + '"'; });
        return '<button class="link ' + cls + '" title="' + esc(title) + '"' + attrs + '>' + esc(label) + '</button>';
    }

    function nodeHtml(n, parent) {
        nodes[n.key] = n;
        var container = n.kind === 'phase' || n.kind === 'group';
        var editableParent = !!parent && !parent.readOnly;
        var chips = '<span class="chip status">' + esc(n.status) + '</span>';
        if (n.releasePhase) { chips += '<span class="chip phase">' + esc(n.releasePhase) + '</span>'; }
        if (n.workType) { chips += '<span class="chip worktype' + (n.workTypeInherited ? ' inherited' : '') + '" title="' + (n.workTypeInherited ? 'inherited' : 'its own') + ' work type">' + esc(n.workType) + '</span>'; }
        if (n.badge) { chips += '<span class="chip badge' + (n.badge.light ? ' ' + esc(n.badge.light) : '') + '">' + esc(n.badge.text) + '</span>'; }
        if (n.otherQuest) { chips += '<span class="chip quest" title="' + (n.pointer ? 'a reference entry: the record lives in quest ' : 'lives in quest ') + esc(n.otherQuest) + '; read-only here">' + esc(n.otherQuest) + '</span>'; }
        if (n.gone) { chips += '<span class="chip gone">' + esc(n.gone) + '</span>'; }
        var acts = '';
        if (container && !n.readOnly && !n.gone) { acts += btn('addMember', '+', 'Add a member', { key: n.key }); }
        if (n.kind === 'phase') { acts += btn('removePhaseTodo', '✕', 'Remove this release phase todo', { key: n.key }); }
        if ((n.kind === 'group' || n.kind === 'todo') && parent && editableParent) { acts += btn('remove', '−', 'Remove from ' + parent.key + ' (it stays in its todo file)', { key: n.key }); }
        if ((n.kind === 'group' || n.kind === 'todo') && !n.readOnly && !n.gone) { acts += btn('workType', '⚙', 'Set the work type', { key: n.key }); }
        acts += btn('open', '✎', 'Open in the todo editor', { key: n.key }) + btn('show', '☰', 'Show in todo panel', { key: n.key });
        var select = (n.kind === 'group' || n.kind === 'todo') && parent && editableParent ? '<input type="checkbox" class="select" data-key="' + esc(n.key) + '"' + (selected[n.key] ? ' checked' : '') + '>' : '';
        var cls = 'node ' + esc(n.kind) + (n.readOnly ? ' readOnly' : '') + (n.done ? ' done' : '') + (n.done && hideDone ? ' hideDone' : '') + (folded[n.key] ? ' folded' : '') + (n.kind === 'release' ? ' root' : '');
        var html = '<div class="' + cls + '" data-key="' + esc(n.key) + '">'
            + '<div class="row" data-key="' + esc(n.key) + '"' + (n.kind === 'group' || n.kind === 'todo' ? ' draggable="true"' : '') + '>'
            + '<span class="fold" data-key="' + esc(n.key) + '">' + (n.children.length ? (folded[n.key] ? '▸' : '▾') : '') + '</span>'
            + select + '<span class="id">' + esc(n.id) + '</span><span class="title">' + esc(n.title) + '</span>' + chips
            + '<span class="actions">' + acts + '</span></div>';
        if (n.hold) { html += '<div class="hold">phase hold: ' + esc(n.hold) + '</div>'; }
        if (state.refused && state.refused.key === n.key) { html += '<div class="refused">' + esc(state.refused.reason) + '</div>'; }
        html += '<div class="children">' + n.children.map(function (c) { return nodeHtml(c, n); }).join('') + '</div></div>';
        return html;
    }

    function render() {
        if (!state) { return; }
        nodes = {};
        var h = state.header;
        var html = '<h1>' + esc(h.release) + (h.kind ? ' <span class="chip">' + esc(h.kind) + '</span>' : '') + (h.line ? ' <span class="chip">line ' + esc(h.line) + '</span>' : '')
            + ' <span class="light ' + esc(h.light) + '">● ' + esc(h.lightLabel) + '</span></h1>'
            + '<div class="muted position">' + (h.position ? 'process at ' + esc(h.position) : 'no process position') + '</div>'
            + '<div class="bar">' + (h.position ? '<button class="openProcess">Open release process</button>' : '')
            + '<label><input type="checkbox" id="hideDone"' + (hideDone ? ' checked' : '') + '> hide completed and cancelled</label>'
            + '<button class="removeSelected">Remove selected</button><button class="refresh">Refresh</button></div>';
        if (state.tree.missingPhases.length) {
            html += '<div class="bar missing">Add a release phase todo: ' + state.tree.missingPhases.map(function (p) { return '<button class="addPhaseTodo" data-phase="' + esc(p) + '">' + esc(p) + '</button>'; }).join('') + '</div>';
        }
        if (state.refused && !state.refused.key) { html += '<div class="refused">' + esc(state.refused.reason) + '</div>'; }
        html += '<div class="tree">' + nodeHtml(state.tree.root, null) + '</div>';
        root.innerHTML = html;
    }

    root.addEventListener('click', function (e) {
        var t = e.target;
        if (t.classList && t.classList.contains('fold')) { folded[t.dataset.key] = !folded[t.dataset.key]; render(); return; }
        var b = t.closest ? t.closest('button') : null;
        if (!b) { return; }
        var key = b.dataset.key;
        var n = key ? nodes[key] : null;
        if (b.classList.contains('refresh')) { vscode.postMessage({ type: 'refresh' }); return; }
        if (b.classList.contains('openProcess')) { vscode.postMessage({ type: 'openProcess' }); return; }
        if (b.classList.contains('addPhaseTodo')) { vscode.postMessage({ type: 'addPhaseTodo', releasePhase: b.dataset.phase }); return; }
        if (b.classList.contains('removeSelected')) {
            var keys = Object.keys(selected).filter(function (k) { return selected[k] && nodes[k]; });
            if (!keys.length) { return; }
            vscode.postMessage({ type: 'remove', parent: nodes[keys[0]].parent, members: keys });
            return;
        }
        if (!n) { return; }
        if (b.classList.contains('addMember')) { vscode.postMessage({ type: 'addMember', parent: key }); }
        else if (b.classList.contains('removePhaseTodo')) { vscode.postMessage({ type: 'removePhaseTodo', phaseTodo: key }); }
        else if (b.classList.contains('remove')) { vscode.postMessage({ type: 'remove', parent: n.parent, members: [key] }); }
        else if (b.classList.contains('workType')) { vscode.postMessage({ type: 'workType', node: key }); }
        else if (b.classList.contains('open')) { vscode.postMessage({ type: 'open', key: key }); }
        else if (b.classList.contains('show')) { vscode.postMessage({ type: 'show', key: key }); }
    });
    root.addEventListener('change', function (e) {
        var t = e.target;
        if (t.id === 'hideDone') { hideDone = t.checked; render(); return; }
        if (t.classList && t.classList.contains('select')) { selected[t.dataset.key] = t.checked; }
    });

    function rowOf(e) { return e.target.closest ? e.target.closest('.row') : null; }
    root.addEventListener('dragstart', function (e) {
        var row = rowOf(e);
        if (!row) { return; }
        drag = row.dataset.key;
        if (e.dataTransfer) { e.dataTransfer.setData('text/plain', drag); }
    });
    root.addEventListener('dragover', function (e) {
        var row = rowOf(e);
        if (!drag || !row) { return; }
        e.preventDefault();
        row.classList.add('over');
    });
    root.addEventListener('dragleave', function (e) { var row = rowOf(e); if (row) { row.classList.remove('over'); } });
    root.addEventListener('drop', function (e) {
        var row = rowOf(e);
        if (!drag || !row) { return; }
        e.preventDefault();
        row.classList.remove('over');
        var m = nodes[drag];
        var target = nodes[row.dataset.key];
        drag = null;
        if (!m || !target || target.key === m.key) { return; }
        // A sibling of the same phase: a reorder (the member placed before it); a container: a move into it;
        // anything else: a move into the target's parent.
        if (target.parent === m.parent && target.phase === m.phase) {
            var parent = nodes[m.parent];
            var order = parent.children.filter(function (c) { return c.phase === m.phase && c.key !== m.key; }).map(function (c) { return c.key; });
            order.splice(order.indexOf(target.key), 0, m.key);
            vscode.postMessage({ type: 'reorder', parent: m.parent, phase: m.phase, members: order });
        } else if (target.kind === 'phase' || target.kind === 'group') {
            vscode.postMessage({ type: 'move', member: m.key, to: target.key });
        } else if (target.parent) {
            vscode.postMessage({ type: 'move', member: m.key, to: target.parent });
        }
    });
    root.addEventListener('dragend', function () { drag = null; });

    // The node the side bar's RELEASE TODOS opened the page at (10_rcy6): its ancestors unfolded, its row marked and scrolled to.
    function unfoldTo(key) {
        var path = [];
        (function walk(n, trail) {
            if (!n) { return false; }
            if (n.key === key) { path = trail; return true; }
            return (n.children || []).some(function (c) { return walk(c, trail.concat([n.key])); });
        })(state.tree && state.tree.root, []);
        path.forEach(function (k) { folded[k] = false; });
    }
    function focusOn(key) {
        var rows = Array.prototype.filter.call(root.querySelectorAll('.row[data-key]'), function (el) { return el.dataset.key === key; });
        if (!rows.length) { return; }
        rows[0].classList.add('focused');
        if (rows[0].scrollIntoView) { rows[0].scrollIntoView({ block: 'center' }); }
    }

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'tree') {
            state = { header: msg.header, tree: msg.tree, refused: msg.refused || null };
            selected = {};
            if (msg.focus) { unfoldTo(msg.focus); }
            render();
            if (msg.focus) { focusOn(msg.focus); }
        } else if (msg.type === 'empty') {
            state = null;
            root.innerHTML = '<div class="muted">' + esc(msg.text) + '</div>';
        }
    });

    vscode.postMessage({ type: 'ready' });
})();
