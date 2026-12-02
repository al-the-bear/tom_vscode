// @ts-nocheck
// The window-front icon of an entry (vscimpb172): @TOM INFO's USER NOTIFICATIONS,
// NOTIFICATIONS and RUNS draw an entry's icon with windowFrontIconHtml. Another
// window's entry: a button that brings that window to the front (the host opens
// its workspace again, handlers/windowFront.ts); one of a window that is gone:
// the icon disabled, saying so; this window's: the plain icon. A click on the
// icon posts `bringToFront` and stops there, so the entry's own click (its
// details) does not run; a click on the entry's text still shows the details.
// Classic script: the declarations are globals the pages' main.js call; the
// page sets `window.windowFrontPost` to its postMessage.
/* exported windowFrontIconHtml */

/**
 * The icon of an entry of window `windowId`.
 * @param {{ icon: string, iconClass?: string, windowId: string, thisWindow: string, frontable: string[], label?: string }} o
 *   `icon`: the codicon name; `iconClass`: extra classes of the icon; `frontable`: the windows the host can bring to the
 *   front (alive, their workspace known); `label`: the window's name in the tooltip (its quest).
 * @returns {string}
 */
function windowFrontIconHtml(o) {
    var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
    var cls = 'codicon codicon-' + esc(o.icon) + (o.iconClass ? ' ' + esc(o.iconClass) : '');
    var name = o.label || o.windowId;
    if (!o.windowId || o.windowId === o.thisWindow) {
        return '<span class="' + cls + ' win-front-self" title="From this window"></span>';
    }
    if ((o.frontable || []).indexOf(o.windowId) < 0) {
        return '<button type="button" class="win-front" disabled data-front-gone="' + esc(o.windowId) + '" title="' + esc('The window of ' + name + ' is gone (closed, or not answering): it cannot be brought to the front') + '"><span class="' + cls + '"></span></button>';
    }
    return '<button type="button" class="win-front" data-front-window="' + esc(o.windowId) + '" title="' + esc('Bring the window of ' + name + ' to the front (a click on the text shows the details)') + '"><span class="' + cls + '"></span></button>';
}

// One listener for every page, in the capture phase: it runs before the page's own click handlers.
document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('.win-front') : null;
    if (!btn) { return; }
    ev.stopPropagation();
    ev.preventDefault();
    var id = btn.getAttribute('data-front-window');
    if (!id || btn.disabled || typeof window.windowFrontPost !== 'function') { return; }
    window.windowFrontPost({ type: 'bringToFront', windowId: id });
}, true);
