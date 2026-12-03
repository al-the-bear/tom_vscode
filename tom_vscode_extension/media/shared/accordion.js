// @ts-nocheck
// The bottom-panel accordion — the one implementation every accordion panel uses: @CHAT (media/chatPanel/main.js,
// which loads this file first) and every panel built with handlers/accordionPanel.ts (@WS, the quest todo panel,
// minimal mode; getAccordionScript inlines it before media/accordionPanel/main.js). A new bottom panel creates one
// with tomAccordion({...}) the same way.
//
// Behaviour (tomAccordion):
//   - A click on a section's header opens or closes it — a pinned section too.
//   - Opening a section closes every open section that is not pinned; a pinned section stays open when another
//     opens. The last open section stays open (a click on it does nothing).
//   - The pin button pins or unpins a section; pinning a closed section opens it.
//   - The state ({expanded, pinned}) is the page's object, changed in place; the page persists it (its save
//     callback merges into vscode.getState(), which section fragments share).
//
// Widths: the open sections share the width equally — the CSS gives every `.accordion-section.expanded`
// `flex: 1 1 0` (media/shared/accordion.css) — and a drag on the handle between two of them shifts width between
// those two only, as flex-grow ratios (the others keep their share, the proportions follow a resize of the panel).
// Whenever the set of open sections changes (open, close, pin, unpin, restore) every section's inline flex is
// cleared, so all open sections are back to equal shares.
//
// Classic script: the declarations are globals the pages call.
/* exported tomAccordion, accordionResetShares, accordionUpdateResizeHandles, accordionStartResize, ACCORDION_MIN_SECTION_PX */

/**
 * One accordion over `opts.container` (an element; its contents are replaced on the first render).
 *
 * - `sections`: `[{id, icon, title}]` (`icon` is HTML);
 * - `state`: `{expanded: [], pinned: []}`, changed in place;
 * - `content(id)`: a section's body HTML;
 * - `extraHtml()`: HTML after the sections (optional, e.g. an overlay of the panel);
 * - `save()`: persist `state` (called after every change);
 * - `onRender(initial)`: after every render (`initial` the first one, after which the DOM is kept and only classes
 *   change).
 *
 * Answers `{isExpanded, isPinned, toggleSection, togglePin, render, updateResizeHandles}`.
 */
function tomAccordion(opts) {
    var state = opts.state;
    var rendered = false;
    /** The open sections at the last render (`a|b`): a change resets the widths to equal shares. */
    var openKey = '';

    function isExpanded(id) { return state.expanded.indexOf(id) >= 0; }
    function isPinned(id) { return state.pinned.indexOf(id) >= 0; }
    function openIds() { return opts.sections.filter(function (s) { return isExpanded(s.id); }).map(function (s) { return s.id; }); }

    function changed() {
        if (typeof opts.save === 'function') { opts.save(); }
        render();
    }

    /** A header click: open or close the section (a pinned one too); the last open one stays open. */
    function toggleSection(id) {
        if (isExpanded(id)) {
            var rest = state.expanded.filter(function (s) { return s !== id; });
            if (!rest.length) { return; }
            state.expanded.splice(0, state.expanded.length);
            rest.forEach(function (s) { state.expanded.push(s); });
        } else {
            var keep = state.expanded.filter(function (s) { return isPinned(s); });
            state.expanded.splice(0, state.expanded.length);
            keep.forEach(function (s) { state.expanded.push(s); });
            state.expanded.push(id);
        }
        changed();
    }

    /** The pin button: pin or unpin; pinning a closed section opens it. */
    function togglePin(id) {
        var idx = state.pinned.indexOf(id);
        if (idx >= 0) {
            state.pinned.splice(idx, 1);
        } else {
            state.pinned.push(id);
            if (!isExpanded(id)) { state.expanded.push(id); }
        }
        changed();
    }

    function headerHtml(sec, pin) {
        return '<div class="header-expanded" data-toggle="' + sec.id + '"><span class="arrow"><span class="codicon codicon-chevron-right"></span></span>'
            + '<span class="icon">' + sec.icon + '</span><span class="title">' + sec.title + '</span>'
            + '<button class="pin-btn ' + (pin ? 'pinned' : '') + '" data-pin="' + sec.id + '" title="' + (pin ? 'Unpin' : 'Pin') + '"><span class="codicon ' + (pin ? 'codicon-pinned' : 'codicon-pin') + '"></span></button></div>'
            + '<div class="header-collapsed" data-toggle="' + sec.id + '"><span class="arrow"><span class="codicon codicon-chevron-down"></span></span>'
            + '<span class="icon">' + sec.icon + '</span><span class="title">' + sec.title + '</span></div>';
    }

    /** The first render builds the DOM; later ones change classes and pin buttons only (the content DOM is kept). */
    function render() {
        var container = opts.container;
        if (!container) { return; }
        if (!rendered) {
            var html = '';
            opts.sections.forEach(function (sec) {
                html += '<div class="accordion-section ' + (isExpanded(sec.id) ? 'expanded' : 'collapsed') + '" data-section="' + sec.id + '">'
                    + headerHtml(sec, isPinned(sec.id))
                    + '<div class="section-content">' + opts.content(sec.id) + '</div></div>';
            });
            if (typeof opts.extraHtml === 'function') { html += opts.extraHtml(); }
            container.innerHTML = html;
            rendered = true;
            openKey = openIds().join('|');
            // Header clicks, delegated: the pin button first (it sits in the header), then the header.
            container.addEventListener('click', function (e) {
                var t = e.target;
                if (!t || !t.closest) { return; }
                var pinEl = t.closest('[data-pin]');
                if (pinEl && container.contains(pinEl)) { e.stopPropagation(); togglePin(pinEl.getAttribute('data-pin')); return; }
                var toggleEl = t.closest('[data-toggle]');
                if (toggleEl && container.contains(toggleEl)) { toggleSection(toggleEl.getAttribute('data-toggle')); }
            });
            updateResizeHandles();
            if (typeof opts.onRender === 'function') { opts.onRender(true); }
            return;
        }
        opts.sections.forEach(function (sec) {
            var el = container.querySelector('[data-section="' + sec.id + '"]');
            if (!el) { return; }
            var exp = isExpanded(sec.id);
            var pin = isPinned(sec.id);
            el.classList.toggle('expanded', exp);
            el.classList.toggle('collapsed', !exp);
            var pinBtn = el.querySelector('[data-pin="' + sec.id + '"]');
            if (pinBtn) {
                pinBtn.classList.toggle('pinned', pin);
                pinBtn.title = pin ? 'Unpin' : 'Pin';
                var icon = pinBtn.querySelector('.codicon');
                if (icon) {
                    icon.classList.remove('codicon-pin', 'codicon-pinned');
                    icon.classList.add(pin ? 'codicon-pinned' : 'codicon-pin');
                }
            }
        });
        var key = openIds().join('|');
        if (key !== openKey) { accordionResetShares(container); }
        openKey = key;
        updateResizeHandles();
        if (typeof opts.onRender === 'function') { opts.onRender(false); }
    }

    function updateResizeHandles() {
        accordionUpdateResizeHandles(opts.container, openIds());
    }

    return { isExpanded: isExpanded, isPinned: isPinned, toggleSection: toggleSection, togglePin: togglePin, render: render, updateResizeHandles: updateResizeHandles };
}

/** The narrowest an open section gets (the CSS floor is the same). */
var ACCORDION_MIN_SECTION_PX = 120;

/** Every section back to the CSS widths: the open ones share the width equally. */
function accordionResetShares(container) {
    if (!container) { return; }
    container.querySelectorAll('.accordion-section').forEach(function (el) { el.style.flex = ''; });
}

/** The resize handles between adjacent open sections (`expandedIds` in their order), the old ones removed. */
function accordionUpdateResizeHandles(container, expandedIds) {
    if (!container) { return; }
    container.querySelectorAll('.resize-handle').forEach(function (h) { h.remove(); });
    for (var i = 1; i < expandedIds.length; i++) {
        var rightEl = container.querySelector('[data-section="' + expandedIds[i] + '"]');
        if (!rightEl) { continue; }
        var handle = document.createElement('div');
        handle.className = 'resize-handle';
        handle.dataset.resizeLeft = expandedIds[i - 1];
        handle.dataset.resizeRight = expandedIds[i];
        container.insertBefore(handle, rightEl);
        handle.addEventListener('mousedown', function (e) { accordionStartResize(e, this); });
    }
}

/** A section's flex-grow now: its inline one after a drag, else the CSS's 1. */
function accordionGrowOf(el) {
    var g = parseFloat(el.style.flexGrow);
    return isFinite(g) && g > 0 ? g : 1;
}

/**
 * A drag on the handle between two open sections: the width moves between those two (each at least
 * {@link ACCORDION_MIN_SECTION_PX}), written as flex-grow ratios over a zero basis, so the other sections keep their
 * share. A drag starts after a few pixels (a click on the handle changes nothing).
 */
function accordionStartResize(e, handle) {
    e.preventDefault();
    var leftEl = document.querySelector('[data-section="' + handle.dataset.resizeLeft + '"]');
    var rightEl = document.querySelector('[data-section="' + handle.dataset.resizeRight + '"]');
    if (!leftEl || !rightEl) { return; }
    var startX = e.clientX;
    var leftWidth = leftEl.offsetWidth;
    var rightWidth = rightEl.offsetWidth;
    var total = leftWidth + rightWidth;
    var growSum = accordionGrowOf(leftEl) + accordionGrowOf(rightEl);
    var dragStarted = false;
    function onMove(ev) {
        var dx = ev.clientX - startX;
        if (!dragStarted) { if (Math.abs(dx) < 5) { return; } dragStarted = true; handle.classList.add('dragging'); }
        if (total <= 0) { return; }
        var floor = Math.min(ACCORDION_MIN_SECTION_PX, total / 2);
        var left = Math.max(floor, Math.min(total - floor, leftWidth + dx));
        leftEl.style.flex = (growSum * left / total) + ' 1 0px';
        rightEl.style.flex = (growSum * (total - left) / total) + ' 1 0px';
    }
    function onUp() {
        if (dragStarted) { handle.classList.remove('dragging'); }
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
}
