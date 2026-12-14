// @ts-nocheck
// The queuing dialog of a release phase todo — see src/handlers/releaseTodoQueueDialog.ts. First paint from
// window.__INIT__ (utils/releaseTodoQueue.ts QueueDialogModel); Queue posts { type: 'queue', workType, partners },
// Cancel / Escape posts { type: 'cancel' }, each once.
(function () {
    var vscode = acquireVsCodeApi();
    var m = window.__INIT__ || {};
    function $(id) { return document.getElementById(id); }
    function el(tag, text, cls) {
        var e = document.createElement(tag);
        if (text !== undefined) { e.textContent = text; }
        if (cls) { e.className = cls; }
        return e;
    }
    var done = false;

    $('rqTitle').textContent = 'Queue ' + (m.releasePhaseTodo || '') + (m.title ? ' — ' + m.title : '');
    if (m.askedBy) {
        $('rqAsked').hidden = false;
        $('rqAsked').textContent = m.askedBy + ' asks to queue this release phase todo. Nothing is queued until you press Queue.';
    }
    $('rqRelease').textContent = (m.release || '-') + ' (release todo ' + (m.releaseTodo || '') + ')';
    $('rqRun').textContent = m.run || '';
    $('rqMode').textContent = m.mode || '';
    $('rqReview').textContent = m.review || '';

    var select = $('rqWorkType');
    (m.workTypes || []).concat(['none']).forEach(function (v) {
        var o = el('option', v === 'none' ? 'none (manual)' : v);
        o.value = v;
        if (v === m.workType) { o.selected = true; }
        select.appendChild(o);
    });
    function showWay() {
        $('rqWay').textContent = select.value === 'none'
            ? 'the manual way: a group walk in the lane'
            : 'the process way: one process item in the lane';
    }
    select.addEventListener('change', showWay);
    showWay();

    var partnerSelects = [];
    var rows = m.partnerRows || [];
    if (!rows.length) {
        $('rqPartners').appendChild(el('p', 'This release phase todo has no member of this quest that a partner could run.', 'rq-hint'));
    }
    rows.forEach(function (r) {
        var row = el('div', undefined, 'rq-partner');
        row.appendChild(el('span', r.member + (r.title ? ' — ' + r.title : '') + ' (' + r.kind + ')', 'rq-member'));
        if (r.placed) {
            row.appendChild(el('span', 'placed in ' + r.placed.partner + ' (' + r.placed.state + ')', 'rq-hint'));
        } else {
            var s = document.createElement('select');
            var here = el('option', 'run here');
            here.value = '';
            s.appendChild(here);
            (m.partnerQuests || []).forEach(function (q) {
                var o = el('option', 'send to ' + q);
                o.value = q;
                if (q === r.proposed) { o.selected = true; }
                s.appendChild(o);
            });
            s.dataset.member = r.member;
            partnerSelects.push(s);
            row.appendChild(s);
            if (r.proposed) { row.appendChild(el('span', 'proposed: ' + r.proposed, 'rq-hint')); }
        }
        $('rqPartners').appendChild(row);
    });

    if ((m.warnings || []).length) {
        $('rqWarnings').hidden = false;
        m.warnings.forEach(function (w) { $('rqWarnings').appendChild(el('li', w)); });
    }

    function finish(message) {
        if (done) { return; }
        done = true;
        $('rqQueue').disabled = true;
        $('rqCancel').disabled = true;
        vscode.postMessage(message);
    }
    function queue() {
        var partners = {};
        partnerSelects.forEach(function (s) { if (s.value) { partners[s.dataset.member] = s.value; } });
        finish({ type: 'queue', workType: select.value, partners: partners });
    }
    function cancel() { finish({ type: 'cancel' }); }

    $('rqQueue').addEventListener('click', queue);
    $('rqCancel').addEventListener('click', cancel);
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    select.focus();
})();
