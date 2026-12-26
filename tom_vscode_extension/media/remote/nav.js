// @ts-nocheck
// The remote header bar — see src/utils/remoteNav.ts (its model) and src/utils/remotePage.ts (which puts this script
// first in every remote page). Drawn before the page's own content from window.__TOM_REMOTE__.nav: Home, the window's
// quest (else its workspace), the tabs with their waiting badges, "N waiting in other windows", a note, and the
// connection slot the host script fills (the `tom-remote-connection` event). Beside Home the Notifications link with the
// open count; `#tomNavPush` is the slot push.js fills (Turn on notifications).
(function () {
    var nav = (window.__TOM_REMOTE__ || {}).nav;
    if (!nav) { return; }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    var CONNECTION_TEXT = { connecting: 'connecting', reconnecting: 'reconnecting', stopped: 'stopped', gone: 'gone', connected: '' };
    var connection = el('span', 'tom-nav-connection');
    connection.id = 'tomNavConnection';
    function showConnection(state) {
        connection.textContent = CONNECTION_TEXT[state] || '';
        connection.dataset.state = state || '';
    }
    showConnection(window.__tomRemoteConnectionState);
    document.addEventListener('tom-remote-connection', function (e) { showConnection(e.detail && e.detail.state); });

    function draw() {
        if (document.getElementById('tomNav')) { return; }
        var header = el('header', 'tom-nav');
        header.id = 'tomNav';
        var top = el('div', 'tom-nav-top');
        var home = el('a', 'tom-nav-home', 'Home');
        home.href = nav.home || '/';
        top.appendChild(home);
        if (nav.notifications) {
            var notes = el('a', 'tom-nav-notifications', 'Notifications');
            notes.href = nav.notifications.url;
            if (nav.notifications.open) { notes.appendChild(el('span', 'tom-nav-badge', String(nav.notifications.open))); }
            top.appendChild(notes);
        }
        var title = el('span', 'tom-nav-title', nav.title || '');
        if (nav.workspace && nav.workspace !== nav.title) { title.appendChild(el('span', 'tom-nav-workspace', nav.workspace)); }
        top.appendChild(title);
        if (nav.waitingElsewhere > 0) {
            var elsewhere = el('a', 'tom-nav-elsewhere', nav.waitingElsewhere + ' waiting in other windows');
            elsewhere.href = '/';
            top.appendChild(elsewhere);
        }
        var push = el('span', 'tom-nav-push');
        push.id = 'tomNavPush';
        top.appendChild(push);
        top.appendChild(connection);
        header.appendChild(top);
        if (nav.tabs && nav.tabs.length) {
            var tabs = el('nav', 'tom-nav-tabs');
            nav.tabs.forEach(function (tab) {
                var a = el('a', 'tom-nav-tab' + (tab.active ? ' tom-nav-tab-active' : ''), tab.label);
                a.href = tab.url;
                a.dataset.tab = tab.id;
                if (tab.active) { a.setAttribute('aria-current', 'page'); }
                if (tab.badge) { a.appendChild(el('span', 'tom-nav-badge', String(tab.badge))); }
                tabs.appendChild(a);
            });
            header.appendChild(tabs);
        }
        if (nav.note) { header.appendChild(el('div', 'tom-nav-note', nav.note)); }
        document.body.insertBefore(header, document.body.firstChild);
    }

    if (document.body) { draw(); } else { document.addEventListener('DOMContentLoaded', draw); }
})();
