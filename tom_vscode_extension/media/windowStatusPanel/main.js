// @ts-nocheck
// Window Status panel webview client — extracted from the inline <script> of
// WindowStatusViewProvider._getHtml() in src/handlers/windowStatusPanel-handler.ts
// (Phase B.7 webview restructuring). First-paint data (codicons URI) arrives
// via window.__INIT__; window states flow via postMessage. No textareas, so no
// completion wiring. @ts-nocheck: verbatim legacy extraction (loose
// getElementById access predates the strict checkJs gate).

(function () {
    // Inject codicons stylesheet (its URI is resolved by the extension host).
    var __init = window.__INIT__ || {};
    if (__init.codiconsUri) {
        var __link = document.createElement('link');
        __link.rel = 'stylesheet';
        __link.href = String(__init.codiconsUri);
        document.head.appendChild(__link);
    }

    var vscode = acquireVsCodeApi();
    var states = [];
    var windowList = document.getElementById('windowList');

    function escapeHtml(text) {
        var div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /* Format a relative time string from ISO timestamp */
    function timeAgo(iso) {
        if (!iso) return '';
        var ms = Date.now() - new Date(iso).getTime();
        if (ms < 0) ms = 0;
        var sec = Math.floor(ms / 1000);
        if (sec < 60) return sec + 's ago';
        var min = Math.floor(sec / 60);
        if (min < 60) return min + 'm ago';
        var hr = Math.floor(min / 60);
        return hr + 'h ago';
    }

    /* The three tracked subsystems, rendered as a single fixed-order
     * line of labelled dots. A subsystem with no status entry shows an
     * idle (grey) dot; otherwise orange = prompt sent / waiting, green =
     * answer received. */
    var SUBSYSTEMS = ['queue', 'anthropic'];

    /* The servers the window runs (CLI / MCP with their ports), after the dots;
     * `servers` and `gone` are computed by the extension from the heartbeat. */
    function serversHtml(s) {
        return s.servers ? '<span class="status-servers" title="Servers this window runs">' + escapeHtml(s.servers) + '</span>' : '';
    }

    function statusLineHtml(statusArray, extraHtml) {
        var byName = {};
        if (statusArray && statusArray.length) {
            for (var j = 0; j < statusArray.length; j++) {
                if (statusArray[j] && statusArray[j].subsystem) {
                    byName[statusArray[j].subsystem] = statusArray[j];
                }
            }
        }
        var pills = '';
        for (var k = 0; k < SUBSYSTEMS.length; k++) {
            var name = SUBSYSTEMS[k];
            var sub = byName[name];
            var dotClass = 'idle';
            var title = name + ': idle';
            if (sub) {
                if (sub.status === 'answer-received') {
                    dotClass = 'answer-received';
                    title = name + ': answer received ' + timeAgo(sub.lastAnswerAt);
                } else {
                    dotClass = 'prompt-sent';
                    title = name + ': prompt sent ' + timeAgo(sub.promptStartedAt);
                }
            }
            pills += '<span class="status-pill" title="' + escapeHtml(title) + '">'
                + '<span class="status-dot ' + dotClass + '"></span>'
                + '<span class="status-pill-label">' + escapeHtml(name) + '</span>'
                + '</span>';
        }
        return '<div class="status-line">' + pills + (extraHtml || '') + '</div>';
    }

    function renderStates() {
        if (states.length === 0) {
            windowList.innerHTML = '<div class="empty-state">'
                + '<span class="codicon codicon-window"></span>'
                + '<div>No active windows.</div>'
                + '</div>';
            return;
        }
        var html = '';
        for (var i = 0; i < states.length; i++) {
            var s = states[i];
            var questLabel = s.activeQuest || s.workspace || 'unknown';
            var goneHtml = s.gone ? ' <span class="window-gone" title="No heartbeat since ' + escapeHtml(timeAgo(s.heartbeat)) + ': the window is gone">gone</span>' : '';
            // `reload`: the window runs an older build than the one installed (computed by the extension).
            var reloadHtml = s.reload ? ' <span class="window-reload" title="Runs ' + escapeHtml(s.reload.running) + '; installed is '
                + escapeHtml(s.reload.installed) + '. Reload that window to run the installed build.">reload needed</span>' : '';
            // `dartMissing`: Dart-built binaries the window lacks on its platform (computed by the extension).
            var dartHtml = s.dartMissing ? ' <span class="window-reload" title="' + escapeHtml(s.dartMissing)
                + ' not available on that window\'s platform (@T: Missing Dart Binaries explains it).">no Dart binaries</span>' : '';
            // `untaken`: requests from other windows it has not taken for 2 minutes (a control item waits on them).
            var untakenHtml = s.untaken ? ' <span class="window-reload" title="Requests from other windows have waited more than 2 minutes for this window: is it running? They are carried out when it takes them.">'
                + escapeHtml(s.untaken + (s.untaken === 1 ? ' request' : ' requests') + ' not taken') + '</span>' : '';
            html += '<div class="window-card' + (s.gone ? ' gone' : '') + '">'
                + '<div class="window-card-header">'
                + '<span class="window-workspace">' + escapeHtml(questLabel) + goneHtml + reloadHtml + dartHtml + untakenHtml + '</span>'
                + '<button class="delete-btn" data-windowid="' + escapeHtml(s.windowId) + '" title="Remove window status">'
                + '<span class="codicon codicon-trash"></span></button>'
                + '</div>'
                + statusLineHtml(s.status, serversHtml(s))
                + '</div>';
        }
        windowList.innerHTML = html;

        /* Wire up delete buttons */
        var deleteBtns = windowList.querySelectorAll('.delete-btn');
        for (var k = 0; k < deleteBtns.length; k++) {
            deleteBtns[k].addEventListener('click', function (ev) {
                ev.stopPropagation();
                var wid = this.getAttribute('data-windowid');
                if (wid) {
                    vscode.postMessage({ type: 'deleteWindowState', windowId: wid });
                }
            });
        }
    }

    window.addEventListener('message', function (event) {
        var msg = event.data;
        if (msg.type === 'windowStates') {
            states = msg.states || [];
            renderStates();
        } else if (msg.type === 'refresh') {
            vscode.postMessage({ type: 'loadWindowStates' });
        }
    });

    /* Initial load */
    vscode.postMessage({ type: 'loadWindowStates' });
})();
