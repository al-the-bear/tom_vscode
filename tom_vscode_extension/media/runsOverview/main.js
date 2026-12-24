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
/* global acquireVsCodeApi, windowFrontIconHtml */
(function () {
    var vscode = acquireVsCodeApi();
    // The windows' front icons post through this page's handle (media/shared/windowFront.js).
    window.windowFrontPost = function (m) { vscode.postMessage(m); };
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var root = document.getElementById('root');
    /** Details opened, by `windowId run`, kept across refreshes. */
    var open = {};
    var last = [];
    var saved = (vscode.getState && vscode.getState()) || {};
    /** Tiles folded or unfolded by hand, by window id: {expanded, needsUser} — the need it was chosen at. */
    var folded = saved.folded && typeof saved.folded === 'object' ? saved.folded : {};
    /** The tiles whose hidden runs are shown, by window id. */
    var showHidden = saved.showHidden && typeof saved.showHidden === 'object' ? saved.showHidden : {};
    function keepState() { if (vscode.setState) { vscode.setState({ folded: folded, showHidden: showHidden }); } }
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

    function runHtml(w, r) {
        var key = w.windowId + ' ' + r.run;
        var where = r.process ? r.process + (r.position ? ' › ' + r.position : '') : 'no process';
        var tip = w.isThisWindow ? (r.current ? 'The run this window works on' : 'Click to work on this run in this window') : 'Click for its details';
        // The eye of a run of this window: hide or show it (a release lane is never hidden).
        var eye = w.isThisWindow && !releaseOf(r.run)
            ? '<button type="button" class="run-hide" data-hide-run="' + esc(r.run) + '" data-hidden="' + (r.hidden ? 'true' : 'false') + '" title="' + (r.hidden ? 'Hidden: click to show it in the Runs list and the Prompt Queue' : 'Hide it in the Runs list and the Prompt Queue (it sends as before)') + '" aria-label="' + (r.hidden ? 'Show' : 'Hide') + ' the run ' + esc(r.run) + '"><span class="codicon ' + (r.hidden ? 'codicon-eye-closed' : 'codicon-eye') + '"></span></button>'
            : '';
        var html = '<div class="run' + (w.isThisWindow && r.current ? ' current' : '') + (r.hidden ? ' hidden-run' : '') + '" data-window="' + esc(w.windowId) + '" data-run="' + esc(r.run) + '" title="' + esc(tip) + '">'
            + '<div class="run-line"><span class="name">' + esc(r.run) + '</span>'
            + '<span class="subject">' + esc(r.subject || '') + '</span>'
            + chipHtml(w, r, '') + eye + '</div>'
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
            : '';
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

    function render(windows) {
        last = windows || [];
        if (!last.length) { root.innerHTML = reloadHtml() + silenceHtml() + '<div class="muted">No window of this machine has written its runs yet.</div>'; return; }
        root.innerHTML = reloadHtml() + silenceHtml() + last.map(function (w) {
            var tag = w.isThisWindow ? 'this window' : (w.alive ? '' : 'gone, ' + age(w.heartbeatAgeSeconds) + ' ago');
            var expanded = isExpanded(w);
            var runs = !expanded ? ''
                : (w.runs || []).length
                    ? windowRunsHtml(w)
                    : '<div class="run-sub no-runs">No runs reported (an older build, or no quest).</div>';
            return '<div class="window' + (w.alive ? '' : ' gone') + (expanded ? ' expanded' : ' collapsed') + '" data-window-id="' + esc(w.windowId) + '">'
                + '<div class="window-head" role="button" tabindex="0" aria-expanded="' + (expanded ? 'true' : 'false') + '" title="' + (expanded ? 'Collapse' : 'Expand to see its runs') + '">'
                + '<span class="codicon ' + (expanded ? 'codicon-chevron-down' : 'codicon-chevron-right') + ' fold"></span>'
                // The window icon brings that window to the front (vscimpb172); the rest of the head folds the tile.
                + windowFrontIconHtml({ icon: 'window', windowId: w.windowId, thisWindow: w.isThisWindow ? w.windowId : '', frontable: w.canFront ? [w.windowId] : [], label: w.quest || w.workspace })
                + '<span class="name" title="' + esc(w.windowId) + '">' + esc(w.quest || w.workspace || w.windowId) + '</span>'
                + (tag ? '<span class="tag">' + esc(tag) + '</span>' : '')
                // Requests from other windows it has not taken for 2 minutes (a control item waits on them).
                + (w.untaken ? '<span class="tag untaken" title="Requests from other windows (control items, Continue, Resume) have waited more than 2 minutes for this window: is it running? They are carried out when it takes them.">'
                    + esc(w.untaken + (w.untaken === 1 ? ' request' : ' requests') + ' not taken') + '</span>' : '')
                + (expanded ? '' : '<span class="head-badges">' + headBadges(w) + '</span>')
                + '</div>'
                + runs + '</div>';
        }).join('');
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
        if (ev.target.closest('.lift-silence')) { vscode.postMessage({ type: 'liftSilence' }); return; }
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
        render(last);
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'runs') { workTypeLines = msg.workTypeLines && typeof msg.workTypeLines === 'object' ? msg.workTypeLines : {}; silence = typeof msg.silence === 'string' ? msg.silence : ''; reload = msg.reload && typeof msg.reload.running === 'string' ? msg.reload : null; render(msg.windows); }
    });
    vscode.postMessage({ type: 'ready' });
})();
