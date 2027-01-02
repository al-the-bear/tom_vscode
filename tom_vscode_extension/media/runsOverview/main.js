// @ts-nocheck
// @TOM › RUNS — every process run of every window on this machine.
// Host: src/handlers/runsOverview-handler.ts posts {type: 'runs', windows}
// (src/utils/runActivity.ts runsOverviewWindows) on every state-file change and
// once per heartbeat interval while shown. A click on a run of this window
// selects it; on another window's run it opens its details in place. A click
// on a run's state chip posts openRun {windowId, run, state, quest}: the host
// opens the run where it is (src/handlers/runOpen.ts).
// Each window is a tile that folds: expanded while one of its runs waits for the
// user, collapsed otherwise; collapsed, its headline shows its runs' state badges
// in the runs' alphabetical order. A tile folded or unfolded by hand stays so
// until its need for the user changes; the choice is kept in the view's state.
// Hidden runs (02_cex1; `hidden` on a run: its queue settings, else the standard runs planning, quest-keeper and
// quest-master) are left out unless the tile's "show hidden" is on, or they need the user; the eye on a run of this
// window hides or shows it (toggleRunHidden). Release lanes (`rel-<product>-<x>_<y>_<z>`) are never hidden and come
// last, grouped by product.
// The Start Page part (the idea remote_control, part-start; the same page is the remote Start Page): each tile counts
// what waits for the user there ("5, 2 new": src/utils/startPageModel.ts), a summary line on top, a folded section
// "Quests without a window", a Resume button on a paused or interrupted run, and what a run is doing (its activity:
// the row's tooltip, and the unfolded details). With `remote: true` (the phone) the window's name is a link to its
// tabs, a chip opens the tab its state points at (the host answers openRun with navigation), a row's tap unfolds its
// details (runDetail), and the desk-only controls (front icon, eye, work type, reload, select) are left out.
/* global acquireVsCodeApi, windowFrontIconHtml */
(function () {
    var vscode = acquireVsCodeApi();
    // The windows' front icons post through this page's handle (media/shared/windowFront.js).
    window.windowFrontPost = function (m) { vscode.postMessage(m); };
    // The reload round's banner posts through the page's API too (reloadready1).
    window.reloadBannerPost = function (m) { vscode.postMessage(m); };
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var root = document.getElementById('root');
    /** The quest without a window picked with Go to quest: its row is shown and marked. */
    var pickedQuest = '';
    /** Details opened, by `windowId run`, kept across refreshes. */
    var open = {};
    var last = [];
    var saved = (vscode.getState && vscode.getState()) || {};
    /** Tiles folded or unfolded by hand, by window id: {expanded, needsUser} — the need it was chosen at. */
    var folded = saved.folded && typeof saved.folded === 'object' ? saved.folded : {};
    /** The tiles whose hidden runs are shown, by window id. */
    var showHidden = saved.showHidden && typeof saved.showHidden === 'object' ? saved.showHidden : {};
    function keepState() { if (vscode.setState) { vscode.setState({ folded: folded, showHidden: showHidden, questsOpen: !!saved.questsOpen }); } }
    /** Whether a run waits for the user: its state says so. */
    function needsUser(r) { return String(r && r.state || '') === 'waiting for user'; }
    /** Whether the window's tile is expanded: the hand's choice while its need is unchanged, else whether a run needs the user. */
    function isExpanded(w) {
        var needs = (w.runs || []).some(needsUser);
        var choice = folded[w.windowId];
        if (choice && choice.needsUser === needs) { return !!choice.expanded; }
        if (choice) { delete folded[w.windowId]; keepState(); }
        return needs;
    }
    /** The state badges of a collapsed tile: one per run, in the runs' alphabetical order. */
    function headBadges(w) {
        return (w.runs || []).slice().sort(function (a, b) { return String(a.run).localeCompare(String(b.run)); }).map(function (r) {
            return chipHtml(w, r, 'Run ' + r.run + ': ' + r.state + (r.detail ? ' — ' + r.detail : ''));
        }).join('');
    }

    /**
     * A run's state chip (vscimpb209): a click opens the run — its window to the front, the run selected there, the
     * question it waits on (waiting for user) or its queue. `lead` comes first in the tooltip.
     */
    function chipHtml(w, r, lead) {
        var opens = String(r.state || '') === 'waiting for user' ? 'the question it waits on' : 'its queue';
        var tip = (lead ? lead + '\n' : '') + 'Open ' + (w.quest || w.workspace || 'the window') + ', run ' + r.run + ': ' + opens
            + (w.isThisWindow ? '' : ' (that window comes to the front)');
        return '<button type="button" class="badge chip ' + stateClass(r.state) + '" data-open-run="' + esc(r.run) + '" data-open-window="' + esc(w.windowId) + '"'
            + ' data-open-state="' + esc(r.state || '') + '" data-open-quest="' + esc(w.quest || '') + '" title="' + esc(tip) + '">' + esc(r.state) + '</button>';
    }

    /**
     * A run waiting for a lease (heldlease1): a button that opens the holder's run, its window to the front and its
     * queue showing the item that holds the lease (the chip's click handler posts it).
     */
    function leaseHolderHtml(h) {
        if (!h || !h.run) { return ''; }
        var tip = 'Open the run holding ' + (h.resource || 'the lease') + ': ' + (h.quest || '') + '/' + h.run
            + (h.item ? ', item ' + h.item : '') + (h.machine ? ' on ' + h.machine : '') + ' (its window comes to the front, its queue opens)';
        return '<div class="run-sub"><button type="button" class="lease-holder" data-open-run="' + esc(h.run) + '" data-open-window="' + esc(h.window || '')
            + '" data-open-state="holder" data-open-quest="' + esc(h.quest || '') + '" title="' + esc(tip) + '">Open holder</button></div>';
    }

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function age(seconds) {
        if (seconds === undefined || seconds === null) { return ''; }
        if (seconds < 60) { return seconds + 's'; }
        if (seconds < 3600) { return Math.round(seconds / 60) + 'm'; }
        return Math.round(seconds / 3600) + 'h';
    }
    function stateClass(state) { return 'state-' + String(state || 'idle').replace(/ /g, '-'); }

    /** The lane's process item (04_cex5): its process on its todo, where it stands, its hold. */
    function processItemHtml(p) {
        if (!p) { return ''; }
        return '<div class="run-sub run-process" title="' + esc('The process item ' + p.item + ' runs in this lane') + '">'
            + '<span class="codicon codicon-run-all"></span> ' + esc(p.process) + ' on ' + esc(p.todo)
            + (p.position ? ' — ' + esc(p.position) : '')
            + (p.hold ? ' <span class="run-process-hold">(' + esc(p.hold) + ')</span>' : '')
            + '</div>';
    }

    /** This window's runs' work-type lines, by run (handlers/workTypeLineHost.ts). */
    var workTypeLines = {};
    /** The remote mode (the Start Page on a phone): taps become navigation, desk-only controls are left out. */
    var remote = false;
    /** The machine's summary and the quests without a window (src/utils/startPageModel.ts). */
    var machine = null;
    var questsWithout = [];

    /** A waiting count: "5, 2 new" with the new part highlighted; '' for none. */
    function waitingHtml(total, fresh, title) {
        if (!total) { return ''; }
        return '<span class="waiting" title="' + esc(title || 'Waiting for you') + '">' + esc(total)
            + (fresh ? '<span class="waiting-new">, ' + esc(fresh) + ' new</span>' : '') + '</span>';
    }

    /** How long since an ISO time, as "3m". */
    function since(iso) {
        var t = Date.parse(iso || '');
        return isNaN(t) ? '' : age(Math.max(0, Math.round((Date.now() - t) / 1000)));
    }

    /** What a run is doing (its activity), as lines: the sending item, its todo, the process, pending, the last line. */
    function activityLines(r) {
        var lines = [];
        var a = r.activity;
        if (a) {
            lines.push('Sending: ' + (a.title || a.item) + (a.since ? ' (' + since(a.since) + ')' : ''));
            if (a.todo) { lines.push('Todo: ' + a.todo); }
        }
        if (r.process) { lines.push('Process: ' + r.process + (r.position ? ' › ' + r.position : '')); }
        if (r.pending) { lines.push('Pending items: ' + r.pending); }
        if (a && a.line) { lines.push('Last: ' + a.line + (a.lineAt ? ' (' + since(a.lineAt) + ' ago)' : '')); }
        if (r.failed) { lines.push('Failed: ' + (r.failed.title || r.failed.item) + ' — ' + r.failed.reason); }
        return lines;
    }

    /** The Resume button of a paused or interrupted run (a run-control request to its window). */
    function resumeHtml(w, r) {
        var st = String(r.state || '');
        if (st !== 'paused' && st !== 'interrupted') { return ''; }
        if (!w.alive || w.reachable === false) { return ''; }
        return '<button type="button" class="resume-run" data-resume-window="' + esc(w.windowId) + '" data-resume-run="' + esc(r.run) + '" title="Resume the run ' + esc(r.run) + ' in its window">Resume</button>';
    }

    /** The summary line: what waits on the whole machine, the Needs attention items, the unread notifications. */
    function summaryHtml() {
        if (!machine) { return ''; }
        var parts = [];
        parts.push(machine.waiting ? 'Waiting for you: ' + waitingHtml(machine.waiting, machine.waitingNew) : 'Nothing waits for you');
        if (machine.attention) {
            var att = 'Needs attention: ' + waitingHtml(machine.attention, machine.attentionNew, 'Needs attention items (machine-wide)');
            parts.push(remote ? '<a href="/w/all/qaPanel?tab=attention">' + att + '</a>' : att);
        }
        if (typeof machine.notificationsUnread === 'number') {
            var note = 'Notifications: ' + esc(machine.notificationsUnread) + ' unread';
            parts.push(remote ? '<a href="/w/all/userNotifications">' + note + '</a>' : note);
        }
        return '<div class="summary" role="status">' + parts.join(' · ') + '</div>';
    }

    /** The folded section of the quests without an open window, with their counts. */
    function questsWithoutHtml() {
        if (!questsWithout.length) { return ''; }
        var waitingSum = questsWithout.reduce(function (n, q) { return n + (q.total || 0); }, 0);
        return '<details class="quests-without"' + (saved.questsOpen ? ' open' : '') + '><summary>Quests without a window (' + questsWithout.length + ')'
            + (waitingSum ? ' ' + waitingHtml(waitingSum, questsWithout.reduce(function (n, q) { return n + (q.new || 0); }, 0)) : '') + '</summary>'
            + questsWithout.map(function (q) {
                var counts = (q.decisions ? q.decisions + ' decision' + (q.decisions === 1 ? '' : 's') : '')
                    + (q.decisions && q.suggested ? ', ' : '') + (q.suggested ? q.suggested + ' suggested' : '');
                return '<div class="quest-row' + (q.quest === pickedQuest ? ' picked' : '') + '" data-quest="' + esc(q.quest) + '"><span class="name">' + esc(q.quest) + '</span>'
                    + '<span class="quest-counts">' + esc(counts || 'nothing waiting') + '</span>'
                    + (remote ? ' <a class="quest-link" href="' + esc(q.qaUrl) + '">Q&amp;A</a> <a class="quest-link" href="' + esc(q.todosUrl) + '">Todos</a>' : '')
                    + '</div>';
            }).join('') + '</details>';
    }

    function runHtml(w, r) {
        var key = w.windowId + ' ' + r.run;
        var where = r.process ? r.process + (r.position ? ' › ' + r.position : '') : 'no process';
        var acts = activityLines(r);
        var tip = (w.isThisWindow ? (r.current ? 'The run this window works on' : 'Click to work on this run in this window') : 'Click for its details')
            + (acts.length ? '\n' + acts.join('\n') : '');
        // The eye of a run of this window: hide or show it (a release lane is never hidden).
        var eye = w.isThisWindow && !releaseOf(r.run)
            ? '<button type="button" class="run-hide" data-hide-run="' + esc(r.run) + '" data-hidden="' + (r.hidden ? 'true' : 'false') + '" title="' + (r.hidden ? 'Hidden: click to show it in the Runs list and the Prompt Queue' : 'Hide it in the Runs list and the Prompt Queue (it sends as before)') + '" aria-label="' + (r.hidden ? 'Show' : 'Hide') + ' the run ' + esc(r.run) + '"><span class="codicon ' + (r.hidden ? 'codicon-eye-closed' : 'codicon-eye') + '"></span></button>'
            : '';
        var html = '<div class="run' + (w.isThisWindow && r.current ? ' current' : '') + (r.hidden ? ' hidden-run' : '') + '" data-window="' + esc(w.windowId) + '" data-run="' + esc(r.run) + '" title="' + esc(tip) + '">'
            + '<div class="run-line"><span class="name">' + esc(r.run) + '</span>'
            + '<span class="subject">' + esc(r.subject || '') + '</span>'
            + chipHtml(w, r, '') + resumeHtml(w, r) + eye + '</div>'
            + '<div class="run-sub">' + esc(where) + (r.detail ? ' — ' + esc(r.detail) : '') + '</div>'
            + leaseHolderHtml(r.leaseHolder)
            + processItemHtml(r.processItem)
            // The run's work-type line (05_cex3): this window's runs only, a click opens its picker.
            + (w.isThisWindow && window.TomWorkTypeLine ? window.TomWorkTypeLine.html(workTypeLines[r.run]) : '');
        if (open[key]) {
            html += '<div class="details">'
                + '<div>Window: ' + esc(w.workspace || w.windowId) + ' (' + esc(w.quest || 'no quest') + ')</div>'
                + '<div>Process: ' + esc(where) + '</div>'
                + (r.subject ? '<div>Subject: ' + esc(r.subject) + '</div>' : '')
                + '<div>State: ' + esc(r.state) + (r.detail ? ' — ' + esc(r.detail) : '') + '</div>'
                + '<div>Pending items: ' + esc(r.pending) + '</div>'
                + acts.filter(function (l) { return l.indexOf('Process: ') !== 0 && l.indexOf('Pending items: ') !== 0; }).map(function (l) { return '<div class="activity">' + esc(l) + '</div>'; }).join('')
                + (r.current ? '<div>The run that window works on.</div>' : '')
                + '</div>';
        }
        return html + '</div>';
    }

    /** The workspace silence of a control item (vscimpb187): its banner and Lift silence, '' when not silenced. */
    var silence = '';
    /** This window runs an older build than the one installed (01b_rcy2): {running, installed}, or null. */
    var reload = null;

    function reloadHtml() {
        return reload
            ? '<div class="reload-banner" role="status"><span class="codicon codicon-debug-restart"></span> <span class="reload-text">Reload needed: this window runs '
                + esc(reload.running) + ', installed is ' + esc(reload.installed) + '</span>'
                + '<button type="button" class="reload-window" title="Reload this window to run the installed build (a queue send that is running is ended)">Reload window</button></div>'
            : '';
    }

    function silenceHtml() {
        return silence
            ? '<div class="silence-banner" role="status"><span class="codicon codicon-mute"></span> <span class="silence-text">' + esc(silence) + '</span>'
                + '<button type="button" class="lift-silence" title="Lift the silence in every window: the runs it paused resume (a run you had paused stays paused), what it held is released">Lift silence</button></div>'
            // No silence on (silencecmd2): the banner's place offers Silence, the @T: Silence the Workspace questions.
            : '<div class="silence-offer"><button type="button" class="silence-workspace" title="Silence every open window of this machine: its runs interrupted and paused, timers and incoming items held, until you lift it (three questions first; Escape changes nothing)">'
                + '<span class="codicon codicon-mute"></span> Silence</button></div>';
    }

    /** A release lane's product and version (`rel-<product>-<x>_<y>_<z>`), or null. */
    function releaseOf(run) {
        var m = /^rel-([a-z][a-z0-9_]*)-(\d+)_(\d+)_(\d+)$/.exec(String(run));
        return m ? { product: m[1], version: [Number(m[2]), Number(m[3]), Number(m[4])] } : null;
    }
    /** Whether a run needs the user: a hidden one is shown all the same (utils/runActivity.ts ATTENTION_RUN_STATES). */
    function needsAttention(r) { var st = String(r.state || ''); return st === 'waiting for user' || st === 'interrupted'; }

    /** A tile's runs (utils/runActivity.ts runsForDisplay): the shown ones, the hidden count, the release lanes by product. */
    function windowRunsHtml(w) {
        var shown = [];
        var hidden = 0;
        var groups = {};
        (w.runs || []).forEach(function (r) {
            var rel = releaseOf(r.run);
            if (rel) { (groups[rel.product] = groups[rel.product] || []).push({ r: r, v: rel.version }); return; }
            if (r.hidden && !showHidden[w.windowId] && !needsAttention(r)) { hidden++; return; }
            shown.push(r);
        });
        var html = shown.map(function (r) { return runHtml(w, r); }).join('');
        Object.keys(groups).sort().forEach(function (product) {
            var list = groups[product].sort(function (a, b) { return a.v[0] - b.v[0] || a.v[1] - b.v[1] || a.v[2] - b.v[2]; });
            html += '<div class="release-group" data-product="' + esc(product) + '"><div class="release-head"><span class="codicon codicon-rocket"></span> ' + esc(product) + '</div>'
                + list.map(function (x) { return runHtml(w, x.r); }).join('') + '</div>';
        });
        var anyHidden = hidden > 0 || (showHidden[w.windowId] && (w.runs || []).some(function (r) { return r.hidden; }));
        if (anyHidden) {
            html += '<button type="button" class="show-hidden" data-show-hidden="' + esc(w.windowId) + '">'
                + (showHidden[w.windowId] ? 'Leave out the hidden runs' : 'Show ' + hidden + ' hidden run' + (hidden === 1 ? '' : 's')) + '</button>';
        }
        return html;
    }

    /** Whether every window's tile is collapsed now (Collapse all then offers Expand all). */
    function allCollapsed() {
        return last.length > 0 && last.every(function (w) { return !isExpanded(w); });
    }

    /**
     * The page's header row (phonenav1): Collapse all / Expand all (every tile at once, kept as a hand's choice, so a
     * refresh keeps it) and Go to quest (the host's picker: the quests with a window first, then the others).
     */
    function toolbarHtml() {
        var collapsed = allCollapsed();
        return '<div class="runs-toolbar">'
            + (last.length ? '<button type="button" class="icon-btn fold-all" data-fold-all="' + (collapsed ? 'expand' : 'collapse') + '" title="' + (collapsed ? 'Expand every window' : 'Collapse every window') + '" aria-label="' + (collapsed ? 'Expand all' : 'Collapse all') + '">'
                + '<span class="codicon codicon-' + (collapsed ? 'expand-all' : 'collapse-all') + '"></span></button>' : '')
            + '<button type="button" class="icon-btn go-to-quest" title="Go to a quest: pick it from the list of quests, the ones with an open window first" aria-label="Go to quest">'
            + '<span class="codicon codicon-search"></span></button>'
            + '</div>';
    }

    /** Collapse (or expand) every window's tile, as a hand's choice for each (kept across refreshes). */
    function foldAll(expand) {
        last.forEach(function (w) { folded[w.windowId] = { expanded: expand, needsUser: (w.runs || []).some(needsUser) }; });
        keepState();
        render(last);
    }

    /** Follow a page URL of the remote (the tests put their own in `window.tomRunsNavigate`). */
    function navigate(url) {
        if (typeof window.tomRunsNavigate === 'function') { window.tomRunsNavigate(url); return; }
        window.location.assign(url);
    }

    /** On the remote the header row sticks below the remote's own sticky header bar (media/remote/nav.js). */
    function placeToolbar() {
        var bar = root.querySelector('.runs-toolbar');
        var nav = remote ? document.querySelector('.tom-nav') : null;
        if (bar) { bar.style.top = nav ? nav.offsetHeight + 'px' : '0'; }
    }

    function render(windows) {
        renderPage(windows);
        placeToolbar();
    }

    function renderPage(windows) {
        last = windows || [];
        document.body.classList.toggle('remote', remote);
        if (!last.length) { root.innerHTML = reloadHtml() + toolbarHtml() + silenceHtml() + summaryHtml() + '<div class="muted">No window of this machine has written its runs yet.</div>' + questsWithoutHtml(); return; }
        root.innerHTML = reloadHtml() + toolbarHtml() + silenceHtml() + summaryHtml() + last.map(function (w) {
            var tag = w.isThisWindow ? 'this window' : (w.alive ? (w.reachable === false && w.unreachable ? w.unreachable : '') : 'gone, ' + age(w.heartbeatAgeSeconds) + ' ago');
            var waiting = w.waiting || {};
            var expanded = isExpanded(w);
            var runs = !expanded ? ''
                : (w.runs || []).length
                    ? windowRunsHtml(w)
                    : '<div class="run-sub no-runs">No runs reported (an older build, or no quest).</div>';
            return '<div class="window' + (w.alive ? '' : ' gone') + (expanded ? ' expanded' : ' collapsed') + '" data-window-id="' + esc(w.windowId) + '">'
                + '<div class="window-head" role="button" tabindex="0" aria-expanded="' + (expanded ? 'true' : 'false') + '" title="' + (expanded ? 'Collapse' : 'Expand to see its runs') + '">'
                + '<span class="codicon ' + (expanded ? 'codicon-chevron-down' : 'codicon-chevron-right') + ' fold"></span>'
                // The window icon brings that window to the front (vscimpb172); the rest of the head folds the tile.
                + (remote ? '' : windowFrontIconHtml({ icon: 'window', windowId: w.windowId, thisWindow: w.isThisWindow ? w.windowId : '', frontable: w.canFront ? [w.windowId] : [], label: w.quest || w.workspace }))
                // On the remote the window's name opens its tabs (a link: the phone's back gesture works).
                + (remote && w.url
                    ? '<a class="name tile-link" href="' + esc(w.url) + '" title="Open its tabs">' + esc(w.quest || w.workspace || w.windowId) + '</a>'
                    : '<span class="name" title="' + esc(w.windowId) + '">' + esc(w.quest || w.workspace || w.windowId) + '</span>')
                + waitingHtml(waiting.total, waiting.new, (waiting.asks || 0) + ' open question(s), ' + (waiting.decisions || 0) + ' decision-needed todo(s), ' + (waiting.suggested || 0) + ' suggested todo(s)')
                + (tag ? '<span class="tag">' + esc(tag) + '</span>' : '')
                + (w.alsoOpenElsewhere ? '<span class="tag" title="Its quest\'s decisions and suggestions are counted on another window of the quest">also open in another window</span>' : '')
                + (w.reloadNeeded && !w.isThisWindow ? '<span class="tag reload-tag" title="That window runs an older build than the one installed">reload needed at the desk</span>' : '')
                // Requests from other windows it has not taken for 2 minutes (a control item waits on them).
                + (w.untaken ? '<span class="tag untaken" title="Requests from other windows (control items, Continue, Resume) have waited more than 2 minutes for this window: is it running? They are carried out when it takes them.">'
                    + esc(w.untaken + (w.untaken === 1 ? ' request' : ' requests') + ' not taken') + '</span>' : '')
                + (expanded ? '' : '<span class="head-badges">' + headBadges(w) + '</span>')
                + '</div>'
                + runs + '</div>';
        }).join('') + questsWithoutHtml();
    }

    /** Fold or unfold a window's tile by hand. */
    function toggleWindow(head) {
        var tile = head.closest('.window');
        var id = tile ? tile.getAttribute('data-window-id') : '';
        var w = last.filter(function (x) { return x.windowId === id; })[0];
        if (!w) { return; }
        folded[id] = { expanded: !isExpanded(w), needsUser: (w.runs || []).some(needsUser) };
        keepState();
        render(last);
    }
    root.addEventListener('keydown', function (ev) {
        // A chip is a button of its own: Enter and Space click it, the tile stays as it is.
        if (ev.target.closest && ev.target.closest('[data-open-run]')) { return; }
        var head = ev.target.closest && ev.target.closest('.window-head');
        if (head && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); toggleWindow(head); }
    });
    root.addEventListener('click', function (ev) {
        var foldAllBtn = ev.target.closest('[data-fold-all]');
        if (foldAllBtn) { foldAll(foldAllBtn.getAttribute('data-fold-all') === 'expand'); return; }
        if (ev.target.closest('.go-to-quest')) { vscode.postMessage({ type: 'goToQuest' }); return; }
        if (ev.target.closest('.lift-silence')) { vscode.postMessage({ type: 'liftSilence' }); return; }
        if (ev.target.closest('.silence-workspace')) { vscode.postMessage({ type: 'silence' }); return; }
        // A link (remote: a window's tabs, a quest's pages): the browser follows it; the tile does not fold.
        if (ev.target.closest('a[href]')) { ev.stopPropagation(); return; }
        var resume = ev.target.closest('[data-resume-run]');
        if (resume) {
            ev.stopPropagation();
            vscode.postMessage({ type: 'resumeRun', windowId: resume.getAttribute('data-resume-window'), run: resume.getAttribute('data-resume-run') });
            return;
        }
        if (ev.target.closest('.reload-window')) { vscode.postMessage({ type: 'reloadWindow' }); return; }
        // A work-type field (05_cex3): the host's picker; the row does not react.
        var wt = ev.target.closest('.wt-field');
        if (wt) {
            ev.stopPropagation();
            if (!wt.disabled) { vscode.postMessage({ type: 'pickWorkType', run: wt.getAttribute('data-wt-run'), category: wt.getAttribute('data-wt-category') }); }
            return;
        }
        // A run's state chip (vscimpb209): the run opened where it is; neither the tile folds nor the row reacts.
        var chip = ev.target.closest('[data-open-run]');
        if (chip) {
            ev.stopPropagation();
            vscode.postMessage({
                type: 'openRun', windowId: chip.getAttribute('data-open-window'), run: chip.getAttribute('data-open-run'),
                state: chip.getAttribute('data-open-state'), quest: chip.getAttribute('data-open-quest'),
            });
            return;
        }
        var hide = ev.target.closest('[data-hide-run]');
        if (hide) {
            ev.stopPropagation();
            vscode.postMessage({ type: 'toggleRunHidden', run: hide.getAttribute('data-hide-run'), hidden: hide.getAttribute('data-hidden') !== 'true' });
            return;
        }
        var showBtn = ev.target.closest('[data-show-hidden]');
        if (showBtn) {
            var wid = showBtn.getAttribute('data-show-hidden');
            showHidden[wid] = !showHidden[wid];
            keepState();
            render(last);
            return;
        }
        var head = ev.target.closest('.window-head');
        if (head) { toggleWindow(head); return; }
        var el = ev.target.closest('.run');
        if (!el) { return; }
        var windowId = el.getAttribute('data-window');
        var run = el.getAttribute('data-run');
        var w = last.filter(function (x) { return x.windowId === windowId; })[0];
        if (w && w.isThisWindow) {
            vscode.postMessage({ type: 'selectRun', windowId: windowId, run: run });
            return;
        }
        var key = windowId + ' ' + run;
        open[key] = !open[key];
        // On the remote the session keeps which details are open (a refresh or a reconnect keeps them).
        if (remote) { vscode.postMessage({ type: 'runDetail', windowId: windowId, run: run }); }
        render(last);
    });
    root.addEventListener('toggle', function (ev) {
        if (ev.target && ev.target.classList && ev.target.classList.contains('quests-without')) {
            saved.questsOpen = ev.target.open;
            if (vscode.setState) { vscode.setState({ folded: folded, showHidden: showHidden, questsOpen: saved.questsOpen }); }
        }
    }, true);

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'runs') {
            workTypeLines = msg.workTypeLines && typeof msg.workTypeLines === 'object' ? msg.workTypeLines : {};
            silence = typeof msg.silence === 'string' ? msg.silence : '';
            reload = msg.reload && typeof msg.reload.running === 'string' ? msg.reload : null;
            remote = msg.remote === true;
            machine = msg.machine && typeof msg.machine === 'object' ? msg.machine : null;
            questsWithout = Array.isArray(msg.quests) ? msg.quests : [];
            (Array.isArray(msg.openDetails) ? msg.openDetails : []).forEach(function (k) { open[k] = true; });
            render(msg.windows);
        }
        // Go to quest picked a window (phonenav1): on the remote its tabs open as a click on its name opens them.
        if (msg.type === 'navigate' && typeof msg.url === 'string' && msg.url.charAt(0) === '/') { navigate(msg.url); }
        // It picked a quest without a window: its row in the section of those quests, shown and marked.
        if (msg.type === 'showQuest' && typeof msg.quest === 'string') {
            pickedQuest = msg.quest;
            saved.questsOpen = true;
            keepState();
            render(last);
            var row = root.querySelector('.quest-row.picked');
            if (row && row.scrollIntoView) { row.scrollIntoView({ block: 'center' }); }
        }
        // It picked this window at the desk: its tile expanded and in view.
        if (msg.type === 'showWindow' && typeof msg.windowId === 'string') {
            var w = last.filter(function (x) { return x.windowId === msg.windowId; })[0];
            if (w) { folded[w.windowId] = { expanded: true, needsUser: (w.runs || []).some(needsUser) }; keepState(); render(last); }
            var tile = root.querySelector('.window[data-window-id="' + String(msg.windowId).replace(/"/g, '') + '"]');
            if (tile && tile.scrollIntoView) { tile.scrollIntoView({ block: 'start' }); }
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
