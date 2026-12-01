// @ts-nocheck
// @TOM VSC › TOOL USE — calls, durations and errors per agent tool on this
// machine. Host: src/handlers/toolUseView-handler.ts posts {type: 'state',
// filter, calls, totalMs, errors, tools: [{tool, count, totalMs, meanMs,
// medianMs, maxMs, errors, lastAt, slowest: [...]}], quests, transports,
// oldest, newest, stored, available}. The bar posts filter {period, quest,
// transport}, refresh and reset (the host confirms). A column header sorts
// the table here (count, total, mean, median, max, errors, tool; again: the
// other way); a row opens its tool's slowest calls.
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
    var summary = document.getElementById('summary');
    var table = document.getElementById('table');
    var state = null;
    /** The table's order, kept across refreshes. */
    var sort = { key: 'total', desc: true };
    /** The tools whose slowest calls are open. */
    var open = {};

    var COLUMNS = [
        { key: 'tool', label: 'Tool', title: 'The tool' },
        { key: 'count', label: 'Calls', title: 'How often it was called' },
        { key: 'total', label: 'Total', title: 'The time all its calls took' },
        { key: 'mean', label: 'Mean', title: 'The mean time of a call' },
        { key: 'median', label: 'Median', title: 'The median time of a call' },
        { key: 'max', label: 'Max', title: 'Its slowest call' },
        { key: 'errors', label: 'Errors', title: 'Calls that failed' },
    ];
    var FIELD = { count: 'count', total: 'totalMs', mean: 'meanMs', median: 'medianMs', max: 'maxMs', errors: 'errors' };

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    /** A duration: ms below a second, else seconds, minutes. */
    function dur(ms) {
        if (ms < 1000) { return Math.round(ms) + ' ms'; }
        if (ms < 60000) { return (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + ' s'; }
        return (ms / 60000).toFixed(1) + ' min';
    }
    function time(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) { return ''; }
        var pad = function (n) { return (n < 10 ? '0' : '') + n; };
        var hm = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
        return d.toDateString() === new Date().toDateString() ? hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
    }

    /** The tools in the table's order. */
    function sorted() {
        var tools = (state.tools || []).slice();
        var key = sort.key;
        tools.sort(function (a, b) {
            var c = key === 'tool' ? a.tool.localeCompare(b.tool) : a[FIELD[key]] - b[FIELD[key]];
            return (sort.desc ? -c : c) || a.tool.localeCompare(b.tool);
        });
        return tools;
    }

    function renderBar() {
        var f = state.filter || { period: 'all' };
        var opt = function (value, label, current) { return '<option value="' + esc(value) + '"' + (value === (current || '') ? ' selected' : '') + '>' + esc(label) + '</option>'; };
        bar.innerHTML = '<select id="period" title="The period">'
            + opt('hour', 'Last hour', f.period) + opt('day', 'Last day', f.period) + opt('week', 'Last week', f.period) + opt('all', 'All (30 days)', f.period)
            + '</select>'
            + '<select id="quest" title="Only calls of a quest">' + opt('', 'Every quest', f.quest) + (state.quests || []).map(function (q) { return opt(q, q, f.quest); }).join('') + '</select>'
            + '<select id="transport" title="Only calls on a transport">' + opt('', 'Every transport', f.transport) + (state.transports || []).map(function (t) { return opt(t, t, f.transport); }).join('') + '</select>'
            + '<span class="grow"></span>'
            + '<button class="icon" data-action="refresh" title="Refresh"><span class="codicon codicon-refresh"></span></button>'
            + '<button class="icon" data-action="reset" title="Clear the statistics (asks first)"><span class="codicon codicon-trash"></span></button>';
    }

    function renderSummary() {
        if (state.available === false) { summary.textContent = 'The tool-use store is not available in this window.'; return; }
        summary.innerHTML = '<b>' + state.calls + '</b> call' + (state.calls === 1 ? '' : 's') + ' · ' + esc(dur(state.totalMs || 0))
            + (state.errors ? ' · <span class="err">' + state.errors + ' error' + (state.errors === 1 ? '' : 's') + '</span>' : '')
            + ' · ' + (state.tools || []).length + ' tool' + ((state.tools || []).length === 1 ? '' : 's')
            + (state.oldest ? ' <span class="muted">(recorded since ' + esc(time(state.oldest)) + ', ' + state.stored + ' kept)</span>' : '');
    }

    function renderTable() {
        var tools = sorted();
        if (!tools.length) {
            table.innerHTML = '<div class="muted empty">No tool calls ' + (state.stored ? 'match the filter.' : 'recorded yet.') + '</div>';
            return;
        }
        var head = '<tr>' + COLUMNS.map(function (c) {
            var mark = sort.key === c.key ? (sort.desc ? ' ▾' : ' ▴') : '';
            return '<th data-sort="' + c.key + '" title="' + esc(c.title + ' — click to sort') + '" class="' + (c.key === 'tool' ? 'name' : 'num') + (sort.key === c.key ? ' sorted' : '') + '">' + esc(c.label) + mark + '</th>';
        }).join('') + '</tr>';
        var rows = tools.map(function (t) {
            var isOpen = !!open[t.tool];
            var row = '<tr class="tool-row' + (isOpen ? ' open' : '') + (t.errors ? ' has-errors' : '') + '" data-tool="' + esc(t.tool) + '" title="Last called ' + esc(time(t.lastAt)) + ' — click for its slowest calls">'
                + '<td class="name"><span class="codicon codicon-chevron-' + (isOpen ? 'down' : 'right') + '"></span>' + esc(t.tool.replace(/^tomAi_/, '')) + '</td>'
                + '<td class="num">' + t.count + '</td>'
                + '<td class="num">' + esc(dur(t.totalMs)) + '</td>'
                + '<td class="num">' + esc(dur(t.meanMs)) + '</td>'
                + '<td class="num">' + esc(dur(t.medianMs)) + '</td>'
                + '<td class="num">' + esc(dur(t.maxMs)) + '</td>'
                + '<td class="num' + (t.errors ? ' err' : '') + '">' + t.errors + '</td></tr>';
            if (isOpen) {
                row += '<tr class="slowest-row" data-slowest="' + esc(t.tool) + '"><td colspan="7"><table class="slowest"><tr><th>When</th><th class="num">Time</th><th>Quest</th><th>Transport</th><th class="num">Result</th><th>Outcome</th></tr>'
                    + (t.slowest || []).map(function (c) {
                        return '<tr><td>' + esc(time(c.at)) + '</td><td class="num">' + esc(dur(c.ms)) + '</td><td>' + esc(c.quest || '—') + '</td><td>' + esc(c.transport) + '</td>'
                            + '<td class="num">' + c.chars + ' chars</td><td class="' + (c.ok ? 'ok' : 'err') + '">' + (c.ok ? 'ok' : esc(c.error || 'error')) + '</td></tr>';
                    }).join('') + '</table></td></tr>';
            }
            return row;
        }).join('');
        table.innerHTML = '<table class="stats"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>';
    }

    function render() {
        if (!state) { return; }
        renderBar();
        renderSummary();
        renderTable();
    }

    bar.addEventListener('change', function () {
        var value = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
        vscode.postMessage({ type: 'filter', filter: { period: value('period'), quest: value('quest'), transport: value('transport') } });
    });
    bar.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button[data-action]');
        if (btn) { vscode.postMessage({ type: btn.getAttribute('data-action') }); }
    });
    table.addEventListener('click', function (ev) {
        var th = ev.target.closest('th[data-sort]');
        if (th) {
            var key = th.getAttribute('data-sort');
            // The same column again: the other way; a new one: most first (a name: A first).
            sort = sort.key === key ? { key: key, desc: !sort.desc } : { key: key, desc: key !== 'tool' };
            renderTable();
            return;
        }
        var row = ev.target.closest('tr[data-tool]');
        if (row) {
            var tool = row.getAttribute('data-tool');
            open[tool] = !open[tool];
            renderTable();
        }
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state') { state = msg; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
