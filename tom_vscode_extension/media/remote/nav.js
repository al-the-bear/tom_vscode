// @ts-nocheck
// The remote header bar — see src/utils/remoteNav.ts (its model) and src/utils/remotePage.ts (which puts this script
// first in every remote page). Drawn before the page's own content from window.__TOM_REMOTE__.nav: Home, then the
// window's quest in a row of its own (rmcfollow15: "Quest", its name and the window's workspace when it differs; a
// window without a quest "Window" and its workspace; a machine-wide page "All windows"), never squeezed out by the
// buttons beside Home and kept in view by the sticky header; the tabs with their waiting badges, "N waiting in other windows", a note, and the
// connection slot the host script fills (the `tom-remote-connection` event). Beside Home the Notifications link with the
// open count, and on a machine-wide page (the start page) the Q&A link to the workspace's quests; `#tomNavPush` is the slot push.js fills (Turn on notifications). The menu (part-settings, Decisions
// DP-part-settings-2): Devices (the paired devices, Revoke) and "Stop the remote control" — `remoteStop`, which the
// master's bridge confirms through the page's dialog and carries out for every device; only the desk starts it again.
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

    /** The menu button and its list: Devices, Stop the remote control. */
    function drawMenu() {
        var wrap = el('span', 'tom-nav-menu');
        var button = el('button', 'tom-nav-menu-button', '\u22ee');
        button.type = 'button';
        button.id = 'tomNavMenuButton';
        button.setAttribute('aria-label', 'Menu');
        button.setAttribute('aria-expanded', 'false');
        var list = el('div', 'tom-nav-menu-list');
        list.id = 'tomNavMenu';
        list.hidden = true;
        var devices = el('a', 'tom-nav-menu-item', 'Devices');
        devices.href = '/w/all/remoteDevices';
        list.appendChild(devices);
        var stop = el('button', 'tom-nav-menu-item tom-nav-menu-stop', 'Stop the remote control');
        stop.type = 'button';
        stop.id = 'tomNavStop';
        stop.addEventListener('click', function () {
            close();
            // The master asks the confirmation (it ends access for every device until Start at the desk) and stops.
            var api = window.__tomVscodeApi;
            if (api) { api.postMessage({ type: 'remoteStop' }); }
        });
        list.appendChild(stop);
        function close() { list.hidden = true; button.setAttribute('aria-expanded', 'false'); }
        button.addEventListener('click', function (e) {
            e.stopPropagation();
            list.hidden = !list.hidden;
            button.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
        });
        document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) { close(); } });
        wrap.appendChild(button);
        wrap.appendChild(list);
        return wrap;
    }

    /** The row naming what the page belongs to: the quest (else the window), and the window's workspace. */
    function drawContext() {
        var row = el('div', 'tom-nav-context');
        row.id = 'tomNavContext';
        var label = nav.quest ? 'Quest' : (nav.tabs && nav.tabs.length ? 'Window' : '');
        if (label) { row.appendChild(el('span', 'tom-nav-context-label', label)); }
        row.appendChild(el('span', 'tom-nav-title', nav.title || ''));
        if (nav.quest && nav.workspace && nav.workspace !== nav.title) { row.appendChild(el('span', 'tom-nav-workspace', 'window ' + nav.workspace)); }
        return row;
    }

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
        if (nav.qa) {
            // A machine-wide page's Q&A link (rmcfollow16): the Q&A of the workspace's quests.
            var qa = el('a', 'tom-nav-notifications tom-nav-qa', 'Q&A');
            qa.href = nav.qa.url;
            qa.title = 'The Q&A of every quest of the workspace';
            top.appendChild(qa);
        }
        if (nav.waitingElsewhere > 0) {
            var elsewhere = el('a', 'tom-nav-elsewhere', nav.waitingElsewhere + ' waiting in other windows');
            elsewhere.href = '/';
            top.appendChild(elsewhere);
        }
        var push = el('span', 'tom-nav-push');
        push.id = 'tomNavPush';
        top.appendChild(push);
        top.appendChild(connection);
        top.appendChild(drawMenu());
        header.appendChild(top);
        header.appendChild(drawContext());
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
