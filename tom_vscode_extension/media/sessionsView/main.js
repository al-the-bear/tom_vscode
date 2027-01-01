// @ts-nocheck
// SESSIONS sidebar view — the quest's named sessions.
// Host: src/handlers/sessionsView-handler.ts. The rows arrive as one 'state'
// message (src/utils/sessionsViewRows.ts); the trail toggle, Reset and Delete are posted back
// and the host answers with the new state.
/* global acquireVsCodeApi */
(function () {
    var vscode = acquireVsCodeApi();
    // Shared components (media/shared/questHint.js) reuse it: acquireVsCodeApi() may be called only once.
    window.__tomVscodeApi = vscode;
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var root = document.getElementById('root');

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function when(iso) {
        if (!iso) { return ''; }
        var d = new Date(iso);
        return isNaN(d.getTime()) ? '' : d.toLocaleString();
    }

    /** `3 days ago`: how long ago `iso` was (profkind1: a slot's last turn). */
    function ago(iso) {
        var ms = Date.now() - new Date(iso).getTime();
        if (!isFinite(ms)) { return ''; }
        var units = [['year', 365 * 864e5], ['month', 30 * 864e5], ['week', 7 * 864e5], ['day', 864e5], ['hour', 36e5], ['minute', 6e4]];
        for (var i = 0; i < units.length; i++) {
            var n = Math.floor(ms / units[i][1]);
            if (n >= 1) { return n + ' ' + units[i][0] + (n === 1 ? '' : 's') + ' ago'; }
        }
        return 'just now';
    }

    /** The profile its next prompt runs with and where it comes from: `opus · pinned in session`, `sonnet · quest default`. */
    function profileText(r) {
        var e = r.effectiveProfile;
        if (e && e.id) { return 'profile ' + e.id + (e.source ? ' (' + e.source + ')' : ''); }
        return r.profileId ? 'profile ' + r.profileId + ' (pinned in session)' : '';
    }

    /** The two conversation slots (profkind1): `SDK ● 2 days ago · history 3 months ago`; ● the live one. */
    function slotsText(r) {
        var s = r.slots || {};
        var part = function (kind, label) {
            var slot = s[kind];
            return label + (r.liveSlot === kind ? ' \u25cf' : '') + ' ' + (slot ? ago(slot.lastTurnAt) : 'empty');
        };
        if (!s.sdk && !s.history) { return ''; }
        return part('sdk', 'SDK') + ' · ' + part('history', 'history');
    }

    /** One row's description line: base, lifetime, profile (with its source) / model, slots, conversation, last use. */
    function meta(r) {
        var parts = [];
        if (r.basedOn) { parts.push('based on ' + r.basedOn); }
        if (r.lifetime) { parts.push(r.lifetime); }
        var profile = profileText(r);
        if (profile || r.model) { parts.push(profile + (r.model ? (profile ? ' · ' : '') + r.model : '')); }
        var slots = slotsText(r);
        if (slots) { parts.push(slots); }
        parts.push(r.hasConversation ? 'has a conversation' : 'no conversation yet');
        if (r.lastUse) { parts.push('used ' + when(r.lastUse)); }
        if (r.contributesToTrailAndMemory === false) { parts.push('no trail or memory'); }
        return parts.join(' — ');
    }

    /** The informed session's state and its read-in summary (02_cex4). */
    function keeperHtml(k) {
        if (!k) { return ''; }
        var line = '<div class="keeper"><span class="tag keeper-state" title="The informed session: read in on first need, compacted after what-changed prompts and heartbeats">'
            + esc(k.state) + '</span>'
            + (k.summaries ? '<span class="meta"> · ' + k.summaries + ' compaction summar' + (k.summaries === 1 ? 'y' : 'ies') + ' kept</span>' : '')
            + '</div>';
        if (!k.summary) { return line; }
        return line + '<details class="keeper-summary"><summary>Read-in summary' + (k.summaryAt ? ' (' + esc(when(k.summaryAt)) + ')' : '') + '</summary>'
            + '<div class="summary-text">' + esc(k.summary) + '</div></details>';
    }

    function render(state) {
        if (!state.quest) {
            root.innerHTML = '<div class="muted">No active quest.</div>';
            return;
        }
        // A process run's sessions (`<session>@<run>`) come after the others, grouped by run; the default run's
        // (`default@default`, vscimpb151) stay with the sessions without a run.
        var runOf = function (r) { var at = r.name.indexOf('@'); var run = at > 0 ? r.name.slice(at + 1) : ''; return run === 'default' ? '' : run; };
        var rows = state.rows.map(function (r, i) { return { r: r, i: i, run: runOf(r) }; });
        rows.sort(function (a, b) { return (a.run === b.run ? 0 : !a.run ? -1 : !b.run ? 1 : a.run < b.run ? -1 : 1) || a.i - b.i; });
        var lastRun = '';
        root.innerHTML = rows.map(function (x) {
            var r = x.r;
            var head = x.run && x.run !== lastRun
                ? '<div class="run-group" title="The sessions the process run ' + esc(x.run) + ' uses: its own conversations, apart from the other runs\'"><span class="codicon codicon-run-all"></span> Run ' + esc(x.run) + '</div>'
                : '';
            lastRun = x.run;
            var shown = x.run ? r.name.slice(0, r.name.length - x.run.length - 1) : r.name;
            var deleteTitle = r.dependents.length
                ? 'Cannot delete: ' + r.dependents.join(', ') + (r.dependents.length === 1 ? ' is' : ' are') + ' based on it'
                : r.usedBy ? 'The ' + r.name + ' session is ' + r.usedBy + '\'s: Reset clears its history'
                : 'Delete the session with its whole storage: history, trails and tool results (the quest memory stays)';
            return head + '<div class="session' + (x.run ? ' in-run' : '') + '" data-name="' + esc(r.name) + '">'
                + '<div class="body"><span class="name" title="' + esc(r.name) + '">' + esc(shown) + '</span>'
                + (x.run ? '<span class="tag run" title="The process run ' + esc(x.run) + '\'s session">@' + esc(x.run) + '</span>' : '')
                + (r.usedBy ? '<span class="tag">' + esc(r.usedBy) + '</span>' : '')
                + (r.temporary ? '<span class="tag" title="Created for an item another quest sent; deleted once the item and its notification are done">temporary</span>' : '')
                + (r.todos && r.todos.total ? '<span class="tag todos" title="Session todos: ' + r.todos.open + ' open, ' + r.todos.total + ' in all">☑ ' + r.todos.open + '</span>' : '')
                + '<div class="meta">' + esc(meta(r)) + '</div>' + keeperHtml(r.keeper) + '</div>'
                + '<div class="actions">'
                + (r.keeper ? '<button class="icon" data-op="informNow" title="' + (r.keeper.readInOpen
                    ? 'Inform now: the read-in is queued already' : 'Inform now: queue the read-in at the front of the quest-keeper lane') + '"'
                    + (r.keeper.readInOpen ? ' disabled' : '') + '><span class="codicon codicon-sync"></span><span class="label">Inform now</span></button>' : '')
                + '<button class="icon" data-op="trail" data-value="' + (r.contributesToTrailAndMemory === false ? 'true' : 'false') + '"'
                + ' title="' + (r.contributesToTrailAndMemory === false
                    ? 'Trail and memory: off — its prompts and answers go neither into this machine\'s trail nor into memory or the history. Click to turn on'
                    : 'Trail and memory: on — its prompts and answers go into this machine\'s trail, memory and the history. Click to turn off')
                + (r.hasFile ? '' : ' (a session without a file is on)') + '"'
                + (r.hasFile ? '' : ' disabled') + '><span class="codicon ' + (r.contributesToTrailAndMemory === false ? 'codicon-circle-slash' : 'codicon-book') + '"></span></button>'
                + '<button class="icon' + (r.profileId ? ' pinned' : '') + '" data-op="pin" title="' + (r.profileId
                    ? 'Pinned: ' + esc(r.profileId) + ' — the session runs with it unless a stage or item names its own. Click to change or unpin'
                    : 'Not pinned: the session runs with the run\'s and the quest\'s default profile. Click to pin one') + '"'
                + (r.hasFile ? '' : ' disabled') + '><span class="codicon ' + (r.profileId ? 'codicon-pinned' : 'codicon-pin') + '"></span></button>'
                + '<button class="icon" data-op="reset" title="Reset: forget both conversations (its history and SDK session); keep base, lifetime, profile, trails and memory"'
                + ((r.hasFile && r.hasConversation) || r.usedBy ? '' : ' disabled') + '><span class="codicon codicon-debug-restart"></span></button>'
                + '<button class="icon" data-op="delete" title="' + esc(deleteTitle) + '"'
                + (r.hasFile && !r.dependents.length ? '' : ' disabled') + '><span class="codicon codicon-trash"></span></button>'
                + '</div></div>';
        }).join('');
    }

    root.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-op]');
        if (!btn || btn.disabled) { return; }
        var row = btn.closest('.session');
        var msg = { type: btn.dataset.op, name: row.dataset.name };
        if (btn.dataset.op === 'trail') { msg.value = btn.dataset.value === 'true'; }
        vscode.postMessage(msg);
    });

    window.addEventListener('message', function (e) {
        if (e.data && e.data.type === 'state') { render(e.data); }
    });
    vscode.postMessage({ type: 'ready' });
})();
