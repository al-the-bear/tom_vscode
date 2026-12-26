// @ts-nocheck
// Turn on notifications (the idea remote_control, part-notifications): the button in the remote header bar's slot
// `#tomNavPush` (media/remote/nav.js). The tap — browsers allow the permission prompt only after a tap — asks for the
// permission, registers the service worker (/remote/sw.js, scope /), subscribes with the server's public push key
// (GET /remote/push/key) and sends the subscription to the master (POST /remote/push/subscribe; the device's cookie names
// the device). The slot then says what holds:
// - on an iPhone outside the installed app: "install this page on your home screen first", with the two steps (a web
//   page receives push there only once it is installed, iOS 16.4 or later);
// - permission denied: notifications are blocked in this phone's settings, and where to turn them on;
// - subscribed: a small "Notifications on".
// When a page opens it closes every shown notification whose entry is no longer open (the key's answer names the open
// tags). Test seam: window.__tomRemotePush {refresh, state}.
(function () {
    var state = 'unknown';

    function slot() { return document.getElementById('tomNavPush'); }
    function isIos() { return /iP(hone|ad|od)/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
    function installed() { return window.navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); }
    function supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }

    function keyBytes(text) {
        var padded = (text + '==='.slice(0, (4 - text.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
        var raw = window.atob(padded);
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
        return out;
    }

    function getJson(url) {
        return fetch(url, { credentials: 'same-origin' }).then(function (r) { if (!r.ok) { throw new Error('HTTP ' + r.status); } return r.json(); });
    }

    function show(next, text, button) {
        state = next;
        var s = slot();
        if (!s) { return; }
        s.innerHTML = '';
        s.dataset.state = next;
        if (button) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'tom-nav-push-btn';
            b.textContent = text;
            b.addEventListener('click', turnOn);
            s.appendChild(b);
            return;
        }
        if (text) {
            var span = document.createElement('span');
            span.className = 'tom-nav-push-note';
            span.textContent = text;
            s.appendChild(span);
        }
    }

    /** What the slot shows now. */
    function refresh() {
        if (!supported()) {
            if (isIos() && !installed()) {
                show('install', 'Notifications: install this page on your home screen first — Share › Add to Home Screen, then open it from the home screen.');
            } else {
                show('unsupported', '');
            }
            return Promise.resolve(state);
        }
        if (window.Notification.permission === 'denied') {
            show('denied', 'Notifications are blocked in this phone\'s settings: turn them on for this app (Settings › Notifications), then reload.');
            return Promise.resolve(state);
        }
        return navigator.serviceWorker.getRegistration('/').then(function (reg) {
            return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
        }).then(function (sub) {
            if (sub) { show('on', 'Notifications on'); } else { show('off', 'Turn on notifications', true); }
            return state;
        }, function () { show('off', 'Turn on notifications', true); return state; });
    }

    /** The tap: permission, the service worker, the subscription, sent to the master. */
    function turnOn() {
        show('working', 'Turning notifications on…');
        return window.Notification.requestPermission().then(function (permission) {
            if (permission !== 'granted') { return refresh(); }
            return navigator.serviceWorker.register('/remote/sw.js', { scope: '/' }).then(function () {
                return navigator.serviceWorker.ready;
            }).then(function (reg) {
                return getJson('/remote/push/key').then(function (k) {
                    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) });
                });
            }).then(function (sub) {
                return fetch('/remote/push/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()) });
            }).then(function (r) {
                if (!r.ok) { throw new Error('the master answered ' + r.status); }
                return refresh();
            });
        }).catch(function (e) {
            show('failed', 'Notifications could not be turned on: ' + (e && e.message ? e.message : e));
            return state;
        });
    }

    /** A page opened: the shown notifications of entries no longer open are closed. */
    function closeStale() {
        if (!supported()) { return Promise.resolve(0); }
        return navigator.serviceWorker.getRegistration('/').then(function (reg) {
            if (!reg || !reg.getNotifications) { return 0; }
            return getJson('/remote/push/key').then(function (k) {
                var open = Array.isArray(k.openTags) ? k.openTags : [];
                return reg.getNotifications().then(function (shown) {
                    var closed = 0;
                    shown.forEach(function (n) { if (n.tag && n.tag !== 'tom-remote-test' && open.indexOf(n.tag) < 0) { n.close(); closed++; } });
                    return closed;
                });
            });
        }).catch(function () { return 0; });
    }

    window.__tomRemotePush = { refresh: refresh, turnOn: turnOn, closeStale: closeStale, state: function () { return state; } };

    function start() { void refresh(); void closeStale(); }
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start); } else { start(); }
})();
