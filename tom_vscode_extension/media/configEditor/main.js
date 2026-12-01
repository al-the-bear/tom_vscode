// @ts-nocheck
// Tom AI Configuration — the layer-aware configuration editor
// (src/handlers/configEditor-handler.ts). The host posts {type: 'state',
// layers, targets, target, layoutNote?, sections: [{id, title, keys: [{path,
// key, values: [{layer, set, value}], winner, effective, overridden, schema:
// {type, enum, description, itemType}, target: {set, value}, blocked?,
// choices?}], actions?: [{action, label, title, params}], form?: {title, note,
// fields: [{name, label, type, value, title}], save: {action, label}, actions}}],
// questSections, reveal?} and {type: 'error', message}. The page posts ready,
// refresh, setLayer {layer}, takeOver {path}, set {path, value}, remove
// {path}, statusAction {action, params} (a section's button: the Status
// Page's action) and saveForm {section, values}. No inline handlers: one
// listener per event type on the document.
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
    /** The filter text. */
    var filter = '';
    /** Only keys the target layer sets. */
    var onlyTarget = false;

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

    function entryHtml(type, entry) {
        var input = type === 'object'
            ? '<textarea class="entry json" rows="3" data-type="object">' + esc(entry === undefined ? '{}' : JSON.stringify(entry, null, 2)) + '</textarea>'
            : type === 'boolean'
                ? '<input class="entry" type="checkbox" data-type="boolean"' + (entry === true ? ' checked' : '') + '>'
                : '<input class="entry" type="' + (type === 'number' ? 'number' : 'text') + '" data-type="' + type + '" value="' + esc(entry === undefined ? '' : entry) + '">';
        return '<div class="entry-row">' + input + '<button class="icon" data-action="removeEntry" title="Remove this entry"><span class="codicon codicon-close"></span></button></div>';
    }

    /** The value editor of a key, for the target layer. */
    function editorHtml(k) {
        var type = typeOfKey(k);
        var value = startValue(k);
        var dis = k.blocked ? ' disabled' : '';
        if (Array.isArray(k.choices)) {
            var known = k.choices.some(function (c) { return c.value === value; });
            return '<select class="value" data-type="string"' + dis + '>'
                + (known ? '' : '<option value="' + esc(value === undefined ? '' : value) + '" selected>' + esc(value === undefined || value === '' ? '(not set: choose one)' : value + ' (not among the choices)') + '</option>')
                + k.choices.map(function (c) { return '<option value="' + esc(c.value) + '"' + (c.value === value ? ' selected' : '') + '>' + esc(c.label) + '</option>'; }).join('')
                + '</select>';
        }
        if (k.schema && Array.isArray(k.schema.enum)) {
            return '<select class="value" data-type="enum"' + dis + '>' + k.schema.enum.map(function (o) {
                return '<option value="' + esc(JSON.stringify(o)) + '"' + (JSON.stringify(o) === JSON.stringify(value) ? ' selected' : '') + '>' + esc(o) + '</option>';
            }).join('') + '</select>';
        }
        if (type === 'boolean') { return '<input class="value" type="checkbox" data-type="boolean"' + (value === true ? ' checked' : '') + dis + '>'; }
        if (type === 'number') { return '<input class="value" type="number" data-type="number" value="' + esc(value === undefined ? '' : value) + '"' + dis + '>'; }
        if (type === 'string') { return '<input class="value" type="text" data-type="string" value="' + esc(value === undefined ? '' : value) + '"' + dis + '>'; }
        if (type === 'array') {
            var entries = Array.isArray(value) ? value : [];
            var itemType = entries.length ? itemTypeOf(k, entries[0]) : itemTypeOf(k, undefined);
            return '<div class="array value" data-type="array" data-item-type="' + itemType + '">'
                + entries.map(function (e) { return entryHtml(itemTypeOf(k, e), e); }).join('')
                + '<button class="small" data-action="addEntry"' + dis + ' title="Add an entry"><span class="codicon codicon-add"></span> Add</button></div>';
        }
        return '<textarea class="value json" rows="4" data-type="object"' + dis + '>' + esc(value === undefined ? '{}' : JSON.stringify(value, null, 2)) + '</textarea>';
    }

    /** The value an input holds, typed; throws on JSON that does not parse. */
    function readInput(el) {
        var type = el.getAttribute('data-type');
        if (type === 'boolean') { return el.checked; }
        if (type === 'number') {
            if (el.value.trim() === '') { throw new Error('a number is needed'); }
            return Number(el.value);
        }
        if (type === 'object') { return JSON.parse(el.value); }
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
            return '<td class="' + cls + '" title="' + esc(l.label + (set ? ': ' + JSON.stringify(v.value) : ': not set')) + '">' + (set ? esc(short(v.value)) : '·') + '</td>';
        }).join('');
        var actions = k.blocked
            ? '<span class="muted" title="' + esc(k.blocked) + '">' + esc(k.blocked) + '</span>'
            : (!k.target.set && k.winner ? '<button class="small" data-action="takeOver" title="Copy the effective value into ' + esc(layerLabel(state.target)) + '">Take over</button>' : '')
                + '<button class="small" data-action="set" title="Write this value into ' + esc(layerLabel(state.target)) + '">Set</button>'
                + (k.target.set ? '<button class="small" data-action="remove" title="Remove it from ' + esc(layerLabel(state.target)) + ' (back to the inherited value)">Remove</button>' : '');
        return '<tr class="key-row" data-key="' + esc(k.key) + '">'
            + '<td class="key" title="' + esc(k.schema && k.schema.description ? k.schema.description : k.key) + '"><code>' + esc(k.key) + '</code>'
            + (k.overridden ? ' <span class="badge" title="A higher layer hides the value of a lower one">overridden</span>' : '') + '</td>'
            + cells
            + '<td class="edit">' + editorHtml(k) + '<div class="actions">' + actions + '</div></td></tr>';
    }

    /** A form's field. */
    function fieldHtml(f) {
        var id = 'f-' + esc(f.name);
        var input;
        if (f.type === 'boolean') { input = '<input class="field" id="' + id + '" data-name="' + esc(f.name) + '" data-type="boolean" type="checkbox"' + (f.value === true ? ' checked' : '') + '>'; }
        else if (f.type === 'number') { input = '<input class="field" id="' + id + '" data-name="' + esc(f.name) + '" data-type="number" type="number" value="' + esc(f.value) + '">'; }
        else if (f.type === 'textarea') { input = '<textarea class="field" id="' + id + '" data-name="' + esc(f.name) + '" data-type="text" rows="3">' + esc(f.value) + '</textarea>'; }
        else if (f.type === 'json') { input = '<textarea class="field json" id="' + id + '" data-name="' + esc(f.name) + '" data-type="object" rows="6">' + esc(JSON.stringify(f.value, null, 2)) + '</textarea>'; }
        else if (f.type === 'numberList') { input = '<input class="field" id="' + id + '" data-name="' + esc(f.name) + '" data-type="numberList" type="text" value="' + esc((f.value || []).join(', ')) + '">'; }
        else { input = '<input class="field" id="' + id + '" data-name="' + esc(f.name) + '" data-type="string" type="text" value="' + esc(f.value) + '">'; }
        return '<div class="form-row"><label for="' + id + '" title="' + esc(f.title || '') + '">' + esc(f.label) + '</label>' + input + '</div>';
    }
    function readField(el) {
        var type = el.getAttribute('data-type');
        if (type === 'numberList') {
            return el.value.split(',').map(function (x) { return parseInt(x.trim(), 10); }).filter(function (n) { return isFinite(n); });
        }
        return readInput(el);
    }
    function buttonsHtml(sectionId, list, kind) {
        return (list || []).map(function (a, i) {
            return '<button class="small" data-action="' + kind + '" data-section-id="' + esc(sectionId) + '" data-index="' + i + '" title="' + esc(a.title || a.label) + '">' + esc(a.label) + '</button>';
        }).join('');
    }
    function formHtml(s) {
        var f = s.form;
        return '<div class="form" data-form="' + esc(s.id) + '"><div class="form-title">' + esc(f.title) + '</div>'
            + (f.note ? '<div class="muted">' + esc(f.note) + '</div>' : '')
            + f.fields.map(fieldHtml).join('')
            + '<div class="actions"><button class="small primary" data-action="saveForm" data-section-id="' + esc(s.id) + '">' + esc(f.save.label || 'Save') + '</button>'
            + buttonsHtml(s.id, f.actions, 'formAction') + '</div></div>';
    }
    function sectionOf(id) {
        return (state.sections || []).find(function (x) { return x.id === id; });
    }

    function matches(k) {
        if (onlyTarget && !k.target.set) { return false; }
        return !filter || k.key.toLowerCase().indexOf(filter) >= 0;
    }

    function renderBar() {
        var targets = state.targets || [];
        bar.innerHTML = '<label>Write into <select id="target" title="The layer a write goes to">'
            + targets.map(function (t) { return '<option value="' + esc(t) + '"' + (t === state.target ? ' selected' : '') + '>' + esc(layerLabel(t)) + '</option>'; }).join('')
            + '</select></label>'
            + '<input id="filter" type="search" placeholder="Filter keys" value="' + esc(filter) + '">'
            + '<label class="check"><input id="onlyTarget" type="checkbox"' + (onlyTarget ? ' checked' : '') + '> Only keys this layer sets</label>'
            + '<span class="grow"></span>'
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
        var layers = state.layers || [];
        var head = '<tr><th>Key</th>' + layers.map(function (l) { return '<th class="' + (l.kind === state.target ? 'target' : '') + '" title="' + esc(l.file || '') + '">' + esc(l.label) + '</th>'; }).join('') + '<th>Value in ' + esc(layerLabel(state.target)) + '</th></tr>';
        var plain = !filter && !onlyTarget;
        var html = (state.sections || []).map(function (s) {
            var keys = s.keys.filter(matches);
            if (!keys.length && !(plain && (s.form || (s.actions && s.actions.length)))) { return ''; }
            var setHere = s.keys.filter(function (k) { return k.target.set; }).length;
            return '<details class="section" data-section="' + esc(s.id) + '"' + (folded[s.id] ? '' : ' open') + '>'
                + '<summary>' + esc(s.title) + ' <span class="muted">' + s.keys.length + ' key' + (s.keys.length === 1 ? '' : 's') + (setHere ? ', ' + setHere + ' set in ' + esc(layerLabel(state.target)) : '') + '</span></summary>'
                + (plain && s.form ? formHtml(s) : '')
                + (plain && s.actions && s.actions.length ? '<div class="section-actions">' + buttonsHtml(s.id, s.actions, 'sectionAction') + '</div>' : '')
                + (keys.length ? '<table class="keys">' + head + keys.map(function (k) { return keyRowHtml(k, layers); }).join('') + '</table>' : '')
                + '</details>';
        }).join('');
        html += (state.questSections || []).map(function (q) {
            return '<details class="section quest" data-section="quest-' + esc(q.layer) + '"' + (folded['quest-' + q.layer] ? '' : ' open') + '>'
                + '<summary>' + esc(q.label) + ': its own sections <span class="muted">(read-only; edited on their own pages)</span></summary>'
                + Object.keys(q.sections).map(function (name) {
                    return '<div class="quest-section"><b>' + esc(name) + '</b><pre>' + esc(JSON.stringify(q.sections[name], null, 2)) + '</pre></div>';
                }).join('') + '</details>';
        }).join('');
        body.innerHTML = html || '<div class="muted">No keys match.</div>';
    }

    /** Open a section and bring it into view (a link or command named it). */
    function reveal(id) {
        var d = body.querySelector('details.section[data-section="' + id + '"]');
        if (!d) { return; }
        folded[id] = false;
        d.open = true;
        d.classList.add('revealed');
        if (typeof d.scrollIntoView === 'function') { d.scrollIntoView({ block: 'start' }); }
        setTimeout(function () { d.classList.remove('revealed'); }, 1600);
    }

    function render() {
        if (!state) { return; }
        renderBar();
        renderNotes();
        renderBody();
        if (state.reveal) { reveal(state.reveal); }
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

    document.addEventListener('click', function (event) {
        var button = event.target.closest('[data-action]');
        if (!button) { return; }
        var action = button.getAttribute('data-action');
        if (action === 'refresh') { lastError = ''; vscode.postMessage({ type: 'refresh' }); return; }
        if (action === 'sectionAction' || action === 'formAction') {
            var sec = sectionOf(button.getAttribute('data-section-id'));
            var list = sec ? (action === 'sectionAction' ? sec.actions : sec.form && sec.form.actions) : null;
            var a = list ? list[Number(button.getAttribute('data-index'))] : null;
            if (a) { lastError = ''; vscode.postMessage({ type: 'statusAction', action: a.action, params: a.params || {} }); }
            return;
        }
        if (action === 'saveForm') {
            var id = button.getAttribute('data-section-id');
            var form = body.querySelector('[data-form="' + id + '"]');
            var values = {};
            try {
                Array.prototype.forEach.call(form.querySelectorAll('.field'), function (el) { values[el.getAttribute('data-name')] = readField(el); });
            } catch (err) {
                lastError = id + ': ' + (err && err.message ? err.message : String(err));
                renderNotes();
                return;
            }
            lastError = '';
            vscode.postMessage({ type: 'saveForm', section: id, values: values });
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
        var found = keyOf(button);
        if (!found) { return; }
        lastError = '';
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
        if (event.target.id === 'filter') { filter = event.target.value.trim().toLowerCase(); renderBody(); }
    });
    document.addEventListener('toggle', function (event) {
        var d = event.target;
        if (d && d.classList && d.classList.contains('section')) { folded[d.getAttribute('data-section')] = !d.open; }
    }, true);
    window.addEventListener('message', function (event) {
        var msg = event.data || {};
        if (msg.type === 'error') { lastError = msg.message || 'Not saved'; if (state) { renderNotes(); } return; }
        if (msg.type === 'state') { state = msg; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
