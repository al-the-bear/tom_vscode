// @ts-nocheck
// @TOM MANAGEMENT › PRODUCT MANAGEMENT — a quest's products (release_cycles 01b_rcy3).
// Host: src/handlers/productManagement-handler.ts posts {type: 'state', state}
// (ProductManagementState: quest, quests, products, selected, commands, message, error)
// on every change of a quest.yaml or the window's selection, and after each action.
// The page sends: ready, refresh, setQuest {quest}, newProduct, restore, and per
// product {ref}: select, edit, projects, todos, openFolder, releasePlanning,
// startRelease, move, remove. The host asks the rest in VS Code's dialogs.
// Todos, Release planning and Start release are shown only when their command is
// registered (state.commands); Remove is disabled, with the reason as its tooltip,
// for a product that has releases or candidates.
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
    var listEl = document.getElementById('list');
    var messageEl = document.getElementById('message');
    var questEl = document.getElementById('quest');
    var state = null;

    function esc(s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function button(action, ref, icon, label, title, disabled) {
        return '<button data-action="' + action + '" data-ref="' + esc(ref) + '" title="' + esc(title) + '"' + (disabled ? ' disabled' : '') + '>' +
            '<span class="codicon codicon-' + icon + '"></span> ' + esc(label) + '</button>';
    }

    function fact(label, value) {
        return '<dt>' + esc(label) + '</dt><dd>' + value + '</dd>';
    }

    function folderFact(p) {
        if (!p.folder) {return '<span class="state">' + esc(p.folderStateLabel) + '</span>';}
        var repo = p.repository
            ? ' <span class="muted">(' + esc(p.repository.path === '.' ? 'the root repository' : p.repository.path) + (p.repository.cloned ? '' : ', not cloned here') + ')</span>'
            : '';
        return esc(p.folder) + repo + ' <span class="state ' + esc(p.folderState) + '">' + esc(p.folderStateLabel) + '</span>';
    }

    function renderProduct(p) {
        var c = state.commands || {};
        var actions = [
            button('edit', p.ref, 'edit', 'Edit', 'Edit the name, the description and the folder'),
            button('projects', p.ref, 'package', 'Projects…', 'Pick its projects from the quest\'s project listing'),
            c.todos ? button('todos', p.ref, 'checklist', 'Todos', 'The todo panel narrowed to this product') : '',
            p.absoluteFolder ? button('openFolder', p.ref, 'folder-opened', 'Open folder', 'Reveal the folder in the Explorer') : '',
            c.releasePlanning ? button('releasePlanning', p.ref, 'calendar', 'Release planning', 'Plan the next releases') : '',
            c.startRelease ? button('startRelease', p.ref, 'rocket', 'Start release…', 'Start a release of this product') : '',
            button('move', p.ref, 'arrow-swap', 'Move to quest…', 'Move it and its todos to another quest'),
            button('remove', p.ref, 'trash', 'Remove', p.removable ? 'Remove it; its entry is kept in its folder as product-deleted.yaml' : p.notRemovable, !p.removable),
        ].join('');
        var findings = (p.findings || []).map(function (f) {
            return '<li class="finding ' + esc(f.severity) + '" data-code="' + esc(f.code) + '">' + esc(f.message) + '</li>';
        }).join('');
        return '<div class="product' + (state.selected === p.ref ? ' selected' : '') + '" data-ref="' + esc(p.ref) + '">' +
            '<div class="product-head" data-action="select" data-ref="' + esc(p.ref) + '" title="Select it for this window">' +
            '<span class="product-name">' + esc(p.name) + '</span> <span class="product-ref">' + esc(p.ref) + '</span></div>' +
            (p.description ? '<div class="product-desc">' + esc(p.description) + '</div>' : '') +
            '<dl class="product-facts">' +
            fact('Folder', folderFact(p)) +
            fact('Projects', p.projects.length ? esc(p.projects.join(', ')) : '<span class="muted">none</span>') +
            fact('Releases', p.releases.length ? esc(p.releases.join(', ')) : '<span class="muted">none</span>') +
            fact('Candidates', esc(p.candidates)) +
            '</dl>' +
            (findings ? '<ul class="findings">' + findings + '</ul>' : '') +
            '<div class="actions">' + actions + '</div></div>';
    }

    function render() {
        if (!state) {return;}
        questEl.innerHTML = state.quests.map(function (q) {
            return '<option value="' + esc(q) + '"' + (q === state.quest ? ' selected' : '') + '>' + esc(q) + '</option>';
        }).join('');
        if (state.message || state.error) {
            messageEl.hidden = false;
            messageEl.className = 'message' + (state.error ? ' error' : '');
            messageEl.textContent = state.error || state.message;
        } else {
            messageEl.hidden = true;
        }
        if (!state.quest) {
            listEl.innerHTML = '<div class="muted">This window has no quest: pick one above.</div>';
        } else if (!state.products.length) {
            listEl.innerHTML = '<div class="muted no-products">' + esc(state.quest) + ' has no products. New product… adds one.</div>';
        } else {
            listEl.innerHTML = state.products.map(renderProduct).join('');
        }
    }

    document.addEventListener('click', function (ev) {
        var el = ev.target.closest('[data-action]');
        if (!el || el.disabled) {return;}
        var msg = { type: el.dataset.action };
        if (el.dataset.ref) {msg.ref = el.dataset.ref;}
        vscode.postMessage(msg);
    });
    questEl.addEventListener('change', function () { vscode.postMessage({ type: 'setQuest', quest: questEl.value }); });

    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') { state = m.state; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
