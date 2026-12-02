// @ts-nocheck
// The prerequisites.yaml editor: the file's sections as cards — their secrets with the ways to provide each, and
// their tools — every field of the format, add / remove / move up and down at every level, the problems at the card
// they concern. Host: src/handlers/prerequisitesEditor-handler.ts posts {type: 'state', file, name, data,
// readOnlyReason, problems} on open and after every change of the file, and {type: 'select', nodeId} to select an
// entry of the PREREQUISITES view. The page posts {type: 'edit', edit} (utils/prerequisitesEdit.ts PrereqEdit:
// set / add / remove / move with the path into the file), 'openText' and 'ready'. There is no field for a secret's
// value: the file never holds one.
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
    var TYPES = INIT.secretTypes || [];
    var VIAS = INIT.vias || [];
    var VIA_REQUIRED = INIT.viaRequired || {};
    var VIA_OPTIONAL = INIT.viaOptional || {};
    var HELP = INIT.help || {};
    var root = document.getElementById('root');
    var last = null;
    /** The dotted path of the selected card, and a view node still to select once the data is here. */
    var selected = null;
    var pendingNode = INIT.select || null;

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
    function dotted(p) { return p.join('.'); }
    function pathAttr(p) { return esc(JSON.stringify(p)); }

    /** The problems of the card at `p`: its own and its fields' (not those of the cards inside it). */
    function problemsOf(p) {
        var at = dotted(p);
        return (last.problems || []).filter(function (x) {
            if (x.path === at) { return true; }
            if (at === '') { return x.path === 'formatVersion' || x.path === 'sections'; }
            return x.path.indexOf(at + '.') === 0 && /^[A-Za-z]+$/.test(x.path.slice(at.length + 1));
        });
    }
    function problemsHtml(p) {
        return problemsOf(p).map(function (x) {
            return '<div class="problem"><span class="codicon codicon-warning"></span> ' + (x.path ? '<span class="muted">' + esc(x.path) + ':</span> ' : '') + esc(x.message)
                + (x.source === 'schema' ? ' <span class="muted">(schema)</span>' : '') + '</div>';
        }).join('');
    }

    /** A text field (`multi`: a textarea) of the entry at `p`. */
    function field(p, name, value, def, opts) {
        opts = opts || {};
        var help = (HELP[def] || {})[name] || '';
        var key = esc(dotted(p.concat([name])));
        var attrs = ' data-path="' + pathAttr(p) + '" data-field="' + esc(name) + '" data-key="' + key + '"' + (help ? ' title="' + esc(help) + '"' : '');
        var input = opts.multi
            ? '<textarea rows="2"' + attrs + '>' + esc(value) + '</textarea>'
            : '<input type="text"' + attrs + ' value="' + esc(value) + '">';
        return '<label class="field' + (opts.required ? ' req' : '') + '"><span class="lbl">' + esc(opts.label || name) + (opts.required ? ' *' : '') + '</span>' + input + '</label>';
    }
    function select(p, name, value, choices, def) {
        var help = (HELP[def] || {})[name] || '';
        var known = choices.indexOf(value) >= 0;
        return '<label class="field req"><span class="lbl">' + esc(name) + ' *</span><select data-path="' + pathAttr(p) + '" data-field="' + esc(name) + '" data-key="' + esc(dotted(p.concat([name]))) + '"' + (help ? ' title="' + esc(help) + '"' : '') + '>'
            + (known ? '' : '<option value="" selected>(choose)</option>')
            + choices.map(function (c) { return '<option value="' + esc(c) + '"' + (c === value ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('')
            + '</select></label>';
    }
    function checkbox(p, name, value, def) {
        var help = (HELP[def] || {})[name] || '';
        return '<label class="field check"' + (help ? ' title="' + esc(help) + '"' : '') + '><input type="checkbox" data-path="' + pathAttr(p) + '" data-field="' + esc(name) + '" data-key="' + esc(dotted(p.concat([name]))) + '"' + (value !== false ? ' checked' : '') + '> ' + esc(name) + '</label>';
    }
    /** Up, down and remove for the entry at `p`, the `n`-th of `count`. */
    function tools(p, n, count, what) {
        var b = function (act, icon, title, disabled) {
            return '<button class="icon codicon codicon-' + icon + '" data-act="' + act + '" data-path="' + pathAttr(p) + '" title="' + esc(title) + '"' + (disabled ? ' disabled' : '') + '></button>';
        };
        return '<span class="tools">' + b('up', 'arrow-up', 'Move this ' + what + ' up', n === 0) + b('down', 'arrow-down', 'Move this ' + what + ' down', n === count - 1)
            + b('remove', 'trash', 'Remove this ' + what) + '</span>';
    }
    function addButton(listPath, kind, label) {
        return '<button class="add" data-act="add" data-kind="' + kind + '" data-path="' + pathAttr(listPath) + '"><span class="codicon codicon-add"></span> ' + esc(label) + '</button>';
    }
    function card(p, cls, head, body, n, count, what) {
        var at = dotted(p);
        return '<div class="card ' + cls + (selected === at ? ' selected' : '') + '" data-card="' + esc(at) + '">'
            + '<div class="card-head">' + head + tools(p, n, count, what) + '</div>' + problemsHtml(p) + body + '</div>';
    }
    function broken(p, n, count, what) {
        return card(p, 'broken', '<span class="title muted">This ' + what + ' is not a mapping</span>', '', n, count, what);
    }

    function renderOption(o, p, n, count) {
        if (!isObj(o)) { return broken(p, n, count, 'way to provide it'); }
        var via = o.via;
        var req = VIA_REQUIRED[via] || [];
        var opt = VIA_OPTIONAL[via] || [];
        var body = '<div class="grid">' + select(p, 'via', via, VIAS, 'option')
            + req.map(function (f) { return field(p, f, o[f], 'option', { required: true }); }).join('')
            + opt.map(function (f) { return field(p, f, o[f], 'option'); }).join('') + '</div>'
            + field(p, 'description', o.description, 'option', { multi: true })
            + field(p, 'check', o.check, 'option', { label: 'check (a command; exit code 0 = available)' });
        return card(p, 'option', '<span class="title">' + esc(via || 'way to provide it') + '</span>', body, n, count, 'way to provide it');
    }

    function renderSecret(s, p, n, count) {
        if (!isObj(s)) { return broken(p, n, count, 'secret'); }
        var options = Array.isArray(s.options) ? s.options : [];
        var body = '<div class="grid">' + field(p, 'id', s.id, 'secret', { required: true }) + field(p, 'title', s.title, 'secret', { required: true })
            + select(p, 'type', s.type, TYPES, 'secret')
            + (s.type === 'other' ? field(p, 'typeNote', s.typeNote, 'secret', { required: true }) : '')
            + checkbox(p, 'required', s.required, 'secret') + '</div>'
            + field(p, 'description', s.description, 'secret', { multi: true })
            + field(p, 'obtain', s.obtain, 'secret', { multi: true, label: 'obtain (how to get one)' })
            + '<div class="sub"><div class="sub-head">Ways to provide it</div>'
            + options.map(function (o, i) { return renderOption(o, p.concat(['options', i]), i, options.length); }).join('')
            + addButton(p.concat(['options']), 'option', 'Add a way to provide it') + '</div>';
        return card(p, 'secret', '<span class="codicon codicon-key"></span><span class="title">' + esc(s.title || s.id || 'secret') + '</span>', body, n, count, 'secret');
    }

    function renderTool(t, p, n, count) {
        if (!isObj(t)) { return broken(p, n, count, 'tool'); }
        var body = '<div class="grid">' + field(p, 'id', t.id, 'tool', { required: true }) + field(p, 'title', t.title, 'tool', { required: true })
            + field(p, 'command', t.command, 'tool', { required: true }) + checkbox(p, 'required', t.required, 'tool') + '</div>'
            + field(p, 'description', t.description, 'tool', { multi: true })
            + field(p, 'obtain', t.obtain, 'tool', { multi: true, label: 'obtain (how to install it)' })
            + field(p, 'check', t.check, 'tool', { label: 'check (a command; exit code 0 = present)' });
        return card(p, 'tool', '<span class="codicon codicon-tools"></span><span class="title">' + esc(t.title || t.id || 'tool') + '</span>', body, n, count, 'tool');
    }

    function renderSection(s, p, n, count) {
        if (!isObj(s)) { return broken(p, n, count, 'section'); }
        var secrets = Array.isArray(s.secrets) ? s.secrets : [];
        var tls = Array.isArray(s.tools) ? s.tools : [];
        var body = '<div class="grid">' + field(p, 'id', s.id, 'section', { required: true }) + field(p, 'title', s.title, 'section', { required: true }) + '</div>'
            + field(p, 'description', s.description, 'section', { multi: true })
            + '<div class="sub"><div class="sub-head">Secrets</div>'
            + secrets.map(function (x, i) { return renderSecret(x, p.concat(['secrets', i]), i, secrets.length); }).join('')
            + addButton(p.concat(['secrets']), 'secret', 'Add a secret') + '</div>'
            + '<div class="sub"><div class="sub-head">Tools</div>'
            + tls.map(function (x, i) { return renderTool(x, p.concat(['tools', i]), i, tls.length); }).join('')
            + addButton(p.concat(['tools']), 'tool', 'Add a tool') + '</div>';
        return card(p, 'section', '<span class="codicon codicon-symbol-namespace"></span><span class="title">' + esc(s.title || s.id || 'section') + '</span>', body, n, count, 'section');
    }

    var HELP_TEXT = 'What this project needs before it builds or runs: the secrets it reads, each with the ways it can be provided '
        + '(an environment variable, a .env key, a file, the keychain, …), and the software it expects on the PATH. '
        + 'Never a value: this file says where a secret is found, not what it is, so there is no field for one. '
        + 'Every change is written to the file at once; undo with Ctrl+Z / Cmd+Z.';

    /** The dotted path of a view node (`<section>`, `<section>/<secret>`, `<section>/tool:<tool>`); null when not there. */
    function nodePath(nodeId) {
        var data = last && last.data;
        if (!data) { return null; }
        var parts = String(nodeId).split('/');
        var si = data.sections.findIndex(function (s) { return isObj(s) && s.id === parts[0]; });
        if (si < 0) { return null; }
        if (parts.length < 2) { return 'sections.' + si; }
        var tool = parts[1].indexOf('tool:') === 0;
        var id = tool ? parts[1].slice(5) : parts[1];
        var list = (tool ? data.sections[si].tools : data.sections[si].secrets) || [];
        var ii = list.findIndex(function (x) { return isObj(x) && x.id === id; });
        return ii < 0 ? 'sections.' + si : 'sections.' + si + '.' + (tool ? 'tools.' : 'secrets.') + ii;
    }

    function render() {
        if (!last) { return; }
        var focus = document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('data-key') : null;
        var html = '<div class="head"><span class="file">' + esc(last.name) + '/prerequisites.yaml</span>'
            + '<button class="secondary" data-act="openText" title="Open the file in the text editor">Open as text</button></div>'
            + '<div class="help">' + esc(HELP_TEXT) + '</div>';
        if (last.readOnlyReason) {
            html += '<div class="readonly"><b>The file cannot be edited here:</b> ' + esc(last.readOnlyReason) + '. Fix it in the text editor; this page follows.</div>'
                + (last.problems || []).filter(function (x) { return x.path; }).map(function (x) { return '<div class="problem">' + esc(x.path) + ': ' + esc(x.message) + '</div>'; }).join('');
            root.innerHTML = html;
            return;
        }
        var sections = last.data.sections;
        html += problemsHtml([]) + sections.map(function (s, i) { return renderSection(s, ['sections', i], i, sections.length); }).join('')
            + addButton(['sections'], 'section', 'Add a section');
        root.innerHTML = html;
        if (focus) {
            var again = root.querySelector('[data-key="' + focus.replace(/"/g, '\\"') + '"]');
            if (again) { again.focus(); }
        }
    }

    function selectNode(nodeId) {
        var p = nodePath(nodeId);
        if (!p) { return; }
        selected = p;
        pendingNode = null;
        render();
        var el = root.querySelector('[data-card="' + p + '"]');
        if (el && el.scrollIntoView) { el.scrollIntoView({ block: 'start' }); }
    }

    function post(edit) { vscode.postMessage({ type: 'edit', edit: edit }); }

    root.addEventListener('change', function (e) {
        var t = e.target;
        if (!t.dataset || !t.dataset.field) { return; }
        var p = JSON.parse(t.dataset.path).concat([t.dataset.field]);
        if (t.type === 'checkbox') { post({ op: 'set', path: p, value: t.checked }); return; }
        if (t.tagName === 'SELECT' && t.value === '') { return; }
        var v = t.value.trim() === '' ? null : t.value;
        post({ op: 'set', path: p, value: v });
    });
    root.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]');
        if (!b || b.disabled) { return; }
        var act = b.dataset.act;
        if (act === 'openText') { vscode.postMessage({ type: 'openText' }); return; }
        var p = JSON.parse(b.dataset.path);
        if (act === 'add') { post({ op: 'add', path: p, kind: b.dataset.kind }); return; }
        if (act === 'remove') { post({ op: 'remove', path: p }); return; }
        if (act === 'up' || act === 'down') { post({ op: 'move', path: p, delta: act === 'up' ? -1 : 1 }); return; }
    });
    root.addEventListener('focusin', function (e) {
        var c = e.target.closest && e.target.closest('[data-card]');
        if (!c || selected === c.dataset.card) { return; }
        var before = root.querySelector('.card.selected');
        if (before) { before.classList.remove('selected'); }
        // The innermost card holding the field.
        selected = c.dataset.card;
        c.classList.add('selected');
    });

    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') {
            last = m;
            render();
            if (pendingNode) { selectNode(pendingNode); }
        }
        if (m.type === 'select' && m.nodeId) {
            pendingNode = m.nodeId;
            if (last) { selectNode(m.nodeId); }
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
