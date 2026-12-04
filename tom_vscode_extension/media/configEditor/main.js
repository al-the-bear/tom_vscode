// @ts-nocheck
// Tom AI Configuration — the layer-aware configuration editor
// (src/handlers/configEditor-handler.ts). The host posts {type: 'state',
// layers, targets, target, layoutNote?, sections: [{id, title, keys: [{path,
// key, values: [{layer, set, value}], winner, effective, overridden, schema:
// {type, enum, description, itemType}, target: {set, value}, blocked?}]}],
// questSections, external} and {type: 'error', message}. The page posts
// ready, refresh, setLayer {layer}, takeOver {path}, set {path, value},
// remove {path} and runCommand {command}. No inline handlers: one listener
// per event type on the document.
/* global acquireVsCodeApi */
(function () {
    var vscode = acquireVsCodeApi();
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var bar = document.getElementById('bar');
    var notes = document.getElementById('notes');
    var body = document.getElementById('body');
    var state = null;
    var lastError = '';
    /** Sections folded by the user, kept across refreshes. */
    var folded = {};
    /** The explanations opened with a `?` button (`section:<id>`, `key:<key path>`), kept across refreshes. */
    var helpOpen = {};
    /** The filter text. */
    var filter = '';
    /** Only keys the target layer sets. */
    var onlyTarget = false;
    /** Hide the layer columns no key sets (the bar's eye button); kept across refreshes. */
    var hideEmpty = false;
    /** The text fields opened as text areas (true) or closed to one line (false) by the user, by key; kept across refreshes. */
    var textMode = {};

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    /** A value in one line, cut. */
    function short(value) {
        var text = typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value);
        if (text === undefined) { return ''; }
        return text.length > 60 ? text.slice(0, 57) + '…' : text;
    }
    /** The name of a list entry: its id, name, label or title, else its first text. */
    function entryName(entry) {
        if (entry === null || typeof entry !== 'object') { return String(entry); }
        var keys = ['name', 'label', 'title', 'id'];
        for (var i = 0; i < keys.length; i++) { if (typeof entry[keys[i]] === 'string' && entry[keys[i]]) { return entry[keys[i]]; } }
        var first = Object.keys(entry).find(function (key) { return typeof entry[key] === 'string'; });
        return first ? entry[first] : '…';
    }
    /**
     * A value as a summary, not raw JSON: a list's entry count and names, a map's key count and keys, a text's
     * first line.
     */
    function summary(value) {
        var cut = function (text) { return text.length > 80 ? text.slice(0, 77) + '…' : text; };
        if (Array.isArray(value)) {
            return value.length + ' entr' + (value.length === 1 ? 'y' : 'ies') + (value.length ? ': ' + cut(value.map(entryName).join(', ')) : '');
        }
        if (value !== null && typeof value === 'object') {
            var keys = Object.keys(value);
            return keys.length + ' key' + (keys.length === 1 ? '' : 's') + (keys.length ? ': ' + cut(keys.join(', ')) : '');
        }
        if (typeof value === 'string') {
            var lines = value.split('\n');
            return cut(lines[0]) + (lines.length > 1 ? ' (' + lines.length + ' lines)' : '');
        }
        return short(value);
    }
    /** A row shown as a summary instead of an editor: owned by an editor, a structure, or not in the schema. */
    function isSummaryRow(k) {
        return !!(k.owner || k.structured || !k.schema || !Object.keys(k.schema).length);
    }
    /** A layer's short name for the column headers (the full name is the header's tooltip). */
    var SHORT_LAYER = { defaults: 'Defaults', userGlobal: 'User', root: 'Root', workspace: 'Workspace', quest: 'Quest', questHost: 'Quest/host', settings: 'VS Code' };
    function shortLabel(l) { return SHORT_LAYER[l.kind] || l.label; }
    /** The layer columns shown: all, or (hiding the empty ones) those some key sets, and the target. */
    function visibleLayers() {
        var layers = state.layers || [];
        if (!hideEmpty) { return layers; }
        var used = {};
        (state.sections || []).forEach(function (s) {
            s.keys.forEach(function (k) { (k.values || []).forEach(function (v) { if (v.set) { used[v.layer] = true; } }); });
        });
        return layers.filter(function (l) { return used[l.kind] || l.kind === state.target; });
    }
    function layerLabel(kind) {
        var l = (state.layers || []).find(function (x) { return x.kind === kind; });
        return l ? l.label : kind;
    }
    /** The type of a key's value: the schema's, else the value's own. */
    function typeOfKey(k) {
        if (k.schema && k.schema.type) { return k.schema.type === 'integer' ? 'number' : k.schema.type; }
        var v = k.target.set ? k.target.value : k.effective;
        if (Array.isArray(v)) { return 'array'; }
        if (v === null || v === undefined) { return 'string'; }
        return typeof v === 'object' ? 'object' : typeof v;
    }
    /** The value an editor starts from: the target layer's, else the effective one. */
    function startValue(k) {
        return k.target.set ? k.target.value : k.effective;
    }
    /** An array entry's type: the schema's item type, else the entry's own. */
    function itemTypeOf(k, entry) {
        if (k.schema && k.schema.itemType) { return k.schema.itemType === 'integer' ? 'number' : k.schema.itemType; }
        if (entry === null || entry === undefined) { return 'string'; }
        return typeof entry === 'object' ? 'object' : typeof entry;
    }

    /**
     * A text field: one line, or a text area (growing with its text); the button beside it switches between the
     * two, keeping what was typed. `asArea`: open as a text area.
     */
    function textFieldHtml(cls, value, attrs, asArea, dis) {
        var text = value === undefined || value === null ? '' : String(value);
        var field = asArea
            ? '<textarea class="' + cls + ' text" data-type="string" rows="' + Math.min(20, Math.max(3, text.split('\n').length + 1)) + '"' + attrs + dis + '>' + esc(text) + '</textarea>'
            : '<input class="' + cls + ' text" type="text" data-type="string" value="' + esc(text) + '"' + attrs + dis + '>';
        return '<div class="text-field">' + field
            + '<button class="icon" data-action="toggleText"' + dis + ' title="' + (asArea ? 'Back to one line' : 'Open as a text area (several lines)') + '">'
            + '<span class="codicon ' + (asArea ? 'codicon-fold' : 'codicon-unfold') + '"></span></button></div>';
    }
    /** Whether a key's text field opens as a text area: the user's choice, else prose keys and text with line breaks. */
    function opensAsArea(k, value) {
        if (textMode[k.key] !== undefined) { return textMode[k.key]; }
        return !!(k.schema && k.schema.multiline) || (typeof value === 'string' && value.indexOf('\n') >= 0);
    }

    function entryHtml(type, entry) {
        var input = type === 'boolean'
                ? '<input class="entry" type="checkbox" data-type="boolean"' + (entry === true ? ' checked' : '') + '>'
                : type === 'number'
                    ? '<input class="entry" type="number" data-type="number" value="' + esc(entry === undefined ? '' : entry) + '">'
                    : textFieldHtml('entry', entry, '', typeof entry === 'string' && entry.indexOf('\n') >= 0, '');
        return '<div class="entry-row">' + input + '<button class="icon" data-action="removeEntry" title="Remove this entry"><span class="codicon codicon-close"></span></button></div>';
    }

    /** The value editor of a key, for the target layer. */
    function editorHtml(k) {
        var type = typeOfKey(k);
        var value = startValue(k);
        var dis = k.blocked ? ' disabled' : '';
        // A key with a list of values (a model, a template of a use): a select, the current value kept even when not listed.
        if (Array.isArray(k.choices)) {
            var listed = k.choices.some(function (c) { return c.value === value; });
            return '<select class="value" data-type="enum"' + dis + '><option value="' + esc(JSON.stringify('')) + '"' + (!value ? ' selected' : '') + '>(none: the default)</option>'
                + k.choices.map(function (c) {
                    return '<option value="' + esc(JSON.stringify(c.value)) + '"' + (c.value === value ? ' selected' : '') + '>' + esc(c.label) + '</option>';
                }).join('')
                + (value && !listed ? '<option value="' + esc(JSON.stringify(value)) + '" selected>' + esc(value) + ' (not configured)</option>' : '')
                + '</select>';
        }
        if (k.schema && Array.isArray(k.schema.enum)) {
            return '<select class="value" data-type="enum"' + dis + '>' + k.schema.enum.map(function (o) {
                return '<option value="' + esc(JSON.stringify(o)) + '"' + (JSON.stringify(o) === JSON.stringify(value) ? ' selected' : '') + '>' + esc(o) + '</option>';
            }).join('') + '</select>';
        }
        if (type === 'boolean') { return '<input class="value" type="checkbox" data-type="boolean"' + (value === true ? ' checked' : '') + dis + '>'; }
        if (type === 'number') { return '<input class="value" type="number" data-type="number" value="' + esc(value === undefined ? '' : value) + '"' + dis + '>'; }
        if (type === 'string') { return textFieldHtml('value', value, '', opensAsArea(k, value), dis); }
        if (type === 'array') {
            var entries = Array.isArray(value) ? value : [];
            var itemType = entries.length ? itemTypeOf(k, entries[0]) : itemTypeOf(k, undefined);
            return '<div class="array value" data-type="array" data-item-type="' + itemType + '">'
                + entries.map(function (e) { return entryHtml(itemTypeOf(k, e), e); }).join('')
                + '<button class="small" data-action="addEntry"' + dis + ' title="Add an entry"><span class="codicon codicon-add"></span> Add</button></div>';
        }
        // Objects are summary rows (an editor owns them, or no row sets them as free JSON).
        return '<span class="muted">' + esc(summary(value)) + '</span>';
    }

    /** The value an input holds, typed; throws on a number field left empty. */
    function readInput(el) {
        var type = el.getAttribute('data-type');
        if (type === 'boolean') { return el.checked; }
        if (type === 'number') {
            if (el.value.trim() === '') { throw new Error('a number is needed'); }
            return Number(el.value);
        }
        if (type === 'enum') { return JSON.parse(el.value); }
        return el.value;
    }
    function readEditor(row) {
        var editor = row.querySelector('.value');
        if (editor.getAttribute('data-type') === 'array') {
            return Array.prototype.map.call(editor.querySelectorAll('.entry'), readInput);
        }
        return readInput(editor);
    }

    function keyRowHtml(k, layers) {
        var cells = layers.map(function (l) {
            var v = k.values.find(function (x) { return x.layer === l.kind; });
            var set = v && v.set;
            var cls = 'cell' + (set ? ' set' : '') + (k.winner === l.kind ? ' winner' : '') + (state.target === l.kind ? ' target' : '');
            var shown = set ? (isSummaryRow(k) ? summary(v.value) : cellText(v.value)) : '';
            var tip = set ? (isSummaryRow(k) ? summary(v.value) : JSON.stringify(v.value)) : 'not set';
            return '<td class="' + cls + '" title="' + esc(l.label + ': ' + tip) + '">' + (set ? esc(shown) : '·') + '</td>';
        }).join('');
        if (isSummaryRow(k)) { return summaryRowHtml(k, cells); }
        var actions = k.blocked
            ? '<span class="muted" title="' + esc(k.blocked) + '">' + esc(k.blocked) + '</span>'
            : (!k.target.set && k.winner ? '<button class="small" data-action="takeOver" title="Copy the effective value into ' + esc(layerLabel(state.target)) + '">Take over</button>' : '')
                + '<button class="small" data-action="set" title="Write this value into ' + esc(layerLabel(state.target)) + '">Set</button>'
                + (k.target.set ? '<button class="small" data-action="remove" title="Remove it from ' + esc(layerLabel(state.target)) + ' (back to the inherited value)">Remove</button>' : '');
        return '<tr class="key-row" data-key="' + esc(k.key) + '">' + keyCellHtml(k) + cells
            + '<td class="edit">' + editorHtml(k) + '<div class="actions">' + actions + '</div></td></tr>';
    }

    /** A value as a cell shows it, wrapping over the cell: a text as it is, anything else as JSON (very long ones cut). */
    function cellText(value) {
        var text = typeof value === 'string' ? value : JSON.stringify(value, null, 1);
        if (text === undefined) { return ''; }
        return text.length > 600 ? text.slice(0, 597) + '…' : text;
    }

    /** A `?` button: it opens (and closes) the explanation `id` in place. */
    function helpButtonHtml(id, what) {
        return '<button class="icon help-btn" data-help="' + esc(id) + '" aria-expanded="' + (helpOpen[id] ? 'true' : 'false')
            + '" title="What ' + esc(what) + ' configures and how it relates"><span class="codicon codicon-question"></span></button>';
    }
    /** An explanation's text: escaped, `code` spans kept. */
    function helpTextHtml(text) {
        return esc(text || 'No explanation yet.').replace(/`([^`]+)`/g, '<code>$1</code>');
    }
    /** The explanation of a section, under its header (hidden until its `?` button opens it). */
    function sectionHelpHtml(id, text) {
        return '<div class="help-text" data-help-for="' + esc(id) + '"' + (helpOpen[id] ? '' : ' hidden') + '>' + helpTextHtml(text) + '</div>';
    }
    /** The explanation of a key: a row under its row, across the table. */
    function keyHelpRowHtml(k, columns) {
        var id = 'key:' + k.key;
        return '<tr class="help-row" data-help-for="' + esc(id) + '"' + (helpOpen[id] ? '' : ' hidden') + '><td colspan="' + columns + '">'
            + '<div class="help-text">' + helpTextHtml(k.schema && k.schema.help) + '</div></td></tr>';
    }

    /** The key cell: label, key path, marks. */
    function keyCellHtml(k) {
        return '<td class="key" title="' + esc(k.schema && k.schema.description ? k.schema.description : k.key) + '">'
            + helpButtonHtml('key:' + k.key, 'this key')
            + '<div class="label">' + esc(k.label || k.key) + '</div><code class="path">' + esc(k.key) + '</code>'
            + (k.schema && k.schema.deprecated ? ' <span class="badge older" title="An older place: still read, no longer written by the extension">older</span>' : '')
            + (k.overridden ? ' <span class="badge" title="A higher layer hides the value of a lower one">overridden</span>' : '') + '</td>';
    }
    /**
     * A row without an inline editor: a key an editor owns (its values as summaries and Open editor, nothing
     * written here), a structure no editor owns yet (Take over and Remove keep its shape), a key the schema does not
     * know (Remove only).
     */
    function summaryRowHtml(k, cells) {
        var value = startValue(k);
        var unknown = !k.schema || !Object.keys(k.schema).length;
        var note, actions = '';
        if (k.owner) {
            note = 'Edited in the ' + k.owner.editor + (k.owner.overlay ? ' (opens here, saves into ' + layerLabel(state.target) + ')' : '');
            actions = '<button class="small" data-action="openEditor" title="Open the ' + esc(k.owner.editor) + ' on ' + esc(layerLabel(state.target)) + '">'
                + '<span class="codicon codicon-go-to-file"></span> Open editor</button>';
        } else if (k.blocked) {
            note = k.blocked;
        } else {
            note = unknown ? 'Not in the schema: the extension does not read it' : 'A structure: not edited here';
            actions = (!unknown && !k.target.set && k.winner ? '<button class="small" data-action="takeOver" title="Copy the effective value into ' + esc(layerLabel(state.target)) + '">Take over</button>' : '')
                + (k.target.set ? '<button class="small" data-action="remove" title="Remove it from ' + esc(layerLabel(state.target)) + ' (back to the inherited value)">Remove</button>' : '');
        }
        // An overlay's key: its value as JSON text, read-only (what the overlay saved shows here).
        var shown = value === undefined ? '<span class="muted">not set</span>'
            : (k.owner && k.owner.overlay
                ? '<textarea class="json-view" readonly rows="' + Math.min(12, JSON.stringify(value, null, 2).split('\n').length) + '">' + esc(JSON.stringify(value, null, 2)) + '</textarea>'
                : esc(summary(value)));
        return '<tr class="key-row summary-row" data-key="' + esc(k.key) + '">' + keyCellHtml(k) + cells
            + '<td class="edit"><div class="summary">' + shown + '</div>'
            + '<div class="muted small-note">' + esc(note) + '</div><div class="actions">' + actions + '</div></td></tr>';
    }

    function matches(k) {
        if (onlyTarget && !k.target.set) { return false; }
        return !filter || k.key.toLowerCase().indexOf(filter) >= 0 || String(k.label || '').toLowerCase().indexOf(filter) >= 0;
    }

    function renderBar() {
        var targets = state.targets || [];
        bar.innerHTML = '<label>Write into <select id="target" title="The layer a write goes to">'
            + targets.map(function (t) { return '<option value="' + esc(t) + '"' + (t === state.target ? ' selected' : '') + '>' + esc(layerLabel(t)) + '</option>'; }).join('')
            + '</select></label>'
            + '<input id="filter" type="search" placeholder="Filter keys" value="' + esc(filter) + '">'
            + '<label class="check"><input id="onlyTarget" type="checkbox"' + (onlyTarget ? ' checked' : '') + '> Only keys this layer sets</label>'
            + '<span class="grow"></span>'
            + '<button class="icon' + (hideEmpty ? ' pressed' : '') + '" data-action="toggleEmpty" title="' + (hideEmpty ? 'Show every layer column' : 'Hide the layer columns no key sets') + '"><span class="codicon ' + (hideEmpty ? 'codicon-eye-closed' : 'codicon-eye') + '"></span></button>'
            + '<button class="icon" data-action="refresh" title="Read the files again"><span class="codicon codicon-refresh"></span></button>';
    }

    function renderNotes() {
        var target = (state.layers || []).find(function (l) { return l.kind === state.target; });
        notes.innerHTML = (lastError ? '<div class="error">' + esc(lastError) + '</div>' : '')
            + (state.layoutNote ? '<div class="note">' + esc(state.layoutNote) + '</div>' : '')
            + '<div class="layers">' + (state.layers || []).map(function (l) {
                return '<span class="layer' + (l.kind === state.target ? ' target' : '') + (l.unreadable ? ' unreadable' : '') + '" title="' + esc(l.file || '') + '">'
                    + esc(l.label) + (l.unreadable ? ' (does not parse)' : (!l.exists && l.file ? ' (no file yet)' : '')) + '</span>';
            }).join('<span class="arrow">‹</span>') + '</div>'
            + (target && target.file ? '<div class="muted">Writes go to <code>' + esc(target.file) + '</code>' + (target.exists ? '' : ', created on the first write') + '.</div>' : '');
    }

    function renderBody() {
        var layers = visibleLayers();
        // The same columns in every section: the key, the layers in equal widths, the value being edited.
        var cols = '<colgroup><col class="col-key">' + layers.map(function () { return '<col class="col-layer">'; }).join('') + '<col class="col-edit"></colgroup>';
        var head = cols + '<tr><th>Key</th>' + layers.map(function (l) {
            return '<th class="' + (l.kind === state.target ? 'target' : '') + '" title="' + esc(l.label + (l.file ? ': ' + l.file : '')) + '">' + esc(shortLabel(l)) + '</th>';
        }).join('') + '<th>Value in ' + esc(shortLabel((state.layers || []).find(function (l) { return l.kind === state.target; }) || { kind: state.target, label: state.target })) + '</th></tr>';
        var html = (state.sections || []).map(function (s) {
            var keys = s.keys.filter(matches);
            if (!keys.length) { return ''; }
            var setHere = s.keys.filter(function (k) { return k.target.set; }).length;
            return '<details class="section" data-section="' + esc(s.id) + '"' + (folded[s.id] ? '' : ' open') + '>'
                + '<summary>' + esc(s.title) + ' <span class="muted">' + s.keys.length + ' key' + (s.keys.length === 1 ? '' : 's') + (setHere ? ', ' + setHere + ' set in ' + esc(layerLabel(state.target)) : '') + '</span>'
                + (s.unknown ? ' <span class="badge unknown" title="A layer sets these keys, but the configuration schema does not know them: the extension does not read them">not in the schema</span>' : '')
                + (s.statusPage ? ' <span class="muted small" title="The Status Page edits these keys in its section of this name">· Status Page</span>' : '')
                + ' ' + helpButtonHtml('section:' + s.id, 'this section') + '</summary>'
                + sectionHelpHtml('section:' + s.id, s.help)
                + (s.actions ? '<div class="section-actions">' + s.actions.map(function (a, i) {
                    return '<button class="small" data-action="statusAction" data-section="' + esc(s.id) + '" data-index="' + i + '"' + (a.title ? ' title="' + esc(a.title) + '"' : '') + '>' + esc(a.label) + '</button>';
                }).join('') + '</div>' : '')
                + (s.questSetting ? '<div class="muted small quest-files">Kept in the quest\'s files — Quest: ' + esc(s.questSetting.files.quest) + '; Quest, this host: ' + esc(s.questSetting.files.questHost) + '. A field of this host can only be written there.</div>' : '')
                + '<table class="keys">' + head + keys.map(function (k) { return keyRowHtml(k, layers) + keyHelpRowHtml(k, layers.length + 2); }).join('') + '</table></details>';
        }).join('');
        html += (state.questSections || []).map(function (q) {
            return '<details class="section quest" data-section="quest-' + esc(q.layer) + '"' + (folded['quest-' + q.layer] ? '' : ' open') + '>'
                + '<summary>' + esc(q.label) + ': its own sections <span class="muted">(read-only; edited on their own pages)</span> '
                + helpButtonHtml('section:quest-' + q.layer, 'this section') + '</summary>'
                + sectionHelpHtml('section:quest-' + q.layer, state.questFilesHelp)
                + Object.keys(q.sections).map(function (name) {
                    return '<div class="quest-section"><b>' + esc(name) + '</b><pre>' + esc(JSON.stringify(q.sections[name], null, 2)) + '</pre></div>';
                }).join('') + '</details>';
        }).join('');
        var externalHtml = '<details class="section external" data-section="external"' + (folded.external ? '' : ' open') + '><summary>Kept outside the configuration <span class="muted">— the Timer Schedule, Telegram, Chat questions: Edit opens their editor</span> '
            + helpButtonHtml('section:external', 'this section') + '</summary>'
            + sectionHelpHtml('section:external', state.externalHelp)
            + (state.external || []).map(function (e) {
                var value = (state.externalValues || {})[e.id];
                return '<div class="external-row" data-external-row="' + esc(e.id) + '">' + esc(e.title) + ' <span class="muted">(' + esc(e.where) + ')</span> '
                    + '<button class="small" data-action="openExternal" data-external="' + esc(e.id) + '" title="Edit it here; Save writes it into ' + esc(e.where) + '"><span class="codicon codicon-edit"></span> Edit</button>'
                    + (e.command ? '<button class="small" data-action="runCommand" data-command="' + esc(e.command) + '">Open its page</button>' : '')
                    + (value === undefined ? '' : '<textarea class="json-view" readonly rows="' + Math.min(8, JSON.stringify(value, null, 2).split('\n').length) + '">' + esc(JSON.stringify(value, null, 2)) + '</textarea>')
                    + '</div>';
            }).join('') + '</details>';
        html = externalHtml + html;
        body.innerHTML = html || '<div class="muted">No keys match.</div>';
    }

    function render() {
        if (!state) { return; }
        renderBar();
        renderNotes();
        renderBody();
    }

    function keyOf(el) {
        var row = el.closest('.key-row');
        if (!row) { return null; }
        var key = row.getAttribute('data-key');
        for (var i = 0; i < state.sections.length; i++) {
            var k = state.sections[i].keys.find(function (x) { return x.key === key; });
            if (k) { return { row: row, k: k }; }
        }
        return null;
    }

    // ── The overlays: a shared sub-editor (media/shared/configSubEditors.js) over the page ──
    /** The open overlay: { node, editor, save(value) }, or null. */
    var overlay = null;
    /** A Save was posted and its answer (state or error) has not come yet. */
    var overlaySaving = false;

    /**
     * Open a sub-editor as an overlay. `spec`: { title, where, sub, value, options, save(value) } — `save` posts the
     * edited value; the overlay closes when the host answers with the state, and shows a refusal in its own place.
     */
    function openOverlay(spec) {
        closeOverlay();
        var node = document.createElement('div');
        node.className = 'ce-overlay';
        node.innerHTML = '<div class="ce-overlay-box" role="dialog" aria-label="' + esc(spec.title) + '">'
            + '<div class="ce-overlay-head"><strong>' + esc(spec.title) + '</strong><span class="grow"></span>'
            + '<button class="icon" data-overlay="cancel" title="Close without saving"><span class="codicon codicon-close"></span></button></div>'
            + '<div class="muted ce-overlay-where">' + esc(spec.where) + '</div>'
            + '<div class="error ce-overlay-error"></div><div class="ce-overlay-body tse"></div>'
            + '<div class="ce-overlay-actions"><button class="small primary" data-overlay="save">Save</button><button class="small" data-overlay="cancel">Cancel</button>'
            + (spec.removeLabel ? '<span class="grow"></span><button class="small" data-overlay="remove" title="Delete the value from this layer: the value of the layers below comes back">' + esc(spec.removeLabel) + '</button>' : '')
            + '</div></div>';
        // Mounted before it is shown: a component that cannot mount leaves no overlay behind.
        var editor = window.TomSubEditors[spec.sub](node.querySelector('.ce-overlay-body'), spec.value, spec.options || {});
        document.body.appendChild(node);
        overlay = { node: node, editor: editor, spec: spec };
        node.addEventListener('click', function (event) {
            var b = event.target.closest('[data-overlay]');
            if (!b) { return; }
            if (b.getAttribute('data-overlay') === 'cancel') { closeOverlay(); return; }
            if (b.getAttribute('data-overlay') === 'remove') { overlaySaving = true; spec.remove(); return; }
            var value;
            try { value = spec.sub === 'schedule' ? editor.getValue({ normalised: true }) : editor.getValue(); } catch (err) {
                node.querySelector('.ce-overlay-error').textContent = err && err.message ? err.message : String(err);
                return;
            }
            node.querySelector('.ce-overlay-error').textContent = '';
            overlaySaving = true;
            spec.save(value);
        });
    }
    function closeOverlay() {
        if (overlay) { overlay.node.remove(); }
        overlay = null;
        overlaySaving = false;
    }
    /** The value an owner's overlay starts from: the target layer's, else the effective one (to take it over). */
    function ownerStart(owner) {
        return owner.target && owner.target.set ? owner.target.value : owner.effective;
    }
    function openOwnerOverlay(owner) {
        // An owner without a key path edits a setting kept elsewhere (the Telegram overlay for the older place).
        if (!owner.path) { openExternalOverlay(owner.id); return; }
        var start = ownerStart(owner);
        var options = {};
        if (owner.overlay === 'questRefresh') {
            // The quest's switch and count come from its store, the interval and prompt from the layer.
            var qr = ((state.externalValues || {}).questRefresh || {}).anthropic || {};
            start = { anthropic: Object.assign({}, start || {}, { active: !!qr.active, count: qr.count }) };
        }
        if (owner.overlay === 'llmConfigurations') { options.availableTools = (window.__INIT__ && window.__INIT__.availableLlmTools) || []; }
        if (owner.overlay === 'structured') { options.schema = owner.schema || {}; }
        var src = owner.source || {};
        if (owner.overlay === 'anthropicConfigurations' && src.label) { options.sourceLabel = src.label; }
        var setHere = owner.target && owner.target.set;
        openOverlay({
            title: owner.editor,
            where: (owner.path ? owner.path.join('.') + ' — ' : '') + 'Save writes it into ' + layerLabel(state.target)
                + (setHere ? '.' : (src.label ? ' (it starts from the value of ' + src.label + ', taken over on Save).' : ' (it starts from the inherited value, taken over on Save).'))
                + (src.overriddenBy ? ' Overridden by ' + (src.overriddenByLabel || src.overriddenBy) + ': the extension reads that layer\'s value.' : ''),
            removeLabel: setHere ? 'Remove from ' + layerLabel(state.target) : '',
            remove: function () { vscode.postMessage({ type: 'removeOverlay', owner: owner.id }); },
            sub: owner.overlay,
            value: start,
            options: options,
            save: function (value) { vscode.postMessage({ type: 'saveOverlay', owner: owner.id, value: value }); },
        });
    }
    function openExternalOverlay(id) {
        var e = (state.external || []).find(function (x) { return x.id === id; });
        if (!e) { return; }
        var options = {};
        var onQuestLayer = (id === 'telegram' || id === 'chatQuestions') && (state.target === 'quest' || state.target === 'questHost');
        openOverlay({
            title: e.title,
            where: onQuestLayer
                ? 'Save writes the fields you change into ' + layerLabel(state.target) + (id === 'telegram' ? ' (enabled, start with the window and the bot token variable into Quest, this host: they belong to this host).' : '.')
                : 'Kept in ' + e.where + ', not in a layer of the configuration: Save writes it there.',
            sub: e.overlay,
            value: (state.externalValues || {})[id],
            options: options,
            save: function (value) { vscode.postMessage({ type: 'saveOverlay', external: id, value: value }); },
        });
    }

    document.addEventListener('click', function (event) {
        // A `?` button: open or close its explanation in place (inside a section header it must not fold the section).
        var help = event.target.closest('[data-help]');
        if (help) {
            event.preventDefault();
            event.stopPropagation();
            var id = help.getAttribute('data-help');
            helpOpen[id] = !helpOpen[id];
            help.setAttribute('aria-expanded', helpOpen[id] ? 'true' : 'false');
            document.querySelectorAll('[data-help-for]').forEach(function (n) {
                if (n.getAttribute('data-help-for') === id) { n.hidden = !helpOpen[id]; }
            });
            return;
        }
        var button = event.target.closest('[data-action]');
        if (!button || (overlay && overlay.node.contains(button))) { return; }
        var action = button.getAttribute('data-action');
        if (action === 'refresh') { lastError = ''; vscode.postMessage({ type: 'refresh' }); return; }
        if (action === 'toggleEmpty') { hideEmpty = !hideEmpty; renderBar(); renderBody(); return; }
        if (action === 'runCommand') { vscode.postMessage({ type: 'runCommand', command: button.getAttribute('data-command') }); return; }
        if (action === 'openExternal') { openExternalOverlay(button.getAttribute('data-external')); return; }
        if (action === 'statusAction') {
            var section = (state.sections || []).find(function (x) { return x.id === button.getAttribute('data-section'); });
            var act = section && section.actions ? section.actions[parseInt(button.getAttribute('data-index'), 10)] : null;
            if (act) { lastError = ''; vscode.postMessage({ type: 'statusAction', action: act.action, params: act.params || {} }); }
            return;
        }
        if (action === 'addEntry') {
            var arr = button.closest('.array');
            var holder = document.createElement('div');
            holder.innerHTML = entryHtml(arr.getAttribute('data-item-type') || 'string', undefined);
            arr.insertBefore(holder.firstChild, button);
            return;
        }
        if (action === 'removeEntry') { button.closest('.entry-row').remove(); return; }
        if (action === 'toggleText') {
            var holderEl = button.closest('.text-field');
            var current = holderEl.querySelector('.text');
            var toArea = current.tagName !== 'TEXTAREA';
            var cls = current.classList.contains('value') ? 'value' : 'entry';
            var rowEl = button.closest('.key-row');
            if (rowEl && cls === 'value') { textMode[rowEl.getAttribute('data-key')] = toArea; }
            var wrap = document.createElement('div');
            wrap.innerHTML = textFieldHtml(cls, current.value, '', toArea, '');
            holderEl.replaceWith(wrap.firstChild);
            return;
        }
        var found = keyOf(button);
        if (!found) { return; }
        lastError = '';
        if (action === 'openEditor' && found.k.owner) {
            if (found.k.owner.overlay) { openOwnerOverlay(found.k.owner); return; }
            vscode.postMessage({ type: 'openEditor', command: found.k.owner.command, args: found.k.owner.args });
            return;
        }
        if (action === 'takeOver') { vscode.postMessage({ type: 'takeOver', path: found.k.path }); return; }
        if (action === 'remove') { vscode.postMessage({ type: 'remove', path: found.k.path }); return; }
        if (action === 'set') {
            var value;
            try { value = readEditor(found.row); } catch (err) {
                lastError = found.k.key + ': ' + (err && err.message ? err.message : String(err));
                renderNotes();
                return;
            }
            vscode.postMessage({ type: 'set', path: found.k.path, value: value });
        }
    });
    document.addEventListener('change', function (event) {
        if (event.target.id === 'target') { vscode.postMessage({ type: 'setLayer', layer: event.target.value }); return; }
        if (event.target.id === 'onlyTarget') { onlyTarget = event.target.checked; renderBody(); }
    });
    document.addEventListener('input', function (event) {
        if (event.target.id === 'filter') { filter = event.target.value.trim().toLowerCase(); renderBody(); return; }
        // A text area grows with its text.
        if (event.target.tagName === 'TEXTAREA' && event.target.classList.contains('text')) {
            event.target.rows = Math.min(20, Math.max(3, event.target.value.split('\n').length + 1));
        }
    });
    document.addEventListener('toggle', function (event) {
        var d = event.target;
        if (d && d.classList && d.classList.contains('section')) { folded[d.getAttribute('data-section')] = !d.open; }
    }, true);
    window.addEventListener('message', function (event) {
        var msg = event.data || {};
        if (msg.type === 'error') {
            if (overlay && overlaySaving) {
                overlaySaving = false;
                overlay.node.querySelector('.ce-overlay-error').textContent = msg.message || 'Not saved';
                return;
            }
            lastError = msg.message || 'Not saved'; if (state) { renderNotes(); } return;
        }
        if (msg.type === 'state') {
            state = msg;
            // A saved overlay closes; the row shows what it saved.
            if (overlay && overlaySaving) { closeOverlay(); }
            // Opened at a section: it is unfolded, shown and scrolled to.
            if (msg.reveal) { folded[msg.reveal] = false; filter = ''; onlyTarget = false; }
            render();
            if (msg.reveal) {
                var target = document.querySelector('details.section[data-section="' + msg.reveal + '"]');
                if (target) { target.open = true; target.classList.add('revealed'); if (typeof target.scrollIntoView === 'function') { target.scrollIntoView({ block: 'start' }); } }
            }
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
