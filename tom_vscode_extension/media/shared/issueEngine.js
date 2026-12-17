// @ts-nocheck
/*
 * The issue panel engine's webview side (collab_execution 11_cex1; its host side is src/utils/issueViewEngine.ts):
 * what the issue views (INCOMING ISSUES, ACCEPTED ISSUES, ISSUE VERIFICATION) share.
 *
 *   TomIssueEngine.create(root, options) -> engine
 *     options.facets        [{ key, label, order? }]: the multi-select filter's facets
 *     options.valueOf       (row, facetKey) -> value | [values]
 *     options.searchFields  (row) -> [text, ...]: what the search box looks in
 *     options.renderRow     (row) -> html: one row (escape with TomIssueEngine.esc)
 *     options.greyedFacet   the facet whose greyed values (repositories that could not be read) show greyed
 *     options.empty         html shown when no row passes
 *     options.toolbarHtml   html added to the toolbar (the view's own buttons)
 *   engine.setRows(rows), engine.setGreyed([{ key, error }]), engine.setNote(html), engine.filter(), engine.query()
 *
 * The filter: per facet a checklist of its values with their counts; a facet without a tick lets every row pass, a row
 * passes when each ticked facet holds its value. The search box narrows on every word (any case). Below 340 px the
 * root gets `ie-narrow`: the toolbar wraps and rows stack. Every interaction is wired with addEventListener (the
 * loader's nonce-only CSP); nothing here posts to the host.
 */
(function (global) {
    'use strict';

    function esc(s) {
        return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function valuesOf(options, row, facet) {
        var v = options.valueOf(row, facet);
        if (v === undefined || v === null) { return ['']; }
        return Array.isArray(v) ? v : [v];
    }

    /** Whether `row` passes `filter` ({ facet: [values] }). */
    function matches(options, row, filter) {
        var keys = Object.keys(filter);
        for (var i = 0; i < keys.length; i++) {
            var chosen = filter[keys[i]];
            if (!chosen || !chosen.length) { continue; }
            var vals = valuesOf(options, row, keys[i]);
            var hit = false;
            for (var j = 0; j < vals.length; j++) { if (chosen.indexOf(vals[j]) >= 0) { hit = true; break; } }
            if (!hit) { return false; }
        }
        return true;
    }

    /** Whether every word of `query` is in the row's search fields. */
    function searched(options, row, query) {
        var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
        if (!words.length) { return true; }
        var text = (options.searchFields ? options.searchFields(row) : []).filter(function (f) { return typeof f === 'string'; }).join('\n').toLowerCase();
        return words.every(function (w) { return text.indexOf(w) >= 0; });
    }

    function create(root, options) {
        var rows = [];
        var filter = {};
        var query = '';
        var greyed = {};
        var note = '';
        var openFacet = null;

        root.classList.add('ie-root');
        root.innerHTML = '<div class="ie-toolbar">'
            + '<input class="ie-search" type="search" placeholder="Search">'
            + '<span class="ie-facets"></span>'
            + (options.toolbarHtml || '')
            + '</div><div class="ie-popover" hidden></div><div class="ie-note"></div><div class="ie-list"></div>';
        var search = root.querySelector('.ie-search');
        var facetsEl = root.querySelector('.ie-facets');
        var popover = root.querySelector('.ie-popover');
        var noteEl = root.querySelector('.ie-note');
        var list = root.querySelector('.ie-list');
        var timer = null;

        search.addEventListener('input', function () {
            if (timer) { clearTimeout(timer); }
            timer = setTimeout(function () { timer = null; query = search.value; renderList(); }, 150);
        });

        function counts(facet) {
            var c = {};
            rows.forEach(function (r) { valuesOf(options, r, facet.key).forEach(function (v) { c[v] = (c[v] || 0) + 1; }); });
            var keys = Object.keys(c);
            Object.keys(greyed).forEach(function (g) { if (facet.key === options.greyedFacet && keys.indexOf(g) < 0) { keys.push(g); c[g] = 0; } });
            var order = facet.order || [];
            keys.sort(function (a, b) {
                var ra = order.indexOf(a); var rb = order.indexOf(b);
                ra = ra < 0 ? order.length : ra; rb = rb < 0 ? order.length : rb;
                return ra - rb || a.localeCompare(b);
            });
            return keys.map(function (k) { return { value: k, count: c[k] }; });
        }

        function renderFacets() {
            facetsEl.innerHTML = (options.facets || []).map(function (f) {
                var n = (filter[f.key] || []).length;
                return '<button class="ie-facet' + (n ? ' on' : '') + '" data-facet="' + esc(f.key) + '">' + esc(f.label) + (n ? ' (' + n + ')' : '') + ' ▾</button>';
            }).join('');
        }

        function renderPopover() {
            if (!openFacet) { popover.hidden = true; popover.innerHTML = ''; return; }
            var f = (options.facets || []).filter(function (x) { return x.key === openFacet; })[0];
            if (!f) { popover.hidden = true; return; }
            var chosen = filter[f.key] || [];
            popover.hidden = false;
            popover.innerHTML = '<div class="ie-pop-head"><b>' + esc(f.label) + '</b><button class="ie-clear" data-clear="' + esc(f.key) + '">Clear</button></div>'
                + counts(f).map(function (v) {
                    var g = f.key === options.greyedFacet && greyed[v.value] !== undefined;
                    return '<label class="ie-option' + (g ? ' ie-greyed' : '') + '"' + (g ? ' title="' + esc(greyed[v.value]) + '"' : '') + '>'
                        + '<input type="checkbox" data-value="' + esc(v.value) + '"' + (chosen.indexOf(v.value) >= 0 ? ' checked' : '') + '> '
                        + esc(v.value || '(none)') + ' <span class="ie-count">' + v.count + '</span></label>';
                }).join('');
        }

        facetsEl.addEventListener('click', function (ev) {
            var b = ev.target.closest('button[data-facet]');
            if (!b) { return; }
            var k = b.getAttribute('data-facet');
            openFacet = openFacet === k ? null : k;
            renderPopover();
        });
        popover.addEventListener('change', function (ev) {
            var box = ev.target.closest('input[data-value]');
            if (!box || !openFacet) { return; }
            var v = box.getAttribute('data-value');
            var chosen = (filter[openFacet] || []).filter(function (x) { return x !== v; });
            if (box.checked) { chosen.push(v); }
            filter[openFacet] = chosen;
            renderFacets();
            renderList();
        });
        popover.addEventListener('click', function (ev) {
            var c = ev.target.closest('button[data-clear]');
            if (!c) { return; }
            filter[c.getAttribute('data-clear')] = [];
            renderFacets();
            renderPopover();
            renderList();
        });

        function renderList() {
            var shown = rows.filter(function (r) { return matches(options, r, filter) && searched(options, r, query); });
            list.innerHTML = shown.length ? shown.map(options.renderRow).join('') : (options.empty || '<div class="ie-empty">Nothing to show.</div>');
        }

        function renderNote() {
            var keys = Object.keys(greyed);
            noteEl.innerHTML = (note || '') + (keys.length
                ? '<div class="ie-greyed-note" title="' + esc(keys.map(function (k) { return k + ': ' + greyed[k]; }).join('\n')) + '">'
                    + keys.length + ' repositor' + (keys.length === 1 ? 'y' : 'ies') + ' could not be read: ' + keys.map(function (k) { return '<span class="ie-greyed">' + esc(k) + '</span>'; }).join(', ') + '</div>'
                : '');
        }

        // The narrow layout: below 340 px the toolbar wraps and the rows stack.
        function narrow() { root.classList.toggle('ie-narrow', root.clientWidth > 0 && root.clientWidth < 340); }
        if (typeof ResizeObserver !== 'undefined') { new ResizeObserver(narrow).observe(root); }
        narrow();

        renderFacets();
        renderList();
        return {
            setRows: function (r) { rows = r || []; renderFacets(); renderPopover(); renderList(); },
            setGreyed: function (list) { greyed = {}; (list || []).forEach(function (g) { greyed[g.key] = g.error || ''; }); renderNote(); renderPopover(); },
            setNote: function (html) { note = html || ''; renderNote(); },
            filter: function () { return JSON.parse(JSON.stringify(filter)); },
            query: function () { return query; },
            setFilter: function (f) { filter = f || {}; renderFacets(); renderPopover(); renderList(); },
            setQuery: function (q) { query = q || ''; search.value = query; renderList(); },
            narrow: narrow,
        };
    }

    global.TomIssueEngine = { create: create, esc: esc, matches: function (options, row, filter) { return matches(options, row, filter); }, searched: searched };
})(typeof window !== 'undefined' ? window : this);
