// @ts-nocheck
// The bottom-panel accordion's widths (vscimpb153): the open sections share the width equally — the CSS gives every
// `.accordion-section.expanded` `flex: 1 1 0` (media/shared/accordion.css) — and a drag on the handle between two of
// them shifts width between those two only, as flex-grow ratios (the others keep their share, the proportions follow
// a resize of the panel). Whenever the set of open sections changes (open, close, pin, unpin, restore) every section's
// inline flex is cleared, so all open sections are back to equal shares.
//
// One copy for every accordion: the generic accordion panel (media/accordionPanel/main.js, inlined by
// handlers/accordionPanel.ts after this file) and the @CHAT panel (media/chatPanel/main.js, which loads it first).
// Classic script: the declarations are globals the pages call.
/* exported accordionResetShares, accordionUpdateResizeHandles, accordionStartResize, ACCORDION_MIN_SECTION_PX */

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
