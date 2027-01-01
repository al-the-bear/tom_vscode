// @ts-nocheck
// The reload round's banner (reloadready1; the model: src/services/reloadRound.ts reloadBannerModel, sent by
// src/handlers/reloadRound-handler.ts). Every Tom panel loads this script: it draws the `reloadBanner` messages into
// #tomReloadBanner (created at the top of the page when the page has none) — *Preparing for reload* with the window's
// running prompts (parked ✓ with the note, waiting in an ask, working, still working), then *Ready for reload* with
// Reload Window; the starting window adds the windows of the round (preparing n of m parked, ready, no answer) and
// *All windows ready for reload*. Its buttons post `reloadBannerAction` {action: reload | cancel | cancelHere} through
// `window.reloadBannerPost`, else the page's `window.__tomVscodeApi`. Test seam: window.TomReloadBanner {html, render}.
(function () {
    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    var MARK = {
        parked: { icon: '✓', text: 'parked' },
        asking: { icon: '?', text: 'waiting in an ask' },
        waiting: { icon: '⏸', text: 'waiting (tomAi_waitFor)' },
        working: { icon: '…', text: 'working: told to park' },
        stillWorking: { icon: '!', text: 'still working' }
    };

    function windowState(w) {
        if (w.state === 'ready') { return 'ready'; }
        if (w.state === 'noAnswer') { return 'no answer'; }
        return 'preparing (' + w.parked + ' of ' + w.total + ' parked)';
    }

    /** The banner's HTML for `model` ('' for none). */
    function html(model) {
        if (!model) { return ''; }
        var out = '<div class="trb trb-' + esc(model.state) + '" role="status" data-round="' + esc(model.roundId) + '">';
        out += '<div class="trb-head"><span class="trb-icon">⟳</span> <strong class="trb-title">' + esc(model.title) + '</strong>'
            + ' <span class="trb-text">' + esc(model.text) + '</span>';
        out += '<span class="trb-actions">';
        if (model.state === 'ready') {
            out += '<button type="button" class="trb-reload primary" data-reload-action="reload" title="Reload this window: its parked prompts go on where they left off">Reload Window</button>';
        }
        if (model.starter) {
            out += '<button type="button" class="trb-cancel" data-reload-action="cancel" title="End the preparation in every window: the parked prompts go on, the runs resume">Cancel</button>';
        }
        out += '<button type="button" class="trb-cancel-here" data-reload-action="cancelHere" title="End the preparation in this window only: its parked prompts go on, its runs resume">Cancel here</button>';
        out += '</span></div>';
        var prompts = model.prompts || [];
        if (prompts.length) {
            out += '<ul class="trb-prompts">';
            prompts.forEach(function (p) {
                var m = MARK[p.mark] || MARK.working;
                out += '<li class="trb-prompt mark-' + esc(p.mark) + '" data-prompt-id="' + esc(p.id) + '">'
                    + '<span class="trb-mark" title="' + esc(m.text) + '">' + esc(m.icon) + '</span> '
                    + '<span class="trb-where">' + esc(p.run) + ' / ' + esc(p.session) + (p.kind === 'chat' ? ' (chat)' : '') + '</span> '
                    + '<span class="trb-what">' + esc(p.title) + '</span> '
                    + '<span class="trb-state">' + esc(m.text) + '</span>'
                    + (p.note ? '<div class="trb-note">' + esc(p.note) + '</div>' : '')
                    + '</li>';
            });
            out += '</ul>';
        }
        if (model.windows) {
            out += '<div class="trb-windows">';
            out += model.allReady
                ? '<div class="trb-all-ready">All windows ready for reload</div>'
                : '<div class="trb-windows-title">The windows of the round</div>';
            out += '<ul class="trb-window-list">';
            model.windows.forEach(function (w) {
                out += '<li class="trb-window state-' + esc(w.state) + '" data-window="' + esc(w.windowId) + '">'
                    + '<span class="trb-window-quest">' + esc(w.quest) + (w.starter ? ' (this window)' : '') + '</span> '
                    + '<span class="trb-window-state">' + esc(windowState(w)) + '</span></li>';
            });
            out += '</ul></div>';
        }
        return out + '</div>';
    }

    function host() {
        var el = document.getElementById('tomReloadBanner');
        if (!el) {
            el = document.createElement('div');
            el.id = 'tomReloadBanner';
            document.body.insertBefore(el, document.body.firstChild);
        }
        return el;
    }

    /** Draw `model` (null / undefined: the banner hidden). */
    function render(model) {
        var el = host();
        el.innerHTML = html(model);
        el.hidden = !model;
    }

    window.addEventListener('message', function (e) {
        var m = e.data;
        if (m && m.type === 'reloadBanner') { render(m.banner); }
    });

    document.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-reload-action]') : null;
        if (!b) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        var message = { type: 'reloadBannerAction', action: b.getAttribute('data-reload-action') };
        if (typeof window.reloadBannerPost === 'function') { window.reloadBannerPost(message); return; }
        if (window.__tomVscodeApi) { window.__tomVscodeApi.postMessage(message); }
    }, true);

    window.TomReloadBanner = { html: html, render: render };
})();
