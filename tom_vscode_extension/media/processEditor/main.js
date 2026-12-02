// @ts-nocheck
// Process editor — host: src/handlers/processEditor-handler.ts.
//
// The selected process is one model, `doc.def` (the .process.yaml as an
// object) plus `doc.description` (its .md). The form is rendered from the
// model; typing writes into the model without re-rendering (focus stays), the
// structural buttons (add, remove, move) change the model and re-render.
// Every change is validated by the host (validateProcessDefinition), debounced.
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

    var listEl = /** @type {HTMLElement} */ (document.getElementById('list'));
    var mainEl = /** @type {HTMLElement} */ (document.getElementById('main'));
    var processes = [];
    var roles = [];
    var currentProcess = '';
    var selected = '';
    /** @type {{id: string, def: any, description: string, errors: any[], files: any, dirty: boolean, status: string} | null} */
    var doc = null;
    /** Phases folded by the user, by index — kept across re-renders. */
    var folded = {};
    var validateTimer = null;

    function post(msg) { vscode.postMessage(msg); }

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // ---- The model ----------------------------------------------------------

    function parsePath(p) { return p.split('.').map(function (k) { return /^\d+$/.test(k) ? Number(k) : k; }); }

    function getAt(path) {
        var node = doc && doc.def;
        for (var i = 0; i < path.length && node !== null && node !== undefined; i++) { node = node[path[i]]; }
        return node;
    }

    /** Set a field; an empty optional value removes the key, so the YAML stays minimal. */
    function setAt(path, value) {
        var parent = getAt(path.slice(0, -1));
        var key = path[path.length - 1];
        if (!parent) { return; }
        if ((value === '' || value === false || value === undefined) && key !== 'id' && key !== 'title') { delete parent[key]; } else { parent[key] = value; }
    }

    /** An id not used among `items` yet: base, base2, base3, … */
    function freshId(base, items) {
        var used = {};
        (items || []).forEach(function (x) { if (x) { used[x.id] = true; } });
        if (!used[base]) { return base; }
        for (var n = 2; ; n++) { if (!used[base + n]) { return base + n; } }
    }

    function phaseNodes(phase) {
        return (phase.steps || []).concat([phase.gate, phase.postGate]).filter(Boolean);
    }

    function changed() {
        if (!doc) { return; }
        doc.dirty = true;
        doc.status = '';
        updateHead();
        clearTimeout(validateTimer);
        validateTimer = setTimeout(function () { post({ type: 'validate', definition: doc && doc.def }); }, 300);
    }

    // ---- Rendering ----------------------------------------------------------

    function renderList() {
        listEl.innerHTML = processes.map(function (p) {
            return '<li class="item' + (p.id === selected ? ' selected' : '') + '" data-id="' + esc(p.id) + '">'
                + '<span class="item-name">' + esc(p.name) + '</span>'
                + '<span class="item-id">' + esc(p.id) + '</span>'
                + (p.id === currentProcess ? '<span class="badge" title="The active quest follows this process">current</span>' : '')
                + (p.valid ? '' : '<span class="badge error" title="' + p.errorCount + ' problem(s)">invalid</span>')
                + '</li>';
        }).join('') || '<li class="muted">No processes yet.</li>';
        // The move buttons follow the selection: off at the list's ends and without one.
        var at = processes.map(function (p) { return p.id; }).indexOf(selected);
        /** @type {HTMLButtonElement} */ (document.getElementById('btn-move-up')).disabled = at <= 0;
        /** @type {HTMLButtonElement} */ (document.getElementById('btn-move-down')).disabled = at < 0 || at >= processes.length - 1;
    }

    function roleSelect(path, value) {
        var options = [''].concat(roles);
        if (value && options.indexOf(value) < 0) { options.push(value); }
        return '<select data-path="' + path + '" title="The role doing this step">' + options.map(function (r) {
            return '<option value="' + esc(r) + '"' + (r === (value || '') ? ' selected' : '') + '>' + (r ? esc(r) : '— no role —') + '</option>';
        }).join('') + '</select>';
    }

    function text(path, value, placeholder, cls) {
        return '<input type="text" class="' + (cls || '') + '" data-path="' + path + '" value="' + esc(value) + '" placeholder="' + esc(placeholder) + '">';
    }

    function repeatFields(path, node, what) {
        return '<label class="check" title="May run in several iterations"><input type="checkbox" data-path="' + path + '.repeatable" data-kind="bool"' + (node.repeatable ? ' checked' : '') + '> repeatable</label>'
            + '<input type="number" min="1" class="max" data-path="' + path + '.maxIterations" data-kind="int" value="' + esc(node.maxIterations || '') + '" placeholder="max" title="At most this many iterations of the ' + what + ' (needs repeatable)">';
    }

    function moveButtons(path, index, count, removable) {
        return '<span class="card-ops">'
            + '<button class="icon" data-op="up" data-path="' + path + '"' + (index === 0 ? ' disabled' : '') + ' title="Move up"><span class="codicon codicon-arrow-up"></span></button>'
            + '<button class="icon" data-op="down" data-path="' + path + '"' + (index === count - 1 ? ' disabled' : '') + ' title="Move down"><span class="codicon codicon-arrow-down"></span></button>'
            + (removable ? '<button class="icon" data-op="remove" data-path="' + path + '" title="Remove"><span class="codicon codicon-trash"></span></button>' : '')
            + '</span>';
    }

    function description(path, value, rows) {
        return '<textarea data-path="' + path + '.description" rows="' + (rows || 2) + '" placeholder="Description (Markdown) — shown behind the ? in the PROCESS view and in the system prompt">' + esc(value || '') + '</textarea>';
    }

    function promptField(path, value) {
        return '<textarea class="prompt" data-path="' + path + '.prompt" rows="2" placeholder="Prompt — what is to be done when it starts; the PROCESS view\'s action buttons put it into the prompt they queue (${action-prompt})">' + esc(value || '') + '</textarea>';
    }

    /** How a session spec reads: `name based on X, per prompt, profile`; `inherited` when unset. */
    function sessionText(spec) {
        if (!spec) { return 'inherited'; }
        var s = typeof spec === 'string' ? { name: spec } : spec;
        var mode = s.mode === 'fork-from-base' ? 'per-prompt' : s.mode;
        return (s.name || '?')
            + (s.basedOn ? ' based on ' + s.basedOn : '')
            + (mode === 'per-prompt' ? ', per prompt' : mode === 'per-iteration' ? ', per iteration' : '')
            + (s.profile ? ', ' + s.profile : '');
    }

    /**
     * The session of a node (the process, a phase, step, gate, post-gate step
     * or sub-step): a label like the queue's that opens the session picker on
     * the host (it edits the definition only — Proceed creates the session),
     * and a button that clears it (inherited from the enclosing level).
     */
    function sessionFields(path, spec) {
        return '<span class="session-fields" title="The session the prompts of this node run in; inherited from the enclosing level when unset">'
            + '<span class="codicon codicon-comment-discussion"></span>'
            + '<button class="session-link' + (spec ? '' : ' inherited') + '" data-op="pick-session" data-path="' + path + '" title="Pick a session or describe a new one">'
            + esc(sessionText(spec)) + '</button>'
            + (spec ? '<button class="icon" data-op="clear-session" data-path="' + path + '" title="Clear: inherit the enclosing level\'s session"><span class="codicon codicon-close"></span></button>' : '')
            + '</span>';
    }

    /**
     * Whether a phase or step runs: `optional` (the user may leave it out) and
     * `when:` — a variable test the extension decides, or a text the agent
     * judges at Proceed. Not on a gate.
     */
    function conditionFields(path, node, what, forTarget) {
        var when = node.when || null;
        var mode = !when ? '' : typeof when.judge === 'string' ? 'judge' : 'var';
        var modes = forTarget ? [
            { value: '', label: 'no condition' },
            { value: 'var', label: 'when a variable…' },
            { value: 'judge', label: 'when (for the agent)…' },
        ] : [
            { value: '', label: 'always runs' },
            { value: 'var', label: 'runs when a variable…' },
            { value: 'judge', label: 'runs when the agent judges…' },
        ];
        var html = '<div class="cond">'
            + (forTarget ? '' : '<label class="check" title="The user may leave the ' + what + ' out (Leave out in the PROCESS view); left out, it is recorded"><input type="checkbox" data-path="' + path + '.optional" data-kind="bool"' + (node.optional ? ' checked' : '') + '> optional</label>')
            + '<select data-cond-mode="' + path + '" title="When the ' + what + ' runs: a variable test is decided by the extension (a ' + what + ' it fails is passed by and recorded); a text is judged by the agent at Proceed">'
            + modes.map(function (m) { return '<option value="' + m.value + '"' + (m.value === mode ? ' selected' : '') + '>' + m.label + '</option>'; }).join('') + '</select>';
        if (mode === 'judge') {
            html += text(path + '.when.judge', when.judge, 'e.g. the change touches the data model', 'cond-judge');
        } else if (mode === 'var') {
            var test = when.set === true ? 'set' : when.set === false ? 'unset' : when.notEquals !== undefined ? 'notEquals' : when.in !== undefined ? 'in' : 'equals';
            var tests = [['equals', 'is'], ['notEquals', 'is not'], ['in', 'is one of'], ['set', 'is set'], ['unset', 'is not set']];
            html += text(path + '.when.var', when.var, 'variable, e.g. spec-mode', 'cond-var')
                + '<select data-cond-test="' + path + '" title="The test">' + tests.map(function (x) {
                    return '<option value="' + x[0] + '"' + (x[0] === test ? ' selected' : '') + '>' + x[1] + '</option>';
                }).join('') + '</select>';
            if (test === 'equals' || test === 'notEquals') { html += text(path + '.when.' + test, when[test], 'value', 'cond-value'); }
            if (test === 'in') {
                html += '<input type="text" class="cond-value" data-path="' + path + '.when.in" data-kind="list" value="' + esc((when.in || []).join(', ')) + '" placeholder="values, comma-separated">';
            }
        }
        return html + '</div>';
    }

    /**
     * A decision step (`decision:`, vscimpb95): how it decides — auto (the
     * first target whose condition holds), user (the Decide… dialog), judge
     * (the agent at Proceed) — and its targets, any step or phase of the
     * process, each with a label and a condition.
     */
    function decisionBlock(path, step) {
        var d = step.decision;
        var head = '<summary>Decision step' + (d ? ' — ' + esc(d.mode || 'user') + ', ' + (d.targets || []).length + ' target(s)' : '') + '</summary>';
        var targetOptions = [{ value: '', label: '— choose —' }].concat(targetOptionsList());
        if (!d) {
            var gotoOptions = [{ value: '', label: '— no goto —' }].concat(targetOptionsList());
            var gotoValue = step.goto || '';
            return '<details class="proc-lists decision-block"' + (gotoValue ? ' open' : '') + '><summary>' + (gotoValue ? 'Goto step — ' + esc(gotoValue) : 'Decision step') + '</summary><div class="proc-list"><div class="note">A decision step chooses where the process goes when the step before it has finished — any step or phase, earlier or later; it has no sub-steps. A goto step always goes on at one place (e.g. past the other alternative at the end of a branch).</div>'
                + (gotoValue ? '' : '<button class="add" data-op="make-decision" data-path="' + path + '"><span class="codicon codicon-git-compare"></span> make it a decision step</button>')
                + '<label class="io-map">goto <select data-path="' + path + '.goto" title="Where the process goes on when it reaches this step">' + gotoOptions.map(function (o) {
                    return '<option value="' + esc(o.value) + '"' + (o.value === gotoValue ? ' selected' : '') + '>' + esc(o.label) + '</option>';
                }).join('') + '</select></label></div></details>';
        }
        var modes = [['user', 'the user decides (Decide…)'], ['auto', 'automatic: the first target whose condition holds'], ['judge', 'the agent judges at Proceed']];
        var html = '<details class="proc-lists decision-block" open>' + head + '<div class="proc-list">'
            + '<label class="io-map">decided by <select data-path="' + path + '.decision.mode">' + modes.map(function (m) {
                return '<option value="' + m[0] + '"' + (m[0] === (d.mode || 'user') ? ' selected' : '') + '>' + esc(m[1]) + '</option>';
            }).join('') + '</select></label>'
            + '<button class="icon" data-op="remove-decision" data-path="' + path + '" title="No decision step any more"><span class="codicon codicon-trash"></span></button>';
        (d.targets || []).forEach(function (t, k) {
            var tp = path + '.decision.targets.' + k;
            var value = t.to || '';
            var opts = targetOptions.some(function (o) { return o.value === value; }) ? targetOptions : targetOptions.concat([{ value: value, label: value + ' (as written)' }]);
            html += '<div class="proc-entry decision-target">'
                + '<select data-path="' + tp + '.to" title="Where this choice goes">' + opts.map(function (o) {
                    return '<option value="' + esc(o.value) + '"' + (o.value === value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
                }).join('') + '</select>'
                + text(tp + '.label', t.label, 'label (default: Go to …)', 'proc-desc')
                + '<button class="icon" data-op="remove" data-path="' + tp + '" title="Remove"><span class="codicon codicon-trash"></span></button>'
                + conditionFields(tp, t, 'target', true)
                + '</div>';
        });
        return html + '<button class="add" data-op="add-target" data-path="' + path + '"><span class="codicon codicon-add"></span> target</button></div></details>';
    }

    /** The gate's failure target: one of the phase's steps, or the gate run again (unset). */
    function onFailField(path, gate, phaseStepsList) {
        var value = gate.onFail || '';
        var options = [{ value: '', label: 'Run the gate again' }].concat(phaseStepsList.map(function (s, i) {
            return { value: s.id, label: 'Back to ' + (i + 1) + '. ' + (s.name || s.id) };
        }));
        return '<label class="on-fail" title="Where the decision after the gate goes when the gate failed">If the gate fails: '
            + '<select data-path="' + path + '.onFail">' + options.map(function (o) {
                return '<option value="' + esc(o.value) + '"' + (o.value === value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
            }).join('') + '</select></label>';
    }

    /**
     * A step's closed lists: `subprocesses:` (a level that hands a result back)
     * and `branches:` (hands nothing back). Each entry names a process and may
     * fill its declared inputs (a text the placeholder engine resolves when the
     * level starts). An entry written as a bare id is held as {process} while
     * editing; the writer folds one without description or inputs back.
     */
    function processListsBlock(path, step) {
        var html = '';
        ['subprocesses', 'branches'].forEach(function (key) {
            var list = step[key] || [];
            for (var k = 0; k < list.length; k++) { if (typeof list[k] === 'string') { list[k] = { process: list[k] }; } }
            var rows = list.map(function (entry, k) {
                var ep = path + '.' + key + '.' + k;
                var target = processes.find(function (p) { return p.id === entry.process; });
                var declared = (target && target.inputs) || [];
                if (declared.length && !entry.inputs) { entry.inputs = {}; }
                var options = [{ id: '', name: '— pick a process —' }].concat(processes);
                if (entry.process && !target) { options.push({ id: entry.process, name: entry.process + ' (not defined)' }); }
                var inputs = declared.map(function (d) {
                    return '<label class="io-map" title="' + esc(d.description || '') + '"><code>' + esc(d.name) + '</code>' + (d.required ? '*' : '') + ' ← '
                        + text(ep + '.inputs.' + d.name, entry.inputs[d.name], d.kind ? d.kind + ', e.g. ${…}' : 'a text, ${…} resolved at the start', 'io-from') + '</label>';
                }).join('');
                return '<div class="proc-entry">'
                    + '<select data-path="' + ep + '.process" title="The process this step may start">' + options.map(function (o) {
                        return '<option value="' + esc(o.id) + '"' + (o.id === (entry.process || '') ? ' selected' : '') + '>' + esc(o.name || o.id) + '</option>';
                    }).join('') + '</select>'
                    + text(ep + '.description', entry.description, 'why or when to start it (optional)', 'proc-desc')
                    + '<button class="icon" data-op="remove" data-path="' + ep + '" title="Remove"><span class="codicon codicon-trash"></span></button>'
                    + (inputs ? '<div class="io-maps">' + inputs + '</div>' : '')
                    + '</div>';
            }).join('');
            html += '<div class="proc-list"><div class="note">' + (key === 'subprocesses'
                ? 'Subprocesses — may start from here and hand a result back (its outputs, ${sub.&lt;process&gt;.&lt;name&gt;})'
                : 'Branches — may start from here and hand nothing back') + '. Only the listed processes start from this ' + (path.indexOf('.substeps.') >= 0 ? 'sub-step' : 'step') + '.</div>'
                + rows
                + '<button class="add" data-op="add-entry" data-path="' + path + '.' + key + '"><span class="codicon codicon-add"></span> ' + (key === 'subprocesses' ? 'subprocess' : 'branch') + '</button></div>';
        });
        return '<details class="proc-lists"' + ((step.subprocesses && step.subprocesses.length) || (step.branches && step.branches.length) ? ' open' : '') + '><summary>Subprocesses and branches</summary>' + html + '</details>';
    }

    /** Where a document entry takes its files from (vscimpb163): one path, a written list, a chat variable. */
    function docSource(d) {
        return d && d.fromVariable !== undefined ? 'variable' : d && d.paths !== undefined ? 'list' : 'path';
    }

    /**
     * The documents a position puts in front of the user (`documents:`, vscimpb64): a review step's. Each a
     * labelled document with its files (vscimpb163): one path with placeholders (${<chat variable>},
     * ${input.<name>}, ${output.<name>}, ${dirname:<variable>}), a list of paths, or a chat variable holding
     * comma-separated paths — a group under the label; the PROCESS view links each file. A sub-step without its
     * own takes its step's.
     */
    function documentsBlock(path, step) {
        var list = step.documents || [];
        var rows = list.map(function (d, k) {
            var dp = path + '.documents.' + k;
            var source = docSource(d);
            var field = source === 'variable'
                ? text(dp + '.fromVariable', d.fromVariable, 'chat variable holding comma-separated paths, e.g. design-files', 'doc-path')
                : source === 'list'
                    ? '<input type="text" class="doc-path" data-path="' + dp + '.paths" data-kind="list" value="' + esc((d.paths || []).join(', ')) + '" placeholder="paths, comma-separated (placeholders allowed)">'
                    : text(dp + '.path', d.path, 'path, e.g. ${idea-document} or ${dirname:idea-document}/${idea}.todos.md', 'doc-path');
            return '<div class="proc-entry doc-entry">'
                + '<select class="doc-source" data-doc-source="' + dp + '" title="Where the document\'s files come from: one file, a list of files, or a chat variable holding several (a group under the label)">'
                + [['path', 'one file'], ['list', 'files'], ['variable', 'from variable']].map(function (o) {
                    return '<option value="' + o[0] + '"' + (o[0] === source ? ' selected' : '') + '>' + o[1] + '</option>';
                }).join('') + '</select>'
                + field
                + text(dp + '.label', d.label, source === 'path' ? 'label (default: the file name)' : 'label of the group', 'doc-label')
                + '<button class="icon" data-op="remove" data-path="' + dp + '" title="Remove"><span class="codicon codicon-trash"></span></button>'
                + '</div>';
        }).join('');
        return '<details class="proc-lists documents"' + (list.length ? ' open' : '') + '><summary>Documents</summary>'
            + '<div class="proc-list"><div class="note">The documents this ' + (path.indexOf('.substeps.') >= 0 ? 'sub-step' : 'step')
            + ' puts in front of the user (a review): the PROCESS view shows a link to each — a .md file opens in the MD Browser, a process definition in the process editor, any other file in its editor. '
            + 'Placeholders: ${&lt;chat variable&gt;}, ${input.&lt;name&gt;}, ${output.&lt;name&gt;}, ${dirname:&lt;variable&gt;}. '
            + 'A document may be a group: <i>files</i> (a list) or <i>from variable</i> (a chat variable holding comma-separated paths), one link per file under its label.'
            + (path.indexOf('.substeps.') >= 0 ? ' Without documents of its own, the sub-step takes its step\'s.' : '') + '</div>'
            + rows
            + '<button class="add" data-op="add-document" data-path="' + path + '"><span class="codicon codicon-add"></span> document</button></div></details>';
    }

    /**
     * Follow-up processes (`followUps:`, vscimpb47) of the process, a phase or
     * a step: where the quest may continue when that level ends — a process,
     * its phase and step (the first ones when not named), what to carry and
     * the call context (`name: text` lines, resolved when the switch is made,
     * read as ${origin.<name>}). Offered at the decision at the level's end.
     */
    function followUpsBlock(path, node, what) {
        var list = node.followUps || [];
        var lp = path ? path + '.followUps' : 'followUps';
        var rows = list.map(function (entry, k) {
            var ep = lp + '.' + k;
            var target = processes.find(function (p) { return p.id === entry.process; });
            var options = [{ id: '', name: '— pick a process —' }].concat(processes);
            if (entry.process && !target) { options.push({ id: entry.process, name: entry.process + ' (not defined)' }); }
            var phases = (target && target.phases) || [];
            var phase = phases.find(function (ph) { return ph.id === entry.phase; });
            var phaseOptions = [{ id: '', name: '— its first phase —' }].concat(phases);
            if (entry.phase && !phase) { phaseOptions.push({ id: entry.phase, name: entry.phase + ' (not in the process)' }); }
            var steps = (phase && phase.steps) || [];
            var stepOptions = [{ id: '', name: '— the phase\'s first step —' }].concat(steps);
            if (entry.step && !steps.some(function (st) { return st.id === entry.step; })) { stepOptions.push({ id: entry.step, name: entry.step + ' (not in the phase)' }); }
            var sel = function (key, opts, value, title, disabled) {
                return '<select data-path="' + ep + '.' + key + '" title="' + esc(title) + '"' + (disabled ? ' disabled' : '') + '>' + opts.map(function (o) {
                    return '<option value="' + esc(o.id) + '"' + (o.id === (value || '') ? ' selected' : '') + '>' + esc(o.name || o.id) + '</option>';
                }).join('') + '</select>';
            };
            var context = Object.keys(entry.context || {}).map(function (n) { return n + ': ' + entry.context[n]; }).join('\n');
            return '<div class="proc-entry follow-up">'
                + sel('process', options, entry.process, 'The process to continue in')
                + sel('phase', phaseOptions, entry.phase, 'The phase to continue at', !target)
                + sel('step', stepOptions, entry.step, 'The step of that phase to continue at', !phase)
                + text(ep + '.description', entry.description, 'what continuing there is for (optional)', 'proc-desc')
                + '<button class="icon" data-op="remove" data-path="' + ep + '" title="Remove"><span class="codicon codicon-trash"></span></button>'
                + '<div class="io-maps"><label class="io-map" title="Chat variables the follow-up relies on; their values are recorded with the switch">carry '
                + '<input type="text" data-path="' + ep + '.carry" data-kind="list" value="' + esc((entry.carry || []).join(', ')) + '" placeholder="chat variables, comma-separated"></label>'
                + '<label class="io-map" title="The call context: one name: text per line, resolved when the switch is made; the follow-up reads ${origin.<name>}">call context '
                + '<textarea data-path="' + ep + '.context" data-kind="kv" rows="2" placeholder="file: ${input.folder}/change.md">' + esc(context) + '</textarea></label></div>'
                + '</div>';
        }).join('');
        return '<details class="proc-lists follow-ups"' + (list.length ? ' open' : '') + '><summary>Follow-up processes</summary>'
            + '<div class="proc-list"><div class="note">Where the quest may continue when this ' + what + ' ends: offered at the decision there ("Continue in …"); '
            + 'the position switches to the process named, in the same run, its chat variables kept. Its prompts read ${process-origin} and ${origin.&lt;name&gt;}.</div>'
            + rows
            + '<button class="add" data-op="add-entry" data-path="' + lp + '"><span class="codicon codicon-add"></span> follow-up</button></div></details>';
    }

    /** A step card; `kind` is step, gate, post-gate or substep. */
    function stepCard(step, path, kind, index, count, phaseStepsList) {
        var title = { step: 'Step ' + (index + 1), gate: 'Quality gate', 'post-gate': 'Post-gate step', substep: 'Sub-step ' + (index + 1) }[kind];
        var html = '<div class="card ' + kind + '" data-node="' + path + '">'
            + '<div class="card-head"><span class="kind">' + title + '</span>'
            + text(path + '.id', step.id, 'id', 'id')
            + text(path + '.name', step.name, 'name', 'name')
            + roleSelect(path + '.role', step.role)
            + repeatFields(path, step, kind === 'substep' ? 'sub-step' : 'step')
            + (kind !== 'gate' && !(step.substeps && step.substeps.length)
                ? '<label class="check user-action-check" title="Done by the user, not by an agent: runs no prompt; Proceed asks to confirm it is done"><input type="checkbox" data-path="' + path + '.userAction" data-kind="bool"' + (step.userAction ? ' checked' : '') + '> user action</label>'
                : '')
            + (kind === 'step' || kind === 'substep' ? moveButtons(path, index, count, true) : '')
            + (kind === 'post-gate' ? '<span class="card-ops"><button class="icon" data-op="remove-postgate" data-path="' + path + '" title="Remove the post-gate step"><span class="codicon codicon-trash"></span></button></span>' : '')
            + '</div>'
            + description(path, step.description, 2)
            + promptField(path, step.prompt)
            + sessionFields(path, step.session)
            + (kind === 'step' || kind === 'post-gate' ? conditionFields(path, step, 'step') : '')
            + (kind === 'gate' ? onFailField(path, step, phaseStepsList || []) : '')
            + processListsBlock(path, step)
            + documentsBlock(path, step)
            + (kind !== 'substep' ? followUpsBlock(path, step, 'step') : '')
            + (kind === 'step' && !(step.substeps && step.substeps.length) ? decisionBlock(path, step) : '');
        if (kind !== 'substep') {
            var subs = step.substeps || [];
            if (subs.length) {
                html += '<div class="subs"><div class="note">A step with sub-steps is a group: the sub-steps are the actions' + (step.role ? '; its role applies to those that name none' : '') + '.</div>'
                    + subs.map(function (s, k) { return stepCard(s, path + '.substeps.' + k, 'substep', k, subs.length); }).join('') + '</div>';
            }
            html += '<button class="add" data-op="add-substep" data-path="' + path + '"><span class="codicon codicon-add"></span> sub-step</button>';
        }
        if (kind === 'post-gate') {
            var todos = step.todos || [];
            html += '<div class="todos"><div class="note">Todos done after the gate passed, before the next phase starts.</div>'
                + todos.map(function (t, k) {
                    var tp = path + '.todos.' + k;
                    return '<div class="todo">' + text(tp + '.title', t.title, 'title', 'todo-title') + text(tp + '.description', t.description, 'description (optional)', 'todo-desc')
                        + '<button class="icon" data-op="remove" data-path="' + tp + '" title="Remove"><span class="codicon codicon-trash"></span></button></div>';
                }).join('')
                + '<button class="add" data-op="add-todo" data-path="' + path + '"><span class="codicon codicon-add"></span> todo</button>'
                + '<label class="prefix">and quest todos with the id prefix ' + text(path + '.todoPrefix', step.todoPrefix, 'e.g. phasetodos1', 'todo-prefix') + '</label>'
                + '</div>';
        }
        return html + '</div>';
    }

    /** Every phase and step as a target option (decision targets, goto). */
    function targetOptionsList() {
        var out = [];
        ((doc && doc.def && doc.def.phases) || []).forEach(function (p, i) {
            out.push({ value: p.id, label: 'Phase ' + (i + 1) + ': ' + (p.name || p.id) + ' (its start)' });
            var all = (p.steps || []).concat(p.gate ? [p.gate] : []).concat(p.postGate ? [p.postGate] : []);
            all.forEach(function (st) { out.push({ value: p.id + '/' + st.id, label: '    ' + (p.name || p.id) + ' › ' + (st.name || st.id) }); });
        });
        return out;
    }

    /** The phases that follow a phase (vscimpb96): `next:` — unset the following one; `[]` the end. */
    function successorText(phases, i) {
        var phase = phases[i];
        var name = function (id) { var p = phases.find(function (x) { return x.id === id; }); return p ? (p.name || p.id) : id; };
        if (!Array.isArray(phase.next)) { return phases[i + 1] ? name(phases[i + 1].id) : 'the end'; }
        if (!phase.next.length) { return 'the end'; }
        return phase.next.map(function (e) { return typeof e === 'string' ? name(e) : e.end ? 'the end' : name(e.phase || '?'); }).join(' or ');
    }

    function nextBlock(path, phase, i) {
        var phases = (doc && doc.def && doc.def.phases) || [];
        var list = phase.next;
        var np = path + '.next';
        var options = [{ value: '', label: '— choose —' }].concat(phases.filter(function (p) { return p.id !== phase.id; }).map(function (p) {
            return { value: p.id, label: 'Phase ' + (phases.indexOf(p) + 1) + ': ' + (p.name || p.id) };
        })).concat([{ value: '(end)', label: 'the end of the process' }]);
        var sel = function (dataPath, value) {
            return '<select data-path="' + dataPath + '" title="The phase that may follow">' + options.map(function (o) {
                return '<option value="' + esc(o.value) + '"' + (o.value === value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
            }).join('') + '</select>';
        };
        var html = '<details class="proc-lists next-block"' + (Array.isArray(list) ? ' open' : '') + '><summary>Followed by: ' + esc(successorText(phases, i)) + '</summary><div class="proc-list">';
        if (!Array.isArray(list)) {
            html += '<div class="note">By default the following phase comes next (after the last phase the process ends). Name the phases that may follow to branch: the decision at this phase\'s end offers each whose condition does not fail.</div>'
                + '<button class="add" data-op="add-next" data-path="' + path + '"><span class="codicon codicon-git-merge"></span> name the phases that follow</button>';
        } else {
            list.forEach(function (e, k) {
                var ep = np + '.' + k;
                html += '<div class="proc-entry next-entry">';
                if (typeof e === 'string') {
                    html += sel(ep, e) + '<button class="icon" data-op="next-condition" data-path="' + ep + '" title="Give it a label and a condition"><span class="codicon codicon-filter"></span></button>';
                } else {
                    html += sel(ep + '.phase', e.end ? '(end)' : (e.phase || '')) + text(ep + '.label', e.label, 'label (optional)', 'proc-desc') + conditionFields(ep, e, 'phase', true);
                }
                html += '<button class="icon" data-op="remove" data-path="' + ep + '" title="Remove"><span class="codicon codicon-trash"></span></button></div>';
            });
            if (!list.length) { html += '<div class="note">No phase follows: the process ends after this phase.</div>'; }
            html += '<button class="add" data-op="add-next-entry" data-path="' + path + '"><span class="codicon codicon-add"></span> phase</button>'
                + '<button class="icon" data-op="clear-next" data-path="' + path + '" title="Back to the default: the following phase"><span class="codicon codicon-discard"></span></button>';
        }
        return html + '</div></details>';
    }

    function phaseCard(phase, i, count) {
        var path = 'phases.' + i;
        var steps = phase.steps || [];
        return '<details class="phase" data-phase="' + i + '"' + (folded[i] ? '' : ' open') + '>'
            + '<summary><span class="phase-title">Phase ' + (i + 1) + (phase.name ? ': ' + esc(phase.name) : '') + '</span>' + moveButtons(path, i, count, count > 1) + '</summary>'
            + '<div class="card-head">' + text(path + '.id', phase.id, 'id', 'id') + text(path + '.name', phase.name, 'name', 'name') + repeatFields(path, phase, 'phase') + '</div>'
            + description(path, phase.description, 3)
            + promptField(path, phase.prompt)
            + sessionFields(path, phase.session)
            + conditionFields(path, phase, 'phase')
            + followUpsBlock(path, phase, 'phase')
            + nextBlock(path, phase, i)
            + '<div class="steps">' + steps.map(function (s, k) { return stepCard(s, path + '.steps.' + k, 'step', k, steps.length); }).join('') + '</div>'
            + '<button class="add" data-op="add-step" data-path="' + path + '"><span class="codicon codicon-add"></span> step</button>'
            + stepCard(phase.gate || { id: '' }, path + '.gate', 'gate', 0, 1, steps)
            + (phase.postGate ? stepCard(phase.postGate, path + '.postGate', 'post-gate', 0, 1)
                : '<button class="add" data-op="add-postgate" data-path="' + path + '"><span class="codicon codicon-add"></span> post-gate step (todos after the gate passed)</button>')
            + '</details>';
    }

    function headHtml() {
        if (!doc) { return ''; }
        return '<div class="head" id="head">'
            + '<span class="head-title">' + esc(doc.def && doc.def.name || doc.id) + ' <span class="item-id">' + esc(doc.id) + '</span></span>'
            + (doc.dirty ? '<span class="dirty">unsaved</span>' : '')
            + '<span class="status">' + esc(doc.status) + '</span>'
            + '<span class="head-ops">'
            + '<button class="icon" data-op="open-yaml" title="Open the .process.yaml"><span class="codicon codicon-go-to-file"></span></button>'
            + '<button class="btn" data-op="revert"' + (doc.dirty ? '' : ' disabled') + '>Revert</button>'
            + '<button class="btn primary" data-op="save"' + (doc.dirty ? '' : ' disabled') + ' title="Save (Ctrl/Cmd+S)">Save</button>'
            + '</span></div>';
    }

    function errorsHtml() {
        if (!doc || !doc.errors.length) { return '<div id="errors"></div>'; }
        return '<div id="errors" class="errors"><div class="errors-title">' + doc.errors.length + ' problem(s) — fix them to save:</div><ul>'
            + doc.errors.map(function (e) { return '<li><code>' + esc(e.path || '(root)') + '</code> ' + esc(e.message) + '</li>'; }).join('')
            + '</ul></div>';
    }

    function updateHead() {
        var head = document.getElementById('head');
        if (head) { head.outerHTML = headHtml(); }
    }

    function updateErrors() {
        var el = document.getElementById('errors');
        if (el) { el.outerHTML = errorsHtml(); }
        document.querySelectorAll('.has-error').forEach(function (x) { x.classList.remove('has-error'); });
        (doc ? doc.errors : []).forEach(function (e) {
            var field = mainEl.querySelector('[data-path="' + String(e.path || '').replace(/\[(\d+)\]/g, '.$1') + '"]');
            if (field) { field.classList.add('has-error'); }
        });
    }

    /**
     * A process's inputs (filled by the step that starts it, `${input.<name>}`)
     * or outputs (handed back to that step as `${sub.<process>.<name>}`).
     */
    function ioSection(key, list) {
        var isOut = key === 'outputs';
        var kinds = ['', 'document', 'documents', 'folder'];
        var rows = (list || []).map(function (d, k) {
            var p = key + '.' + k;
            return '<div class="io-row">'
                + text(p + '.name', d.name, 'name', 'io-name')
                + '<select data-path="' + p + '.kind" title="What it holds">' + kinds.map(function (kd) {
                    return '<option value="' + kd + '"' + ((d.kind || '') === kd ? ' selected' : '') + '>' + (kd || '(any)') + '</option>';
                }).join('') + '</select>'
                + text(p + '.description', d.description, 'description', 'io-description')
                + (isOut ? text(p + '.value', d.value, 'default, e.g. ${input.folder}/result.md', 'io-value') : '')
                + '<label class="check" title="' + (isOut ? 'Must be set before the process finishes as a subprocess' : 'The starting step must fill it') + '"><input type="checkbox" data-path="' + p + '.required" data-kind="bool"' + (d.required ? ' checked' : '') + '> required</label>'
                + '<button class="icon" data-op="remove" data-path="' + p + '" title="Remove"><span class="codicon codicon-trash"></span></button>'
                + '</div>';
        }).join('');
        return '<div class="section-title">' + (isOut ? 'Outputs' : 'Inputs') + ' <span class="muted">— '
            + (isOut ? 'handed back to the step that starts this process as a subprocess, as ${sub.&lt;process&gt;.&lt;name&gt;}; set with tomAi_setProcessState {outputs}, or the default'
                : 'filled by the subprocesses: / branches: entry of the step that starts it; its prompts see ${input.&lt;name&gt;}')
            + '</span></div>'
            + '<div class="io-list">' + rows + '</div>'
            + '<button class="add" data-op="add-' + (isOut ? 'output' : 'input') + '"><span class="codicon codicon-add"></span> ' + (isOut ? 'output' : 'input') + '</button>';
    }

    function renderMain() {
        if (!doc) { mainEl.innerHTML = '<div class="muted">Select a process, or create one.</div>'; return; }
        if (!doc.def || typeof doc.def !== 'object') {
            mainEl.innerHTML = headHtml() + '<div class="errors">The YAML does not parse: ' + esc(doc.errors.map(function (e) { return e.message; }).join('; '))
                + '. Fix it in the file (button above), then select the process again.</div>';
            return;
        }
        var def = doc.def;
        if (!Array.isArray(def.phases)) { def.phases = []; }
        mainEl.innerHTML = headHtml()
            + errorsHtml()
            + '<div class="card-head top">' + '<label>Name ' + text('name', def.name, 'display name', 'name') + '</label>'
            + '<label class="grow">Summary ' + text('summary', def.summary, 'one line', 'summary') + '</label></div>'
            + '<div class="card-head top process-session"><label>Session of every prompt</label>' + sessionFields('', def.session) + '</div>'
            + ioSection('inputs', def.inputs)
            + ioSection('outputs', def.outputs)
            + '<div class="section-title">Run parameters <span class="muted">— the custom chat variables a run of this process keeps (e.g. design, design-mode); Reset Process in the PROCESS view clears them</span></div>'
            + '<input type="text" class="run-parameters" data-path="runParameters" data-kind="list" value="' + esc((def.runParameters || []).join(', ')) + '" placeholder="chat variables, comma-separated">'
            + followUpsBlock('', def, 'process (its last phase)')
            + '<div class="section-title">Description <span class="muted">(' + esc(doc.files ? doc.files.description.split(/[\\/]/).pop() : '') + ', Markdown)</span></div>'
            + '<textarea id="process-description" rows="8" placeholder="What this process is for and how it is worked through.">' + esc(doc.description) + '</textarea>'
            + '<div class="section-title">Phases <span class="muted">— each ends with a quality gate; an optional post-gate step holds the todos done before the next phase</span></div>'
            + def.phases.map(function (p, i) { return phaseCard(p, i, def.phases.length); }).join('')
            + '<button class="add" data-op="add-phase"><span class="codicon codicon-add"></span> phase</button>';
        updateErrors();
    }

    // ---- Operations ---------------------------------------------------------

    function op(name, pathText) {
        var path = pathText ? parsePath(pathText) : [];
        var def = doc && doc.def;
        if (!def) { return; }
        var node = getAt(path);
        switch (name) {
            case 'add-phase':
                def.phases.push({ id: freshId('phase' + (def.phases.length + 1), def.phases), name: '', steps: [{ id: 'step1' }], gate: { id: 'gate', name: 'Quality gate' } });
                break;
            case 'add-step':
                node.steps = node.steps || [];
                node.steps.push({ id: freshId('step' + (node.steps.length + 1), phaseNodes(node)) });
                break;
            case 'add-substep':
                node.substeps = node.substeps || [];
                node.substeps.push({ id: freshId('substep' + (node.substeps.length + 1), node.substeps) });
                break;
            case 'add-postgate':
                node.postGate = { id: freshId('post-gate', phaseNodes(node)), name: 'After the gate', todos: [{ title: '' }] };
                break;
            case 'clear-session':
                delete node.session;
                break;
            case 'remove-postgate':
                delete getAt(path.slice(0, -1)).postGate;
                break;
            case 'add-entry': {
                // The list may not exist yet: its owner is the step (the process itself for its follow-ups).
                var ownerNode = path.length === 1 ? def : getAt(path.slice(0, -1));
                var listKey = path[path.length - 1];
                if (!ownerNode) { return; }
                ownerNode[listKey] = ownerNode[listKey] || [];
                ownerNode[listKey].push({ process: '' });
                break;
            }
            case 'add-input':
            case 'add-output': {
                var key2 = name === 'add-input' ? 'inputs' : 'outputs';
                def[key2] = def[key2] || [];
                var used = {};
                def[key2].forEach(function (d) { used[d.name] = true; });
                var base = name === 'add-input' ? 'input' : 'output';
                var n = def[key2].length + 1;
                while (used[base + n]) { n++; }
                def[key2].push({ name: base + n });
                break;
            }
            case 'add-document':
                node.documents = node.documents || [];
                node.documents.push({ path: '' });
                break;
            case 'add-next':
                node.next = [{ phase: '' }];
                break;
            case 'add-next-entry':
                node.next = node.next || [];
                node.next.push({ phase: '' });
                break;
            case 'clear-next':
                delete node.next;
                break;
            case 'next-condition': {
                var owner2 = getAt(path.slice(0, -1));
                var k2 = path[path.length - 1];
                if (owner2 && typeof owner2[k2] === 'string') { owner2[k2] = owner2[k2] === '(end)' ? { end: true } : { phase: owner2[k2] }; }
                break;
            }
            case 'make-decision':
                node.decision = { mode: 'user', targets: [{ to: '' }] };
                break;
            case 'remove-decision':
                delete node.decision;
                break;
            case 'add-target':
                node.decision = node.decision || { mode: 'user', targets: [] };
                node.decision.targets = node.decision.targets || [];
                node.decision.targets.push({ to: '' });
                break;
            case 'add-todo':
                node.todos = node.todos || [];
                node.todos.push({ title: '' });
                break;
            case 'remove': {
                var list = getAt(path.slice(0, -1));
                list.splice(path[path.length - 1], 1);
                // An empty sub-step or todo list is dropped: a step with sub-steps has at least one.
                var owner = getAt(path.slice(0, -2));
                var key = path[path.length - 2];
                if (list.length === 0 && (key === 'substeps' || key === 'todos' || key === 'inputs' || key === 'outputs' || key === 'subprocesses' || key === 'branches' || key === 'followUps' || key === 'documents') && owner) { delete owner[key]; }
                break;
            }
            case 'up':
            case 'down': {
                var arr = getAt(path.slice(0, -1));
                var i = path[path.length - 1];
                var j = name === 'up' ? i - 1 : i + 1;
                if (j < 0 || j >= arr.length) { return; }
                var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
                break;
            }
            default:
                return;
        }
        changed();
        renderMain();
    }

    function save() {
        if (!doc || !doc.dirty) { return; }
        var desc = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('process-description'));
        if (desc) { doc.description = desc.value; }
        doc.status = 'Saving…';
        updateHead();
        post({ type: 'save', definition: doc.def, description: doc.description });
    }

    // ---- Events ---------------------------------------------------------------

    function onField(e) {
        var t = /** @type {HTMLInputElement} */ (e.target);
        if (!doc || !t) { return; }
        // A document entry's source (vscimpb163): the other two keys go, the label stays.
        if (t.dataset && t.dataset.docSource !== undefined) {
            var entry = getAt(parsePath(t.dataset.docSource));
            if (entry && typeof entry === 'object') {
                var keep = entry.path || (entry.paths && entry.paths[0]) || '';
                delete entry.path; delete entry.paths; delete entry.fromVariable;
                if (t.value === 'variable') { entry.fromVariable = ''; } else if (t.value === 'list') { entry.paths = keep ? [keep] : []; } else { entry.path = keep; }
                changed();
                renderMain();
            }
            return;
        }
        if (t.id === 'process-description') { doc.description = t.value; changed(); return; }
        if (t.dataset && (t.dataset.condMode !== undefined || t.dataset.condTest !== undefined)) { onCondition(t); return; }
        var p = t.dataset && t.dataset.path;
        if (!p) { return; }
        var kind = t.dataset.kind;
        var value = kind === 'bool' ? t.checked : kind === 'int' ? (t.value === '' ? '' : Number(t.value))
            : kind === 'list' ? t.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean)
                : kind === 'kv' ? kvValue(t.value) : t.value;
        if (Array.isArray(value) && value.length === 0) { value = ''; }
        // A phase that follows (`next:`, vscimpb96): "the end" is `{end: true}`, a phase id `phase:` (a plain entry stays a string).
        if (/\.next\.\d+(\.phase)?$/.test(p)) {
            var np2 = parsePath(p);
            var isField = /\.phase$/.test(p);
            var entryPath = isField ? np2.slice(0, -1) : np2;
            var list2 = getAt(entryPath.slice(0, -1));
            var k3 = entryPath[entryPath.length - 1];
            var old = list2 ? list2[k3] : undefined;
            if (list2) {
                if (value === '(end)') {
                    var rest2 = typeof old === 'object' && old ? old : {};
                    list2[k3] = { end: true };
                    if (rest2.label) { list2[k3].label = rest2.label; }
                    if (rest2.when) { list2[k3].when = rest2.when; }
                } else if (typeof old === 'object' && old) {
                    delete old.end;
                    old.phase = value;
                } else {
                    list2[k3] = value;
                }
            }
            changed();
            renderMain();
            return;
        }
        setAt(parsePath(p), value);
        // A follow-up's other process or phase: the phase and step it named belong to the old one.
        if (/followUps\.\d+\.(process|phase)$/.test(p)) {
            var fu = getAt(parsePath(p).slice(0, -1));
            if (fu) {
                if (/\.process$/.test(p)) { delete fu.phase; }
                delete fu.step;
            }
            changed();
            renderMain();
            return;
        }
        // Another process for a list entry: its inputs are another's, so the mapping starts empty.
        if (/\.(subprocesses|branches)\.\d+\.process$/.test(p)) {
            var entry = getAt(parsePath(p).slice(0, -1));
            if (entry) { delete entry.inputs; }
            changed();
            renderMain();
            return;
        }
        // A phase title follows its name.
        var phase = t.closest('details.phase');
        if (phase && /^phases\.\d+\.name$/.test(p)) {
            var title = phase.querySelector('.phase-title');
            if (title) { title.textContent = 'Phase ' + (Number(phase.getAttribute('data-phase')) + 1) + (t.value ? ': ' + t.value : ''); }
        }
        changed();
    }

    /** `name: text` lines as a mapping ('' when none): a follow-up's call context. */
    function kvValue(textValue) {
        var out = {};
        String(textValue || '').split('\n').forEach(function (line) {
            var at = line.indexOf(':');
            if (at <= 0) { return; }
            var name = line.slice(0, at).trim();
            if (name) { out[name] = line.slice(at + 1).trim(); }
        });
        return Object.keys(out).length ? out : '';
    }

    /** The condition's mode (always / variable / judge) or its test changed: `when:` is rebuilt. */
    function onCondition(t) {
        var path = t.dataset.condMode !== undefined ? t.dataset.condMode : t.dataset.condTest;
        var node = getAt(parsePath(path));
        if (!node) { return; }
        var old = node.when || {};
        if (t.dataset.condMode !== undefined) {
            if (t.value === '') { delete node.when; }
            else if (t.value === 'judge') { node.when = { judge: typeof old.judge === 'string' ? old.judge : '' }; }
            else { node.when = { var: typeof old.var === 'string' ? old.var : '', equals: '' }; }
        } else {
            var keep = typeof old.equals === 'string' ? old.equals : typeof old.notEquals === 'string' ? old.notEquals : '';
            var next = { var: old.var || '' };
            if (t.value === 'set') { next.set = true; }
            else if (t.value === 'unset') { next.set = false; }
            else if (t.value === 'in') { next.in = keep ? [keep] : []; }
            else { next[t.value] = keep; }
            node.when = next;
        }
        changed();
        renderMain();
    }

    mainEl.addEventListener('input', onField);
    mainEl.addEventListener('change', function (e) {
        var t = /** @type {HTMLElement} */ (e.target);
        if (t && (t.tagName === 'SELECT' || /** @type {HTMLInputElement} */ (t).type === 'checkbox' || t.dataset.kind === 'list')) { onField(e); }
    });
    mainEl.addEventListener('toggle', function (e) {
        var d = /** @type {HTMLDetailsElement} */ (e.target);
        if (d && d.classList && d.classList.contains('phase')) { folded[d.getAttribute('data-phase')] = !d.open; }
    }, true);
    mainEl.addEventListener('click', function (e) {
        var target = /** @type {HTMLElement} */ (e.target);
        var btn = target && target.closest ? /** @type {HTMLButtonElement|null} */ (target.closest('button')) : null;
        if (!btn || btn.disabled || !btn.dataset.op) { return; }
        e.preventDefault();
        var name = btn.dataset.op;
        if (name === 'save') { save(); return; }
        if (name === 'revert') { post({ type: 'revert' }); return; }
        if (name === 'open-yaml') { post({ type: 'openYaml', id: doc && doc.id }); return; }
        if (name === 'pick-session') {
            var picking = getAt(btn.dataset.path ? parsePath(btn.dataset.path) : []);
            var cur = picking && picking.session;
            post({ type: 'pickSession', path: btn.dataset.path || '', current: typeof cur === 'string' ? cur : (cur && cur.name) || '' });
            return;
        }
        op(name, btn.dataset.path || '');
    });
    listEl.addEventListener('click', function (e) {
        var target = /** @type {HTMLElement} */ (e.target);
        var item = target && target.closest ? /** @type {HTMLElement|null} */ (target.closest('.item')) : null;
        if (!item || !item.dataset.id || (doc && item.dataset.id === doc.id)) { return; }
        post({ type: 'select', id: item.dataset.id, dirty: !!(doc && doc.dirty), definition: doc && doc.def, description: doc && doc.description });
    });
    /** @type {HTMLElement} */ (document.getElementById('btn-new')).addEventListener('click', function () { post({ type: 'create' }); });
    /** @type {HTMLElement} */ (document.getElementById('btn-copy')).addEventListener('click', function () { post({ type: 'copy', id: selected }); });
    // Up / Down: the selected process moves one place in the list (the host stores the order and sends the list again).
    /** @type {HTMLElement} */ (document.getElementById('btn-move-up')).addEventListener('click', function () { if (selected) { post({ type: 'move', id: selected, direction: 'up' }); } });
    /** @type {HTMLElement} */ (document.getElementById('btn-move-down')).addEventListener('click', function () { if (selected) { post({ type: 'move', id: selected, direction: 'down' }); } });
    document.addEventListener('keydown', function (e) {
        if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data;
        if (!msg) { return; }
        switch (msg.type) {
            case 'list':
                processes = msg.processes;
                roles = msg.roles;
                currentProcess = msg.currentProcess;
                if (msg.selected && !doc) { selected = msg.selected; }
                renderList();
                break;
            case 'load':
                selected = msg.id;
                folded = {};
                doc = { id: msg.id, def: msg.definition ? JSON.parse(JSON.stringify(msg.definition)) : null, description: msg.description || '', errors: msg.errors || [], files: msg.files, dirty: false, status: '' };
                renderList();
                renderMain();
                break;
            case 'selectCancelled':
                renderList();
                break;
            case 'sessionPicked': {
                // The host's session picker answered: a name, a spec, or null (inherited).
                if (!doc || !doc.def) { break; }
                var target = getAt(msg.path ? parsePath(msg.path) : []);
                if (!target) { break; }
                if (msg.spec) { target.session = msg.spec; } else { delete target.session; }
                changed();
                renderMain();
                break;
            }
            case 'validation':
                if (doc) { doc.errors = msg.errors || []; updateErrors(); }
                break;
            case 'saved':
                if (!doc) { break; }
                if (msg.ok) {
                    doc.dirty = false;
                    doc.status = 'Saved.';
                } else {
                    doc.status = 'Not saved.';
                    post({ type: 'validate', definition: doc.def });
                }
                updateHead();
                break;
        }
    });

    post({ type: 'ready' });
})();
