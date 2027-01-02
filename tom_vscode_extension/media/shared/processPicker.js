// @ts-check
/* The two-level process picker (collab_execution part categories, DP-802): one shared component for every place that
 * picks a process — the process editor's list now; the work-type pickers, the queue editor's process field, the
 * release-todo queuing dialog, Create run and the issue views later.
 *
 * Classic script: it publishes `window.TomProcessPicker`; the page's own script calls it.
 *
 * A process, as the hosts send it: { id, name, categories: string[], group?: string, valid?: boolean }.
 *
 * - A picker spanning categories (no `category`) shows the categories first, each with its processes; a process
 *   with several categories is in each. Known categories come in their order, the others (x-…) after them by name.
 * - A picker bound to one category shows only that category's processes: the author's groups first, where any is
 *   set (each a section, by name), and the processes without a group listed directly after them; a category in which
 *   no process has a group is one flat list.
 *
 * {@link tree} computes that structure (pure); {@link html} draws it with the page's own row renderer, sections as
 * <details> (folded state by key in `open`), so the page keeps its click handling on the rows. */

(function () {
    /** The categories in their order (utils/processDefinition.ts PROCESS_CATEGORIES). */
    var CATEGORIES = ['todo-execution', 'queued-prompt-execution', 'chat-prompt-execution', 'issue-acceptance',
        'release-master', 'quest-master', 'quest-keeper', 'planning', 'user-process', 'deployment', 'other'];

    /**
     * @typedef {{ id: string, name?: string, categories?: string[], group?: string }} PickerProcess
     * @typedef {{ key: string, label: string, items: PickerProcess[] }} PickerSection
     * @typedef {{ kind: 'sections' | 'flat', sections: PickerSection[], loose: PickerProcess[] }} PickerTree
     */

    /** @param {unknown} s */
    function esc(s) {
        return String(s === undefined || s === null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /** @param {PickerProcess} p */
    function categoriesOf(p) { return p.categories && p.categories.length ? p.categories : ['other']; }

    /** @param {string} a @param {string} b */
    function byCategory(a, b) {
        var ia = CATEGORIES.indexOf(a);
        var ib = CATEGORIES.indexOf(b);
        if (ia >= 0 || ib >= 0) { return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib); }
        return a < b ? -1 : a > b ? 1 : 0;
    }

    /**
     * The picker's levels for `processes` (in the order the caller wants them within a section).
     * @param {PickerProcess[]} processes
     * @param {{ category?: string }} [opts]
     * @returns {PickerTree}
     */
    function tree(processes, opts) {
        var category = opts && opts.category;
        if (!category) {
            /** @type {Record<string, PickerProcess[]>} */
            var by = {};
            processes.forEach(function (p) {
                categoriesOf(p).forEach(function (c) { (by[c] = by[c] || []).push(p); });
            });
            return {
                kind: 'sections',
                sections: Object.keys(by).sort(byCategory).map(function (c) { return { key: c, label: c, items: by[c] }; }),
                loose: [],
            };
        }
        var bound = category;
        var mine = processes.filter(function (p) { return categoriesOf(p).indexOf(bound) >= 0; });
        /** @type {Record<string, PickerProcess[]>} */
        var groups = {};
        /** @type {PickerProcess[]} */
        var loose = [];
        mine.forEach(function (p) {
            if (p.group) { (groups[p.group] = groups[p.group] || []).push(p); } else { loose.push(p); }
        });
        var names = Object.keys(groups).sort();
        if (!names.length) { return { kind: 'flat', sections: [], loose: mine }; }
        return { kind: 'sections', sections: names.map(function (g) { return { key: g, label: g, items: groups[g] }; }), loose: loose };
    }

    /**
     * The tree as HTML: each section a <details class="tom-pp-section" data-section="key"> with its rows, then the
     * loose rows. `row(p)` draws one process (the page's own row, e.g. an <li>); `open[key] === false` folds a section.
     * @param {PickerTree} t
     * @param {(p: PickerProcess) => string} row
     * @param {{ open?: Record<string, boolean>, empty?: string }} [opts]
     */
    function html(t, row, opts) {
        var open = (opts && opts.open) || {};
        var sections = t.sections.map(function (s) {
            return '<li class="tom-pp-wrap"><details class="tom-pp-section" data-section="' + esc(s.key) + '"' + (open[s.key] === false ? '' : ' open') + '>'
                + '<summary class="tom-pp-head"><span class="tom-pp-label">' + esc(s.label) + '</span> <span class="tom-pp-count">' + s.items.length + '</span></summary>'
                + '<ul class="tom-pp-items">' + s.items.map(row).join('') + '</ul></details></li>';
        }).join('');
        var rows = sections + t.loose.map(row).join('');
        return rows || '<li class="muted">' + esc((opts && opts.empty) || 'No processes.') + '</li>';
    }

    /** @type {any} */ (window).TomProcessPicker = { tree: tree, html: html, categories: CATEGORIES };
})();
