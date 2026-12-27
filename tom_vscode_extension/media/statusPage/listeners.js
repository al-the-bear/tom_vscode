// @ts-nocheck
// Status Panel shared listeners — verbatim extraction of the JS string formerly
// returned by getStatusPanelListenersScript() in src/handlers/statusPage-handler.ts
// (Phase B.11 webview restructuring). Defines attachStatusPanelListeners() and the
// per-section sub-editors (schedule / executables / commandlines / favorites /
// llmConfigs). Consumed by BOTH the standalone status page
// (media/statusPage/index.html) and the @WS accordion panel (wsPanel-handler.ts via
// getStatusPanelListenersScript() -> readMediaText). Depends on an ambient global
// 'vscode' provided by the host, and on window.__statusAvailableLlmTools (set by the
// host before this script runs). @ts-nocheck: legacy verbatim extraction.
/* global vscode */
// ---- The status body replaced on a refresh (spApplyStatusHtml) -----------------------------------------------
// Both hosts (the Status Page and the @WS Settings section) replace the whole body on every refresh. What the user
// is doing survives it: the folded sections, the values typed into a field and not saved yet, the focused field with
// its caret, and the scroll position. A typed value is kept until the refreshed body shows the same value (saved), so
// a refresh that arrives while typing never throws the input away.

/** The values typed per field since the last render that showed them: key → value (a checkbox: true / false). */
var spEditedFields = {};

/** A field's stable key across renders: its id, its name, or its data-* attributes; '' when it has none. */
function spFieldKey(el) {
    if (!el || !el.tagName) { return ''; }
    if (el.id) { return '#' + el.id; }
    if (el.name) { return 'n:' + el.name; }
    var data = [];
    for (var i = 0; i < el.attributes.length; i++) {
        var a = el.attributes[i];
        if (a.name.indexOf('data-') === 0) { data.push(a.name + '=' + a.value); }
    }
    return data.length ? el.tagName + ':' + data.join('&') : '';
}

function spFieldValue(el) {
    return el.type === 'checkbox' || el.type === 'radio' ? !!el.checked : el.value;
}

function spSetFieldValue(el, value) {
    if (el.type === 'checkbox' || el.type === 'radio') { el.checked = !!value; } else { el.value = value; }
}

function spIsField(el) {
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
}

/** Track what the user types into the status body (bound once per document). */
function spTrackEditedFields() {
    if (document.__spEditTracking) { return; }
    document.__spEditTracking = true;
    var remember = function (e) {
        var el = e.target;
        if (!spIsField(el) || !el.closest || !el.closest('#settings-status-panel, .sp-panel')) { return; }
        var key = spFieldKey(el);
        if (key) { spEditedFields[key] = spFieldValue(el); }
    };
    document.addEventListener('input', remember, true);
    document.addEventListener('change', remember, true);
}

/** Replace the status body with `html`, keeping folds, typed values, focus and scroll; then wire its listeners. */
function spApplyStatusHtml(panel, html) {
    if (!panel) { return; }
    spTrackEditedFields();
    var savedCollapseStates = {};
    panel.querySelectorAll('.sp-collapse-content').forEach(function (el) {
        if (el.id) { savedCollapseStates[el.id] = el.classList.contains('sp-collapsed'); }
    });
    var active = document.activeElement;
    var focusKey = spIsField(active) && panel.contains(active) ? spFieldKey(active) : '';
    var selection = focusKey && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
    var scroller = document.scrollingElement || document.documentElement;
    var scrollTop = scroller ? scroller.scrollTop : 0;
    var panelScroll = panel.scrollTop;

    panel.innerHTML = html || '<div class="sp-loading">No data</div>';

    Object.keys(savedCollapseStates).forEach(function (elId) {
        var el = document.getElementById(elId);
        if (!el) { return; }
        var icon = el.previousElementSibling ? el.previousElementSibling.querySelector('.sp-collapse-icon') : null;
        if (savedCollapseStates[elId]) {
            el.classList.add('sp-collapsed');
            if (icon) { icon.textContent = '▶'; }
        } else {
            el.classList.remove('sp-collapsed');
            if (icon) { icon.textContent = '▼'; }
        }
    });
    var seen = {};
    panel.querySelectorAll('input, textarea, select').forEach(function (el) {
        var key = spFieldKey(el);
        if (!key || seen[key]) { return; }
        seen[key] = true;
        if (!Object.prototype.hasOwnProperty.call(spEditedFields, key)) { return; }
        if (spFieldValue(el) === spEditedFields[key]) { delete spEditedFields[key]; return; }
        spSetFieldValue(el, spEditedFields[key]);
    });
    Object.keys(spEditedFields).forEach(function (key) { if (!seen[key]) { delete spEditedFields[key]; } });
    if (focusKey) {
        panel.querySelectorAll('input, textarea, select').forEach(function (el) {
            if (spFieldKey(el) !== focusKey || document.activeElement === el) { return; }
            el.focus();
            if (selection && typeof el.setSelectionRange === 'function') {
                try { el.setSelectionRange(selection[0], selection[1]); } catch (e) { /* a field without a caret */ }
            }
        });
    }
    if (scroller) { scroller.scrollTop = scrollTop; }
    panel.scrollTop = panelScroll;

    if (typeof attachStatusPanelListeners === 'function') { attachStatusPanelListeners(); }
}

function attachStatusPanelListeners() {
    var panel = document.getElementById('settings-status-panel') || document.querySelector('.sp-panel');
    if (!panel) return;
    
    panel.querySelectorAll('.sp-collapsible').forEach(function(el) {
        if (el.dataset.spCollapseBound === '1') return;
        el.dataset.spCollapseBound = '1';
        el.addEventListener('click', function() {
            var sectionId = el.getAttribute('data-collapse');
            var content = document.getElementById('sp-' + sectionId + '-content');
            var icon = el.querySelector('.sp-collapse-icon');
            if (content) {
                content.classList.toggle('sp-collapsed');
                if (icon) icon.textContent = content.classList.contains('sp-collapsed') ? '▶' : '▼';
            }
        });
    });
    
    // The overview's section entries: open that section and scroll to it.
    panel.querySelectorAll('[data-sp-jump]').forEach(function(el) {
        if (el.dataset.spJumpBound === '1') return;
        el.dataset.spJumpBound = '1';
        el.addEventListener('click', function() { spRevealSection(el.getAttribute('data-sp-jump')); });
    });
    panel.querySelectorAll('[data-status-action]').forEach(function(el) {
        if (el.dataset.spActionBound === '1') return;
        el.dataset.spActionBound = '1';
        el.addEventListener('click', function() {
            var action = el.getAttribute('data-status-action');
            var msgData = { type: 'statusAction', action: action };
            // The overview of editors and pages: which entry (the host looks its command up).
            if (el.hasAttribute('data-tool-id')) { msgData.toolId = el.getAttribute('data-tool-id'); }
            // A Configuration link names the editor section it opens.
            if (el.hasAttribute('data-section')) { msgData.section = el.getAttribute('data-section'); }
            // The remote control card: the device, URL or pairing a button acts on.
            if (el.hasAttribute('data-remote-device')) { msgData.deviceId = el.getAttribute('data-remote-device'); }
            if (el.hasAttribute('data-remote-url')) { msgData.url = el.getAttribute('data-remote-url'); }
            if (el.hasAttribute('data-remote-pairing')) { msgData.pairingId = el.getAttribute('data-remote-pairing'); }
            // A push subscription's switch and test push.
            if (el.hasAttribute('data-remote-subscription')) { msgData.subscriptionId = el.getAttribute('data-remote-subscription'); }
            if (el.hasAttribute('data-remote-push-on')) { msgData.on = el.getAttribute('data-remote-push-on') === 'true'; }
            
            if (action === 'updateTrailSettings') {
                msgData.maxRawFiles = parseInt((document.getElementById('sp-trailMaxRawFiles') || {}).value || '1000');
                msgData.compactMaxEntries = parseInt((document.getElementById('sp-trailCompactMaxEntries') || {}).value || '2000');
                // The stored tool results' retention (0 switches a limit off).
                msgData.toolResultsMaxAgeDays = parseInt((document.getElementById('sp-trailToolResultsMaxAgeDays') || {}).value || '30');
                msgData.toolResultsMaxPerSession = parseInt((document.getElementById('sp-trailToolResultsMaxPerSession') || {}).value || '1000');
            } else if (action === 'saveReloadPromptAfterReload') {
                msgData.enabled = !!((document.getElementById('sp-reloadPromptEnabled') || {}).checked);
                msgData.prompt = ((document.getElementById('sp-reloadPromptText') || {}).value || '').toString();
            } else if (action === 'saveRemoteControl') {
                // The remote control card's settings form: every [data-remote-field] control by its dotted name, a
                // checkbox as true / false, the rest as its text (remoteSettingsFromMessage reads them on the host).
                var remoteForm = panel.querySelector('[data-remote-form]');
                var remoteFields = {};
                if (remoteForm) {
                    remoteForm.querySelectorAll('[data-remote-field]').forEach(function(f) {
                        remoteFields[f.getAttribute('data-remote-field')] = f.type === 'checkbox' ? !!f.checked : f.value;
                    });
                }
                msgData.fields = remoteFields;
            } else if (action === 'saveMcpServer') {
                // Explicit per-field gather for the standalone MCP server card
                // (per the localLlm lesson — read each named control, never a
                // generic dump). Raw values are sent; the server-side gather map
                // (buildMcpServerConfigFromMessage) does the coercion/defaults.
                var mcpCard = panel.querySelector('[data-mcp-card]');
                var mcpField = function(name) {
                    return mcpCard ? mcpCard.querySelector('[data-mcp-field="' + name + '"]') : null;
                };
                var mcpValue = function(name) { var el = mcpField(name); return el ? el.value : ''; };
                var mcpChecked = function(name) { var el = mcpField(name); return !!(el && el.checked); };
                // Tri-state mode: 'all' | 'readonly' | 'custom', saved as
                // toolsMode. 'all' exposes every tool; 'readonly' serves the
                // read-only floor as it is at each start (the list collected
                // from the data-readonly flags is saved beside it only for
                // older extension builds); 'custom' is the checked subset.
                var mcpMode = mcpValue('toolsEnabled') || 'all';
                var mcpEnabledTools = [];
                if (mcpCard) {
                    var mcpToolSel = mcpMode === 'readonly'
                        ? '[data-mcp-tool][data-readonly="true"]'
                        : '[data-mcp-tool]:checked';
                    mcpCard.querySelectorAll(mcpToolSel).forEach(function(cb) {
                        mcpEnabledTools.push(cb.getAttribute('data-mcp-tool'));
                    });
                }
                msgData.enabled = mcpChecked('enabled');
                msgData.autoStart = mcpChecked('autoStart');
                msgData.host = mcpValue('host');
                msgData.basePort = mcpValue('basePort');
                msgData.apiKeyEnv = mcpValue('apiKeyEnv');
                msgData.allowWriteWithoutAuth = mcpChecked('allowWriteWithoutAuth');
                msgData.toolsMode = mcpMode;
                msgData.toolsEnabled = mcpMode === 'all';
                msgData.enabledTools = mcpEnabledTools;
            }

            vscode.postMessage(msgData);

            // The MCP Server Configuration section is an accordion that closes on
            // save (the control card with Start/Stop/Enabled stays open). Collapse
            // it client-side right after posting; the post-save panel refresh
            // (main.js) preserves the now-collapsed state.
            if (action === 'saveMcpServer') {
                var mcpCfg = document.getElementById('sp-mcpConfig-content');
                if (mcpCfg) {
                    mcpCfg.classList.add('sp-collapsed');
                    var mcpHdr = mcpCfg.previousElementSibling;
                    var mcpIcon = mcpHdr ? mcpHdr.querySelector('.sp-collapse-icon') : null;
                    if (mcpIcon) mcpIcon.textContent = '▶';
                }
            }
        });
    });

    panel.querySelectorAll('[data-status-select]').forEach(function(el) {
        if (el.dataset.spSelectBound === '1') return;
        el.dataset.spSelectBound = '1';
        el.addEventListener('change', function() {
            var action = el.getAttribute('data-status-select');
            vscode.postMessage({ type: 'statusAction', action: action, value: el.value });
        });
    });

    // MCP Server card — grouped tool picker interactivity (mirrors the Anthropic
    // profile editor): per-group all/none buttons, global Select All/None/Read-Only
    // bulk buttons, and the "All Tools" dropdown driving the checkboxes. Delegated
    // off the card so it survives re-renders; bound once via a data flag.
    var mcpCardEl = panel.querySelector('[data-mcp-card]');
    if (mcpCardEl && mcpCardEl.dataset.spMcpToolsBound !== '1') {
        mcpCardEl.dataset.spMcpToolsBound = '1';
        var mcpToolBoxes = function() { return mcpCardEl.querySelectorAll('[data-mcp-tool]'); };
        var mcpGroupBoxes = function(group) {
            var wrap = mcpCardEl.querySelector('[data-mcp-group="' + (window.CSS && CSS.escape ? CSS.escape(group) : group) + '"]');
            return wrap ? wrap.querySelectorAll('[data-mcp-tool]') : [];
        };
        var mcpSetAll = function(on) { mcpToolBoxes().forEach(function(cb) { cb.checked = !!on; }); };
        var mcpSetReadOnly = function() {
            mcpToolBoxes().forEach(function(cb) { cb.checked = cb.getAttribute('data-readonly') === 'true'; });
        };
        mcpCardEl.addEventListener('click', function(ev) {
            var t = ev.target;
            if (!t || !t.getAttribute) return;
            if (t.hasAttribute('data-mcp-group-all')) {
                mcpGroupBoxes(t.getAttribute('data-mcp-group-all')).forEach(function(cb) { cb.checked = true; });
            } else if (t.hasAttribute('data-mcp-group-none')) {
                mcpGroupBoxes(t.getAttribute('data-mcp-group-none')).forEach(function(cb) { cb.checked = false; });
            } else if (t.hasAttribute('data-mcp-tools-all')) {
                mcpSetAll(true);
            } else if (t.hasAttribute('data-mcp-tools-none')) {
                mcpSetAll(false);
            } else if (t.hasAttribute('data-mcp-tools-readonly')) {
                mcpSetReadOnly();
            }
        });
        var mcpModeSel = mcpCardEl.querySelector('[data-mcp-field="toolsEnabled"]');
        if (mcpModeSel) {
            mcpModeSel.addEventListener('change', function() {
                // The dropdown is a preset: reflect the chosen mode in the
                // checkboxes so the user sees what will be saved.
                if (mcpModeSel.value === 'all') { mcpSetAll(true); }
                else if (mcpModeSel.value === 'readonly') { mcpSetReadOnly(); }
                // 'custom' leaves the current selection untouched.
            });
        }
    }


}

// Helper for inline handlers (e.g. checkbox onchange)
function sendStatusAction(action, extra) {
    var msg = { type: 'statusAction', action: action };
    if (extra) { Object.keys(extra).forEach(function(k) { msg[k] = extra[k]; }); }
    vscode.postMessage(msg);
}

/**
 * Open a section of the page (its collapsed content expanded) and scroll to it: `sp-<id>-content`, else the section
 * marked `data-section="<id>"`. Used by the overview's section entries and by `tomAi.statusPage <section>`.
 */
// eslint-disable-next-line no-unused-vars -- called from main.js's revealSection message
function spRevealSection(id) {
    if (!id) { return; }
    var content = document.getElementById('sp-' + id + '-content');
    var section = content ? content.closest('.sp-section') : document.querySelector('[data-section="' + id + '"]');
    if (content && content.classList.contains('sp-collapsed')) {
        content.classList.remove('sp-collapsed');
        var header = content.previousElementSibling;
        var icon = header ? header.querySelector('.sp-collapse-icon') : null;
        if (icon) { icon.textContent = '▼'; }
    }
    if (section && typeof section.scrollIntoView === 'function') { section.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    if (section) {
        section.classList.add('sp-revealed');
        setTimeout(function() { section.classList.remove('sp-revealed'); }, 1600);
    }
}
