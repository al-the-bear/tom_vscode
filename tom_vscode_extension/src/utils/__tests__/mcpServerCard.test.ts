/**
 * Tests for the MCP Server status-page card (plan §6, todo #10).
 *
 * The card render is a pure function so it is unit-testable without the
 * 3000-line statusPage handler or `vscode`: `buildMcpServerCardModel` maps
 * resolved `mcpServer` settings + runtime state into a view-model, and
 * `renderMcpServerCard` turns that view-model + the tool-name options into an
 * HTML fragment. These tests pin the "Done when" of #10: the card renders with
 * every control bound to `mcpServer` config and the status line reflects the
 * actual bound port when running.
 *
 * No `vscode` stub is needed — mcpServerCard imports only a TYPE from
 * sendToChatConfig (erased at runtime).
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    buildMcpServerCardModel,
    renderMcpServerCard,
    deriveToolsMode,
    renderToolsNote,
    buildMcpServerConfigFromMessage,
    withKeptKeylessNetworks,
    type McpServerCardModel,
} from '../mcpServerCard.js';

const baseSettings = {
    enabled: true,
    host: '0.0.0.0',
    basePort: 19920,
    apiKeyEnv: 'MCP_KEY',
    allowWriteWithoutAuth: false, keylessNetworks: [],
    toolsEnabled: true,
    enabledTools: ['tomAi_readFile'],
};

describe('buildMcpServerCardModel', () => {
    test('stopped runtime → running false, no bound host/port', () => {
        const model = buildMcpServerCardModel(baseSettings, { running: false }, false);
        assert.equal(model.running, false);
        assert.equal(model.boundHost, undefined);
        assert.equal(model.boundPort, undefined);
        // settings carry through
        assert.equal(model.enabled, true);
        assert.equal(model.host, '0.0.0.0');
        assert.equal(model.basePort, 19920);
        assert.equal(model.apiKeyEnv, 'MCP_KEY');
        assert.equal(model.toolsEnabled, true);
        assert.deepEqual(model.enabledTools, ['tomAi_readFile']);
    });

    test('running runtime → running true with the live bound host:port', () => {
        const model = buildMcpServerCardModel(baseSettings, {
            running: true,
            host: '10.77.0.7',
            port: 19923,
        }, false);
        assert.equal(model.running, true);
        assert.equal(model.boundHost, '10.77.0.7');
        assert.equal(model.boundPort, 19923);
    });
});

describe('renderMcpServerCard — controls bound to mcpServer config', () => {
    const model: McpServerCardModel = buildMcpServerCardModel(baseSettings, { running: false }, false);
    const html = renderMcpServerCard(model, ['tomAi_readFile', 'tomAi_applyEdit']);

    test('renders the control + configuration cards under one data-mcp-card', () => {
        assert.match(html, /sp-section/);
        assert.match(html, /MCP Server/);
        assert.match(html, /data-mcp-card/);
        // Exactly one shared wrapper so the client gather reaches both cards.
        assert.equal((html.match(/data-mcp-card/g) ?? []).length, 1);
    });

    test('control card is always open (no collapse header); config card is an accordion', () => {
        // The control card has a plain header (no sp-collapsible).
        assert.match(html, /🔌 MCP Server/);
        // The configuration card is a collapsible accordion, collapsed by default.
        assert.match(html, /sp-section-header sp-collapsible" data-collapse="mcpConfig"/);
        assert.match(html, /MCP Server Configuration/);
        assert.match(html, /class="sp-collapse-content sp-collapsed" id="sp-mcpConfig-content"/);
    });

    test('Start/Stop/Restart and Enabled/Autostart live in the control card, ahead of the accordion', () => {
        const cfgStart = html.indexOf('id="sp-mcpConfig-content"');
        assert.ok(cfgStart > 0);
        const control = html.slice(0, cfgStart);
        assert.match(control, /data-status-action="startMcpServer"/);
        assert.match(control, /data-status-action="stopMcpServer"/);
        assert.match(control, /data-status-action="restartMcpServer"/);
        assert.match(control, /data-mcp-field="enabled"/);
        assert.match(control, /data-mcp-field="autoStart"/);
    });

    test('host/port/apiKeyEnv/tools and the Save button live inside the accordion content', () => {
        const cfgStart = html.indexOf('id="sp-mcpConfig-content"');
        const config = html.slice(cfgStart);
        assert.match(config, /data-mcp-field="host"/);
        assert.match(config, /data-mcp-field="basePort"/);
        assert.match(config, /data-mcp-field="apiKeyEnv"/);
        assert.match(config, /data-mcp-field="toolsEnabled"/);
        assert.match(config, /data-status-action="saveMcpServer"/);
    });

    test('host, basePort and apiKeyEnv inputs are bound with current values', () => {
        assert.match(html, /data-mcp-field="host"[^>]*value="0\.0\.0\.0"/);
        assert.match(html, /data-mcp-field="basePort"[^>]*value="19920"/);
        assert.match(html, /data-mcp-field="apiKeyEnv"[^>]*value="MCP_KEY"/);
    });

    test('enabled, autoStart and allowWriteWithoutAuth checkboxes are present and reflect state', () => {
        assert.match(html, /data-mcp-field="enabled"[^>]*checked/);
        // autoStart is false → present but not checked
        assert.match(html, /data-mcp-field="autoStart"/);
        assert.doesNotMatch(html, /data-mcp-field="autoStart"[^>]*checked/);
        assert.match(html, /data-mcp-field="allowWriteWithoutAuth"/);
    });

    test('toolsEnabled control is present', () => {
        assert.match(html, /data-mcp-field="toolsEnabled"/);
    });

    test('Start and Stop buttons route to the MCP lifecycle actions', () => {
        assert.match(html, /data-status-action="startMcpServer"/);
        assert.match(html, /data-status-action="stopMcpServer"/);
    });

    test('renders a Save button that triggers the saveMcpServer gather (#12)', () => {
        assert.match(html, /data-status-action="saveMcpServer"/);
    });

    test('renders a tool checkbox per option, checked only for enabledTools', () => {
        assert.match(html, /data-mcp-tool="tomAi_readFile"[^>]*checked/);
        assert.match(html, /data-mcp-tool="tomAi_applyEdit"/);
        assert.doesNotMatch(html, /data-mcp-tool="tomAi_applyEdit"[^>]*checked/);
    });
});

describe('deriveToolsMode — tri-state dropdown selection', () => {
    const readOnly = new Set(['tomAi_readFile', 'tomAi_listDirectory']);

    test('toolsEnabled true → "all" regardless of subset', () => {
        assert.equal(deriveToolsMode({ toolsEnabled: true, enabledTools: [] }, readOnly), 'all');
    });

    test('subset exactly equal to the read-only set → "readonly"', () => {
        assert.equal(
            deriveToolsMode({ toolsEnabled: false, enabledTools: ['tomAi_listDirectory', 'tomAi_readFile'] }, readOnly),
            'readonly',
        );
    });

    test('a different subset → "custom"', () => {
        assert.equal(
            deriveToolsMode({ toolsEnabled: false, enabledTools: ['tomAi_readFile'] }, readOnly),
            'custom',
        );
    });

    test('no read-only set provided → never "readonly"', () => {
        assert.equal(deriveToolsMode({ toolsEnabled: false, enabledTools: ['tomAi_readFile'] }), 'custom');
    });
});

describe('renderMcpServerCard — tri-state dropdown + grouped tools', () => {
    const readOnly = new Set(['tomAi_readFile']);

    test('dropdown offers all / readonly / custom options', () => {
        const html = renderMcpServerCard(
            buildMcpServerCardModel(baseSettings, { running: false }, false),
            ['tomAi_readFile', 'tomAi_applyEdit'],
            readOnly,
        );
        assert.match(html, /<option value="all"[^>]*selected/);
        assert.match(html, /<option value="readonly"/);
        assert.match(html, /<option value="custom"/);
    });

    test('readonly subset pre-selects the "readonly" option', () => {
        const model = buildMcpServerCardModel(
            { ...baseSettings, toolsEnabled: false, enabledTools: ['tomAi_readFile'] },
            { running: false },
            false,
        );
        const html = renderMcpServerCard(model, ['tomAi_readFile', 'tomAi_applyEdit'], readOnly);
        assert.match(html, /<option value="readonly"[^>]*selected/);
    });

    test('tools render in groups with per-group all/none buttons', () => {
        const html = renderMcpServerCard(
            buildMcpServerCardModel(baseSettings, { running: false }, false),
            ['tomAi_readFile', 'tomAi_applyEdit'],
            readOnly,
        );
        assert.match(html, /data-mcp-group=/);
        assert.match(html, /data-mcp-group-all=/);
        assert.match(html, /data-mcp-group-none=/);
    });

    test('read-only tools carry data-readonly and bulk buttons exist', () => {
        const html = renderMcpServerCard(
            buildMcpServerCardModel(baseSettings, { running: false }, false),
            ['tomAi_readFile', 'tomAi_applyEdit'],
            readOnly,
        );
        assert.match(html, /data-mcp-tool="tomAi_readFile"[^>]*data-readonly="true"/);
        assert.match(html, /data-mcp-tools-all/);
        assert.match(html, /data-mcp-tools-none/);
        assert.match(html, /data-mcp-tools-readonly/);
    });
});

describe('renderMcpServerCard — status line', () => {
    test('stopped → shows a Stopped badge, no host:port', () => {
        const html = renderMcpServerCard(
            buildMcpServerCardModel(baseSettings, { running: false }, false),
            [],
        );
        assert.match(html, /sp-stopped/);
        assert.match(html, /Stopped/);
    });

    test('running → status line shows the live bound host:port', () => {
        const html = renderMcpServerCard(
            buildMcpServerCardModel(baseSettings, { running: true, host: '10.77.0.7', port: 19923 }, false),
            [],
        );
        assert.match(html, /sp-running/);
        assert.match(html, /10\.77\.0\.7:19923/);
    });
});

describe('renderMcpServerCard — escaping', () => {
    test('host and apiKeyEnv values are attribute-escaped (no breakout)', () => {
        const evil = buildMcpServerCardModel(
            { ...baseSettings, host: '"><script>x', apiKeyEnv: 'A"B' },
            { running: false },
            false,
        );
        const html = renderMcpServerCard(evil, []);
        assert.doesNotMatch(html, /<script>x/);
        assert.match(html, /&quot;/);
    });
});

describe('the read-only mode is stored as a mode (vbs1)', () => {
    const readOnly = new Set(['tomAi_readFile', 'tomAi_listDirectory', 'tomAi_specAnnotations']);
    const oldList = ['tomAi_readFile', 'tomAi_listDirectory'];

    test('MR-1: a stored mode wins; without one the mode is derived as before', () => {
        assert.equal(deriveToolsMode({ toolsMode: 'readonly', toolsEnabled: false, enabledTools: oldList }, readOnly), 'readonly',
            'a list older than today\'s read-only set is still Read-only');
        assert.equal(deriveToolsMode({ toolsMode: 'custom', toolsEnabled: true, enabledTools: [] }, readOnly), 'custom');
        assert.equal(deriveToolsMode({ toolsEnabled: false, enabledTools: oldList }, readOnly), 'custom', 'no mode: as before');
        assert.equal(deriveToolsMode({ toolsEnabled: false, enabledTools: [...readOnly] }, readOnly), 'readonly');
    });

    test('MR-2-B: saving keeps the quest\'s own keylessNetworks (the card does not edit them)', () => {
        const saved = buildMcpServerConfigFromMessage({ toolsMode: 'all', host: '0.0.0.0' });
        assert.deepEqual(withKeptKeylessNetworks(saved, { keylessNetworks: ['10.77.0.0/16'] }).keylessNetworks, ['10.77.0.0/16']);
        assert.equal('keylessNetworks' in withKeptKeylessNetworks(saved, {}), false, 'none: none');
    });

    test('MR-2: saving writes the mode, and toolsEnabled to match it for older builds', () => {
        const ro = buildMcpServerConfigFromMessage({ toolsMode: 'readonly', toolsEnabled: false, enabledTools: oldList });
        assert.deepEqual([ro.toolsMode, ro.toolsEnabled, ro.enabledTools], ['readonly', false, oldList]);
        assert.equal(buildMcpServerConfigFromMessage({ toolsMode: 'all', toolsEnabled: false }).toolsEnabled, true);
        assert.equal(buildMcpServerConfigFromMessage({ toolsMode: 'custom', toolsEnabled: true }).toolsEnabled, false);
        const legacy = buildMcpServerConfigFromMessage({ toolsEnabled: false, enabledTools: oldList });
        assert.equal('toolsMode' in legacy, false, 'a payload without a mode stores none');
        assert.equal(legacy.toolsEnabled, false);
    });

    test('MR-3: the card selects Read-only for such a config and says what it serves', () => {
        const model = { ...buildMcpServerCardModel({ ...baseSettings, toolsMode: 'readonly' as const, toolsEnabled: false, enabledTools: oldList }, { running: false }, false),
            effectiveToolCounts: { authenticated: 3, unauthenticated: 3 } };
        const html = renderMcpServerCard(model, [...readOnly, 'tomAi_applyEdit'], readOnly);
        assert.match(html, /<option value="readonly" selected>/);
        assert.match(html, /Serves 3 tools to a client with the API key, 3 without it — from this machine \(mcpServer\.keylessNetworks names no other network\) only; other networks need the key\./);
        assert.doesNotMatch(html, /not in it/, 'no stale-list hint in Read-only mode');
    });

    test('MR-4: the note', () => {
        const counts = { authenticated: 10, unauthenticated: 4 };
        assert.match(renderToolsNote({ apiKeyEnv: '', allowWriteWithoutAuth: false, keylessNetworks: ['10.77.0.0/16'], enabledTools: [], effectiveToolCounts: counts }, 'all'),
            /No API key is configured: a client on this machine or 10\.77\.0\.0\/16 \(mcpServer\.keylessNetworks\) is served 4 tools \(the read-only part of the selection\); one from any other network is refused\./);
        assert.match(renderToolsNote({ apiKeyEnv: 'K', allowWriteWithoutAuth: false, keylessNetworks: [], enabledTools: [], effectiveToolCounts: counts }, 'all'),
            /4 without it — from this machine \(mcpServer\.keylessNetworks names no other network\) only/);
        const stale = renderToolsNote({ apiKeyEnv: 'K', allowWriteWithoutAuth: false, keylessNetworks: [], enabledTools: oldList }, 'custom', readOnly);
        assert.match(stale, /1 read-only tools are not in it/);
        assert.match(stale, /Pick &quot;Read-only tools&quot;/);
        assert.equal(renderToolsNote({ apiKeyEnv: 'K', allowWriteWithoutAuth: false, keylessNetworks: [], enabledTools: [...oldList, 'tomAi_applyEdit'] }, 'custom', readOnly), '',
            'a list with a write tool was hand-picked: no hint');
        assert.equal(renderToolsNote({ apiKeyEnv: 'K', allowWriteWithoutAuth: false, keylessNetworks: [], enabledTools: [...readOnly] }, 'custom', readOnly), '');
    });
});
