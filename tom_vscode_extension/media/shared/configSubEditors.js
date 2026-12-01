// @ts-nocheck — plain webview JS like its siblings (media/configEditor/main.js, media/statusPage/listeners.js).
/**
 * The configuration sub-editors the Tom AI Configuration editor opens as overlays (media/configEditor/main.js),
 * once the Status Page's configuration sections: the timer schedule, the executables, the bridge binary path, the
 * commandlines, the favorites, the LLM configurations, the Anthropic configurations, Telegram, Chat questions, Quest
 * Refresh, and a structured editor for a list of records or a map driven by its JSON schema.
 *
 * Each is `TomSubEditors.<name>(root, value, options)`: it renders into `root` (its own buttons included), keeps
 * its state there, listens on `root` only (no inline handlers, no ids of the document), and answers
 * `{ getValue() }` — the edited value in the shape the setting is stored in. Saving is the host's: the configuration
 * editor writes the value into the layer picked (or a setting kept elsewhere into its store).
 */
(function () {
    'use strict';

    function esc(s) {
        return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
    /** Listen for clicks on `[data-se]` elements inside `root`; `handlers[action](el, event)`. */
    function onActions(root, handlers) {
        root.addEventListener('click', function (event) {
            var el = event.target.closest('[data-se]');
            if (!el || !root.contains(el)) { return; }
            var fn = handlers[el.getAttribute('data-se')];
            if (fn) { fn(el, event); }
        });
    }
    function askPlatform(options) {
        var ask = options && options.prompt ? options.prompt : (window.prompt ? function (q) { return window.prompt(q); } : function () { return ''; });
        var p = ask('Platform key (e.g. freebsd-x64):');
        return p && String(p).trim() ? String(p).trim() : '';
    }
    var PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'windows-x64', 'darwin-*', 'linux-*', 'windows-*', '*'];
    /** Drag and drop reordering of `.sp-exec-entry[data-idx]` cards inside `list`. */
    function draggable(div, idx, state, reorder) {
        div.setAttribute('draggable', 'true');
        div.addEventListener('dragstart', function (e) { state.drag = idx; e.dataTransfer.effectAllowed = 'move'; });
        div.addEventListener('dragover', function (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; div.style.borderTop = '2px solid var(--vscode-focusBorder)'; });
        div.addEventListener('dragleave', function () { div.style.borderTop = ''; });
        div.addEventListener('drop', function (e) {
            e.preventDefault(); div.style.borderTop = '';
            if (state.drag >= 0 && state.drag !== idx) { reorder(state.drag, idx); }
            state.drag = -1;
        });
    }
    function moveButtons(idx, length) {
        return '<span style="font-size:10px;color:var(--vscode-descriptionForeground);margin-left:auto">'
            + (idx > 0 ? '<button class="sp-btn" data-se="move" data-from="' + idx + '" data-to="' + (idx - 1) + '" title="Move up" style="padding:1px 4px;font-size:10px">▲</button>' : '')
            + (idx < length - 1 ? '<button class="sp-btn" data-se="move" data-from="' + idx + '" data-to="' + (idx + 1) + '" title="Move down" style="padding:1px 4px;font-size:10px">▼</button>' : '')
            + '</span>';
    }

    // ── Timer schedule ────────────────────────────────────────────────────
    var WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    function slotSummary(slot) {
        var parts = [];
        if (slot.dayType === 'weekday') {
            parts.push((slot.weekdays || []).map(function (i) { return WEEKDAYS[i]; }).join(',') || 'No days');
        } else if (slot.dayType === 'first-weekday') {
            parts.push('1st ' + WEEKDAYS[slot.monthWeekday || 0]);
        } else if (slot.dayType === 'last-weekday') {
            parts.push('Last ' + WEEKDAYS[slot.monthWeekday || 0]);
        } else if (slot.dayType === 'day-of-month') {
            parts.push('Day ' + (slot.dayOfMonth || 1));
        }
        if (slot.timeFrom || slot.timeTo) { parts.push((slot.timeFrom || '??') + '—' + (slot.timeTo || '??')); }
        return parts.join(' ') || '(empty)';
    }
    function monthBoxes(slot) {
        var html = '<div class="sp-sched-inline-row"><label style="color:var(--vscode-descriptionForeground)">Months:</label>';
        for (var m = 1; m <= 12; m++) {
            html += '<label class="sp-sched-cb"><input type="checkbox" class="sp-sched-month" value="' + m + '"' + ((slot.months || []).indexOf(m) >= 0 ? ' checked' : '') + '>' + MONTHS[m - 1] + '</label>';
        }
        return html + '</div>';
    }
    function slotBodyHtml(slot) {
        var types = [['weekday', 'Weekdays'], ['first-weekday', 'First weekday/month'], ['last-weekday', 'Last weekday/month'], ['day-of-month', 'Day of month']];
        var html = '<div class="sp-settings-row"><label>Type:</label><select class="sp-sched-daytype">'
            + types.map(function (t) { return '<option value="' + t[0] + '"' + (slot.dayType === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('')
            + '</select></div>';
        if (slot.dayType === 'weekday') {
            html += '<div class="sp-sched-inline-row sp-sched-weekdays">' + WEEKDAYS.map(function (n, i) {
                return '<label class="sp-sched-cb"><input type="checkbox" value="' + i + '"' + ((slot.weekdays || []).indexOf(i) >= 0 ? ' checked' : '') + '>' + n + '</label>';
            }).join('') + '</div>';
        } else if (slot.dayType === 'first-weekday' || slot.dayType === 'last-weekday') {
            html += '<div class="sp-settings-row"><label>Weekday:</label><select class="sp-sched-monthwd">' + WEEKDAYS.map(function (n, i) {
                return '<option value="' + i + '"' + (slot.monthWeekday === i ? ' selected' : '') + '>' + n + '</option>';
            }).join('') + '</select></div>' + monthBoxes(slot);
        } else if (slot.dayType === 'day-of-month') {
            html += '<div class="sp-settings-row"><label>Day:</label><input type="number" class="sp-sched-dom" min="1" max="31" value="' + (slot.dayOfMonth || 1) + '"></div>' + monthBoxes(slot);
        }
        return html + '<div class="sp-settings-row"><label>Time:</label>'
            + '<input type="text" class="sp-sched-from" placeholder="HH:MM" value="' + esc(slot.timeFrom || '') + '" style="width:55px"><span>—</span>'
            + '<input type="text" class="sp-sched-to" placeholder="HH:MM" value="' + esc(slot.timeTo || '') + '" style="width:55px"></div>';
    }
    function parseTime(t) {
        if (!t || typeof t !== 'string') { return null; }
        var parts = t.split(':');
        if (parts.length !== 2) { return null; }
        var h = parseInt(parts[0], 10), m = parseInt(parts[1], 10);
        if (isNaN(h) || isNaN(m)) { return null; }
        h = Math.min(24, Math.max(0, h)); m = Math.min(59, Math.max(0, m));
        if (h === 24) { m = 0; }
        return { h: h, m: m };
    }
    function formatTime(t) { return (t.h < 10 ? '0' : '') + t.h + ':' + (t.m < 10 ? '0' : '') + t.m; }
    /** A slot's times written HH:MM, swapped when the end is before the start. */
    function normaliseSlot(slot) {
        var from = parseTime(slot.timeFrom), to = parseTime(slot.timeTo);
        if (from) { slot.timeFrom = formatTime(from); }
        if (to) { slot.timeTo = formatTime(to); }
        if (from && to && to.h * 60 + to.m < from.h * 60 + from.m) { var tmp = slot.timeFrom; slot.timeFrom = slot.timeTo; slot.timeTo = tmp; }
        return slot;
    }

    /**
     * The timer schedule: slots (weekdays, first / last weekday of the month, a day of the month; a time window).
     * `options.onSave(slots)`: a slot's Save and a slot's removal save the whole schedule at once (the Status
     * Page); without it they only apply here and `getValue()` answers the slots.
     */
    function schedule(root, value, options) {
        options = options || {};
        var slots = Array.isArray(value) ? clone(value) : [];
        root.innerHTML = '<div class="sp-settings-row" style="margin-bottom:4px"><button class="sp-btn" data-se="addSlot">+ Add Time Slot</button></div><div class="sp-schedule-slots"></div>';
        var list = root.querySelector('.sp-schedule-slots');
        function render(open) {
            list.innerHTML = slots.map(function (slot, idx) {
                var isOpen = open === idx;
                return '<div class="sp-schedule-slot" data-idx="' + idx + '">'
                    + '<div class="sp-slot-header" data-se="toggleSlot"><span style="font-size:11px;font-weight:600"><span class="sp-slot-icon">' + (isOpen ? '▼' : '▶') + '</span> ' + esc(slotSummary(slot)) + '</span>'
                    + '<button class="sp-btn" data-se="removeSlot" title="Remove">✕</button></div>'
                    + '<div class="sp-slot-body' + (isOpen ? '' : ' sp-slot-collapsed') + '">' + slotBodyHtml(slot)
                    + '<div class="sp-settings-row"><button class="sp-btn primary" data-se="saveSlot">Save</button></div></div></div>';
            }).join('');
        }
        function slotDiv(idx) { return list.querySelectorAll('.sp-schedule-slot')[idx]; }
        function collect(idx) {
            var div = slotDiv(idx);
            if (!div) { return; }
            var slot = slots[idx];
            var num = function (sel) { return parseInt(sel.value, 10); };
            slot.dayType = div.querySelector('.sp-sched-daytype').value;
            if (slot.dayType === 'weekday') {
                slot.weekdays = Array.prototype.map.call(div.querySelectorAll('.sp-sched-weekdays input:checked'), num);
            } else {
                var wd = div.querySelector('.sp-sched-monthwd');
                if (wd) { slot.monthWeekday = parseInt(wd.value, 10); }
                var dom = div.querySelector('.sp-sched-dom');
                if (dom) { slot.dayOfMonth = parseInt(dom.value, 10); }
                slot.months = Array.prototype.map.call(div.querySelectorAll('.sp-sched-month:checked'), num);
            }
            slot.timeFrom = (div.querySelector('.sp-sched-from') || {}).value || '';
            slot.timeTo = (div.querySelector('.sp-sched-to') || {}).value || '';
        }
        function collectAll() { slots.forEach(function (_, i) { collect(i); }); return slots; }
        var idxOf = function (el) { return parseInt(el.closest('.sp-schedule-slot').getAttribute('data-idx'), 10); };
        onActions(root, {
            addSlot: function () { collectAll(); slots.push({ id: Date.now().toString(), dayType: 'weekday', weekdays: [0, 1, 2, 3, 4, 5, 6] }); render(slots.length - 1); },
            toggleSlot: function (el, event) {
                if (event.target.closest('[data-se="removeSlot"]')) { return; }
                var div = el.closest('.sp-schedule-slot');
                var body = div.querySelector('.sp-slot-body');
                body.classList.toggle('sp-slot-collapsed');
                div.querySelector('.sp-slot-icon').textContent = body.classList.contains('sp-slot-collapsed') ? '▶' : '▼';
            },
            removeSlot: function (el, event) {
                event.stopPropagation();
                collectAll();
                slots.splice(idxOf(el), 1);
                if (options.onSave) { options.onSave(clone(slots)); }
                render(-1);
            },
            saveSlot: function (el) {
                var idx = idxOf(el);
                collectAll();
                normaliseSlot(slots[idx]);
                if (options.onSave) { options.onSave(clone(slots)); }
                render(-1);
            },
        });
        root.addEventListener('change', function (event) {
            if (!event.target.classList.contains('sp-sched-daytype')) { return; }
            var idx = idxOf(event.target);
            collect(idx);
            var slot = slots[idx];
            slot.dayType = event.target.value;
            delete slot.weekdays; delete slot.monthWeekday; delete slot.months; delete slot.dayOfMonth;
            if (slot.dayType === 'weekday') { slot.weekdays = [0, 1, 2, 3, 4, 5, 6]; } else { slot.months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]; }
            render(idx);
        });
        render(-1);
        return {
            /** The slots as edited; `normalised`: with their times written HH:MM. */
            getValue: function (opts) { collectAll(); return clone(opts && opts.normalised ? slots.map(normaliseSlot) : slots); },
            /** The slots as last applied (without reading the fields). */
            slots: function () { return slots; },
        };
    }

    // ── Executables, binary path ──────────────────────────────────────────

    /** The named executables: a path per platform each (`bridge.executables`). */
    function executables(root, value, options) {
        var map = value && typeof value === 'object' ? clone(value) : {};
        root.innerHTML = '<div class="sp-executables-list"></div><div class="sp-settings-row">'
            + '<input type="text" class="sp-new-exec-name" placeholder="New executable name" style="flex:1;min-width:100px">'
            + '<button class="sp-btn" data-se="addExec">+ Add</button></div>';
        var list = root.querySelector('.sp-executables-list');
        function sync() {
            list.querySelectorAll('.sp-exec-path').forEach(function (input) {
                var name = input.getAttribute('data-name'), plat = input.getAttribute('data-platform');
                if (name && plat && map[name]) { map[name][plat] = input.value; }
            });
        }
        function render() {
            var names = Object.keys(map);
            if (!names.length) { list.innerHTML = '<div class="sp-settings-row" style="color:var(--vscode-descriptionForeground)"><em>No executables configured</em></div>'; return; }
            list.innerHTML = names.map(function (name) {
                var cfg = map[name] || {};
                return '<div class="sp-exec-entry" data-name="' + esc(name) + '"><div class="sp-settings-row"><strong>' + esc(name) + '</strong>'
                    + '<button class="sp-btn" data-se="removeExec" title="Remove executable">✕</button></div>'
                    + Object.keys(cfg).map(function (plat) {
                        return '<div class="sp-settings-row"><label style="min-width:90px">' + esc(plat) + ':</label>'
                            + '<input type="text" class="sp-exec-path" data-name="' + esc(name) + '" data-platform="' + esc(plat) + '" value="' + esc(cfg[plat] || '') + '" style="flex:1;min-width:120px;max-width:none">'
                            + '<button class="sp-btn" data-se="removePlatform" data-platform="' + esc(plat) + '" title="Remove">✕</button></div>';
                    }).join('')
                    + '<div class="sp-settings-row"><select class="sp-exec-plat-sel">'
                    + PLATFORMS.filter(function (p) { return !cfg[p]; }).map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join('')
                    + '<option value="__custom__">Custom...</option></select><button class="sp-btn" data-se="addPlatform">+ Platform</button></div></div>';
            }).join('');
        }
        var nameOf = function (el) { return el.closest('.sp-exec-entry').getAttribute('data-name'); };
        onActions(root, {
            addExec: function () {
                var input = root.querySelector('.sp-new-exec-name');
                var name = input.value.trim();
                if (!name || map[name]) { return; }
                sync(); map[name] = {}; input.value = ''; render();
            },
            removeExec: function (el) { sync(); delete map[nameOf(el)]; render(); },
            addPlatform: function (el) {
                var name = nameOf(el);
                var plat = el.closest('.sp-settings-row').querySelector('.sp-exec-plat-sel').value;
                if (plat === '__custom__') { plat = askPlatform(options); if (!plat) { return; } }
                sync(); map[name] = map[name] || {}; map[name][plat] = ''; render();
            },
            removePlatform: function (el) { sync(); delete map[nameOf(el)][el.getAttribute('data-platform')]; render(); },
        });
        render();
        return { getValue: function () { sync(); return clone(map); } };
    }

    /** The folder `${binaryPath}` stands for, per platform (`bridge.binaryPath`). */
    function binaryPath(root, value, options) {
        var map = value && typeof value === 'object' ? clone(value) : {};
        root.innerHTML = '<div class="sp-binarypath-list"></div><div class="sp-settings-row"><select class="sp-binarypath-plat-sel">'
            + PLATFORMS.map(function (p) { return '<option value="' + esc(p) + '">' + (p === '*' ? '* (universal)' : esc(p)) + '</option>'; }).join('')
            + '<option value="__custom__">Custom...</option></select><button class="sp-btn" data-se="addPlatform">+ Platform</button></div>';
        var list = root.querySelector('.sp-binarypath-list');
        function sync() { list.querySelectorAll('.sp-bp-path').forEach(function (input) { map[input.getAttribute('data-platform')] = input.value; }); }
        function render() {
            var plats = Object.keys(map);
            list.innerHTML = plats.length ? plats.map(function (plat) {
                return '<div class="sp-settings-row"><label style="min-width:90px">' + esc(plat) + ':</label>'
                    + '<input type="text" class="sp-bp-path" data-platform="' + esc(plat) + '" value="' + esc(map[plat] || '') + '" style="flex:1;min-width:120px;max-width:none">'
                    + '<button class="sp-btn" data-se="removePlatform" data-platform="' + esc(plat) + '" title="Remove">✕</button></div>';
            }).join('') : '<div class="sp-settings-row" style="color:var(--vscode-descriptionForeground)"><em>Using fallback: ~/.tom/bin/&lt;platform&gt;/</em></div>';
        }
        onActions(root, {
            addPlatform: function () {
                var plat = root.querySelector('.sp-binarypath-plat-sel').value;
                if (plat === '__custom__') { plat = askPlatform(options); if (!plat) { return; } }
                sync();
                if (map[plat] !== undefined) { return; }
                map[plat] = ''; render();
            },
            removePlatform: function (el) { sync(); delete map[el.getAttribute('data-platform')]; render(); },
        });
        render();
        return { getValue: function () { sync(); return clone(map); } };
    }

    // ── Commandlines, favorites ───────────────────────────────────────────
    var CWD_MODES = [['none', 'No cwd'], ['workspace', 'Workspace Root'], ['extension', 'Extension Root'], ['project', 'Project Root'], ['repository', 'Repository Root'], ['document', 'Document Root'], ['custom', 'Custom Path']];

    /** A list of cards (commandlines, favorites): add, remove, move up / down, drag to reorder. */
    function cardList(root, value, spec) {
        var items = Array.isArray(value) ? clone(value) : [];
        var drag = { drag: -1 };
        root.innerHTML = '<div class="' + spec.listClass + '"></div><div class="sp-settings-row"><button class="sp-btn" data-se="add">' + spec.addLabel + '</button></div>';
        var list = root.querySelector('.' + spec.listClass);
        function sync() { items = spec.read(list, items); }
        function render() {
            list.innerHTML = '';
            if (!items.length) { list.innerHTML = '<div class="sp-settings-row" style="color:var(--vscode-descriptionForeground)"><em>' + spec.empty + '</em></div>'; return; }
            items.forEach(function (entry, idx) {
                var div = document.createElement('div');
                div.className = 'sp-exec-entry';
                div.setAttribute('data-idx', idx);
                draggable(div, idx, drag, function (from, to) { sync(); move(from, to); });
                div.innerHTML = '<div class="sp-settings-row"><strong style="cursor:grab">☰ ' + esc(spec.title(entry, idx)) + '</strong>' + moveButtons(idx, items.length)
                    + '<button class="sp-btn" data-se="remove" title="Remove">✕</button></div>' + spec.fields(entry, idx);
                list.appendChild(div);
            });
        }
        function move(from, to) { var item = items.splice(from, 1)[0]; items.splice(to, 0, item); render(); }
        onActions(root, {
            add: function () { sync(); items.push(spec.blank()); render(); },
            remove: function (el) { sync(); items.splice(parseInt(el.closest('.sp-exec-entry').getAttribute('data-idx'), 10), 1); render(); },
            move: function (el) { sync(); move(parseInt(el.getAttribute('data-from'), 10), parseInt(el.getAttribute('data-to'), 10)); },
        });
        if (spec.onChange) { root.addEventListener('change', function (event) { spec.onChange(event, sync, render, function () { return items; }); }); }
        render();
        return { getValue: function () { sync(); return clone(items); } };
    }

    /** The commandlines of Ctrl+Shift+E → Execute (`commandlines`). */
    function commandlines(root, value) {
        return cardList(root, value, {
            listClass: 'sp-commandlines-list', addLabel: '+ Add Commandline', empty: 'No commandlines defined',
            blank: function () { return { command: '', description: '', cwdMode: 'workspace' }; },
            title: function (entry, idx) {
                var key = idx < 9 ? String(idx + 1) : (idx < 35 ? String.fromCharCode(97 + idx - 9) : '');
                return (entry.description || entry.command || '(unnamed)') + (key ? ' [' + key + ']' : '');
            },
            fields: function (entry, idx) {
                var mode = entry.cwdMode || 'custom';
                return '<div class="sp-settings-row"><label>Command:</label><input type="text" class="sp-cmd-command" data-idx="' + idx + '" value="' + esc(entry.command || '') + '" style="flex:1;min-width:150px;max-width:none"></div>'
                    + '<div class="sp-settings-row"><label>Description:</label><input type="text" class="sp-cmd-desc" data-idx="' + idx + '" value="' + esc(entry.description || '') + '" style="flex:1;min-width:150px;max-width:none"></div>'
                    + '<div class="sp-settings-row"><label>CWD Mode:</label><select class="sp-cmd-cwdmode" data-idx="' + idx + '">'
                    + CWD_MODES.map(function (m) { return '<option value="' + m[0] + '"' + (mode === m[0] ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select>'
                    + (entry.cwdMode === 'custom' || (!entry.cwdMode && entry.cwd) ? '<input type="text" class="sp-cmd-cwd" data-idx="' + idx + '" value="' + esc(entry.cwd || '') + '" placeholder="Custom path" style="flex:1;min-width:80px">' : '')
                    + '</div><div class="sp-settings-row"><label>Post-Actions:</label><input type="text" class="sp-cmd-postactions" data-idx="' + idx + '" value="' + esc((entry.postActions || []).join(', ')) + '" placeholder="VS Code command IDs, comma-separated" style="flex:1;min-width:150px;max-width:none"></div>'
                    + '<div class="sp-settings-row"><label>Close terminal after run:</label><input type="checkbox" class="sp-cmd-close-terminal" data-idx="' + idx + '"' + (entry.closeTerminalAfterRun === true ? ' checked' : '') + '></div>';
            },
            read: function (list, items) {
                return Array.prototype.map.call(list.querySelectorAll('.sp-exec-entry'), function (card) {
                    var entry = items[parseInt(card.getAttribute('data-idx'), 10)] || {};
                    var q = function (cls) { return card.querySelector('.' + cls); };
                    var post = q('sp-cmd-postactions');
                    return {
                        command: q('sp-cmd-command').value,
                        description: q('sp-cmd-desc') ? q('sp-cmd-desc').value : (entry.description || ''),
                        cwdMode: q('sp-cmd-cwdmode') ? q('sp-cmd-cwdmode').value : (entry.cwdMode || 'workspace'),
                        cwd: q('sp-cmd-cwd') ? q('sp-cmd-cwd').value : (entry.cwd || ''),
                        postActions: post && post.value.trim() ? post.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [],
                        closeTerminalAfterRun: q('sp-cmd-close-terminal') ? q('sp-cmd-close-terminal').checked : entry.closeTerminalAfterRun === true,
                    };
                });
            },
            // A custom cwd shows its path field.
            onChange: function (event, sync, render) { if (event.target.classList.contains('sp-cmd-cwdmode')) { sync(); render(); } },
        });
    }

    /** The favorites of the Ctrl+Shift+X menu (`favorites`). */
    function favorites(root, value) {
        var cmdOf = function (entry) { return Array.isArray(entry.commandIds) && entry.commandIds.length ? entry.commandIds.join(', ') : (entry.commandId || entry.command || ''); };
        return cardList(root, value, {
            listClass: 'sp-favorites-list', addLabel: '+ Add Favorite', empty: 'No favorites configured',
            blank: function () { return { key: '', label: '', commandId: '', description: '' }; },
            title: function (entry) { return entry.label || cmdOf(entry) || '(unnamed)'; },
            fields: function (entry, idx) {
                return '<div class="sp-settings-row"><label>Key:</label><input type="text" class="sp-fav-key" data-idx="' + idx + '" value="' + esc(entry.key || '') + '" maxlength="1" style="width:30px;text-align:center">'
                    + '<label>Label:</label><input type="text" class="sp-fav-label" data-idx="' + idx + '" value="' + esc(entry.label || '') + '" style="flex:1;min-width:100px;max-width:none"></div>'
                    + '<div class="sp-settings-row"><label>Command:</label><input type="text" class="sp-fav-command" data-idx="' + idx + '" value="' + esc(cmdOf(entry)) + '" placeholder="command.id or cmd1, cmd2, cmd3" style="flex:1;min-width:150px;max-width:none"></div>'
                    + '<div class="sp-settings-row"><label>Description:</label><input type="text" class="sp-fav-desc" data-idx="' + idx + '" value="' + esc(entry.description || '') + '" style="flex:1;min-width:150px;max-width:none"></div>';
            },
            read: function (list) {
                return Array.prototype.map.call(list.querySelectorAll('.sp-exec-entry'), function (card) {
                    var q = function (cls) { return card.querySelector('.' + cls); };
                    var raw = q('sp-fav-command').value.trim();
                    var entry = { key: q('sp-fav-key').value, label: q('sp-fav-label').value, description: q('sp-fav-desc').value };
                    // Several commands, comma-separated: commandIds (and the first as commandId).
                    var ids = raw.indexOf(',') >= 0 ? raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [raw];
                    if (ids.length > 1) { entry.commandIds = ids; }
                    entry.commandId = ids[0] || '';
                    return entry;
                });
            },
        });
    }

    // ── LLM configurations ────────────────────────────────────────────────
    function optionalInt(s) {
        var t = s === undefined || s === null ? '' : String(s).trim();
        if (!t) { return undefined; }
        var n = parseInt(t, 10);
        return Number.isFinite(n) ? n : undefined;
    }
    function opt(value, label, selected) { return '<option value="' + value + '" ' + (selected ? 'selected' : '') + '>' + label + '</option>'; }
    function inheritNumber(field, cfg, extra, title, label) {
        return '<label title="' + title + '">' + label + ':</label><input type="number" data-field="' + field + '" value="' + esc(cfg[field] ?? '') + '" placeholder="(inherit)" ' + extra + '>';
    }
    function llmCardHtml(cfg, tools) {
        var id = esc(cfg.id || '');
        var enabled = Array.isArray(cfg.enabledTools) ? cfg.enabledTools : [];
        var urlTitle = 'A server root (http://localhost:11434) gets /api/chat or /v1/chat/completions. A URL with a path is the API root and keeps it: https://qianfan.baidubce.com/v2 → …/v2/chat/completions (OpenAI) or …/api/chat (Ollama). https URLs go over TLS.';
        var history = cfg.historyMode;
        return '<div class="sp-llmconfig-card" data-config-id="' + id + '"><div class="sp-llmconfig-header">'
            + '<input type="text" class="sp-config-name" value="' + esc(cfg.name || cfg.id || '') + '" data-field="name" placeholder="Name">'
            + '<input type="text" class="sp-config-id" value="' + id + '" data-field="id" placeholder="ID" readonly>'
            + '<button class="sp-btn small danger" data-se="deleteConfig" title="Delete this configuration">🗑️</button></div>'
            + '<div class="sp-settings-row"><label title="' + urlTitle + '">URL:</label><input type="text" data-field="ollamaUrl" value="' + esc(cfg.ollamaUrl || 'http://localhost:11434') + '" style="flex:2" title="' + urlTitle + '">'
            + '<label>API:</label><select data-field="apiStyle" title="Ollama: /api/chat. OpenAI: /v1/chat/completions (vLLM, LM Studio, llama.cpp). Below a URL with a path: api/chat or chat/completions appended to it.">'
            + opt('ollama', 'Ollama', (cfg.apiStyle || 'ollama') === 'ollama') + opt('openai', 'OpenAI/vLLM', cfg.apiStyle === 'openai') + '</select>'
            + '<label>Model:</label><input type="text" data-field="model" value="' + esc(cfg.model || 'qwen3:8b') + '" style="flex:1"></div>'
            + '<div class="sp-settings-row"><label>Temp:</label><input type="number" data-field="temperature" value="' + esc(cfg.temperature ?? 0.4) + '" step="0.1" min="0" max="2">'
            + '<label>Trail Tokens:</label><input type="number" data-field="trailMaximumTokens" value="' + esc(cfg.trailMaximumTokens ?? 8000) + '" step="1000" min="1000">'
            + '<label title="Maximum response tokens (maxTokens on the synthesised AnthropicConfiguration).">Max Tokens:</label><input type="number" data-field="maxTokens" value="' + esc(cfg.maxTokens ?? 8192) + '" step="1024" min="256"></div>'
            + '<div class="sp-settings-row"><label title="Maximum tool-call rounds before the model is forced to produce a text answer. Set to >= 2 for any tool use.">Max Rounds:</label><input type="number" data-field="maxRounds" value="' + esc(cfg.maxRounds ?? 10) + '" step="1" min="1">'
            + '<label title="When OFF, no tools array is sent. Required for vLLM / llama.cpp servers launched without --enable-auto-tool-choice + --tool-call-parser.">Tools:</label><select data-field="toolsEnabled">'
            + opt('true', 'Enabled', cfg.toolsEnabled !== false) + opt('false', 'Disabled', cfg.toolsEnabled === false) + '</select></div>'
            + '<div class="sp-settings-row"><label>Sum Temp:</label><input type="number" data-field="trailSummarizationTemperature" value="' + esc(cfg.trailSummarizationTemperature ?? 0.3) + '" step="0.1" min="0" max="2">'
            + '<label>Keep Alive:</label><input type="text" data-field="keepAlive" value="' + esc(cfg.keepAlive || '5m') + '">'
            + '<label>History:</label><select data-field="historyMode">'
            + opt('none', 'None (no history)', history === 'none') + opt('last', 'Last (most recent pair)', history === 'last') + opt('full', 'Full (capped)', history === 'full')
            + opt('summary', 'Summary (batch)', history === 'summary') + opt('trim_and_summary', 'Trim+Summary (incremental)', !history || history === 'trim_and_summary') + opt('llm_extract', 'LLM Extract', history === 'llm_extract') + '</select></div>'
            + '<div class="sp-settings-row">' + inheritNumber('rawTurnsKept', cfg, 'min="0" max="500" style="width:80px"', 'Per-configuration override for compaction.rawTurnsKept. Empty = inherit.', 'Raw turn pairs')
            + inheritNumber('maxHistoryTokens', cfg, 'min="0" step="500" style="width:90px"', 'Per-configuration override for compaction.maxHistoryTokens. Empty = inherit.', 'Max history tokens') + '</div>'
            + '<div class="sp-settings-row">' + inheritNumber('historyMaxChars', cfg, 'min="0" step="1000" style="width:90px"', 'Per-configuration override for compaction.historyMaxChars. Empty = inherit.', 'History max chars')
            + inheritNumber('memoryMaxChars', cfg, 'min="0" step="1000" style="width:90px"', 'Per-configuration override for compaction.memoryMaxChars. Empty = inherit.', 'Memory max chars') + '</div>'
            + '<div class="sp-settings-row">' + inheritNumber('toolTrailMaxResultChars', cfg, 'min="0" step="100" style="width:90px"', 'Per-configuration override for compaction.toolTrailMaxResultChars. Empty = inherit.', 'Tool result max chars')
            + inheritNumber('toolTrailKeepRounds', cfg, 'min="0" max="50" style="width:80px"', 'Per-configuration override for compaction.toolTrailKeepRounds. Empty = inherit.', 'Tool keep rounds')
            + '<label title="When checked, this configuration is the default LLM configuration.">Default:</label><input type="checkbox" data-field="isDefault" ' + (cfg.isDefault ? 'checked' : '') + '></div>'
            + '<div class="sp-settings-row"><label title="Name of the environment variable holding the API key (bearer token). Only needed for OpenAI-compatible hosts that require authentication. Empty = unauthenticated.">API Key Env:</label><input type="text" data-field="apiKeyEnv" value="' + esc(cfg.apiKeyEnv || '') + '" placeholder="(none, e.g. OPENAI_API_KEY)" style="flex:1"></div>'
            + '<div class="sp-settings-row"><label>Answer Folder:</label><input type="text" data-field="answerFolder" value="' + esc(cfg.answerFolder || '') + '" style="flex:2"><label>Log Folder:</label><input type="text" data-field="logFolder" value="' + esc(cfg.logFolder || '') + '" style="flex:2"></div>'
            + '<div class="sp-settings-row"><label>Summary Prompt:</label><textarea data-field="trailSummarizationPrompt" rows="3" style="flex:1">' + esc(cfg.trailSummarizationPrompt || '') + '</textarea></div>'
            + '<div class="sp-settings-row"><label>Strip Think:</label><select data-field="stripThinkingTags">' + opt('true', 'Yes', !!cfg.stripThinkingTags) + opt('false', 'No', !cfg.stripThinkingTags) + '</select>'
            + '<label>Rm Template:</label><select data-field="removePromptTemplateFromTrail">' + opt('true', 'Yes', !!cfg.removePromptTemplateFromTrail) + opt('false', 'No', !cfg.removePromptTemplateFromTrail) + '</select></div>'
            + '<div class="sp-tools-section"><label style="font-weight:bold;margin-bottom:4px;display:block">Enabled Tools:</label><div class="sp-tools-grid">'
            + tools.map(function (tool) {
                return '<label class="sp-tool-checkbox" title="' + esc(tool) + '"><input type="checkbox" data-tool="' + esc(tool) + '" data-config="' + id + '" ' + (enabled.indexOf(tool) >= 0 ? 'checked' : '') + '>' + esc(tool.replace('tom_', '').replace('tomAi_', '')) + '</label>';
            }).join('') + '</div></div></div>';
    }
    function readLlmCard(card) {
        var f = function (name) { return card.querySelector('[data-field="' + name + '"]'); };
        var v = function (name, dflt) { var el = f(name); return el && el.value ? el.value : dflt; };
        return {
            id: card.getAttribute('data-config-id'),
            name: v('name', ''), ollamaUrl: v('ollamaUrl', ''), apiStyle: v('apiStyle', 'ollama'), model: v('model', ''),
            temperature: parseFloat(v('temperature', 'NaN')),
            stripThinkingTags: v('stripThinkingTags') === 'true',
            trailMaximumTokens: parseInt(v('trailMaximumTokens', 'NaN'), 10),
            removePromptTemplateFromTrail: v('removePromptTemplateFromTrail') === 'true',
            trailSummarizationTemperature: parseFloat(v('trailSummarizationTemperature', 'NaN')),
            trailSummarizationPrompt: v('trailSummarizationPrompt', ''),
            answerFolder: v('answerFolder', ''), logFolder: v('logFolder', ''), historyMode: v('historyMode', ''), keepAlive: v('keepAlive', ''), apiKeyEnv: v('apiKeyEnv', ''),
            maxRounds: parseInt(v('maxRounds', 'NaN'), 10),
            maxTokens: parseInt(v('maxTokens', 'NaN'), 10),
            toolsEnabled: v('toolsEnabled') === 'true',
            isDefault: !!(f('isDefault') && f('isDefault').checked),
            // Per-configuration compaction overrides: empty inherits (undefined, not 0).
            rawTurnsKept: optionalInt(v('rawTurnsKept')), maxHistoryTokens: optionalInt(v('maxHistoryTokens')),
            historyMaxChars: optionalInt(v('historyMaxChars')), memoryMaxChars: optionalInt(v('memoryMaxChars')),
            toolTrailMaxResultChars: optionalInt(v('toolTrailMaxResultChars')), toolTrailKeepRounds: optionalInt(v('toolTrailKeepRounds')),
            enabledTools: Array.prototype.map.call(card.querySelectorAll('.sp-tools-grid input[type="checkbox"]:checked'), function (cb) { return cb.getAttribute('data-tool'); }),
        };
    }
    var NEW_LLM_TOOLS = ['tomAi_readFile', 'tomAi_listDirectory', 'tomAi_findFiles', 'tomAi_findTextInFiles', 'tomAi_fetchWebpage', 'tomAi_webSearch', 'tomAi_getErrors', 'tomAi_readGlobalGuideline', 'tomAi_listGlobalGuidelines'];

    /**
     * The local LLM configurations (`localLlm.configurations`). `options.availableTools`: the tools a configuration
     * may enable. `options.onDelete(id)`: the delete button asks the host (the Status Page confirms and deletes
     * at once); without it the card is removed here.
     */
    function llmConfigurations(root, value, options) {
        options = options || {};
        var configs = Array.isArray(value) ? clone(value) : [];
        var tools = options.availableTools || [];
        root.innerHTML = '<div class="sp-llmconfigs-list"></div><div class="sp-settings-row"><button class="sp-btn" data-se="addConfig">+ Add LLM Configuration</button></div>';
        var list = root.querySelector('.sp-llmconfigs-list');
        function sync() { if (list.querySelector('.sp-llmconfig-card')) { configs = Array.prototype.map.call(list.querySelectorAll('.sp-llmconfig-card'), readLlmCard); } }
        function render() {
            list.innerHTML = configs.length ? configs.map(function (cfg) { return llmCardHtml(cfg, tools); }).join('') : '<div class="sp-info">No LLM configurations defined</div>';
        }
        onActions(root, {
            addConfig: function () {
                sync();
                configs.push({
                    id: 'config_' + Date.now(), name: 'New Configuration', ollamaUrl: 'http://localhost:11434', apiStyle: 'ollama', model: 'qwen3:8b', temperature: 0.4,
                    stripThinkingTags: true, trailMaximumTokens: 8000, removePromptTemplateFromTrail: true, trailSummarizationTemperature: 0.3, trailSummarizationPrompt: '',
                    answerFolder: '', logFolder: '', historyMode: 'trim_and_summary', keepAlive: '5m', maxRounds: 10, maxTokens: 8192, toolsEnabled: true, enabledTools: NEW_LLM_TOOLS.slice(),
                });
                render();
            },
            deleteConfig: function (el) {
                var id = el.closest('.sp-llmconfig-card').getAttribute('data-config-id');
                if (options.onDelete) { options.onDelete(id); return; }
                sync(); configs = configs.filter(function (c) { return c.id !== id; }); render();
            },
        });
        // One default: ticking one card's Default unticks the others (the host keeps the last one too).
        root.addEventListener('change', function (event) {
            if (event.target.getAttribute('data-field') !== 'isDefault' || !event.target.checked) { return; }
            list.querySelectorAll('[data-field="isDefault"]').forEach(function (other) { if (other !== event.target) { other.checked = false; } });
        });
        render();
        return { getValue: function () { sync(); return clone(configs); } };
    }

    // ── Telegram, Chat questions, Quest Refresh ───────────────────────────

    /** Telegram (the quest's files): enabled, chat id, allowed user ids, bot token variable, poll interval. */
    function telegram(root, value) {
        var s = value || {};
        root.innerHTML = '<div class="sp-settings-row"><label>Enabled:</label><select class="sp-tg-enabled">' + opt('true', 'Yes', !!s.enabled) + opt('false', 'No', !s.enabled) + '</select>'
            + '<label>Chat ID:</label><input type="number" class="sp-tg-defaultChatId" value="' + esc(s.defaultChatId ?? 0) + '"></div>'
            + '<div class="sp-settings-row"><label>Allowed User IDs:</label><input type="text" class="sp-tg-allowedUserIds" value="' + esc((s.allowedUserIds || []).join(', ')) + '" placeholder="comma-separated, e.g. 12345, 67890"></div>'
            + '<div class="sp-settings-row"><label>Bot Token Env:</label><input type="text" class="sp-tg-botTokenEnv" value="' + esc(s.botTokenEnv || '') + '"></div>'
            + '<div class="sp-settings-row"><label>Poll (ms):</label><input type="number" class="sp-tg-pollIntervalMs" value="' + esc(s.pollIntervalMs ?? 3000) + '" step="1000" min="1000"></div>';
        var q = function (cls) { return root.querySelector('.' + cls).value; };
        return {
            getValue: function () {
                return {
                    enabled: q('sp-tg-enabled') === 'true',
                    botTokenEnv: q('sp-tg-botTokenEnv') || '',
                    defaultChatId: parseInt(q('sp-tg-defaultChatId') || '0', 10),
                    allowedUserIds: (q('sp-tg-allowedUserIds') || '').split(',').map(function (x) { return parseInt(x.trim(), 10); }).filter(function (n) { return Number.isFinite(n); }),
                    pollIntervalMs: parseInt(q('sp-tg-pollIntervalMs') || '3000', 10),
                };
            },
        };
    }

    /** Chat questions (tomAi_askUser): the longest wait and the reply sent when it times out. */
    function chatQuestions(root, value) {
        var s = value || {};
        root.innerHTML = '<div class="sp-settings-row"><label>Max wait (min):</label><input type="number" class="sp-cq-maxWaitMinutes" value="' + esc(s.maxWaitMinutes ?? 0) + '" min="0" step="1" title="0 = wait indefinitely for your answer"></div>'
            + '<div class="sp-settings-row" style="align-items:flex-start"><label>Timeout reply:</label><textarea class="sp-cq-fallbackPrompt" rows="3" style="flex:1;min-width:0;resize:vertical">' + esc(s.fallbackPrompt || '') + '</textarea></div>';
        return {
            getValue: function () {
                return {
                    maxWaitMinutes: parseInt(root.querySelector('.sp-cq-maxWaitMinutes').value || '0', 10),
                    fallbackPrompt: root.querySelector('.sp-cq-fallbackPrompt').value || '',
                };
            },
        };
    }

    /**
     * Quest Refresh per panel (`questRefresh.<panel>`: prompt interval and refresh prompt) with the quest's own
     * Active switch. `value`: `{ anthropic: { promptInterval, refreshPrompt, active, count } }`.
     * `options.onActiveChange(panel, active)`: the switch saves at once (the Status Page); without it `getValue()`
     * carries `active` per panel.
     */
    function questRefresh(root, value, options) {
        options = options || {};
        var panels = [['anthropic', 'Anthropic']];
        var v = value || {};
        root.innerHTML = panels.map(function (p) {
            var d = v[p[0]] || {};
            return '<div class="sp-settings-group" data-qr-panel="' + p[0] + '"><div class="sp-settings-row"><strong style="min-width:90px">' + p[1] + '</strong>'
                + '<label style="font-size:12px;display:inline-flex;align-items:center;gap:3px"><input type="checkbox" class="sp-qr-active"' + (d.active ? ' checked' : '') + '> Active for this quest</label>'
                + (d.count !== undefined ? '<span style="font-size:11px;opacity:0.7">count: ' + esc(d.count) + '</span>' : '') + '</div>'
                + '<div class="sp-settings-row"><label>Prompt interval:</label><input type="number" class="sp-qr-interval" value="' + esc(d.promptInterval ?? 0) + '" min="0" step="1" style="width:80px"></div>'
                + '<div class="sp-settings-row"><label style="align-self:flex-start">Refresh prompt:</label><textarea class="sp-qr-prompt" rows="3" style="flex:1;min-width:200px">' + esc(d.refreshPrompt || '') + '</textarea></div></div>';
        }).join('');
        root.addEventListener('change', function (event) {
            if (!event.target.classList.contains('sp-qr-active') || !options.onActiveChange) { return; }
            options.onActiveChange(event.target.closest('[data-qr-panel]').getAttribute('data-qr-panel'), event.target.checked);
        });
        return {
            getValue: function () {
                var out = {};
                root.querySelectorAll('[data-qr-panel]').forEach(function (g) {
                    out[g.getAttribute('data-qr-panel')] = {
                        promptInterval: parseInt(g.querySelector('.sp-qr-interval').value || '0', 10),
                        refreshPrompt: String(g.querySelector('.sp-qr-prompt').value || ''),
                        active: g.querySelector('.sp-qr-active').checked,
                    };
                });
                return out;
            },
        };
    }

    // ── Anthropic configurations ──────────────────────────────────────────
    var ANTHROPIC_MODELS = [['claude-sonnet-4-6', 'Sonnet 4.6'], ['claude-opus-4-6', 'Opus 4.6'], ['claude-haiku-4-5', 'Haiku 4.5']];
    var HISTORY_MODES = {
        direct: [['trim_and_summary', 'Running summary + last N raw turns (recommended)'], ['full', 'Every turn verbatim'], ['summary', 'A 2-message summary every turn'], ['llm_extract', 'Summarize + extract durable facts to memory']],
        vscodeLm: [['trim_and_summary', 'Running summary + last N raw turns (recommended)'], ['full', 'Every turn verbatim'], ['summary', 'A 2-message summary every turn']],
        agentSdk: [['sdk-managed', 'Claude Code SDK session resume (default)'], ['trim_and_summary', 'Our running summary + last N raw turns'], ['full', 'Every turn verbatim']],
    };
    var RETENTION = [['toolTrailMaxResultChars', 'Tool result max chars'], ['toolTrailKeepRounds', 'Tool keep rounds'], ['toolTrailCollapseRounds', 'Collapse after rounds'], ['toolTrailCollapseChars', 'Collapse after chars']];
    function selectHtml(field, choices, value) {
        return '<select data-field="' + field + '">' + choices.map(function (c) { return opt(esc(c[0]), esc(c[1]), String(value) === String(c[0])); }).join('') + '</select>';
    }
    function numberField(field, label, value, extra) {
        return '<label>' + label + ':</label><input type="number" data-field="' + field + '" value="' + esc(value ?? '') + '" ' + (extra || '') + '>';
    }
    function anthropicCardHtml(cfg, idx, options) {
        var transport = cfg.transport || 'direct';
        var known = ANTHROPIC_MODELS.some(function (m) { return m[0] === cfg.model; });
        var sdk = cfg.agentSdk || {};
        var sources = sdk.settingSources || [];
        var html = '<div class="sp-llmconfig-card se-anthropic-config" data-idx="' + idx + '"><div class="sp-llmconfig-header">'
            + '<input type="text" class="sp-config-name" data-field="name" value="' + esc(cfg.name || '') + '" placeholder="Display name">'
            + '<input type="text" class="sp-config-id" data-field="id" value="' + esc(cfg.id || '') + '" placeholder="id (letters, digits, -)" title="Stable id (used for cross-references)">'
            + (options.sourceLabel ? '<span class="se-layer" title="The layer this list comes from">' + esc(options.sourceLabel) + '</span>' : '')
            + '<button class="sp-btn small danger" data-se="deleteConfig" title="Delete this configuration">🗑️</button></div>'
            + '<div class="sp-settings-row"><label>Transport:</label>'
            + (transport === 'vscodeLm'
                ? '<span title="The VS Code LM transport is kept for configurations that have it, no longer offered">VS Code LM (kept)</span>'
                : selectHtml('transport', [['direct', 'Direct API'], ['agentSdk', 'Claude Agent SDK']], transport))
            + '<label>Model:</label>'
            + (transport === 'vscodeLm' ? '<span>' + esc(cfg.model || '') + '</span>'
                : selectHtml('modelPick', ANTHROPIC_MODELS.concat([['__custom__', 'Custom…']]), known ? cfg.model : '__custom__')
                + '<input type="text" data-field="model" value="' + esc(known ? '' : (cfg.model || '')) + '" placeholder="model id"' + (known ? ' hidden' : '') + '>')
            + '</div><div class="sp-settings-row">' + numberField('maxTokens', 'Max tokens', cfg.maxTokens ?? 8192, 'min="1"')
            + numberField('temperature', 'Temperature', cfg.temperature, 'step="0.1" min="0" max="2" placeholder="(omit)"')
            + numberField('maxRounds', 'Max rounds', cfg.maxRounds ?? 20, 'min="1"') + '</div>'
            + '<div class="sp-settings-row"><label>Memory write tools:</label><input type="checkbox" data-field="memoryToolsEnabled"' + (cfg.memoryToolsEnabled ? ' checked' : '') + '>'
            + '<label>Default:</label><input type="checkbox" data-field="isDefault"' + (cfg.isDefault ? ' checked' : '') + '>'
            + '<label title="Compaction and memory extraction for this configuration">Compaction:</label>'
            + selectHtml('compactionOverride', [['default', 'Default (the global switch)'], ['on', 'On'], ['off', 'Off']], cfg.compactionOverride || 'default') + '</div>'
            + '<div class="sp-settings-row"><label>History:</label>' + selectHtml('historyMode', HISTORY_MODES[transport] || HISTORY_MODES.direct, cfg.historyMode || (transport === 'agentSdk' ? 'sdk-managed' : 'trim_and_summary'))
            + numberField('maxHistoryTokens', 'Max history tokens', cfg.maxHistoryTokens, 'min="0" placeholder="(omit)"');
        if (transport === 'direct') {
            html += '<label>Prompt caching:</label><input type="checkbox" data-field="promptCachingEnabled"' + (cfg.promptCachingEnabled ? ' checked' : '') + '></div>'
                + '<div class="sp-settings-row" title="Tool-trail retention: empty uses the History Compaction defaults">'
                + RETENTION.map(function (r) { return numberField(r[0], r[1], cfg[r[0]], 'min="0" placeholder="(default)" style="width:90px"'); }).join('') + '</div>';
        } else if (transport === 'agentSdk') {
            html += '</div><div class="sp-settings-row"><label>Permission mode:</label>'
                + selectHtml('permissionMode', [['default', 'default'], ['acceptEdits', 'acceptEdits'], ['plan', 'plan'], ['bypassPermissions', 'bypassPermissions (dangerous)']], sdk.permissionMode || 'default')
                + '<label>Setting sources:</label>' + ['user', 'project', 'local'].map(function (src) {
                    return '<label class="sp-sched-cb"><input type="checkbox" data-source="' + src + '"' + (sources.indexOf(src) >= 0 ? ' checked' : '') + '>' + src + '</label>';
                }).join('') + numberField('maxTurns', 'Max turns', sdk.maxTurns, 'min="1" placeholder="(maxRounds)"') + '</div>';
        } else {
            html += '</div>';
        }
        return html + '</div>';
    }
    function readAnthropicCard(card, original) {
        var f = function (name) { return card.querySelector('[data-field="' + name + '"]'); };
        var num = function (name) { var el = f(name); return el && el.value.trim() !== '' ? Number(el.value) : undefined; };
        var out = clone(original || {});
        var transport = f('transport') ? f('transport').value : (out.transport || 'direct');
        out.id = f('id').value.trim();
        out.name = f('name').value.trim();
        out.transport = transport;
        if (transport !== 'vscodeLm') {
            var pick = f('modelPick').value;
            out.model = pick === '__custom__' ? f('model').value.trim() : pick;
        }
        out.maxTokens = num('maxTokens');
        out.maxRounds = num('maxRounds');
        var temp = num('temperature');
        if (temp === undefined) { delete out.temperature; } else { out.temperature = temp; }
        out.memoryToolsEnabled = f('memoryToolsEnabled').checked;
        out.isDefault = f('isDefault').checked;
        var co = f('compactionOverride').value;
        if (co === 'default') { delete out.compactionOverride; } else { out.compactionOverride = co; }
        out.historyMode = f('historyMode').value;
        var mht = num('maxHistoryTokens');
        if (mht === undefined) { delete out.maxHistoryTokens; } else { out.maxHistoryTokens = mht; }
        // The fields of the other transports go, as the wizard writes them.
        delete out.promptCachingEnabled;
        RETENTION.forEach(function (r) { delete out[r[0]]; });
        // A card read right after a transport switch still shows the old transport's fields: each read where present.
        if (transport === 'direct') {
            out.promptCachingEnabled = f('promptCachingEnabled') ? f('promptCachingEnabled').checked : (original || {}).promptCachingEnabled === true;
            RETENTION.forEach(function (r) { var v = num(r[0]); if (v !== undefined) { out[r[0]] = v; } });
            delete out.agentSdk;
        } else if (transport === 'agentSdk') {
            var turns = num('maxTurns');
            var prev = (original || {}).agentSdk || {};
            out.agentSdk = {
                permissionMode: f('permissionMode') ? f('permissionMode').value : (prev.permissionMode || 'default'),
                settingSources: f('permissionMode')
                    ? Array.prototype.map.call(card.querySelectorAll('[data-source]:checked'), function (cb) { return cb.getAttribute('data-source'); })
                    : (prev.settingSources || []),
            };
            if (turns !== undefined) { out.agentSdk.maxTurns = turns; } else if (!f('permissionMode') && prev.maxTurns !== undefined) { out.agentSdk.maxTurns = prev.maxTurns; }
        }
        return out;
    }

    /**
     * The Anthropic configurations (`anthropic.configurations`): the former Status Page wizard's fields, one card per
     * configuration (transport, model, tokens, rounds, temperature, memory tools, default, compaction override,
     * history; prompt caching and the tool-trail retention for the direct API; permission mode, setting sources
     * and max turns for the Agent SDK). Fields the editor does not show are kept. One default.
     * `options.sourceLabel`: the layer the list comes from, shown on each card. `getValue()` throws on a missing
     * name or an empty, malformed or doubled id.
     */
    function anthropicConfigurations(root, value, options) {
        options = options || {};
        var configs = Array.isArray(value) ? clone(value) : [];
        root.innerHTML = '<div class="se-anthropic-list"></div><div class="sp-settings-row"><button class="sp-btn" data-se="addConfig">+ Add configuration</button></div>';
        var list = root.querySelector('.se-anthropic-list');
        function sync() {
            configs = Array.prototype.map.call(list.querySelectorAll('.se-anthropic-config'), function (card) {
                return readAnthropicCard(card, configs[parseInt(card.getAttribute('data-idx'), 10)]);
            });
        }
        function render() {
            list.innerHTML = configs.length ? configs.map(function (c, i) { return anthropicCardHtml(c, i, options); }).join('') : '<div class="sp-info">No Anthropic configurations defined</div>';
        }
        onActions(root, {
            addConfig: function () {
                sync();
                configs.push({ id: '', name: '', transport: 'direct', model: 'claude-sonnet-4-6', maxTokens: 8192, maxRounds: 20, temperature: 0.5, memoryToolsEnabled: false, isDefault: false, historyMode: 'trim_and_summary', promptCachingEnabled: false });
                render();
            },
            deleteConfig: function (el) { sync(); configs.splice(parseInt(el.closest('.se-anthropic-config').getAttribute('data-idx'), 10), 1); render(); },
        });
        root.addEventListener('change', function (event) {
            var field = event.target.getAttribute('data-field');
            // A transport switch shows its fields; a custom model its id field.
            if (field === 'transport') { sync(); render(); return; }
            if (field === 'modelPick') { event.target.parentNode.querySelector('[data-field="model"]').hidden = event.target.value !== '__custom__'; return; }
            if (field === 'isDefault' && event.target.checked) {
                list.querySelectorAll('[data-field="isDefault"]').forEach(function (other) { if (other !== event.target) { other.checked = false; } });
            }
        });
        render();
        return {
            getValue: function () {
                sync();
                var seen = {};
                configs.forEach(function (c) {
                    if (!c.name) { throw new Error('a configuration has no name'); }
                    if (!/^[a-z0-9][a-z0-9-]*$/i.test(c.id || '')) { throw new Error('the id of "' + c.name + '" is empty or not letters, digits and hyphens'); }
                    if (seen[c.id]) { throw new Error('the id "' + c.id + '" is there twice'); }
                    seen[c.id] = true;
                });
                return clone(configs);
            },
        };
    }

    // ── The structured editor ─────────────────────────────────────────────

    function typeOf(schema) {
        if (!schema) { return undefined; }
        if (Array.isArray(schema.type)) { return schema.type.filter(function (t) { return t !== 'null'; })[0]; }
        return schema.type || (schema.properties ? 'object' : undefined);
    }
    function isScalarList(schema) { var it = schema && schema.items; return typeOf(schema) === 'array' && it && ['string', 'number', 'integer'].indexOf(typeOf(it)) >= 0; }
    /** One field for a value of `schema`: a typed input, a select for an enum, a comma list, else JSON text. */
    function fieldHtml(schema, value, attrs) {
        var t = typeOf(schema);
        if (schema && Array.isArray(schema.enum)) {
            return '<select data-kind="enum"' + attrs + '><option value=""></option>' + schema.enum.map(function (o) {
                return '<option value="' + esc(JSON.stringify(o)) + '"' + (JSON.stringify(o) === JSON.stringify(value) ? ' selected' : '') + '>' + esc(o) + '</option>';
            }).join('') + '</select>';
        }
        if (t === 'boolean') { return '<input type="checkbox" data-kind="boolean"' + attrs + (value === true ? ' checked' : '') + '>'; }
        if (t === 'integer' || t === 'number') { return '<input type="number" data-kind="' + t + '"' + attrs + ' value="' + esc(value ?? '') + '">'; }
        if (t === 'string') { return '<input type="text" data-kind="string"' + attrs + ' value="' + esc(value ?? '') + '">'; }
        if (isScalarList(schema)) {
            return '<input type="text" data-kind="list" data-item="' + typeOf(schema.items) + '"' + attrs + ' value="' + esc(Array.isArray(value) ? value.join(', ') : '') + '" placeholder="comma-separated">';
        }
        return '<textarea data-kind="json" rows="3"' + attrs + '>' + esc(value === undefined ? '' : JSON.stringify(value, null, 2)) + '</textarea>';
    }
    /** The value of a field; undefined for an empty one; throws on JSON that does not parse. */
    function readField(el) {
        var kind = el.getAttribute('data-kind');
        if (kind === 'boolean') { return el.checked; }
        if (kind === 'enum') { return el.value === '' ? undefined : JSON.parse(el.value); }
        if (kind === 'integer' || kind === 'number') { return el.value.trim() === '' ? undefined : Number(el.value); }
        if (kind === 'list') {
            var items = el.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
            if (!items.length) { return undefined; }
            return el.getAttribute('data-item') === 'string' ? items : items.map(Number);
        }
        if (kind === 'json') { return el.value.trim() === '' ? undefined : JSON.parse(el.value); }
        return el.value === '' ? undefined : el.value;
    }
    /** A record's fields: one per property of `schema`, the required ones marked. */
    function recordHtml(schema, value) {
        var props = (schema && schema.properties) || {};
        var required = (schema && schema.required) || [];
        var names = Object.keys(props);
        // Properties the value has that the schema does not name stay visible (as JSON) so nothing is lost.
        Object.keys(value || {}).forEach(function (k) { if (names.indexOf(k) < 0) { names.push(k); } });
        return names.map(function (name) {
            var p = props[name];
            return '<div class="sp-settings-row se-field" data-prop="' + esc(name) + '"><label title="' + esc(p && p.description ? p.description : name) + '">'
                + esc(p && p.title ? p.title : name) + (required.indexOf(name) >= 0 ? ' <span class="se-required" title="Required">*</span>' : '') + ':</label>'
                + fieldHtml(p, (value || {})[name], ' class="se-input"') + '</div>';
        }).join('');
    }
    function readRecord(card) {
        var out = {};
        card.querySelectorAll(':scope > .se-fields > .se-field').forEach(function (row) {
            var v = readField(row.querySelector('.se-input'));
            if (v !== undefined) { out[row.getAttribute('data-prop')] = v; }
        });
        return out;
    }

    /**
     * A list of records (an array of objects) or a map (an object of named values), driven by its JSON schema
     * (`options.schema`, `$ref`s resolved): one field per property with its type, its enum and its required mark;
     * add, remove and reorder entries (a map: add, remove, rename keys). `getValue()` throws on a field whose JSON
     * does not parse; the host checks the value against the schema before it writes it.
     */
    function structured(root, value, options) {
        var schema = (options && options.schema) || {};
        var isMap = typeOf(schema) === 'object';
        var itemSchema = isMap ? (typeof schema.additionalProperties === 'object' ? schema.additionalProperties : {}) : (schema.items || {});
        var recordItems = typeOf(itemSchema) === 'object' && !!itemSchema.properties;
        var entries = isMap
            ? Object.keys(value && typeof value === 'object' ? value : {}).map(function (k) { return { key: k, value: value[k] }; })
            : (Array.isArray(value) ? value : []).map(function (v) { return { value: v }; });
        entries = clone(entries);
        root.innerHTML = '<div class="se-entries"></div><div class="sp-settings-row"><button class="sp-btn" data-se="addEntry">+ Add ' + (isMap ? 'key' : 'entry') + '</button></div>';
        var list = root.querySelector('.se-entries');
        function entryValueHtml(v) {
            return recordItems ? '<div class="se-fields">' + recordHtml(itemSchema, v) + '</div>' : '<div class="sp-settings-row se-scalar">' + fieldHtml(itemSchema, v, ' class="se-input"') + '</div>';
        }
        function render() {
            list.innerHTML = entries.length ? entries.map(function (e, idx) {
                return '<div class="sp-exec-entry se-entry" data-idx="' + idx + '"><div class="sp-settings-row">'
                    + (isMap ? '<label>Key:</label><input type="text" class="se-key" value="' + esc(e.key || '') + '">' : '<strong>' + (idx + 1) + '</strong>')
                    + (isMap ? '' : moveButtons(idx, entries.length))
                    + '<button class="sp-btn" data-se="removeEntry" title="Remove">✕</button></div>' + entryValueHtml(e.value) + '</div>';
            }).join('') : '<div class="sp-settings-row" style="color:var(--vscode-descriptionForeground)"><em>No entries</em></div>';
        }
        function sync() {
            entries = Array.prototype.map.call(list.querySelectorAll('.se-entry'), function (card) {
                var v = recordItems ? readRecord(card) : readField(card.querySelector('.se-scalar .se-input'));
                return isMap ? { key: card.querySelector('.se-key').value.trim(), value: v } : { value: v };
            });
        }
        function safeSync() { try { sync(); } catch (e) { /* a field that does not parse keeps its text on the next render only when valid */ } }
        onActions(root, {
            addEntry: function () { safeSync(); entries.push({ key: '', value: recordItems ? {} : undefined }); render(); },
            removeEntry: function (el) { safeSync(); entries.splice(parseInt(el.closest('.se-entry').getAttribute('data-idx'), 10), 1); render(); },
            move: function (el) {
                safeSync();
                var item = entries.splice(parseInt(el.getAttribute('data-from'), 10), 1)[0];
                entries.splice(parseInt(el.getAttribute('data-to'), 10), 0, item);
                render();
            },
        });
        render();
        return {
            getValue: function () {
                sync();
                if (!isMap) { return entries.map(function (e) { return e.value; }); }
                var out = {};
                entries.forEach(function (e) {
                    if (!e.key) { throw new Error('a key is empty'); }
                    if (Object.prototype.hasOwnProperty.call(out, e.key)) { throw new Error('the key "' + e.key + '" is there twice'); }
                    out[e.key] = e.value;
                });
                return out;
            },
        };
    }

    window.TomSubEditors = {
        schedule: schedule, executables: executables, binaryPath: binaryPath, commandlines: commandlines, favorites: favorites,
        llmConfigurations: llmConfigurations, anthropicConfigurations: anthropicConfigurations, telegram: telegram, chatQuestions: chatQuestions, questRefresh: questRefresh, structured: structured,
        normaliseSlot: normaliseSlot,
    };
})();
