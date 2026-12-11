// @ts-nocheck
/*
 * Aspect Guidelines editor client (gsel7, gsel16, P-4). The host
 * (src/handlers/aspectSectionEditor-handler.ts) posts `data`: every section of
 * _ai/aspect_guidelines/ as it is on disk ({ id, name, label, placement,
 * defaultOption, options: [{ name, text }], problems }). The page edits a
 * section as a draft — kept per section while another is shown — and Save
 * posts the draft as a whole; the host writes section.yaml and the option
 * files and answers with the data (`saved`: that draft is done). Sections are
 * added, renamed and deleted through the host (it asks).
 *
 * A choice is Own text (<choice>.md in the aspect's folder) or a Guideline
 * file (_agent_guidelines/aspects/<aspect>/<choice>.md of a guideline layer,
 * gsel17): the data carries the layers (`layers`: base, label, own) and per
 * choice its own text (`ownText`) and its files (`files`, nearest first). A
 * draft choice keeps both texts (`ownText`, `fileText`) and the layer it
 * writes (`fileBase`); the text area edits the one of its mode. Switching to
 * Own text offers the file's text; *Create the workspace's own copy* points
 * the choice at the window workspace folder's layer, its text kept.
 *
 * Each draft option keeps the name it has on disk (`origin`); Save sends the
 * options renamed in the draft as `renames` (old name → new name), and the host
 * carries the stored choices over (gsel7b) and answers what it rewrote
 * (`carried`), shown above the form.
 */
const vscode = acquireVsCodeApi();
const INIT = window.__INIT__ || {};
if (INIT.codiconsUri) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = INIT.codiconsUri;
  document.head.appendChild(link);
}

let data = { sections: [] };
let selected = INIT.selected || (vscode.getState() || {}).selected || '';
/** Unsaved drafts by section id. */
let drafts = {};
/** What the last rename carried over (the host's `carried`), shown until another section is picked. */
let carried = '';

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

function onDisk(id) { return (data.sections || []).find(function(s) { return s.id === id; }); }

function copyOf(s) {
  return { id: s.id, name: s.name, label: s.label, placement: s.placement, defaultOption: s.defaultOption, removeWhen: s.removeWhen || '', order: typeof s.order === 'number' ? String(s.order) : '', packageBound: !!s.packageBound, extensionSet: !!s.extensionSet, options: s.options.map(function(o) {
    const mode = o.mode === 'file' ? 'file' : 'own';
    const files = o.files || [];
    const base = o.fileBase || '';
    const file = files.find(function(f) { return f.base === base; });
    return {
      name: o.name, origin: o.name, mode: mode, fileBase: base, when: o.when || '', description: o.description || '',
      ownText: o.ownText !== undefined ? o.ownText : (mode === 'own' ? o.text : ''),
      fileText: file ? file.text : (mode === 'file' ? o.text : ''),
      files: files,
    };
  }) };
}

function layers() { return data.layers || []; }

/*
 * Conditions (gsel20): the checkboxes under a Condition / Remove when field
 * write or extend its expression, combined with &&; unchecking takes the term
 * out again. The role-type term names the picked folders of _ai/role-types/.
 */
const CONDITION_TERMS = [
  { id: 'todo', label: 'only in todo prompts', term: 'prompt.kind == "todo"' },
  { id: 'chat', label: 'only in chat panel prompts', term: 'prompt.kind == "chat"' },
  { id: 'groupStart', label: 'only at a group\'s start', term: 'prompt.stage == "group-start"' },
  { id: 'groupEnd', label: 'only at a group\'s end', term: 'prompt.stage == "group-end"' },
  { id: 'process', label: 'only while a process runs', term: 'prompt.process != ""' },
  { id: 'direct', label: 'only on the direct API', term: 'prompt.transport == "direct"' },
  { id: 'agentSdk', label: 'only on the Agent SDK', term: 'prompt.transport == "agentSdk"' },
];
const ROLE_TERM = /\(?prompt\.roleType == "[^"]*"(?: \|\| prompt\.roleType == "[^"]*")*\)?/;

function splitTerms(expr) {
  return String(expr || '').split(/\s*&&\s*/).map(function(t) { return t.trim(); }).filter(Boolean);
}
function joinTerms(terms) { return terms.join(' && '); }
function hasTerm(expr, term) { return splitTerms(expr).indexOf(term) >= 0; }
function withTerm(expr, term, on) {
  const terms = splitTerms(expr).filter(function(t) { return t !== term; });
  if (on) { terms.push(term); }
  return joinTerms(terms);
}
/** A term naming values of one prompt fact: `prompt.<fact> == "a"` or `(prompt.<fact> == "a" || ...)`. */
function factTermRe(fact) {
  return new RegExp('\\(?prompt\\.' + fact + ' == "[^"]*"(?: \\|\\| prompt\\.' + fact + ' == "[^"]*")*\\)?');
}
/** The values the expression's term of `fact` names. */
function factValuesIn(fact, expr) {
  const m = factTermRe(fact).exec(String(expr || ''));
  if (!m) { return []; }
  const out = [];
  m[0].replace(new RegExp('prompt\\.' + fact + ' == "([^"]*)"', 'g'), function(_, name) { out.push(name); return ''; });
  return out;
}
/** The expression with its term of `fact` naming `values` (none: the term goes). */
function withFactValues(fact, expr, values) {
  const re = factTermRe(fact);
  const terms = splitTerms(expr).filter(function(t) { const m = re.exec(t); return !m || m[0] !== t; });
  const one = function(v) { return 'prompt.' + fact + ' == "' + v + '"'; };
  if (values.length === 1) { terms.push(one(values[0])); }
  if (values.length > 1) { terms.push('(' + values.map(one).join(' || ') + ')'); }
  return joinTerms(terms);
}
/** The role types the expression's role-type term names. */
function roleTypesIn(expr) { return factValuesIn('roleType', expr); }
/** The expression with its role-type term naming `types` (none: the term goes). */
function withRoleTypes(expr, types) { return withFactValues('roleType', expr, types); }
/** The process types a condition can name (`prompt.processType`, 07_cex5). */
const PROCESS_TYPES = ['release', 'group', 'todo', 'prompt'];
/** The process types the expression's process-type term names. */
function processTypesIn(expr) { return factValuesIn('processType', expr); }
/** The expression with its process-type term naming `types` (none: the term goes). */
function withProcessTypes(expr, types) { return withFactValues('processType', expr, types); }
window.TomConditionTerms = { CONDITION_TERMS: CONDITION_TERMS, PROCESS_TYPES: PROCESS_TYPES, withTerm: withTerm, hasTerm: hasTerm, roleTypesIn: roleTypesIn, withRoleTypes: withRoleTypes, processTypesIn: processTypesIn, withProcessTypes: withProcessTypes };

/** Errors of the conditions as the host checked them, by field key. */
let conditionErrors = {};

/** A condition field with its checkboxes; `key` names it ('remove' or 'opt-<i>'). */
function conditionHtml(key, label, expr, hint) {
  const roleTypes = data.roleTypes || [];
  const picked = roleTypesIn(expr);
  const pickedProcess = processTypesIn(expr);
  return '<div class="cond" data-cond="' + escapeHtml(key) + '">'
    + '<label class="cond-label">' + escapeHtml(label) + '</label>'
    + '<input type="text" class="cond-input" spellcheck="false" value="' + escapeHtml(expr) + '" placeholder="' + escapeHtml(hint) + '" aria-label="' + escapeHtml(label) + '">'
    + '<div class="cond-error' + (conditionErrors[key] ? ' shown' : '') + '">' + escapeHtml(conditionErrors[key] || '') + '</div>'
    + '<div class="cond-boxes">'
    + CONDITION_TERMS.map(function(t) {
      return '<label class="cond-box"><input type="checkbox" data-term="' + t.id + '"' + (hasTerm(expr, t.term) ? ' checked' : '') + '> ' + escapeHtml(t.label) + '</label>';
    }).join('')
    + (roleTypes.length ? '<span class="cond-roles">only for role types: ' + roleTypes.map(function(rt) {
      return '<label class="cond-box"><input type="checkbox" data-role-type="' + escapeHtml(rt) + '"' + (picked.indexOf(rt) >= 0 ? ' checked' : '') + '> ' + escapeHtml(rt) + '</label>';
    }).join('') + '</span>' : '')
    + '<span class="cond-roles">only for process types: ' + PROCESS_TYPES.map(function(pt) {
      return '<label class="cond-box"><input type="checkbox" data-process-type="' + escapeHtml(pt) + '"' + (pickedProcess.indexOf(pt) >= 0 ? ' checked' : '') + '> ' + escapeHtml(pt) + '</label>';
    }).join('') + '</span>'
    + '</div></div>';
}
function layerOf(base) { return layers().find(function(l) { return l.base === base; }); }
function ownLayer() { return layers().find(function(l) { return l.own; }); }

/** The guideline file of `name` in `layer`, as shown (relative to the Tom root). */
function fileDisplay(layer, aspect, name) {
  return (layer.folder === '.' ? '' : layer.folder + '/') + '_agent_guidelines/aspects/' + aspect + '/' + (name || '<choice>') + '.md';
}

/** The text of the file `o` has in the layer `base`, undefined when it has none there. */
function fileTextIn(o, base) {
  const f = (o.files || []).find(function(x) { return x.base === base; });
  return f ? f.text : undefined;
}

/** Switch a draft choice's mode (gsel17). */
function setMode(o, mode) {
  if (mode === o.mode) { return; }
  if (mode === 'file') {
    if (!o.fileBase) { o.fileBase = (o.files && o.files[0] && o.files[0].base) || (layers()[0] && layers()[0].base) || ''; }
    const onDiskText = fileTextIn(o, o.fileBase);
    // A new file starts with the own text: the text moves into the file.
    if (onDiskText === undefined && !o.fileText) { o.fileText = o.ownText; }
  }
  o.mode = mode;
}

/** The options renamed in the draft: { name on disk: new name }, those with a name on disk and a new name only. */
function renamesOf(d) {
  const renames = {};
  d.options.forEach(function(o) {
    const to = o.name.trim();
    if (o.origin && to && to !== o.origin) { renames[o.origin] = to; }
  });
  return renames;
}

/** The draft of the selected section (made on first look). */
function draft() {
  const s = onDisk(selected);
  if (!s) { return undefined; }
  if (!drafts[selected]) { drafts[selected] = copyOf(s); }
  return drafts[selected];
}

function isDirty(id) {
  const d = drafts[id];
  const s = onDisk(id);
  return !!(d && s && JSON.stringify(d) !== JSON.stringify(copyOf(s)));
}

function select(id) {
  if (id !== selected) { carried = ''; }
  selected = id;
  keepState();
  render();
}

/** The aspects the list shows on the current tab (07_cex7): the ordinary ones, or the System aspects' two groups. */
function listedSections() {
  return (data.sections || []).filter(function(s) { return tab === 'system' ? !!s.systemGroup : !s.systemGroup; });
}

const SYSTEM_GROUPS = [
  { id: 'extension', title: 'Set by the extension', hint: 'Chosen by the extension from the state of the run; no level may choose them. Their choices are fixed; their texts are edited here.' },
  { id: 'standard', title: 'Standard options', hint: "Chosen at every level with the ordinary pickers; the extension's own steps rely on their choices." },
];

function sectionItemHtml(s) {
  const d = drafts[s.id] || s;
  return '<li role="option" data-id="' + escapeHtml(s.id) + '" class="' + (s.id === selected ? 'active' : '') + '" title="' + escapeHtml(s.id + (d.name ? ' — ' + d.name : '')) + '">'
    + '<span>' + escapeHtml(s.id) + '</span>'
    + (d.name && d.name !== s.id ? '<span class="sub">' + escapeHtml(d.name) + '</span>' : '')
    + (isDirty(s.id) ? '<span class="dirty" title="Unsaved changes">\u25cf</span>' : '')
    + (s.problems && s.problems.length ? '<span class="codicon codicon-warning warn" title="' + escapeHtml(s.problems.join('\n')) + '"></span>' : '')
    + '</li>';
}

function renderList() {
  const list = document.getElementById('sectionList');
  const shown = listedSections();
  list.innerHTML = tab === 'system'
    ? SYSTEM_GROUPS.map(function(g) {
      const items = shown.filter(function(s) { return s.systemGroup === g.id; });
      return '<li class="group-head" role="presentation" data-group="' + g.id + '" title="' + escapeHtml(g.hint) + '">' + escapeHtml(g.title) + '</li>'
        + (items.length ? items.map(sectionItemHtml).join('') : '<li class="group-empty muted" role="presentation">none</li>');
    }).join('')
    : shown.map(sectionItemHtml).join('');
  list.querySelectorAll('li[data-id]').forEach(function(li) { li.addEventListener('click', function() { select(li.dataset.id); }); });
  const s = onDisk(selected);
  const has = !!s;
  document.getElementById('btnRename').disabled = !has || !!s.extensionSet;
  document.getElementById('btnDelete').disabled = !has || !!s.extensionSet;
  document.getElementById('btnAdd').disabled = tab === 'system';
}

function defaultOptionsHtml(d) {
  const names = d.options.map(function(o) { return o.name; }).filter(function(n) { return n; });
  return '<option value="">(none: nothing unless a level chooses)</option>' + names.map(function(n) {
    return '<option value="' + escapeHtml(n) + '"' + (n === d.defaultOption ? ' selected' : '') + '>' + escapeHtml(n) + '</option>';
  }).join('');
}

function fileLineHtml(o, d) {
  if (o.mode !== 'file') {
    // Own text: offer the guideline file's text when there is one.
    const text = o.fileText || ((o.files || [])[0] || {}).text || '';
    return text && text !== o.ownText
      ? '<div class="hint file-line"><button class="secondary opt-copy" title="Put the guideline file\'s text into the field">Copy the guideline file\'s text into the field</button></div>'
      : '';
  }
  const layer = layerOf(o.fileBase);
  if (!layer) { return '<div class="hint file-line error">This window has no guideline folder: the choice cannot be a guideline file here.</div>'; }
  const exists = fileTextIn(o, o.fileBase) !== undefined;
  const own = ownLayer();
  return '<div class="hint file-line">' + (exists ? 'Edits ' : 'New file ') + '<code>' + escapeHtml(fileDisplay(layer, d.id, o.name)) + '</code> (' + escapeHtml(layer.label) + ')'
    + (own && own.base !== o.fileBase ? ' <button class="secondary opt-own-copy" title="Write this text into the window workspace folder\'s own file instead; the other file stays">Create the workspace\'s own copy</button>' : '')
    + '</div>';
}

function optionHtml(o, i, count, d) {
  const text = o.mode === 'file' ? o.fileText : o.ownText;
  // An aspect the extension sets (07_cex7): its choices are fixed; their texts and descriptions are edited.
  const fixed = d.extensionSet;
  return '<div class="option" data-index="' + i + '">'
    + '<div class="option-head">'
    + '<input type="text" class="opt-name" placeholder="short name (the file name, e.g. brief)" value="' + escapeHtml(o.name) + '" aria-label="Choice short name"' + (fixed ? ' readonly title="Set by the extension: the choices are fixed"' : '') + '>'
    + '<select class="opt-mode" aria-label="Where the choice\'s text is" title="Own text: in this aspect\'s folder. Guideline file: _agent_guidelines/aspects/, which Claude Code can import outside the extension.">'
    + '<option value="own"' + (o.mode !== 'file' ? ' selected' : '') + '>Own text</option>'
    + '<option value="file"' + (o.mode === 'file' ? ' selected' : '') + (layers().length ? '' : ' disabled') + '>Guideline file</option>'
    + '</select>'
    + (o.name && o.name === d.defaultOption ? '<span class="is-default">default</span>' : '')
    + '<button class="icon-btn opt-up" title="Move up"' + (i === 0 ? ' disabled' : '') + '><span class="codicon codicon-arrow-up"></span></button>'
    + '<button class="icon-btn opt-down" title="Move down"' + (i === count - 1 ? ' disabled' : '') + '><span class="codicon codicon-arrow-down"></span></button>'
    + '<button class="icon-btn opt-delete" title="Delete the choice (its file goes with Save: the own text, or the guideline file it edits)"' + (fixed ? ' disabled' : '') + '><span class="codicon codicon-trash"></span></button>'
    + '</div>'
    + '<input type="text" class="opt-desc" placeholder="short description (the pickers\' hover help)" value="' + escapeHtml(o.description || '') + '" aria-label="Choice description">'
    + fileLineHtml(o, d)
    + '<textarea class="opt-text" spellcheck="false" aria-label="Choice text">' + escapeHtml(text) + '</textarea>'
    + conditionHtml('opt-' + i, 'Condition', o.when || '', 'always sent when chosen; e.g. prompt.transport != "direct"')
    + '</div>';
}

/*
 * The tabs (07_cex6): Aspects and Package guidelines. The Package guidelines tab lists the package types grouped by
 * language (the host's `packageTypes`): the workspace's types first, the others buildkit knows with *Show all known
 * types*; per type its project count (a link: the host lists them), its text (<type>.md, saved with its button) and
 * its aspect choices (package_types.yaml, the shared picker at the package-types level).
 */
let tab = INIT.tab || (vscode.getState() || {}).tab || 'aspects';
let showAllTypes = !!(vscode.getState() || {}).showAllTypes;
/** Unsaved type texts by type. */
let typeDrafts = {};

function keepState() { vscode.setState({ selected: selected, tab: tab, showAllTypes: showAllTypes }); }

function renderTabs() {
  document.querySelectorAll('.tab').forEach(function(b) {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const aspects = document.getElementById('aspectsPane');
  const packages = document.getElementById('packagesPane');
  if (aspects) { aspects.hidden = tab === 'packages'; }
  if (packages) { packages.hidden = tab !== 'packages'; }
}

function aspectsText(aspects) {
  const keys = Object.keys(aspects || {});
  return keys.length ? keys.map(function(a) { const v = aspects[a]; return a + ': ' + (Array.isArray(v) ? v.join(', ') : v); }).join(' · ') : 'no aspect choices';
}

function typeView(row) {
  const P = window.TomAspectPicker;
  const pt = data.packageTypes || {};
  return P && pt.catalogue ? P.view(pt.catalogue, { packageTypes: row.aspects || {} }, 'packageTypes') : null;
}

function packageRowHtml(row) {
  const text = typeDrafts[row.type] !== undefined ? typeDrafts[row.type] : row.text;
  const v = typeView(row);
  const count = row.projects.length;
  return '<div class="pkg-row' + (row.known ? ' known' : '') + '" data-type="' + escapeHtml(row.type) + '" data-language="' + escapeHtml(row.language) + '">'
    + '<div class="pkg-head"><span class="pkg-type">' + escapeHtml(row.type) + '</span>'
    + (row.label && row.label !== row.type ? '<span class="muted">' + escapeHtml(row.label) + '</span>' : '')
    + (row.description ? '<span class="muted pkg-desc">' + escapeHtml(row.description) + '</span>' : '')
    + (row.custom ? '<span class="pkg-badge" title="A custom nature: declared under natures: in a package\'s buildkit.yaml">custom</span>' : '')
    + '<button class="pkg-count" data-projects="' + escapeHtml(row.type) + '"' + (count ? '' : ' disabled') + ' title="' + escapeHtml(count ? 'List the projects of this type' : 'No project of the workspace has this type') + '">' + count + ' project' + (count === 1 ? '' : 's') + '</button>'
    + (v ? window.TomAspectPicker.buttonHtml(v, { title: 'Aspect choices of the package type ' + row.type, attrs: { 'data-type-aspects': row.type } }) : '')
    + '<span class="pkg-aspects">' + escapeHtml(aspectsText(row.aspects)) + '</span></div>'
    + '<textarea class="pkg-text" spellcheck="false" aria-label="Guideline text of ' + escapeHtml(row.type) + '" placeholder="The type\'s guidelines, sent once when a todo names a package of this type (empty: none)">' + escapeHtml(text) + '</textarea>'
    + '<div class="save-row"><button class="secondary pkg-save"' + (text === row.text ? ' disabled' : '') + '>Save text</button></div>'
    + '</div>';
}

function renderPackages() {
  const pane = document.getElementById('packagesPane');
  if (!pane) { return; }
  const pt = data.packageTypes || { groups: [] };
  const groups = (pt.groups || []).map(function(g) {
    return { language: g.language, rows: g.rows.filter(function(r) { return showAllTypes || !r.known; }) };
  }).filter(function(g) { return g.rows.length; });
  pane.innerHTML = '<p class="muted">The guidelines of package types: a package\'s language, its natures as buildkit detects them and the custom natures its buildkit.yaml declares (natures:). A todo naming packages (scope.projects) gets each of their types\' text once and their aspect choices as the package-types level. Stored in _ai/aspect_guidelines/package_types/.</p>'
    + (pt.problems && pt.problems.length ? '<ul class="problems">' + pt.problems.map(function(p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul>' : '')
    + '<div class="pkg-toolbar"><label class="cond-box"><input type="checkbox" id="pkgShowAll"' + (showAllTypes ? ' checked' : '') + '> Show all known types</label>'
    + (pt.listed === false ? '<span class="muted">The project listing is not read yet: the counts follow once it is.</span>' : '') + '</div>'
    + (groups.length ? groups.map(function(g) {
      return '<div class="pkg-group" data-language="' + escapeHtml(g.language) + '"><h3>' + escapeHtml(g.language) + '</h3>' + g.rows.map(packageRowHtml).join('') + '</div>';
    }).join('') : '<p class="muted">No package types yet.</p>');
  const all = document.getElementById('pkgShowAll');
  if (all) { all.addEventListener('change', function(e) { showAllTypes = e.target.checked; keepState(); renderPackages(); }); }
  pane.querySelectorAll('.pkg-row').forEach(function(block) {
    const type = block.dataset.type;
    const row = (pt.groups || []).flatMap(function(g) { return g.rows; }).find(function(r) { return r.type === type; });
    const area = block.querySelector('.pkg-text');
    const saveBtn = block.querySelector('.pkg-save');
    area.addEventListener('input', function(e) { typeDrafts[type] = e.target.value; saveBtn.disabled = e.target.value === row.text; });
    saveBtn.addEventListener('click', function() { vscode.postMessage({ type: 'packageTypeText', packageType: type, text: area.value }); });
    const count = block.querySelector('.pkg-count');
    if (count) { count.addEventListener('click', function() { vscode.postMessage({ type: 'packageTypeProjects', packageType: type }); }); }
    const btn = block.querySelector('[data-type-aspects]');
    if (btn) {
      btn.addEventListener('click', function() {
        window.TomAspectPicker.open(btn, typeView(row), {
          title: 'Aspect choices — package type ' + type,
          onChoose: function(section, value) { vscode.postMessage({ type: 'packageTypeAspect', packageType: type, language: block.dataset.language, section: section, value: value }); },
        });
      });
    }
  });
}

document.querySelectorAll('.tab').forEach(function(b) {
  b.addEventListener('click', function() { tab = b.dataset.tab; keepState(); render(); });
});

/** The workspace level's problems (gsel19): broken @<path> lines of workspace_aspects.md / .yaml. */
function workspaceProblemsHtml() {
  const list = data.workspaceProblems || [];
  return list.length
    ? '<div class="field"><label class="title">Workspace level</label><ul class="problems workspace-problems">' + list.map(function(p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul></div>'
    : '';
}

function render() {
  renderTabs();
  renderPackages();
  // The form shows an aspect of the tab's list (07_cex7).
  const listed = listedSections();
  if (tab !== 'packages' && listed.length && !listed.some(function(x) { return x.id === selected; })) { selected = listed[0].id; keepState(); }
  renderList();
  const form = document.getElementById('form');
  if (data.error) { form.innerHTML = '<p class="error">' + escapeHtml(data.error) + '</p>'; return; }
  const s = onDisk(selected);
  const d = draft();
  if (!s || !d) {
    form.innerHTML = workspaceProblemsHtml() + '<p class="muted">' + ((data.sections || []).length ? 'Pick an aspect on the left.' : 'No aspects yet: add one with +.') + '</p>';
    return;
  }
  form.innerHTML = workspaceProblemsHtml() + (carried ? '<div class="hint carried" role="status"><span class="codicon codicon-check"></span> ' + escapeHtml(carried) + '</div>' : '')
    + '<div class="field"><label class="title">Aspect</label><div>' + escapeHtml(s.id) + ' <span class="muted">(_ai/aspect_guidelines/' + escapeHtml(s.id) + '/)</span></div>'
    + '<div class="hint">The short name every level\'s choice names; rename it with the pencil above the list (the choices stored on every level follow).</div></div>'
    + (s.problems && s.problems.length ? '<ul class="problems">' + s.problems.map(function(p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul>' : '')
    + '<div class="row">'
    + '<div class="field"><label class="title" for="secName">Name</label><input type="text" id="secName" value="' + escapeHtml(d.name) + '" placeholder="e.g. Answer mode"></div>'
    + '<div class="field"><label class="title" for="secLabel">Short label</label><input type="text" id="secLabel" value="' + escapeHtml(d.label) + '" placeholder="' + escapeHtml(d.name || 'the name') + '"><div class="hint">In the buttons\' hover help (Answer: brief). Empty: the name.</div></div>'
    + '</div><div class="row">'
    + '<div class="field"><label class="title" for="secPlacement">Placement</label><select id="secPlacement">'
    + '<option value="system"' + (d.placement !== 'user' ? ' selected' : '') + '>System prompt</option>'
    + '<option value="user"' + (d.placement === 'user' ? ' selected' : '') + '>User prompt (before the prompt text)</option>'
    + '</select></div>'
    + '<div class="field"><label class="title" for="secDefault">Default choice</label><select id="secDefault">' + defaultOptionsHtml(d) + '</select>'
    + '<div class="hint">Chosen when no level chooses.</div></div>'
    + '<div class="field"><label class="title" for="secOrder">Order</label><input type="number" id="secOrder" value="' + escapeHtml(d.order || '') + '" placeholder="by id">'
    + '<div class="hint">Its place among the aspects in the prompt, lowest first; empty: after those with one, by id.</div></div>'
    + '</div>'
    + '<div class="field"><label class="cond-box"><input type="checkbox" id="secPackageBound"' + (d.packageBound ? ' checked' : '') + '> Package-bound (a language aspect)</label>'
    + '<div class="hint">For a prompt whose todo names packages it is sent only when one of the packages\' types chooses it (the Package guidelines tab); its default and the quest\'s or run\'s choice are ignored then. A prompt without packages gets it as any other aspect.</div></div>'
    + '<div class="field"><label class="title">Remove when</label>' + conditionHtml('remove', 'Remove when', d.removeWhen || '', 'never; e.g. prompt.transport == "direct"')
    + '<div class="hint">While this expression holds the aspect sends nothing, whatever a level chose. Conditions are template expressions (as in ${{ … }}) over the chat variables, the placeholders and prompt.transport, prompt.kind, prompt.todo, prompt.role, prompt.roleType, prompt.run, prompt.process, prompt.quest, prompt.workspace, prompt.night.</div></div>'
    + '<div class="field"><label class="title">Choices</label>'
    + '<div class="hint">Each choice is &lt;short name&gt;.md, Markdown: <b>Own text</b> in this aspect\'s folder, or a <b>Guideline file</b> _agent_guidelines/aspects/' + escapeHtml(s.id) + '/&lt;short name&gt;.md of the root or a workspace folder (the nearest wins; Claude Code can import it). Placeholders (${guidelines-…}, ${file-…} …) are resolved when the text is sent. "remove" is no choice name: it is the levels\' Remove.</div>'
    + '<div id="options">' + d.options.map(function(o, i) { return optionHtml(o, i, d.options.length, d); }).join('') + '</div>'
    + '<button class="secondary" id="btnAddOption"' + (d.extensionSet ? ' disabled title="Set by the extension: the choices are fixed"' : '') + '><span class="codicon codicon-add"></span> Add choice</button></div>'
    + '<div class="save-row"><button class="primary" id="btnSave">Save</button><button class="secondary" id="btnRevert">Revert</button><span class="muted">Ctrl/Cmd+S</span></div>';
  wireForm(d);
}

function changed() { renderList(); }

function wireForm(d) {
  const form = document.getElementById('form');
  document.getElementById('secName').addEventListener('input', function(e) { d.name = e.target.value; changed(); });
  document.getElementById('secLabel').addEventListener('input', function(e) { d.label = e.target.value; changed(); });
  document.getElementById('secPlacement').addEventListener('change', function(e) { d.placement = e.target.value; changed(); });
  document.getElementById('secOrder').addEventListener('input', function(e) { d.order = e.target.value; changed(); });
  document.getElementById('secPackageBound').addEventListener('change', function(e) { d.packageBound = e.target.checked; changed(); });
  document.getElementById('secDefault').addEventListener('change', function(e) { d.defaultOption = e.target.value; render(); });
  form.querySelectorAll('.option').forEach(function(block) {
    const i = Number(block.dataset.index);
    block.querySelector('.opt-desc').addEventListener('input', function(e) { d.options[i].description = e.target.value; changed(); });
    block.querySelector('.opt-name').addEventListener('input', function(e) {
      const before = d.options[i].name;
      d.options[i].name = e.target.value;
      // The default follows its option's new name.
      if (before && before === d.defaultOption) { d.defaultOption = e.target.value.trim(); }
      document.getElementById('secDefault').innerHTML = defaultOptionsHtml(d);
      changed();
    });
    block.querySelector('.opt-text').addEventListener('input', function(e) {
      const o = d.options[i];
      if (o.mode === 'file') { o.fileText = e.target.value; } else { o.ownText = e.target.value; }
      changed();
    });
    block.querySelector('.opt-mode').addEventListener('change', function(e) { setMode(d.options[i], e.target.value); render(); });
    const copy = block.querySelector('.opt-copy');
    if (copy) {
      copy.addEventListener('click', function() {
        const o = d.options[i];
        o.ownText = o.fileText || ((o.files || [])[0] || {}).text || '';
        render();
      });
    }
    const ownCopy = block.querySelector('.opt-own-copy');
    if (ownCopy) { ownCopy.addEventListener('click', function() { const own = ownLayer(); if (own) { d.options[i].fileBase = own.base; render(); } }); }
    block.querySelector('.opt-up').addEventListener('click', function() { move(d, i, -1); });
    block.querySelector('.opt-down').addEventListener('click', function() { move(d, i, 1); });
    block.querySelector('.opt-delete').addEventListener('click', function() {
      const gone = d.options.splice(i, 1)[0];
      if (gone && gone.name === d.defaultOption) { d.defaultOption = ''; }
      render();
    });
  });
  form.querySelectorAll('.cond').forEach(function(block) {
    const key = block.dataset.cond;
    const get = function() { return key === 'remove' ? (d.removeWhen || '') : (d.options[Number(key.slice(4))].when || ''); };
    const set = function(v) { if (key === 'remove') { d.removeWhen = v; } else { d.options[Number(key.slice(4))].when = v; } };
    block.querySelector('.cond-input').addEventListener('input', function(e) {
      set(e.target.value);
      vscode.postMessage({ type: 'checkCondition', key: key, expression: e.target.value });
      changed();
    });
    block.querySelectorAll('input[data-term]').forEach(function(box) {
      box.addEventListener('change', function() {
        const t = CONDITION_TERMS.find(function(x) { return x.id === box.dataset.term; });
        set(withTerm(get(), t.term, box.checked));
        vscode.postMessage({ type: 'checkCondition', key: key, expression: get() });
        render();
      });
    });
    block.querySelectorAll('input[data-role-type]').forEach(function(box) {
      box.addEventListener('change', function() {
        const types = Array.from(block.querySelectorAll('input[data-role-type]')).filter(function(b) { return b.checked; }).map(function(b) { return b.dataset.roleType; });
        set(withRoleTypes(get(), types));
        vscode.postMessage({ type: 'checkCondition', key: key, expression: get() });
        render();
      });
    });
    block.querySelectorAll('input[data-process-type]').forEach(function(box) {
      box.addEventListener('change', function() {
        const types = Array.from(block.querySelectorAll('input[data-process-type]')).filter(function(b) { return b.checked; }).map(function(b) { return b.dataset.processType; });
        set(withProcessTypes(get(), types));
        vscode.postMessage({ type: 'checkCondition', key: key, expression: get() });
        render();
      });
    });
  });
  document.getElementById('btnAddOption').addEventListener('click', function() {
    d.options.push({ name: '', origin: '', mode: 'own', fileBase: '', ownText: '', fileText: '', files: [], when: '' });
    render();
    const names = document.querySelectorAll('.opt-name');
    if (names.length) { names[names.length - 1].focus(); }
  });
  document.getElementById('btnSave').addEventListener('click', save);
  document.getElementById('btnRevert').addEventListener('click', function() { delete drafts[selected]; render(); });
}

function move(d, i, by) {
  const j = i + by;
  if (j < 0 || j >= d.options.length) { return; }
  const o = d.options.splice(i, 1)[0];
  d.options.splice(j, 0, o);
  render();
}

function save() {
  const d = draft();
  if (!d) { return; }
  const renames = renamesOf(d);
  const message = { type: 'save', section: { id: d.id, name: d.name, label: d.label, placement: d.placement, defaultOption: d.defaultOption, options: d.options.map(function(o) {
    const out = o.mode === 'file'
      ? { name: o.name.trim(), text: o.fileText, mode: 'file', fileBase: o.fileBase }
      : { name: o.name.trim(), text: o.ownText };
    if (o.when && o.when.trim()) { out.when = o.when.trim(); }
    if (o.description && o.description.trim()) { out.description = o.description.trim(); }
    return out;
  }) } };
  if (d.removeWhen && d.removeWhen.trim()) { message.section.removeWhen = d.removeWhen.trim(); }
  if (d.order !== undefined && String(d.order).trim() !== '' && Number.isFinite(Number(d.order))) { message.section.order = Number(d.order); }
  if (d.packageBound) { message.section.packageBound = true; }
  if (Object.keys(renames).length) { message.renames = renames; }
  vscode.postMessage(message);
}

document.getElementById('btnAdd').addEventListener('click', function() { vscode.postMessage({ type: 'addSection' }); });
document.getElementById('btnRename').addEventListener('click', function() { if (onDisk(selected)) { vscode.postMessage({ type: 'renameSection', id: selected }); } });
document.getElementById('btnDelete').addEventListener('click', function() { if (onDisk(selected)) { vscode.postMessage({ type: 'deleteSection', id: selected }); } });
document.getElementById('btnRefresh').addEventListener('click', function() { drafts = {}; vscode.postMessage({ type: 'refresh', selected: selected }); });
document.getElementById('btnFolder').addEventListener('click', function() { vscode.postMessage({ type: 'openFolder', id: onDisk(selected) ? selected : '' }); });
document.addEventListener('keydown', function(e) {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
});

window.addEventListener('message', function(event) {
  const msg = event.data;
  if (msg && msg.type === 'conditionCheck') {
    // The answer to a condition typed: shown under its field (without a redraw, so the typing goes on).
    if (msg.error) { conditionErrors[msg.key] = msg.error; } else { delete conditionErrors[msg.key]; }
    const box = document.querySelector('.cond[data-cond="' + msg.key + '"] .cond-error');
    if (box) { box.textContent = msg.error || ''; box.classList.toggle('shown', !!msg.error); }
    return;
  }
  if (!msg || msg.type !== 'data') { return; }
  data = msg;
  carried = msg.carried || (msg.saved || msg.renamed ? '' : carried);
  if (msg.saved) { delete drafts[msg.saved]; }
  if (msg.savedType) { delete typeDrafts[msg.savedType]; }
  if (msg.tab) { tab = msg.tab; }
  if (msg.deleted) { delete drafts[msg.deleted]; }
  if (msg.renamed && drafts[msg.renamed.from]) {
    // The draft goes with its section to the new folder name.
    drafts[msg.renamed.to] = Object.assign(drafts[msg.renamed.from], { id: msg.renamed.to });
    delete drafts[msg.renamed.from];
  }
  // Drafts of sections no longer on disk go.
  Object.keys(drafts).forEach(function(id) { if (!onDisk(id)) { delete drafts[id]; } });
  if (msg.selected) { selected = msg.selected; }
  if (!onDisk(selected) && (data.sections || []).length) { selected = data.sections[0].id; }
  keepState();
  render();
});

vscode.postMessage({ type: 'ready', selected: selected || undefined });
