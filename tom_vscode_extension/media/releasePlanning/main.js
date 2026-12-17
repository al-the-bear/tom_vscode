// @ts-nocheck
// RELEASE PLANNING — host: src/handlers/releasePlanning-handler.ts; the board: src/utils/releasePlanningBoard.ts.
// The host posts { type: 'board', board, refused?, selected? } (refused: { key, reason } — shown on that card;
// selected: a card's key or todo, shown selected — INCOMING REQUESTS' Open in release planning) or
// { type: 'empty', text }. This script draws the kanban board and posts:
//   { type: 'ready' } on load, { type: 'refresh' }, { type: 'selectProduct', product };
//   { type: 'move', key, todo, from, to, asks } — a card dropped on another column whose move the board allows
//     (a refused one shows its reason on the card and posts nothing);
//   { type: 'newRelease' }, { type: 'abandon', release }, { type: 'confirm', release }, { type: 'startRelease', release },
//   { type: 'syncSpec' }, { type: 'reveal', todo }, { type: 'explorer', release } (a column's version: RELEASE EXPLORER).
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
    var board = null;
    var refused = {};
    var filters = { category: '', source: '', blocked: '', due: '', minAge: '' };
    var drag = null;
    var selected = null;

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    var SOURCE_LABEL = { request: 'request', specification: 'specification', issue: 'issue', own: 'own' };

    /** Whether a candidate card passes the filters. */
    function passes(card) {
        if (filters.category && card.category !== filters.category) { return false; }
        if (filters.source && card.source !== filters.source) { return false; }
        if (filters.blocked === 'blocked' && !(card.blockedBy && card.blockedBy.length)) { return false; }
        if (filters.blocked === 'free' && card.blockedBy && card.blockedBy.length) { return false; }
        if (filters.due === 'due' && !card.due) { return false; }
        if (filters.minAge && !(card.age >= Number(filters.minAge))) { return false; }
        return true;
    }

    function cardHtml(card, column) {
        var chips = '';
        if (card.ci) { chips += '<span class="chip ci">' + esc(card.ci) + '</span>'; }
        if (card.category) { chips += '<span class="chip category' + (card.categoryConfirmed ? '' : ' proposed') + '" title="' + (card.categoryConfirmed ? 'confirmed' : 'proposed') + '">' + esc(card.category) + '</span>'; }
        chips += '<span class="chip source">' + esc(SOURCE_LABEL[card.source] || card.source) + '</span>';
        if (card.prmStatus) { chips += '<span class="chip status">' + esc(card.prmStatus) + '</span>'; }
        if (card.proposal) { chips += '<span class="chip proposal">proposal</span>'; }
        if (card.level) {
            chips += card.level.length
                ? card.level.map(function (c) { return '<span class="chip level-bad" title="the PRM entry and the todo disagree">' + esc(c) + '</span>'; }).join('')
                : '<span class="chip level-ok" title="the PRM entry and the todo agree">level</span>';
        }
        if (card.blockedBy && card.blockedBy.length) { chips += '<span class="chip blocked">blocked by ' + esc(card.blockedBy.join(', ')) + '</span>'; }
        var meta = [];
        if (card.requester) { meta.push('from ' + esc(card.requester)); }
        if (card.neededBy) {
            meta.push('needed by ' + esc(card.neededBy.release)
                + (card.neededBy.byContract ? ', contract ' + esc(card.neededBy.byContract) : '')
                + (card.neededBy.byImplementation ? ', implementation ' + esc(card.neededBy.byImplementation) : ''));
        }
        if (card.due) { meta.push('due ' + esc(card.due)); }
        if (card.age !== undefined) { meta.push(esc(card.age) + ' day(s) old'); }
        if (card.problems && card.problems.length) { meta.push('<span class="chip level-bad">' + esc(card.problems.join(', ')) + '</span>'); }
        var why = refused[card.key];
        var isSelected = selected && (card.key === selected || card.todo === selected);
        return '<div class="card' + (card.proposal ? ' proposal' : '') + (isSelected ? ' selected' : '') + '" draggable="true" data-key="' + esc(card.key) + '" data-col="' + esc(column) + '">'
            + '<div class="title">' + esc(card.title) + '</div>'
            + '<div class="chips">' + chips + '</div>'
            + (meta.length ? '<div class="meta">' + meta.join(' · ') + '</div>' : '')
            + (card.todo ? '<button class="link reveal" data-todo="' + esc(card.todo) + '">Show in todo panel</button>' : '')
            + (why ? '<div class="refused">' + esc(why) + '</div>' : '')
            + '</div>';
    }

    function candidatesHtml() {
        var html = '<div class="column" data-col="candidates"><h2>Candidates</h2>';
        var any = false;
        board.candidates.sections.forEach(function (s) {
            var cards = s.cards.filter(passes);
            if (!cards.length) { return; }
            any = true;
            html += '<div class="section" data-section="' + esc(s.id) + '"><h3>' + esc(s.label) + '</h3>'
                + cards.map(function (c) { return cardHtml(c, 'candidates'); }).join('') + '</div>';
        });
        if (!any) { html += '<div class="muted">No candidates' + (filtersOn() ? ' pass the filters' : '') + '.</div>'; }
        return html + '</div>';
    }

    function filtersOn() { return !!(filters.category || filters.source || filters.blocked || filters.due || filters.minAge); }

    function columnHtml(col) {
        var actions = '';
        if (col.proposals) { actions += '<button class="confirm" data-release="' + esc(col.release) + '">Confirm (' + esc(col.proposals) + ')</button>'; }
        if (col.planned && !col.started) { actions += '<button class="abandon" data-release="' + esc(col.release) + '">Abandon planned release</button>'; }
        if (col.planned && (col.kind === 'patch' || col.kind === 'minor')) {
            actions += '<button class="start" data-release="' + esc(col.release) + '"' + (board.tools.startRelease ? '' : ' disabled title="tomAi_startRelease is not in this build yet"') + '>Start release</button>';
        }
        return '<div class="column' + (col.emergency ? ' emergency' : '') + '" data-col="' + esc(col.id) + '">'
            + '<h2><button class="link explore" data-release="' + esc(col.release) + '" title="Open its RELEASE EXPLORER page">' + esc(col.version) + '</button> <span class="chip">' + esc(col.kind) + '</span></h2>'
            + '<div class="head">line ' + esc(col.line || '—') + ' · ' + esc(col.status) + (col.path ? ' · <code>' + esc(col.path) + '</code>' : '')
            + '<br>takes ' + esc(col.accepts.join(', ') || 'nothing') + '</div>'
            + (actions ? '<div class="actions">' + actions + '</div>' : '')
            + (col.cards.length ? col.cards.map(function (c) { return cardHtml(c, col.id); }).join('') : '<div class="muted">Drop candidates here.</div>')
            + '</div>';
    }

    function option(value, label, current) {
        return '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
    }

    function toolbarHtml() {
        var html = '<div class="bar"><h1>Release Planning</h1>';
        if (board.showProductPicker) {
            html += '<label>Product <select id="product">' + board.products.map(function (p) { return option(p, p, board.product); }).join('') + '</select></label>';
        } else {
            html += '<span class="chip">' + esc(board.product) + '</span>';
        }
        html += '<button id="newRelease">New planned release</button>'
            + '<button id="syncSpec"' + (board.tools.syncSpecTodos ? '' : ' disabled title="tomAi_syncSpecTodos is not in this build yet"') + '>Sync from specification</button>'
            + '<button id="refresh" class="link">Refresh</button></div>'
            + '<div class="bar filters">'
            + '<label>Category <select data-filter="category">' + option('', 'all', filters.category) + ['A', 'B', 'C', 'D', 'E', 'F'].map(function (c) { return option(c, c, filters.category); }).join('') + '</select></label>'
            + '<label>Source <select data-filter="source">' + option('', 'all', filters.source) + ['request', 'specification', 'issue', 'own'].map(function (c) { return option(c, c, filters.source); }).join('') + '</select></label>'
            + '<label>Blocked <select data-filter="blocked">' + option('', 'all', filters.blocked) + option('blocked', 'blocked only', filters.blocked) + option('free', 'not blocked', filters.blocked) + '</select></label>'
            + '<label>Due <select data-filter="due">' + option('', 'all', filters.due) + option('due', 'with a due date', filters.due) + '</select></label>'
            + '<label>Older than <input data-filter="minAge" type="number" min="0" size="4" value="' + esc(filters.minAge) + '"> days</label>'
            + '</div>';
        return html;
    }

    function render() {
        if (!board) { return; }
        root.innerHTML = toolbarHtml() + '<div class="board">' + candidatesHtml() + board.columns.map(columnHtml).join('') + '</div>';
        var chosen = root.querySelector('.card.selected');
        if (chosen && chosen.scrollIntoView) { chosen.scrollIntoView({ block: 'nearest' }); }
    }

    function findCard(key, col) {
        if (col === 'candidates') {
            for (var i = 0; i < board.candidates.sections.length; i++) {
                var c = board.candidates.sections[i].cards.find(function (k) { return k.key === key; });
                if (c) { return c; }
            }
            return null;
        }
        var column = board.columns.find(function (k) { return k.id === col; });
        return column ? column.cards.find(function (k) { return k.key === key; }) || null : null;
    }

    /** A card dropped on column `to`: refused locally with its reason, else posted. */
    function dropOn(to) {
        if (!drag) { return; }
        var card = findCard(drag.key, drag.from);
        var from = drag.from;
        drag = null;
        if (!card || from === to) { return; }
        var reason = card.targets ? card.targets[to] : undefined;
        if (reason) {
            refused = {};
            refused[card.key] = 'Not moved: ' + reason + '.';
            render();
            return;
        }
        refused = {};
        vscode.postMessage({ type: 'move', key: card.key, todo: card.todo, from: from, to: to, asks: !!(card.asks && card.asks.indexOf(to) >= 0) });
    }

    root.addEventListener('dragstart', function (e) {
        var el = e.target.closest ? e.target.closest('.card') : null;
        if (!el) { return; }
        drag = { key: el.dataset.key, from: el.dataset.col };
        if (e.dataTransfer) { e.dataTransfer.setData('text/plain', el.dataset.key); e.dataTransfer.effectAllowed = 'move'; }
    });
    root.addEventListener('dragover', function (e) {
        var col = e.target.closest ? e.target.closest('.column') : null;
        if (!col || !drag) { return; }
        e.preventDefault();
        root.querySelectorAll('.column.over').forEach(function (c) { if (c !== col) { c.classList.remove('over'); } });
        col.classList.add('over');
    });
    root.addEventListener('dragleave', function (e) {
        var col = e.target.closest ? e.target.closest('.column') : null;
        if (col && !col.contains(e.relatedTarget)) { col.classList.remove('over'); }
    });
    root.addEventListener('drop', function (e) {
        var col = e.target.closest ? e.target.closest('.column') : null;
        if (!col) { return; }
        e.preventDefault();
        col.classList.remove('over');
        dropOn(col.dataset.col);
    });
    root.addEventListener('dragend', function () { drag = null; });

    root.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button') : null;
        if (!t) { return; }
        if (t.id === 'newRelease') { vscode.postMessage({ type: 'newRelease' }); return; }
        if (t.id === 'syncSpec') { vscode.postMessage({ type: 'syncSpec' }); return; }
        if (t.id === 'refresh') { vscode.postMessage({ type: 'refresh' }); return; }
        if (t.classList.contains('reveal')) { vscode.postMessage({ type: 'reveal', todo: t.dataset.todo }); return; }
        if (t.classList.contains('confirm')) { vscode.postMessage({ type: 'confirm', release: t.dataset.release }); return; }
        if (t.classList.contains('abandon')) { vscode.postMessage({ type: 'abandon', release: t.dataset.release }); return; }
        if (t.classList.contains('start')) { vscode.postMessage({ type: 'startRelease', release: t.dataset.release }); return; }
        if (t.classList.contains('explore')) { vscode.postMessage({ type: 'explorer', release: t.dataset.release }); }
    });
    root.addEventListener('change', function (e) {
        var t = e.target;
        if (t.id === 'product') { vscode.postMessage({ type: 'selectProduct', product: t.value }); return; }
        if (t.dataset && t.dataset.filter) { filters[t.dataset.filter] = t.value; render(); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'board') {
            board = msg.board;
            refused = {};
            if (msg.refused) { refused[msg.refused.key] = 'Not moved: ' + msg.refused.reason; }
            if (msg.selected) { selected = msg.selected; }
            render();
        } else if (msg.type === 'empty') {
            board = null;
            root.innerHTML = '<div class="muted">' + esc(msg.text) + '</div>';
        }
    });

    vscode.postMessage({ type: 'ready' });
})();
