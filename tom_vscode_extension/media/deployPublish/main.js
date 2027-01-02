// @ts-nocheck
// @TOM DEPLOY › DEPLOY AND PUBLISH — the window quest's products as Tom Deploy reports them (tom_deploy dpvsx2).
// Host: src/handlers/deployPublish-handler.ts posts {type: 'state', state} (DeployPublishState of
// src/services/deployStatusSource.ts: quest, source 'deploykit' | 'fixture', note, binary, generated, error, problems,
// filters {product, environment, kind}, options {products [{id, title}], environments, kinds}, productCount,
// products [DeployProductView: product, title, configuration, setup {project, common}, groups [{area, targets}],
// hiddenTargets, environments, releases], progress [{itemId, todo, process, run, status, prompts, hold}], healthChecked,
// message, actionError) after each read and queue change, and {type: 'loading'} while one runs. The page sends: ready,
// refresh, probe (Check health: the status read with --probe), filter {product, environment, kind}, prepare (Set up a
// product), action {product, scope product|project|common|target, target, action} — one button per action the answer
// lists, nothing else —, openManifest {product, version} (only for a release whose manifest the answer names). It shows
// what deploykit answered and decides nothing.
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
    var questEl = document.getElementById('quest');
    var sourceEl = document.getElementById('source');
    var messageEl = document.getElementById('message');
    var noticeEl = document.getElementById('notice');
    var problemsEl = document.getElementById('problems');
    var filtersEl = document.getElementById('filters');
    var selects = {
        product: document.getElementById('filterProduct'),
        environment: document.getElementById('filterEnvironment'),
        kind: document.getElementById('filterKind'),
    };
    var AREA_TITLES = { packaging: 'Packaging', deployment: 'Deployment', publishing: 'Publishing' };
    var state = null;

    function esc(s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function badge(value) {
        return '<span class="state state-' + esc(value) + '">' + esc(String(value).replace(/-/g, ' ')) + '</span>';
    }

    function reasons(list) {
        if (!list || !list.length) { return ''; }
        return '<ul class="reasons">' + list.map(function (r) {
            return '<li title="' + esc(r.code + (r.field ? ' — ' + r.field : '')) + '">' + esc(r.message || r.code) + '</li>';
        }).join('') + '</ul>';
    }

    /** The buttons of the actions the answer lists, each naming where it is listed. */
    function actionButtons(actions, product, scope, target) {
        if (!actions || !actions.length) { return ''; }
        return '<div class="actions" data-scope="' + esc(scope) + '">' + actions.map(function (a) {
            var title = a.open ? 'Open ' + a.open.file : (a.start ? a.start.process + ' on ' + a.start.todo + ' in ' + a.start.run : '');
            return '<button data-action="act" data-product="' + esc(product) + '" data-scope="' + esc(scope) + '"' +
                (target ? ' data-target="' + esc(target) + '"' : '') + ' data-id="' + esc(a.id) + '" title="' + esc(title) + '">' + esc(a.label || a.id) + '</button>';
        }).join('') + '</div>';
    }

    /** The open or failed process items on the todos these actions start on. */
    function progressRows(actions) {
        var todos = {};
        (actions || []).forEach(function (a) { if (a.start) { todos[a.start.todo] = true; } });
        var rows = ((state && state.progress) || []).filter(function (r) { return todos[r.todo]; });
        return rows.map(function (r) {
            var what = r.status === 'error' ? 'failed' : r.status === 'sending' ? 'running' : r.status;
            return '<div class="progress' + (r.status === 'error' ? ' error' : '') + '" data-item="' + esc(r.itemId) + '">' +
                (r.status === 'error' ? '✗ ' : '⏳ ') + esc(r.process) + ' — ' + esc(what) +
                (r.prompts ? ' · ' + r.prompts + ' prompt' + (r.prompts === 1 ? '' : 's') : '') +
                (r.hold ? ' · ' + esc(r.hold) : '') + (r.status === 'error' ? ' — see the Prompt Queue' : '') + '</div>';
        }).join('');
    }

    function renderSetup(label, entry, product, scope) {
        var when = entry.completed ? '<span class="row-detail">' + esc(entry.completed) + '</span>' : '';
        return '<div class="row setup" data-scope="' + esc(scope) + '"><span class="row-title">' + esc(label) + '</span>' + when + badge(entry.state) + '</div>' +
            reasons(entry.reasons) + progressRows(entry.actions) + actionButtons(entry.actions, product, scope);
    }

    function renderLast(last) {
        if (!last) { return '<span class="muted">never run</span>'; }
        var bits = [last.action, last.outcome];
        if (last.environment) { bits.push('→ ' + last.environment); }
        if (last.version) { bits.push(last.version); }
        if (last.ended) { bits.push(last.ended); }
        return 'last: ' + esc(bits.join(' · '));
    }

    function renderTarget(t, product) {
        var details = [t.kind];
        if (t.units && t.units.length) { details.push('units ' + t.units.join(', ')); }
        if (t.dependsOn && t.dependsOn.length) { details.push('depends on ' + t.dependsOn.join(', ')); }
        return '<div class="target" data-target="' + esc(t.target) + '">' +
            '<div class="row"><span class="row-title" title="' + esc(t.target) + '">' + esc(t.title || t.target) + '</span>' +
            (t.stale ? '<span class="stale" title="A run first runs what it depends on (the plan shows it).">stale</span>' : '') +
            badge(t.state) + '</div>' +
            '<div class="row-detail">' + esc(details.join(' · ')) + '</div>' +
            '<div class="row-detail">' + renderLast(t.last) + '</div>' +
            reasons(t.reasons) + progressRows(t.actions) + actionButtons(t.actions, product, 'target', t.target) + '</div>';
    }

    /** What is deployed, per environment: each unit's version, release, when and by whom, its health and drift. */
    function renderEnvironments(list) {
        var checked = state && state.healthChecked;
        var head = '<div class="section-title section-with-action">Environments' +
            '<button data-action="probe" class="small" title="Read the status again with the live checks (deploykit :status --probe): hosts and the deployed units\u2019 readiness">Check health</button></div>';
        if (!list || !list.length) { return head + '<div class="muted">No environment.</div>'; }
        var note = checked ? '' : '<div class="row-detail muted health-note">Health is unknown until checked.</div>';
        return head + note + list.map(function (e) {
            var units = (e.units || []).map(function (u) {
                var bits = [];
                if (u.version) { bits.push(u.version); }
                if (u.release) { bits.push('release ' + u.release); } else { bits.push('development'); }
                if (u.at) { bits.push(u.at); }
                if (u.by) { bits.push('by ' + u.by); }
                return '<div class="unit" data-unit="' + esc(u.unit) + '"><div class="row"><span class="row-title">' + esc(u.unit) + '</span>' +
                    badge(u.health || 'unknown') + '</div><div class="row-detail">' + esc(bits.join(' · ')) + '</div>' +
                    (u.drift && u.drift.length ? '<div class="row-detail drift" title="Copies of these secrets differ from TSM">drift: ' + esc(u.drift.join(', ')) + '</div>' : '') + '</div>';
            }).join('');
            return '<div class="environment" data-environment="' + esc(e.environment) + '"><div class="row"><span class="row-title">' + esc(e.environment) +
                ' <span class="muted">' + esc(e.profile) + (e.target ? ' · ' + esc(e.target) : '') + '</span></span></div>' +
                (units || '<div class="row-detail muted">Nothing deployed.</div>') + '</div>';
        }).join('');
    }

    /** The release revisions, where each went, their manifests; the product's own actions (Create release, Release pipeline). */
    function renderReleases(p) {
        var rows = (p.releases || []).map(function (r) {
            var bits = [];
            if (r.tag) { bits.push(r.tag); }
            if (r.created) { bits.push(r.created); }
            var went = [];
            if (r.deployedTo && r.deployedTo.length) { went.push('deployed to ' + r.deployedTo.join(', ')); }
            if (r.publishedTo && r.publishedTo.length) { went.push('published to ' + r.publishedTo.join(', ')); }
            return '<div class="release" data-release="' + esc(r.version) + '"><div class="row"><span class="row-title">' + esc(r.version) + '</span>' +
                (r.manifest ? '<button data-action="openManifest" class="small" data-product="' + esc(p.product) + '" data-version="' + esc(r.version) + '" title="Open ' + esc(r.manifest) + '">Open manifest</button>' : '') +
                '</div>' + (bits.length ? '<div class="row-detail">' + esc(bits.join(' · ')) + '</div>' : '') +
                '<div class="row-detail">' + esc(went.length ? went.join(' · ') : 'not deployed or published yet') + '</div></div>';
        }).join('');
        return '<div class="section-title">Releases</div>' + (rows || '<div class="muted">No release yet.</div>') +
            progressRows(p.actions) + actionButtons(p.actions, p.product, 'product');
    }

    function renderProduct(p) {
        var config = p.configuration.available ? '' : '<div class="row-detail">The configuration is not available on this host.</div>';
        var groups = p.groups.map(function (g) {
            return '<div class="area" data-area="' + esc(g.area) + '"><div class="section-title">' + esc(AREA_TITLES[g.area] || g.area) + '</div>' +
                g.targets.map(function (t) { return renderTarget(t, p.product); }).join('') + '</div>';
        }).join('');
        var none = p.groups.length ? '' : '<div class="muted">No target' + (p.hiddenTargets ? ' fits the filters.' : ' yet.') + '</div>';
        var hidden = p.hiddenTargets && p.groups.length ? '<div class="hidden-count">' + p.hiddenTargets + ' more left out by the filters</div>' : '';
        return '<details class="product" open data-product="' + esc(p.product) + '"><summary>' + esc(p.title || p.product) +
            (p.title && p.title !== p.product ? ' <span class="product-id">' + esc(p.product) + '</span>' : '') + '</summary>' + config +
            '<div class="section-title">Setup</div>' + renderSetup('Project setup', p.setup.project, p.product, 'project') + renderSetup('Common setup', p.setup.common, p.product, 'common') +
            '<div class="section-title">Targets</div>' + groups + none + hidden +
            renderEnvironments(p.environments) + renderReleases(p) + '</details>';
    }

    function fillSelect(select, all, values, current) {
        select.innerHTML = '<option value="">' + esc(all) + '</option>' + values.map(function (v) {
            var id = typeof v === 'string' ? v : v.id;
            var label = typeof v === 'string' ? v : (v.title && v.title !== v.id ? v.title + ' (' + v.id + ')' : v.id);
            return '<option value="' + esc(id) + '"' + (id === current ? ' selected' : '') + '>' + esc(label) + '</option>';
        }).join('');
    }

    function render() {
        if (!state) { return; }
        questEl.textContent = state.quest || '';
        if (state.source) {
            sourceEl.hidden = false;
            sourceEl.className = 'source ' + state.source;
            sourceEl.textContent = state.source === 'fixture'
                ? 'Fixture: model.md’s example answer, not this quest’s products — ' + (state.note || '')
                : 'deploykit' + (state.generated ? ' · ' + state.generated : '');
            sourceEl.title = state.binary || '';
        } else {
            sourceEl.hidden = true;
        }
        if (state.error) {
            messageEl.hidden = false;
            messageEl.className = 'message error';
            messageEl.textContent = state.error;
        } else {
            messageEl.hidden = true;
        }
        if (state.message || state.actionError) {
            noticeEl.hidden = false;
            noticeEl.className = 'message' + (state.actionError ? ' error' : '');
            noticeEl.textContent = state.actionError || state.message;
        } else {
            noticeEl.hidden = true;
        }
        problemsEl.hidden = !(state.problems && state.problems.length);
        problemsEl.innerHTML = problemsEl.hidden ? '' : '<details><summary>' + state.problems.length + ' problem' + (state.problems.length === 1 ? '' : 's') +
            ' in the answer</summary><ul>' + state.problems.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></details>';
        var f = state.filters || {};
        var o = state.options || { products: [], environments: [], kinds: [] };
        filtersEl.hidden = !state.productCount;
        fillSelect(selects.product, 'all', o.products, f.product);
        fillSelect(selects.environment, 'all', o.environments, f.environment);
        fillSelect(selects.kind, 'all', o.kinds, f.kind);
        if (!state.quest) {
            listEl.innerHTML = '<div class="muted">This window has no quest.</div>';
        } else if (state.error && !state.products.length) {
            listEl.innerHTML = '';
        } else if (!state.productCount) {
            listEl.innerHTML = '<div class="muted no-products">' + esc(state.quest) + ' has no product set up for deployment yet. Set up a product… starts one.</div>';
        } else {
            listEl.innerHTML = state.products.map(renderProduct).join('');
        }
    }

    document.addEventListener('click', function (ev) {
        var el = ev.target.closest('button[data-action]');
        if (!el || el.disabled) { return; }
        if (el.dataset.action === 'act') {
            var msg = { type: 'action', product: el.dataset.product, scope: el.dataset.scope, action: el.dataset.id };
            if (el.dataset.target) { msg.target = el.dataset.target; }
            vscode.postMessage(msg);
            return;
        }
        if (el.dataset.action === 'openManifest') {
            vscode.postMessage({ type: 'openManifest', product: el.dataset.product, version: el.dataset.version });
            return;
        }
        vscode.postMessage({ type: el.dataset.action });
    });

    document.addEventListener('change', function (ev) {
        var el = ev.target.closest('select[data-filter]');
        if (!el) { return; }
        vscode.postMessage({ type: 'filter', product: selects.product.value, environment: selects.environment.value, kind: selects.kind.value });
    });

    window.addEventListener('message', function (ev) {
        var m = ev.data || {};
        if (m.type === 'state') { state = m.state; render(); }
        if (m.type === 'loading' && !state) { listEl.innerHTML = '<div class="muted">Reading the status…</div>'; }
    });
    vscode.postMessage({ type: 'ready' });
})();
