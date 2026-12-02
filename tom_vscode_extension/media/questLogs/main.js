// @ts-nocheck
/* global vscode, isExpanded, qlogViewers, tomMdOverlayShow */
// Quest Logs client script — two read-only viewers: the Logs section of @CHAT
// (one Anthropic session's files, with a session switch) and the quest-document
// sub-tabs of the @WS Documentation section. A panel hosts the ones it lists.
// Its config global (`qlogViewers`, getQuestLogsClientConfig() in
// src/handlers/questLogs-handler.ts) comes first: @WS inlines them ahead of this
// body (getQuestLogsScript()), @CHAT's main.js sets them from its init data and
// loads this file after itself. Uses the host panel's `vscode` handle and
// `isExpanded`, so it does NOT call acquireVsCodeApi() itself.
//
// The client keeps no copy of a file: it asks the host for HTML and swaps it
// in. The host answers `qlogUnchanged` when the file has not moved, which is
// what makes a 2.5 s poll of a half-megabyte trail cheap.
//
// Every message carries the viewer, the tab and, on a Logs tab, the session —
// and every reply is matched on all of them, so a switch mid-poll never paints
// the previous selection's text under the new label.
//
// The Trail tab shows the session's turns of this machine's trail as pairs
// (prompt, then answer, newest first; src/utils/sessionTrailTurns.ts); each
// pair's buttons post `qlogTurnAction` (copy the prompt / the answer, the
// Markdown overlay — answered with `qlogMarkdown`, shown with the shared
// tomMdOverlayShow — open in its trail file) and its todo links `qlogGotoTodo`.
//
// The session switch is drawn from the host's plan (src/utils/sessionSwitch.ts):
// the sessions most recently used first, one button each for at most four, a
// dropdown with every session before them when there are more. One choice for
// the whole viewer: switching the session on any tab switches it on all of
// them (Live Trail and Live Source render the same live-trail.md).

/** Poll interval. The requirement is "at least every 3 seconds". */
// Every 7 s while the tab is shown: a full re-render of a large trail every few seconds kept the window busy.
var QLOG_POLL_MS = 7000;
/** How close to a file's newest end still counts as "following it", in pixels. */
var QLOG_STICKY_SLACK = 40;

function qlogEscape(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

function qlogFormatBytes(bytes) {
    if (!bytes) { return '0 B'; }
    if (bytes < 1024) { return bytes + ' B'; }
    if (bytes < 1024 * 1024) { return Math.round(bytes / 1024) + ' KB'; }
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/**
 * The session a viewer's saved state chose: `session` (one for the whole
 * viewer), else — state saved when each tab kept its own (`sessions`, tab →
 * name) — the active tab's choice, else the first one made; '' when none.
 */
function qlogSavedSession(saved) {
    if (!saved || typeof saved !== 'object') { return ''; }
    if (typeof saved.session === 'string') { return saved.session; }
    var byTab = saved.sessions;
    if (!byTab || typeof byTab !== 'object') { return ''; }
    if (typeof byTab[saved.tab] === 'string' && byTab[saved.tab]) { return byTab[saved.tab]; }
    for (var tab in byTab) {
        if (Object.prototype.hasOwnProperty.call(byTab, tab) && typeof byTab[tab] === 'string' && byTab[tab]) { return byTab[tab]; }
    }
    return '';
}

/**
 * One viewer. `cfg`: `id` (sent with every message), `prefix` (of its element
 * ids), `section` (the accordion section whose visibility gates polling),
 * `tabIds`, `defaultTab`, `paneTabs` (tabs that show a pane of their own
 * instead of a file — the Documentation section's Documents editor) and
 * `sessions` (whether its tabs show one session's files).
 */
function qlogCreateViewer(cfg) {
    var v = {
        tab: cfg.defaultTab,
        /** The chosen session, one for every tab ('' = the host's default). */
        session: '',
        /** The session plan the host sent last. */
        plan: null,
        loadedView: '',
    };
    var paneTabs = cfg.paneTabs || {};
    var stateKey = 'qlog_' + cfg.id;

    function el(name) { return document.getElementById(cfg.prefix + '-' + name); }
    function isKnownTab(id) { return typeof id === 'string' && cfg.tabIds.indexOf(id) >= 0; }
    function isPaneTab() { return Object.prototype.hasOwnProperty.call(paneTabs, v.tab); }
    function session() { return cfg.sessions ? v.session : ''; }

    /** What is on screen — the identity the host keys its change-detection cache by. */
    function viewKey() {
        return v.tab + (cfg.sessions ? '@' + session() : '');
    }

    // State is merged into the shared object: `vscode.setState` replaces the
    // whole of it, and the accordion and the other viewer keep theirs there.
    function loadState() {
        try {
            var all = vscode.getState() || {};
            // The Logs viewer reads the keys the single-viewer build wrote.
            var s = all[stateKey] || (cfg.id === 'logs' ? { tab: all.qlogTab } : null);
            if (!s) { return; }
            if (isKnownTab(s.tab)) { v.tab = s.tab; }
            v.session = qlogSavedSession(s);
        } catch (e) { /* first run — keep the defaults */ }
    }

    function saveState() {
        try {
            var all = vscode.getState() || {};
            all[stateKey] = { tab: v.tab, session: v.session };
            vscode.setState(all);
        } catch (e) { /* state is a convenience, never a correctness requirement */ }
    }

    function sectionVisible() {
        return typeof isExpanded === 'function' ? isExpanded(cfg.section) : true;
    }

    function setStatus(text) {
        var bar = el('status');
        if (bar) { bar.textContent = text; }
    }

    function renderTabStrip() {
        var strip = el('tabs');
        if (!strip) { return; }
        var buttons = strip.querySelectorAll('[data-qlog-tab]');
        for (var i = 0; i < buttons.length; i++) {
            var btn = buttons[i];
            if (btn.getAttribute('data-qlog-tab') === v.tab) { btn.classList.add('active'); }
            else { btn.classList.remove('active'); }
        }
    }

    /** A pane tab shows its pane; every other tab the file viewer. */
    function renderPanes() {
        var pane = isPaneTab();
        for (var tab in paneTabs) {
            if (!Object.prototype.hasOwnProperty.call(paneTabs, tab)) { continue; }
            var node = document.getElementById(paneTabs[tab]);
            if (node) { node.hidden = tab !== v.tab; }
        }
        ['body', 'status', 'refresh', 'open'].forEach(function (name) {
            var node = el(name);
            if (node) { node.hidden = pane; }
        });
    }

    /**
     * The selected session's actions, behind the switch: the raw trail viewer,
     * the trail summary, the history and the live trail in the MD Browser, the
     * memory panel, and clearing the history (it asks first). The host runs
     * them for the session (runChatSessionAction).
     */
    var SESSION_ACTIONS = [
        ['rawTrail', 'codicon-history', 'Open the raw trail of session '],
        ['trailSummary', 'codicon-list-flat', 'Open as one document the trail on this machine of session '],
        ['history', 'codicon-file-text', 'Open the rolling history (history.md) of session '],
        ['liveTrail', 'codicon-pulse', 'Open the live trail of session '],
        ['memory', 'codicon-book', 'Open the memory panel: the quest memory (curated files and the candidates files of the hosts), shared by every session'],
        ['clearHistory', 'codicon-clear-all', 'Clear the history of session '],
    ];
    function sessionActionsHtml(selected) {
        var html = '<span class="qlog-session-actions">';
        for (var i = 0; i < SESSION_ACTIONS.length; i++) {
            var a = SESSION_ACTIONS[i];
            var title = a[2].slice(-8) === 'session ' ? a[2] + selected + (a[0] === 'clearHistory' ? ' (asks first)' : '') : a[2];
            html += '<button class="icon-btn qlog-session-action" data-qlog-session-action="' + a[0] + '" title="' + qlogEscape(title) + '"><span class="codicon ' + a[1] + '"></span></button>';
        }
        return html + '</span>';
    }

    /** How a session is shown: the `default` run's queue session `default` as `default@default`, beside every run's `default@<run>`. */
    function qlogSessionLabel(name) { return name === 'default' ? 'default@default' : name; }

    /** The session switch, from the host's plan. */
    function renderSessions() {
        var box = el('sessions');
        if (!box || !cfg.sessions) { return; }
        var plan = v.plan;
        if (!plan) { box.innerHTML = ''; return; }
        var html = '';
        if (plan.showDropdown) {
            html += '<select class="qlog-session-select" data-qlog-session-select title="Every session, most recently used first">';
            for (var i = 0; i < plan.sessions.length; i++) {
                var name = plan.sessions[i];
                html += '<option value="' + qlogEscape(name) + '"' + (name === plan.selected ? ' selected' : '') + '>' + qlogEscape(qlogSessionLabel(name)) + '</option>';
            }
            html += '</select>';
        }
        for (var j = 0; j < plan.buttons.length; j++) {
            var b = plan.buttons[j];
            html += '<button class="qlog-session-btn' + (b === plan.selected ? ' active' : '') + '" data-qlog-session="' + qlogEscape(b) + '" title="Session ' + qlogEscape(b) + '">' + qlogEscape(qlogSessionLabel(b)) + '</button>';
        }
        html += sessionActionsHtml(plan.selected);
        box.innerHTML = html;
    }

    /** Clear the viewer and fetch, shared by every switch. */
    function showSelection() {
        v.loadedView = '';
        saveState();
        renderTabStrip();
        renderPanes();
        renderSessions();
        if (isPaneTab()) { return; }
        var body = el('body');
        if (body) { body.innerHTML = '<div class="qlog-empty">Loading…</div>'; }
        request(true);
    }

    function selectTab(id) {
        if (!isKnownTab(id) || id === v.tab) { return; }
        v.tab = id;
        showSelection();
    }

    function selectSession(name) {
        if (!cfg.sessions || typeof name !== 'string' || !name || name === session()) { return; }
        v.session = name;
        if (v.plan) { v.plan.selected = name; }
        showSelection();
    }

    /**
     * Ask the host for the active view's content. `force` is set whenever this
     * pane is not already showing that view: the host's "unchanged" memory
     * outlives this webview, so a plain poll after a reload would never load.
     */
    function request(force) {
        if (isPaneTab() || !sectionVisible()) { return; }
        // A hidden webview (another panel in front) asks for nothing; it asks again when shown.
        if (!force && document.visibilityState === 'hidden') { return; }
        var stale = v.loadedView !== viewKey();
        vscode.postMessage({
            type: 'qlogRequest',
            viewer: cfg.id,
            tab: v.tab,
            session: session(),
            force: !!force || stale,
        });
    }

    /**
     * Swap in freshly rendered content, keeping the reader where they were: the
     * view opens at the end the file grows at (`newestAt`), and a reader still
     * there is kept there while one who scrolled away keeps their position.
     */
    function applyContent(msg) {
        var body = el('body');
        if (!body) { return; }
        if (!msg.exists) {
            body.innerHTML = '<div class="qlog-empty"></div>';
            body.firstChild.textContent = msg.error
                ? (msg.fileName + ' — ' + msg.error)
                : cfg.sessions
                    ? ('Session "' + msg.session + '" has no ' + msg.fileName.split('/').pop() + ' yet')
                    : (msg.fileName + ' — not found in quest "' + msg.questId + '"');
            setStatus(msg.fileName + ' — not available');
            v.loadedView = viewKey();
            return;
        }
        var atStart = msg.newestAt === 'start';
        var wasFollowing = atStart
            ? body.scrollTop <= QLOG_STICKY_SLACK
            : body.scrollHeight - body.scrollTop - body.clientHeight <= QLOG_STICKY_SLACK;
        var firstLoad = v.loadedView !== viewKey();
        body.innerHTML = msg.html || '<div class="qlog-empty">(empty)</div>';
        if (firstLoad || wasFollowing) { body.scrollTop = atStart ? 0 : body.scrollHeight; }
        v.loadedView = viewKey();
        var stamp = new Date().toLocaleTimeString();
        setStatus(
            (typeof msg.turns === 'number' ? msg.turns + (msg.turns === 1 ? ' turn · ' : ' turns · ') : '')
            + msg.fileName + ' · ' + qlogFormatBytes(msg.bytes)
            + (msg.truncated ? (atStart ? ' (head)' : ' (tail)') : '') + ' · ' + stamp,
        );
    }

    /** A reply for this viewer's current selection, else nothing (a stale reply). */
    function onMessage(msg) {
        if (!msg || msg.viewer !== cfg.id || msg.tab !== v.tab) { return; }
        if (msg.type === 'qlogSessions') {
            v.plan = msg.plan;
            // The host settles an unknown or deleted choice (the list follows
            // sessions created and deleted while the tab is open).
            if (msg.plan && msg.plan.selected && msg.plan.selected !== session()) {
                v.session = msg.plan.selected;
                saveState();
            }
            renderSessions();
            return;
        }
        if (cfg.sessions && msg.session !== session()) { return; }
        if (msg.type === 'qlogMarkdown') {
            if (typeof tomMdOverlayShow === 'function') { tomMdOverlayShow(msg.title, msg.html); }
            return;
        }
        if (msg.type !== 'qlogContent') { return; }
        applyContent(msg);
    }

    function start() {
        renderTabStrip();
        renderPanes();
        var strip = el('tabs');
        if (strip) {
            strip.addEventListener('click', function (ev) {
                var btn = ev.target && ev.target.closest ? ev.target.closest('[data-qlog-tab]') : null;
                if (btn) { selectTab(btn.getAttribute('data-qlog-tab')); }
            });
        }
        var body = el('body');
        if (body && cfg.sessions) {
            // The Trail tab's pairs: their buttons and todo links.
            body.addEventListener('click', function (ev) {
                var target = ev.target && ev.target.closest ? ev.target : null;
                if (!target) { return; }
                var action = target.closest('[data-qlog-turn-action]');
                if (action) {
                    vscode.postMessage({ type: 'qlogTurnAction', viewer: cfg.id, tab: v.tab, session: session(), action: action.getAttribute('data-qlog-turn-action'), turn: action.getAttribute('data-qlog-turn') });
                    return;
                }
                var todo = target.closest('[data-qlog-todo]');
                if (todo) {
                    ev.preventDefault();
                    vscode.postMessage({ type: 'qlogGotoTodo', viewer: cfg.id, tab: v.tab, session: session(), todo: todo.getAttribute('data-qlog-todo') });
                }
            });
        }
        var box = el('sessions');
        if (box) {
            box.addEventListener('click', function (ev) {
                var action = ev.target && ev.target.closest ? ev.target.closest('[data-qlog-session-action]') : null;
                if (action) {
                    vscode.postMessage({ type: 'qlogSessionAction', viewer: cfg.id, tab: v.tab, action: action.getAttribute('data-qlog-session-action'), session: session() });
                    return;
                }
                var btn = ev.target && ev.target.closest ? ev.target.closest('[data-qlog-session]') : null;
                if (btn) { selectSession(btn.getAttribute('data-qlog-session')); }
            });
            box.addEventListener('change', function (ev) {
                var sel = ev.target;
                if (sel && sel.hasAttribute && sel.hasAttribute('data-qlog-session-select')) { selectSession(sel.value); }
            });
        }
        var refreshBtn = el('refresh');
        if (refreshBtn) { refreshBtn.addEventListener('click', function () { request(true); }); }
        var openBtn = el('open');
        if (openBtn) {
            openBtn.addEventListener('click', function () {
                vscode.postMessage({ type: 'qlogOpenInEditor', viewer: cfg.id, tab: v.tab, session: session() });
            });
        }
        request(true);
        setInterval(function () { request(false); }, QLOG_POLL_MS);
        document.addEventListener('visibilitychange', function () { if (document.visibilityState !== 'hidden') { request(false); } });
    }

    loadState();
    return { start: start, onMessage: onMessage, state: v, select: { tab: selectTab, session: selectSession } };
}

var qlogViewerList = (qlogViewers || []).map(qlogCreateViewer);

window.addEventListener('message', function (e) {
    for (var i = 0; i < qlogViewerList.length; i++) { qlogViewerList[i].onMessage(e.data); }
});

setTimeout(function () {
    for (var i = 0; i < qlogViewerList.length; i++) { qlogViewerList[i].start(); }
}, 0);

// A file name of an answer (pefix9): a Trail pair's Files row and the Markdown overlay link `tomai-file:` hrefs; the
// host opens them — *.md in the MD Browser, anything else in the editor. Caught before the webview follows the href.
document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href^="tomai-file:"]') : null;
    if (!a) { return; }
    ev.preventDefault();
    ev.stopPropagation();
    vscode.postMessage({ type: 'qlogOpenFileLink', href: a.getAttribute('href') });
}, true);
