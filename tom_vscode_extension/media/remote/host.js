// @ts-nocheck
// The remote host script — see src/handlers/remoteBridge-handler.ts and src/utils/remoteFrames.ts. It runs first in
// every remote page (utils/remotePage.ts puts it before the page's scripts) and gives the page the message API it has
// inside VS Code, over the live channel:
//   - a global acquireVsCodeApi() that answers the host object once, as VS Code does, and window.__tomVscodeApi;
//   - postMessage → a `msg` frame; `post` frames → the page's `message` event; getState / setState in localStorage;
//   - the connection: `open` (with `resume` after a reconnect), reconnect on wake (`visibilitychange`), on `online`
//     and with a back-off from 1 s to 30 s; a fresh session re-sends the page's ready message (`ready`,
//     `webviewReady`) so its handler posts the whole state again;
//   - the disconnected bar ("reconnecting"): buttons disabled, a message posted meanwhile not sent ("not sent —
//     reconnecting"); before the first connection the page's messages wait for it;
//   - toasts (`notify`, `result`), the `confirm` / `pick` / `input` dialogs (`ask`, `cancel`), `navigate`, `gone`;
//   - the clipboard messages (`copyPrompt`, `copyRecord`) done here with the browser's clipboard: the master never
//     sees them;
//   - what goes wrong on the page as `log` frames, written to the desk's Remote Server output channel: a script error,
//     a rejected promise, a tap while the page counts as disconnected (at most 30 a page load; kept until connected).
// Boot data: window.__TOM_REMOTE__ = { page: {windowId, panelId, params}, nav, readyTypes }.
(function () {
    var boot = window.__TOM_REMOTE__ || {};
    var page = boot.page || { windowId: 'all', panelId: '', params: {} };
    var readyTypes = boot.readyTypes || ['ready', 'webviewReady'];
    var LOCAL_TYPES = { copyPrompt: true, copyRecord: true };
    var BACKOFF_MIN = 1000;
    var BACKOFF_MAX = 30000;
    var stateKey = 'tomRemoteState:' + location.pathname;

    var socket = null;
    var sessionId = null;
    var lastSeq = 0;
    var outSeq = 0;
    var connected = false;
    var everOpened = false;
    var ended = false;
    var backoff = BACKOFF_MIN;
    var retryTimer = null;
    var readyMessage = null;
    var waiting = [];
    var acquired = false;
    var dialogs = {};

    function go(url) {
        // A test sets window.__tomRemoteGo (a page's location cannot be replaced in a DOM test).
        if (window.__tomRemoteGo) { window.__tomRemoteGo(url); } else { window.location.assign(url); }
    }

    function onBody(fn) {
        if (document.body) { fn(); } else { document.addEventListener('DOMContentLoaded', fn); }
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    // ---- the connection state: the bar, the body class, the header bar's slot ----

    var BAR_TEXT = {
        connecting: 'Connecting…',
        reconnecting: 'Reconnecting… (taps are not sent until the connection is back)',
        stopped: 'The remote control was stopped at the desk. Reconnecting when it is back…',
        gone: '',
        connected: '',
    };

    // The state shown: the latest. The work runs when there is a body, and may run late (a state set in <head> waits
    // for DOMContentLoaded): it always draws the state of now, never the one it was queued with — else a "connecting"
    // from <head> undoes a "connected" that came while the body was parsed (the page stayed greyed, rmcfollow2).
    var shownState = { state: 'connecting', text: undefined };

    function setState(state, text) {
        // The header bar (nav.js) runs after this script: it starts from the state it finds here.
        window.__tomRemoteConnectionState = state;
        shownState = { state: state, text: text };
        onBody(function () {
            var state = shownState.state;
            var text = shownState.text;
            document.body.classList.toggle('tom-remote-offline', state !== 'connected');
            var bar = document.getElementById('tomRemoteBar');
            if (!bar) {
                bar = el('div', 'tom-remote-bar');
                bar.id = 'tomRemoteBar';
                bar.setAttribute('role', 'status');
                document.body.appendChild(bar);
            }
            var shown = text !== undefined ? text : BAR_TEXT[state] || '';
            bar.textContent = shown;
            bar.hidden = !shown;
            bar.dataset.state = state;
        });
        document.dispatchEvent(new CustomEvent('tom-remote-connection', { detail: { state: state } }));
    }

    // ---- toasts ----

    function toast(level, text) {
        onBody(function () {
            var box = document.getElementById('tomRemoteToasts');
            if (!box) {
                box = el('div', 'tom-toasts');
                box.id = 'tomRemoteToasts';
                box.setAttribute('aria-live', 'polite');
                document.body.appendChild(box);
            }
            var t = el('div', 'tom-toast tom-toast-' + (level || 'info'), text);
            box.appendChild(t);
            setTimeout(function () { if (t.parentNode) { t.parentNode.removeChild(t); } }, level === 'status' ? 2500 : 5000);
        });
    }

    // ---- the clipboard ----

    function copy(text) {
        function fallback() {
            var area = el('textarea');
            area.value = text;
            document.body.appendChild(area);
            area.select();
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            document.body.removeChild(area);
            toast(ok ? 'status' : 'warning', ok ? 'Copied.' : 'Could not copy.');
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { toast('status', 'Copied.'); }, fallback);
        } else {
            fallback();
        }
    }

    function clipboardText(message) {
        var v = message.text || message.prompt || message.record || message.value || message.content || '';
        return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    }

    // ---- frames ----

    function send(frame) {
        if (!socket || socket.readyState !== 1) { return false; }
        frame.v = 1;
        socket.send(JSON.stringify(frame));
        return true;
    }

    // ---- the page's reports (log frames) ----

    var logsLeft = 30;
    var pendingLogs = [];

    function pageLog(level, text) {
        if (logsLeft <= 0) { return; }
        logsLeft -= 1;
        var frame = { t: 'log', level: level, text: String(text).slice(0, 2000) };
        if (!send(frame)) { pendingLogs.push(frame); }
    }

    function flushLogs() {
        var queued = pendingLogs;
        pendingLogs = [];
        queued.forEach(function (f) { if (!send(f)) { pendingLogs.push(f); } });
    }

    window.addEventListener('error', function (e) {
        var where = e && e.filename ? ' (' + String(e.filename).replace(location.origin, '') + ':' + (e.lineno || 0) + ':' + (e.colno || 0) + ')' : '';
        pageLog('error', 'script error: ' + ((e && (e.message || (e.error && e.error.message))) || 'unknown') + where);
    });
    window.addEventListener('unhandledrejection', function (e) {
        var r = e && e.reason;
        pageLog('error', 'unhandled rejection: ' + (r && r.message ? r.message : String(r)));
    });
    // A tap that the disconnected state swallows (the buttons take no pointer events then): say so, with the state.
    document.addEventListener('click', function (e) {
        if (!document.body || !document.body.classList.contains('tom-remote-offline')) { return; }
        var t = e.target && e.target.closest ? e.target.closest('button, [role="button"], a') : null;
        var what = t ? t.tagName.toLowerCase() + (t.id ? '#' + t.id : '') + (t.className ? '.' + String(t.className).split(/\s+/).join('.') : '') + ' "' + (t.textContent || '').trim().slice(0, 40) + '"' : 'the page';
        pageLog('info', 'tap while ' + (window.__tomRemoteConnectionState || 'disconnected') + ': ' + what);
    }, true);

    function sendMessage(message) {
        outSeq += 1;
        send({ t: 'msg', seq: outSeq, message: message });
    }

    var api = {
        postMessage: function (message) {
            if (!message || typeof message !== 'object' || typeof message.type !== 'string') { return; }
            if (LOCAL_TYPES[message.type]) { copy(clipboardText(message)); return; }
            if (readyTypes.indexOf(message.type) >= 0) { readyMessage = message; }
            if (connected) { sendMessage(message); return; }
            if (!everOpened && !ended) { waiting.push(message); return; }
            toast('warning', 'Not sent — reconnecting.');
        },
        getState: function () {
            try { var raw = window.localStorage.getItem(stateKey); return raw ? JSON.parse(raw) : undefined; } catch (e) { return undefined; }
        },
        setState: function (state) {
            try { window.localStorage.setItem(stateKey, JSON.stringify(state)); } catch (e) { /* storage full or off */ }
            return state;
        },
    };

    window.acquireVsCodeApi = function () {
        if (acquired) { throw new Error('An instance of the VS Code API has already been acquired'); }
        acquired = true;
        return api;
    };
    window.__tomVscodeApi = api;

    function deliver(message) {
        window.dispatchEvent(new MessageEvent('message', { data: message }));
    }

    function onFrame(frame) {
        switch (frame.t) {
            case 'opened': {
                var fresh = frame.fresh || frame.sessionId !== sessionId;
                sessionId = frame.sessionId;
                connected = true;
                backoff = BACKOFF_MIN;
                setState('connected');
                flushLogs();
                if (fresh) {
                    lastSeq = 0;
                    var first = !everOpened;
                    everOpened = true;
                    if (first) {
                        var queued = waiting;
                        waiting = [];
                        queued.forEach(sendMessage);
                    } else if (readyMessage) {
                        // A fresh session after a reconnect: the handler posts the whole state again on the ready message.
                        sendMessage(readyMessage);
                    }
                }
                break;
            }
            case 'post':
                if (typeof frame.seq === 'number' && frame.seq <= lastSeq) { break; }
                lastSeq = frame.seq;
                deliver(frame.message);
                break;
            case 'notify':
                toast(frame.level, frame.text);
                break;
            case 'ask':
                showAsk(frame);
                break;
            case 'cancel':
                closeAsk(frame.askId);
                break;
            case 'result':
                toast(frame.ok ? 'info' : 'warning', frame.text);
                break;
            case 'navigate':
                go(frame.url);
                break;
            case 'gone':
                ended = true;
                showGone(frame);
                break;
            default:
                break;
        }
    }

    function schedule() {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, BACKOFF_MAX);
    }

    function connect() {
        if (ended) { return; }
        clearTimeout(retryTimer);
        if (socket && (socket.readyState === 0 || socket.readyState === 1)) { return; }
        var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        var ws;
        try {
            ws = new window.WebSocket(proto + '//' + location.host + '/live?page=' + encodeURIComponent(page.panelId || ''));
        } catch (e) {
            setState('reconnecting');
            schedule();
            return;
        }
        socket = ws;
        ws.onopen = function () {
            var open = { t: 'open', page: { windowId: page.windowId, panelId: page.panelId, params: page.params || {} } };
            if (sessionId) { open.resume = { sessionId: sessionId, lastSeq: lastSeq }; }
            send(open);
            // Whether the page is in front (part-notifications: a device with a page in front gets no push).
            send({ t: 'visible', visible: document.visibilityState === 'visible' });
        };
        ws.onmessage = function (e) {
            var frame;
            try { frame = JSON.parse(e.data); } catch (err) { return; }
            onFrame(frame);
        };
        ws.onclose = function (e) {
            if (socket !== ws) { return; }
            socket = null;
            connected = false;
            closeAllAsks();
            if (e && e.code === 4003) {
                // The device was revoked: the next load shows the pairing page.
                ended = true;
                setState('gone', 'This device was revoked.');
                window.location.reload();
                return;
            }
            if (ended) { return; }
            setState(e && e.code === 4001 ? 'stopped' : 'reconnecting');
            schedule();
        };
        ws.onerror = function () { /* onclose follows */ };
    }

    function reconnectNow() {
        if (ended || connected) { return; }
        backoff = BACKOFF_MIN;
        connect();
    }

    document.addEventListener('visibilitychange', function () {
        send({ t: 'visible', visible: document.visibilityState === 'visible' });
        if (document.visibilityState === 'visible') { reconnectNow(); }
    });
    window.addEventListener('online', reconnectNow);

    // ---- gone ----

    function showGone(frame) {
        setState('gone', frame.reason || 'This page\'s window is gone.');
        onBody(function () {
            var bar = document.getElementById('tomRemoteBar');
            var home = el('a', 'tom-remote-bar-link', 'Start page');
            home.href = '/';
            bar.appendChild(document.createTextNode(' '));
            bar.appendChild(home);
            if (frame.next && frame.next !== '/') {
                var next = el('a', 'tom-remote-bar-link', 'Open the new window');
                next.href = frame.next;
                bar.appendChild(document.createTextNode(' '));
                bar.appendChild(next);
            }
        });
    }

    // ---- dialogs: confirm, pick, input ----

    function reply(askId, value) {
        closeAsk(askId);
        send({ t: 'reply', askId: askId, value: value });
    }

    function closeAsk(askId) {
        var d = dialogs[askId];
        if (d && d.parentNode) { d.parentNode.removeChild(d); }
        delete dialogs[askId];
    }

    function closeAllAsks() {
        Object.keys(dialogs).forEach(closeAsk);
    }

    function button(label, cls, onClick) {
        var b = el('button', cls, label);
        b.type = 'button';
        b.addEventListener('click', onClick);
        return b;
    }

    function showAsk(frame) {
        var r = frame.request || {};
        var askId = frame.askId;
        closeAsk(askId);
        var overlay = el('div', 'tom-dialog-overlay');
        overlay.dataset.askId = askId;
        var box = el('div', 'tom-dialog');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.appendChild(el('h2', 'tom-dialog-title', r.title || ''));
        var actions = el('div', 'tom-dialog-actions');
        if (frame.kind === 'confirm') {
            if (r.text) { box.appendChild(el('p', 'tom-dialog-text', r.text)); }
            actions.appendChild(button('Cancel', 'tom-secondary', function () { reply(askId, false); }));
            actions.appendChild(button(r.confirmLabel || 'OK', 'tom-primary', function () { reply(askId, true); }));
        } else if (frame.kind === 'pick') {
            if (r.placeholder) { box.appendChild(el('p', 'tom-dialog-text', r.placeholder)); }
            var list = el('div', 'tom-pick-list');
            (r.items || []).forEach(function (item, index) {
                if (item.separator) { list.appendChild(el('div', 'tom-pick-separator', item.label)); return; }
                var row = el('div', 'tom-pick-row' + (item.active ? ' tom-pick-active' : ''));
                var main = button(item.label, 'tom-pick-item', function () { reply(askId, { index: index }); });
                if (item.description) { main.appendChild(el('span', 'tom-pick-description', item.description)); }
                if (item.detail) { main.appendChild(el('span', 'tom-pick-detail', item.detail)); }
                row.appendChild(main);
                (item.buttons || []).forEach(function (b) {
                    row.appendChild(button(b.tooltip, 'tom-pick-button', function () { reply(askId, { index: index, button: b.id }); }));
                });
                list.appendChild(row);
            });
            box.appendChild(list);
            actions.appendChild(button('Cancel', 'tom-secondary', function () { reply(askId, null); }));
        } else if (frame.kind === 'input') {
            if (r.prompt) { box.appendChild(el('p', 'tom-dialog-text', r.prompt)); }
            // Several lines (a comment): a text area, Enter a new line, OK sends.
            var input = r.multiline ? el('textarea', 'tom-input tom-input-multiline') : el('input', 'tom-input');
            if (r.multiline) { input.rows = 5; } else { input.type = 'text'; }
            input.value = r.value || '';
            if (r.placeholder) { input.placeholder = r.placeholder; }
            box.appendChild(input);
            if (r.error) { box.appendChild(el('p', 'tom-input-error', r.error)); }
            (r.buttons || []).forEach(function (b) {
                actions.appendChild(button(b.tooltip, 'tom-secondary', function () { reply(askId, { value: input.value, button: b.id }); }));
            });
            actions.appendChild(button('Cancel', 'tom-secondary', function () { reply(askId, null); }));
            actions.appendChild(button('OK', 'tom-primary', function () { reply(askId, { value: input.value }); }));
            if (!r.multiline) { input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { reply(askId, { value: input.value }); } }); }
        }
        box.appendChild(actions);
        overlay.appendChild(box);
        dialogs[askId] = overlay;
        onBody(function () { document.body.appendChild(overlay); });
    }

    // For the tests and for debugging in the browser's console.
    window.__tomRemoteHost = {
        status: function () { return { connected: connected, sessionId: sessionId, lastSeq: lastSeq, outSeq: outSeq, backoff: backoff, ended: ended }; },
        reconnectNow: reconnectNow,
    };

    setState('connecting');
    connect();
})();
