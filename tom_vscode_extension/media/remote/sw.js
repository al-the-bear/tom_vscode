// @ts-nocheck
// The remote control's service worker (the idea remote_control, part-notifications; served as /remote/sw.js with
// `Service-Worker-Allowed: /` so it covers every page). It does only three things and caches nothing — every page comes
// from the master, so a page seen while the master is down says "remote control is off" instead of showing stale data:
// - `push`: shows the notification from the payload {v, tag, title, body, url, open, openTags}, closes the shown ones
//   whose entry is no longer open (their tag is not in `openTags`), sets the app badge to `open`;
// - `notificationclick`: focuses an open remote tab and navigates it to the entry's URL, or opens one;
// - `pushsubscriptionchange`: subscribes again with the server's key and sends the new subscription.
/* global self, clients */
'use strict';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

/** The payload of a push event; {} when it cannot be read. */
function payloadOf(event) {
    try { return event.data ? event.data.json() : {}; } catch (e) { return {}; }
}

/** Close the shown notifications whose tag is no longer open (an entry answered elsewhere). */
function closeStale(openTags, keepTag) {
    if (!Array.isArray(openTags)) { return Promise.resolve(); }
    return self.registration.getNotifications().then(function (shown) {
        shown.forEach(function (n) {
            if (n.tag && n.tag !== keepTag && n.tag !== 'tom-remote-test' && openTags.indexOf(n.tag) < 0) { n.close(); }
        });
    });
}

/** The app badge: the open asks and decisions. */
function setBadge(open) {
    var nav = self.navigator;
    if (!nav || typeof open !== 'number') { return Promise.resolve(); }
    if (open > 0 && nav.setAppBadge) { return nav.setAppBadge(open).catch(function () { /* not supported */ }); }
    if (open === 0 && nav.clearAppBadge) { return nav.clearAppBadge().catch(function () { /* not supported */ }); }
    return Promise.resolve();
}

self.addEventListener('push', function (event) {
    var p = payloadOf(event);
    event.waitUntil(closeStale(p.openTags, p.tag).then(function () { return setBadge(p.open); }).then(function () {
        return self.registration.showNotification(p.title || 'Tom AI', {
            body: p.body || '',
            tag: p.tag || undefined,
            renotify: !!p.tag,
            icon: '/remote/icons/icon-192.png',
            badge: '/remote/icons/icon-192.png',
            data: { url: p.url || '/' },
        });
    }));
});

self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var url = (event.notification.data && event.notification.data.url) || '/';
    event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        var own = list.filter(function (c) { return c.url && new URL(c.url).origin === self.location.origin; })[0];
        if (own && own.navigate) {
            return own.navigate(url).then(function (c) { return (c || own).focus(); });
        }
        return clients.openWindow(url);
    }));
});

/** A base64url key as the bytes `subscribe` takes. */
function keyBytes(text) {
    var padded = (text + '==='.slice(0, (4 - text.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    var raw = self.atob(padded);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
    return out;
}

self.addEventListener('pushsubscriptionchange', function (event) {
    event.waitUntil(fetch('/remote/push/key', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (k) {
        return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) });
    }).then(function (sub) {
        return fetch('/remote/push/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()) });
    }));
});
