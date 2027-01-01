// @ts-nocheck
// Rebuilding a part of a page without interrupting the user's typing (qafocus1). A page that rebuilds a section on
// every refresh (an innerHTML from new data: a trail write, a notification, a timer) calls
// `window.TomKeepTyping.keep(container, rebuild)` around it: the text field that has the focus in the section is the
// very element the page shows afterwards — kept where it is, or put back in place of the field the rebuild made for it
// — with its text as typed (never reset or trimmed), its caret and selection and its scroll, and it has the focus again.
// The field the rebuild made for it is found by its key (`data-key-attrs`: the attributes that name a field, most
// specific first, then `id`), else by its place in the section (the same child path, the same tag). A field the
// rebuild no longer makes is left out. Used by the Q&A editor (media/qaPanel/main.js) and the Prompt Queue editor
// (media/queueEditor/main.js).
(function () {
    var DEFAULT_KEYS = ['data-dec-field', 'data-block-text', 'data-user-text', 'id'];

    function isTextField(el) {
        if (!el || !el.tagName) { return false; }
        var tag = el.tagName.toLowerCase();
        return tag === 'textarea' || (tag === 'input' && /^(text|search|)$/.test((el.getAttribute('type') || '').toLowerCase()));
    }

    function cssEscape(s) {
        return String(s).replace(/([^\w-])/g, '\\$1');
    }

    /** A selector naming `el` by its first key attribute; null when it has none. */
    function keySelector(el, keys) {
        for (var i = 0; i < keys.length; i++) {
            var name = keys[i];
            if (!el.hasAttribute(name)) { continue; }
            var value = el.getAttribute(name);
            if (name === 'id') { return value ? el.tagName.toLowerCase() + '#' + cssEscape(value) : null; }
            return el.tagName.toLowerCase() + '[' + name + (value ? '="' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"' : '') + ']';
        }
        return null;
    }

    /** The child indices from `container` down to `el`. */
    function pathOf(container, el) {
        var path = [];
        for (var n = el; n && n !== container; n = n.parentNode) {
            var parent = n.parentNode;
            if (!parent) { return null; }
            path.unshift(Array.prototype.indexOf.call(parent.children, n));
        }
        return path;
    }

    function atPath(container, path) {
        var n = container;
        for (var i = 0; i < path.length && n; i++) { n = n.children[path[i]]; }
        return n || null;
    }

    /** The focused text field of `container` and where it is (before a rebuild); null when none has the focus. */
    function capture(container, keys) {
        var el = document.activeElement;
        if (!isTextField(el) || !container.contains(el)) { return null; }
        return {
            el: el, selector: keySelector(el, keys), path: pathOf(container, el), tag: el.tagName,
            value: el.value, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection, scrollTop: el.scrollTop,
        };
    }

    /** Put the captured field back (after a rebuild); answers whether it is on the page with the focus. */
    function restore(container, saved) {
        if (!saved) { return false; }
        var el = saved.el;
        if (!container.contains(el)) {
            var twin = saved.selector ? container.querySelector(saved.selector) : null;
            if (!twin && saved.path) {
                var at = atPath(container, saved.path);
                twin = at && at.tagName === saved.tag && !at.hasAttribute('id') ? at : null;
            }
            if (!twin || !twin.parentNode) { return false; }
            twin.parentNode.replaceChild(el, twin);
        }
        if (el.value !== saved.value) { el.value = saved.value; }
        if (document.activeElement !== el) { el.focus({ preventScroll: true }); }
        try { el.setSelectionRange(saved.start, saved.end, saved.direction || 'none'); } catch (e) { /* no selection on this field */ }
        el.scrollTop = saved.scrollTop;
        return true;
    }

    /** Rebuild `container` with `rebuild` without interrupting typing in it (see the file comment). */
    function keep(container, rebuild, keys) {
        var saved = container ? capture(container, keys || DEFAULT_KEYS) : null;
        rebuild();
        if (saved) { restore(container, saved); }
    }

    window.TomKeepTyping = { keep: keep, capture: capture, restore: restore, isTextField: isTextField };
})();
