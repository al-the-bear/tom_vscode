// @ts-nocheck
// @TOM DEPLOY › DEPLOY AND PUBLISH — the window quest's products as Tom Deploy reports them (tom_deploy dpvsx2).
// Host: src/handlers/deployPublish-handler.ts posts {type: 'state', state} (DeployPublishState of
// src/services/deployStatusSource.ts: quest, source 'deploykit' | 'fixture', note, binary, generated, error, problems,
// filters {product, environment, kind}, options {products [{id, title}], environments, kinds}, productCount,
// products [DeployProductView: product, title, configuration, setup {project, common}, groups [{area, targets}],
// hiddenTargets, environments, releases]) after each read, and {type: 'loading'} while one runs. The page sends:
// ready, refresh, filter {product, environment, kind}. It shows what deploykit answered and decides nothing.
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

    function renderSetup(label, entry) {
        var when = entry.completed ? '<span class="row-detail">' + esc(entry.completed) + '</span>' : '';
        return '<div class="row setup"><span class="row-title">' + esc(label) + '</span>' + when + badge(entry.state) + '</div>' + reasons(entry.reasons);
    }

    function renderLast(last) {
        if (!last) { return '<span class="muted">never run</span>'; }
        var bits = [last.action, last.outcome];
        if (last.environment) { bits.push('→ ' + last.environment); }
        if (last.version) { bits.push(last.version); }
        if (last.ended) { bits.push(last.ended); }
        return 'last: ' + esc(bits.join(' · '));
    }

    function renderTarget(t) {
        var details = [t.kind];
        if (t.units && t.units.length) { details.push('units ' + t.units.join(', ')); }
        if (t.dependsOn && t.dependsOn.length) { details.push('depends on ' + t.dependsOn.join(', ')); }
        return '<div class="target" data-target="' + esc(t.target) + '">' +
            '<div class="row"><span class="row-title" title="' + esc(t.target) + '">' + esc(t.title || t.target) + '</span>' +
            (t.stale ? '<span class="stale" title="A run first runs what it depends on (the plan shows it).">stale</span>' : '') +
            badge(t.state) + '</div>' +
            '<div class="row-detail">' + esc(details.join(' · ')) + '</div>' +
            '<div class="row-detail">' + renderLast(t.last) + '</div>' +
            reasons(t.reasons) + '</div>';
    }

    function renderEnvironments(list) {
        if (!list || !list.length) { return ''; }
        return '<div class="section-title">Environments</div>' + list.map(function (e) {
            var units = (e.units || []).map(function (u) {
                return esc(u.unit) + (u.version ? ' ' + esc(u.version) : '') + (u.health && u.health !== 'unknown' ? ' (' + esc(u.health) + ')' : '');
            }).join(', ');
            return '<div class="row environment" data-environment="' + esc(e.environment) + '"><span class="row-title">' + esc(e.environment) +
                ' <span class="muted">' + esc(e.profile) + (e.target ? ' · ' + esc(e.target) : '') + '</span></span></div>' +
                (units ? '<div class="row-detail">' + units + '</div>' : '');
        }).join('');
    }

    function renderProduct(p) {
        var config = p.configuration.available ? '' : '<div class="row-detail">The configuration is not available on this host.</div>';
        var groups = p.groups.map(function (g) {
            return '<div class="area" data-area="' + esc(g.area) + '"><div class="section-title">' + esc(AREA_TITLES[g.area] || g.area) + '</div>' +
                g.targets.map(renderTarget).join('') + '</div>';
        }).join('');
        var none = p.groups.length ? '' : '<div class="muted">No target' + (p.hiddenTargets ? ' fits the filters.' : ' yet.') + '</div>';
        var hidden = p.hiddenTargets && p.groups.length ? '<div class="hidden-count">' + p.hiddenTargets + ' more left out by the filters</div>' : '';
        return '<details class="product" open data-product="' + esc(p.product) + '"><summary>' + esc(p.title || p.product) +
            (p.title && p.title !== p.product ? ' <span class="product-id">' + esc(p.product) + '</span>' : '') + '</summary>' + config +
            '<div class="section-title">Setup</div>' + renderSetup('Project setup', p.setup.project) + renderSetup('Common setup', p.setup.common) +
            '<div class="section-title">Targets</div>' + groups + none + hidden +
            renderEnvironments(p.environments) + '</details>';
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
            listEl.innerHTML = '<div class="muted no-products">' + esc(state.quest) + ' has no product set up for deployment yet.</div>';
        } else {
            listEl.innerHTML = state.products.map(renderProduct).join('');
        }
    }

    document.addEventListener('click', function (ev) {
        var el = ev.target.closest('button[data-action]');
        if (!el || el.disabled) { return; }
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
