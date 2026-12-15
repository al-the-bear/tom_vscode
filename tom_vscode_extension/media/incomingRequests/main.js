// @ts-nocheck
// @TOM PRODUCT › INCOMING REQUESTS — host: src/handlers/incomingRequests-handler.ts.
// The host posts { type: 'state', state } (view: noProducts | pick | requests; the products; the selected product;
// tab: incoming | sent; wholeQuest; incoming and sent rows; message / error). This script draws it and posts:
//   { type: 'ready' }, { type: 'refresh' }, { type: 'pickProduct', product }, { type: 'changeProduct' },
//   { type: 'tab', tab }, { type: 'wholeQuest', on },
//   { type: 'accept', member }, { type: 'refuse', member }, { type: 'openPlanning', member },
//   { type: 'withdraw', record }, { type: 'reveal', todo }.
(function () {
    var vscode = acquireVsCodeApi();
    var root = document.getElementById('root');

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function day(iso) { return iso ? esc(String(iso).slice(0, 10)) : ''; }

    function incomingRow(r) {
        var meta = [];
        if (r.requesterQuest) { meta.push('from ' + esc(r.requesterQuest) + (r.requesterRelease ? ' (' + esc(r.requesterRelease) + ')' : '')); }
        if (r.neededBy) {
            var by = [];
            if (r.neededBy.release) { by.push(esc(r.neededBy.release)); }
            if (r.neededBy.byContract) { by.push('contract by ' + esc(r.neededBy.byContract)); }
            if (r.neededBy.byImplementation) { by.push('implemented by ' + esc(r.neededBy.byImplementation)); }
            meta.push('needed: ' + by.join(', '));
        }
        if (r.since) { meta.push('since ' + day(r.since)); }
        return '<div class="row incoming" data-member="' + esc(r.member) + '">'
            + '<div class="title">' + (r.category ? '<span class="chip">' + esc(r.category) + '</span>' : '') + esc(r.title) + '</div>'
            + (meta.length ? '<div class="meta">' + meta.join(' · ') + '</div>' : '')
            + (r.reason ? '<div class="meta">' + esc(r.reason) + '</div>' : '')
            + (r.recommendation ? '<div class="meta"><span class="chip recommend">an agent recommends: ' + esc(r.recommendation.decision) + '</span>' + esc(r.recommendation.reason || '') + '</div>' : '')
            + (r.body ? '<div class="body" data-kind="' + esc(r.body.kind) + '">' + esc(r.body.text) + '</div>' : '')
            + '<div class="actions">'
            + '<button class="primary accept" data-member="' + esc(r.member) + '">Accept</button>'
            + '<button class="refuse" data-member="' + esc(r.member) + '">Refuse</button>'
            + '<button class="planning" data-member="' + esc(r.member) + '">Open in release planning</button>'
            + '<button class="link reveal" data-todo="' + esc(r.record) + '">Show</button>'
            + '</div></div>';
    }

    function sentRow(r) {
        var withdraw = r.withdraw
            ? '<button class="withdraw" data-record="' + esc(r.record) + '" title="' + (r.withdraw === 'message' ? 'taken: a message to the provider\'s release master' : 'the request is withdrawn') + '">Withdraw</button>'
            : '';
        return '<div class="row sent" data-record="' + esc(r.record) + '">'
            + '<div class="title">' + esc(r.title) + '</div>'
            + '<div class="meta">to ' + esc(r.provider) + ' · <span class="chip status">' + esc(r.status) + '</span>'
            + (r.changeItem ? ' <span class="chip ci">' + esc(r.changeItem) + '</span>' : '') + '</div>'
            + '<div class="actions">' + withdraw + '<button class="link reveal" data-todo="' + esc(r.todo) + '">Show</button></div>'
            + '</div>';
    }

    function render(s) {
        var notes = (s.message ? '<div class="message">' + esc(s.message) + '</div>' : '') + (s.error ? '<div class="error">' + esc(s.error) + '</div>' : '');
        if (s.view === 'noProducts') {
            root.innerHTML = notes + '<div class="muted">no products</div>';
            return;
        }
        if (s.view === 'pick') {
            root.innerHTML = notes + '<div class="muted">No product selected: pick one for this window.</div><ul class="products">'
                + s.products.map(function (p) { return '<li><button class="link pick" data-product="' + esc(p.ref) + '">' + esc(p.name) + ' <span class="muted">' + esc(p.ref) + '</span></button></li>'; }).join('')
                + '</ul>';
            return;
        }
        var head = '<div class="head"><strong>' + esc(s.product ? s.product.name : '') + '</strong> <span class="muted">' + esc(s.product ? s.product.ref : '') + '</span>'
            + '<button class="link" id="changeProduct">change</button><button class="link" id="refresh">refresh</button></div>'
            + '<div class="tabs"><button class="tab' + (s.tab === 'incoming' ? ' active' : '') + '" data-tab="incoming">Incoming (' + esc(s.incoming.length) + ')</button>'
            + '<button class="tab' + (s.tab === 'sent' ? ' active' : '') + '" data-tab="sent">Sent (' + esc(s.sent.length) + ')</button></div>';
        var body;
        if (s.tab === 'sent') {
            body = '<label><input type="checkbox" id="wholeQuest"' + (s.wholeQuest ? ' checked' : '') + '> Whole quest</label>'
                + (s.sent.length ? s.sent.map(sentRow).join('') : '<div class="muted">No requests sent' + (s.wholeQuest ? '' : ' for this product') + '.</div>');
        } else {
            body = s.incoming.length ? s.incoming.map(incomingRow).join('') : '<div class="muted">No incoming requests.</div>';
        }
        root.innerHTML = notes + head + body;
    }

    root.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button') : null;
        if (!t) { return; }
        if (t.classList.contains('pick')) { vscode.postMessage({ type: 'pickProduct', product: t.dataset.product }); return; }
        if (t.id === 'changeProduct') { vscode.postMessage({ type: 'changeProduct' }); return; }
        if (t.id === 'refresh') { vscode.postMessage({ type: 'refresh' }); return; }
        if (t.classList.contains('tab')) { vscode.postMessage({ type: 'tab', tab: t.dataset.tab }); return; }
        if (t.classList.contains('accept')) { vscode.postMessage({ type: 'accept', member: t.dataset.member }); return; }
        if (t.classList.contains('refuse')) { vscode.postMessage({ type: 'refuse', member: t.dataset.member }); return; }
        if (t.classList.contains('planning')) { vscode.postMessage({ type: 'openPlanning', member: t.dataset.member }); return; }
        if (t.classList.contains('withdraw')) { vscode.postMessage({ type: 'withdraw', record: t.dataset.record }); return; }
        if (t.classList.contains('reveal')) { vscode.postMessage({ type: 'reveal', todo: t.dataset.todo }); }
    });
    root.addEventListener('change', function (e) {
        if (e.target.id === 'wholeQuest') { vscode.postMessage({ type: 'wholeQuest', on: e.target.checked }); }
    });

    window.addEventListener('message', function (e) {
        var msg = e.data || {};
        if (msg.type === 'state') { render(msg.state); }
    });

    vscode.postMessage({ type: 'ready' });
})();
