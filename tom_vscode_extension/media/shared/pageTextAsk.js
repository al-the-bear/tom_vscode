// @ts-nocheck
// A text asked in the page itself (qmtextarea1; the host's side: src/handlers/pageTextAsk.ts): a `pageTextAsk`
// message {id, title, prompt, placeholder, value} opens a dialog over the page with a text area — the quest master's
// instruction of a Send to quest master. Send (or Ctrl/Cmd+Enter) answers `pageTextAnswer` {id, value}; Cancel (or
// Escape) answers {id, cancelled: true}. Empty is an answer too (the entry alone). It posts through
// `window.pageTextAskPost`, else the page's `window.__tomVscodeApi`. Test seam: window.TomPageTextAsk {open, close}.
(function () {
    var current = null;

    function post(m) {
        if (typeof window.pageTextAskPost === 'function') { window.pageTextAskPost(m); return; }
        if (window.__tomVscodeApi) { window.__tomVscodeApi.postMessage(m); }
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    function close() {
        if (current) { current.root.remove(); current = null; }
    }

    function answer(cancel) {
        if (!current) { return; }
        var id = current.id;
        var value = current.area.value;
        close();
        post(cancel ? { type: 'pageTextAnswer', id: id, cancelled: true } : { type: 'pageTextAnswer', id: id, value: value });
    }

    /** Open the dialog for request `r` (an open one is answered cancelled first). */
    function open(r) {
        if (current) { answer(true); }
        var root = el('div', 'pta-backdrop');
        root.id = 'tomPageTextAsk';
        var box = el('div', 'pta-dialog');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.appendChild(el('div', 'pta-title', r.title || ''));
        if (r.prompt) { box.appendChild(el('div', 'pta-prompt', r.prompt)); }
        var area = el('textarea', 'pta-text');
        area.rows = 6;
        area.value = r.value || '';
        if (r.placeholder) { area.placeholder = r.placeholder; }
        area.setAttribute('aria-label', r.title || 'Text');
        box.appendChild(area);
        var bar = el('div', 'pta-bar');
        var send = el('button', 'pta-send primary', 'Send');
        send.type = 'button';
        send.title = 'Send (Ctrl+Enter); empty sends the entry alone';
        var cancel = el('button', 'pta-cancel', 'Cancel');
        cancel.type = 'button';
        cancel.title = 'Send nothing (Escape)';
        bar.appendChild(send);
        bar.appendChild(cancel);
        box.appendChild(bar);
        root.appendChild(box);
        document.body.appendChild(root);
        current = { id: r.id, root: root, area: area };
        send.addEventListener('click', function () { answer(false); });
        cancel.addEventListener('click', function () { answer(true); });
        area.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') { e.preventDefault(); answer(true); return; }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); answer(false); }
        });
        area.focus();
    }

    window.addEventListener('message', function (e) {
        var m = e.data;
        if (m && m.type === 'pageTextAsk' && m.id) { open(m); }
    });

    window.TomPageTextAsk = { open: open, close: close };
})();
