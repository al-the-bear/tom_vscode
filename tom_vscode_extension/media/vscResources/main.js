// @ts-nocheck
// @TOM VSC › RESOURCES — the machine's memory and processor load, this window's extension helper processes,
// profiles and heavy settings. Host: src/handlers/vscResourcesView-handler.ts. The host posts one 'state'
// message per refresh (every 10 s while visible); every button posts back.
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
    var root = document.getElementById('root');
    /** Groups whose processes are shown (by extension id / label), kept across refreshes. */
    var open = {};
    /** The last state, drawn again when a group is opened or closed. */
    var last = null;

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function mem(kb) {
        var mb = kb / 1024;
        return mb < 1024 ? Math.round(mb) + ' MB' : (mb / 1024).toFixed(1) + ' GB';
    }
    function cpu(v) { return v === null || v === undefined ? '' : v.toFixed(1) + '%'; }
    function btn(icon, title, data) {
        var attrs = Object.keys(data).map(function (k) { return ' data-' + k + '="' + esc(data[k]) + '"'; }).join('');
        return '<button class="icon codicon codicon-' + icon + '" title="' + esc(title) + '"' + attrs + '></button>';
    }
    function actions(canPause, paused, target) {
        var out = '';
        if (canPause) {
            out += paused
                ? btn('debug-continue', 'Resume (SIGCONT): it goes on where it stopped', Object.assign({ act: 'resume' }, target))
                : btn('debug-pause', 'Pause (SIGSTOP): no CPU, memory left to the system; the extension does not notice. Its editor features wait until you resume it.', Object.assign({ act: 'pause' }, target));
        }
        out += btn('close', 'Kill (SIGTERM, asks first): the extension may start it again', Object.assign({ act: 'kill' }, target));
        return out;
    }

    function processesHtml(s) {
        var html = '<h3><span class="grow">Processes of this window\'s extensions</span>' + btn('refresh', 'Refresh now', { refresh: '1' }) + '</h3>';
        if (s.error) { return html + '<div class="note error">The process list could not be read: ' + esc(s.error) + '</div>'; }
        html += '<div class="total">' + esc(s.totalText) + ' in ' + s.processes.length + ' process' + (s.processes.length === 1 ? '' : 'es')
            + (s.host ? ' <span class="muted">(the extension host itself: ' + mem(s.host.rssKb) + ')</span>' : '') + '</div>';
        if (!s.canPause) { html += '<div class="muted">Windows has no pause signal: only Kill is offered.</div>'; }
        if (!s.groups.length) { return html + '<div class="muted">No helper processes.</div>'; }
        s.groups.forEach(function (g) {
            var key = g.extensionId || g.label;
            var target = g.extensionId ? { ext: g.extensionId, label: g.label } : { pids: g.processes.map(function (p) { return p.pid; }).join(','), label: g.label };
            html += '<div class="group">'
                + '<div class="group-head" data-toggle="' + esc(key) + '">'
                + '<span class="codicon codicon-chevron-' + (open[key] ? 'down' : 'right') + '"></span>'
                + '<span class="name' + (g.paused ? ' paused' : '') + '" title="' + esc(g.extensionId || 'not attributed to an extension') + '">' + esc(g.label) + '</span>'
                + (g.paused ? '<span class="badge paused">paused</span>' : '')
                + '<span class="num">' + mem(g.rssKb) + (g.cpu !== null ? ' · ' + cpu(g.cpu) : '') + ' · ' + g.processes.length + '</span>'
                + actions(s.canPause, g.paused, target)
                + '</div>';
            if (open[key]) {
                g.processes.forEach(function (p) {
                    html += '<div class="proc" style="padding-left:' + (6 + 8 * p.depth) + 'px" title="' + esc(p.command) + '">'
                        + '<span class="what' + (p.paused ? ' paused' : '') + '">' + esc(p.owner.kind) + ' <span class="muted">' + p.pid + '</span></span>'
                        + (p.paused ? '<span class="badge paused">paused</span>' : '')
                        + '<span class="num">' + mem(p.rssKb) + (p.cpu !== null ? ' · ' + cpu(p.cpu) : '') + ' · ' + esc(p.elapsed) + '</span>'
                        + actions(s.canPause, p.paused, { pids: String(p.pid), label: p.owner.kind })
                        + '</div>';
                });
            }
            html += '</div>';
        });
        return html;
    }

    function pct(v) { return Math.round(v) + ' %'; }
    function bar(percent, warn) {
        var w = Math.max(0, Math.min(100, percent));
        return '<span class="bar' + (warn ? ' warn' : '') + '"><span class="fill" style="width:' + w.toFixed(1) + '%"></span></span>';
    }

    /** The local machine: memory in use (and swap), processor load, and this window's extensions' share of both. */
    function machineHtml(m) {
        var html = '<h3>Machine</h3>';
        if (!m) { return html + '<div class="muted">The machine\'s figures could not be read.</div>'; }
        var memTitle = m.memory.warn
            ? 'Over 90 % of the memory is in use: the machine is short of memory and may start to swap.'
            : 'Memory in use: the total less what the system can hand out at once.';
        html += '<div class="mrow memory' + (m.memory.warn ? ' warn' : '') + '" title="' + esc(memTitle) + '">'
            + '<span class="label">Memory</span>' + bar(m.memory.percent, m.memory.warn)
            + '<span class="num">' + pct(m.memory.percent) + ' · ' + mem(m.memory.usedKb) + ' of ' + mem(m.memory.totalKb) + '</span></div>';
        if (m.swap) { html += '<div class="msub muted swap">Swap: ' + mem(m.swap.usedKb) + ' of ' + mem(m.swap.totalKb) + ' used</div>'; }
        var cpuTitle = m.cpu.warn
            ? 'Over 85 % of all cores are busy: the machine is busy, and everything in it slows down.'
            : 'Processor load: the busy share of all cores since the previous refresh.';
        html += '<div class="mrow cpu' + (m.cpu.warn ? ' warn' : '') + '" title="' + esc(cpuTitle) + '">'
            + '<span class="label">Processor</span>' + bar(m.cpu.percent === null ? 0 : m.cpu.percent, m.cpu.warn)
            + '<span class="num">' + (m.cpu.percent === null ? '—' : pct(m.cpu.percent)) + ' of ' + m.cpu.cores + ' core' + (m.cpu.cores === 1 ? '' : 's') + '</span></div>';
        if (m.cpu.loadAverage) {
            html += '<div class="msub muted load" title="The average number of processes running or waiting for a core over 1, 5 and 15 minutes.">Load: '
                + m.cpu.loadAverage.map(function (n) { return n.toFixed(2); }).join(' / ') + '</div>';
        }
        if (m.share) {
            html += '<div class="msub muted share" title="The helper processes listed below and the extension host itself.">This window\'s extensions: '
                + mem(m.share.rssKb) + ' (' + pct(m.share.memoryPercent) + ' of the memory)'
                + (m.share.cpuPercent === null ? '' : ' · ' + pct(m.share.cpuPercent) + ' of the processor') + '</div>';
        }
        return html;
    }

    function profilesHtml(profiles) {
        var html = '<h3>Profiles</h3><div class="muted">VS Code cannot switch one extension off; a lean profile with fewer extensions enabled can.</div>';
        (profiles || []).forEach(function (p) {
            html += '<div class="profile"><button data-profile="' + esc(p.id) + '" title="' + esc(p.hint) + '"' + (p.available ? '' : ' disabled') + '>' + esc(p.label) + '</button>'
                + (p.available ? '' : ' <span class="muted">not in this VS Code</span>') + '</div>';
        });
        return html;
    }

    function settingControl(r) {
        var dis = r.available ? '' : ' disabled';
        if (r.kind === 'bool' || r.kind === 'glob' || r.kind === 'listItem') {
            return '<input type="checkbox" data-setting="' + esc(r.id) + '"' + (r.value === true ? ' checked' : '') + dis + '>';
        }
        if (r.kind === 'number') {
            return '<input type="number" data-setting="' + esc(r.id) + '" value="' + esc(r.value === null ? '' : r.value) + '"' + dis + '>';
        }
        return '<select data-setting="' + esc(r.id) + '"' + dis + '>' + (r.value === null ? '<option value="" selected>—</option>' : '')
            + (r.options || []).map(function (o) { return '<option value="' + esc(String(o)) + '"' + (String(o) === String(r.value) ? ' selected' : '') + '>' + esc(String(o)) + '</option>'; }).join('')
            + '</select>';
    }

    function settingsHtml(rows) {
        var html = '<h3>Settings (this workspace)</h3>';
        (rows || []).forEach(function (r) {
            html += '<div class="setting' + (r.available ? '' : ' unavailable') + '" title="' + esc(r.key + ' — ' + r.hint + ' Lean: ' + String(r.lean) + (r.available ? '' : ' (its extension is not installed)')) + '">'
                + settingControl(r)
                + '<label>' + esc(r.label) + (r.inWorkspace ? ' <span class="ws">workspace</span>' : '') + '</label>'
                + '</div>';
        });
        return html;
    }

    function render(msg) {
        last = msg;
        var html = '';
        if (msg.note) { html += '<div class="note' + (msg.note.error ? ' error' : '') + '">' + esc(msg.note.text) + '</div>'; }
        html += machineHtml(msg.machine) + processesHtml(msg.snapshot) + profilesHtml(msg.profiles) + settingsHtml(msg.settings);
        root.innerHTML = html;
    }

    root.addEventListener('click', function (e) {
        var t = e.target;
        var toggle = t.closest && t.closest('[data-toggle]');
        var act = t.closest && t.closest('[data-act]');
        if (act) {
            e.stopPropagation();
            var msg = { type: 'act', action: act.dataset.act, label: act.dataset.label || '' };
            if (act.dataset.ext !== undefined) { msg.extensionId = act.dataset.ext; }
            else { msg.pids = String(act.dataset.pids || '').split(',').filter(Boolean).map(Number); }
            vscode.postMessage(msg);
            return;
        }
        if (t.closest && t.closest('[data-refresh]')) { vscode.postMessage({ type: 'refresh' }); return; }
        var profile = t.closest && t.closest('[data-profile]');
        if (profile) { vscode.postMessage({ type: 'profile', command: profile.dataset.profile }); return; }
        if (toggle) {
            var key = toggle.dataset.toggle;
            open[key] = !open[key];
            if (last) { render(last); }
        }
    });
    root.addEventListener('change', function (e) {
        var t = e.target;
        if (!t.dataset || !t.dataset.setting) { return; }
        var value = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Number(t.value) : t.value;
        vscode.postMessage({ type: 'setting', id: t.dataset.setting, value: value });
    });
    window.addEventListener('message', function (e) {
        var msg = e.data;
        if (msg && msg.type === 'state') { render(msg); }
    });
    vscode.postMessage({ type: 'ready' });
})();
