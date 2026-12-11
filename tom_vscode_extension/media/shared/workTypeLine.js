// @ts-check
/* The work-type line of a run (collab_execution 05_cex3): one shared component for the Prompt Queue editor's run tabs,
 * RUNS and the PROCESS view's run header. Three label/picker buttons — Todo, Queued prompt, Chat prompt — each with
 * its value and where it comes from (run, quest, default, group, predefined); a lock icon when the run is locked
 * (read-only: a release lane, a run following a user-led process), a warning icon on a value that does not fit.
 *
 * Classic script: it publishes `window.TomWorkTypeLine`. The host sends the line as handlers/workTypeLineHost.ts
 * builds it ({run, fields: [{category, label, value, source, invalid?}], locked?}); a click posts
 * `{type: 'pickWorkType', run, category}` and the host opens its two-level picker. */

(function () {
    /** @param {unknown} s */
    function esc(s) {
        return String(s === undefined || s === null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /**
     * @typedef {{ category: string, label: string, value: string, source: string, invalid?: string, free?: boolean }} WorkTypeField
     * @typedef {{ run: string, fields: WorkTypeField[], locked?: string, note?: string, mode?: string }} WorkTypeLine
     */

    /**
     * The line's HTML; '' without a line.
     * @param {WorkTypeLine | undefined | null} line
     */
    function html(line) {
        if (!line || !line.fields || !line.fields.length) { return ''; }
        var locked = !!line.locked;
        var parts = line.fields.map(function (f) {
            // The deputy (07_cex4) stays settable on a locked line (`free`).
            var fieldLocked = locked && !f.free;
            var title = (f.category === 'deputy' ? 'Deputy of run ' + line.run + ' (who answers the asks of its queued processes when you do not)' : f.label + ' work type of run ' + line.run)
                + ': ' + f.value + ' (from the ' + f.source + ')'
                + (f.invalid ? ' — does not fit: ' + f.invalid : '')
                + (fieldLocked ? ' — locked: ' + line.locked : ' — click to change it (the run or the quest, then the value)');
            return '<button type="button" class="wt-field' + (f.invalid ? ' wt-invalid' : '') + '"'
                + ' data-wt-run="' + esc(line.run) + '" data-wt-category="' + esc(f.category) + '"'
                + (fieldLocked ? ' disabled aria-disabled="true"' : '')
                + ' title="' + esc(title) + '">'
                + '<span class="wt-label">' + esc(f.label) + '</span>'
                + '<span class="wt-value">'
                + (f.invalid ? '<span class="codicon codicon-warning wt-warning" aria-label="does not fit"></span>' : '')
                + esc(f.value) + ' <span class="wt-source">(' + esc(f.source) + ')</span></span>'
                + '</button>';
        });
        return '<div class="wt-line" data-wt-run="' + esc(line.run) + '">'
            + '<span class="wt-heading"' + (line.note ? ' title="' + esc(line.note) + '"' : '') + '>Work type'
            + (line.note ? ' <span class="codicon codicon-info wt-note" aria-label="' + esc(line.note) + '"></span>' : '')
            + (locked ? ' <span class="codicon codicon-lock wt-lock" title="' + esc(line.locked) + '" aria-label="locked"></span>' : '')
            + '</span>' + parts.join('')
            // The quest's revisioning mode (06_cex1): the todo processes offered work in it.
            + (line.mode ? '<span class="wt-mode" title="The quest\'s revisioning mode: the todo processes offered work in it (change it in @TOM QUEST or with tomAi_setRevisioningMode)">'
                + '<span class="codicon codicon-git-branch"></span> ' + esc(line.mode) + '</span>' : '')
            + '</div>';
    }

    /**
     * Post `pickWorkType` on a click of a line's button inside `root` (once per root).
     * @param {Element | null} root
     * @param {(msg: { type: string, run: string, category: string }) => void} post
     */
    function bind(root, post) {
        if (!root || /** @type {HTMLElement} */ (root).dataset.wtBound) { return; }
        /** @type {HTMLElement} */ (root).dataset.wtBound = '1';
        root.addEventListener('click', function (e) {
            var t = /** @type {Element | null} */ (e.target);
            var btn = t && t.closest ? t.closest('.wt-field') : null;
            if (!btn || /** @type {HTMLButtonElement} */ (btn).disabled) { return; }
            e.preventDefault();
            e.stopPropagation();
            var b = /** @type {HTMLElement} */ (btn);
            post({ type: 'pickWorkType', run: b.dataset.wtRun || '', category: b.dataset.wtCategory || '' });
        });
    }

    /** @type {any} */ (window).TomWorkTypeLine = { html: html, bind: bind };
})();
