/**
 * The Status Page's configuration sections replaced by the Configuration editor (cfged6): the Status Page holds
 * status sections and links; every configuration editing function it had is in the editor; every entry point that
 * opened one of its configuration sections opens the editor at that section.
 *
 *   SP-1 the checklist: every action `handleStatusAction` still has is a status action or one the editor runs
 *        (CONFIG_EDITOR_STATUS_ACTIONS); every configuration save / edit action the Status Page had, and every
 *        field of its forms, has its counterpart in the editor — a key row, an owner (page or overlay), a field of
 *        the quest's own settings, a setting kept elsewhere, or a section button
 *   SP-2 the Status Page renders the status sections and no configuration section: a header button and one link
 *        per former section, each opening the editor at its section
 *   SP-3 the entry points: `tomAi.statusPage <former section>`, the Configuration links, the Extension Tools
 *        catalogue, the commandline wizard's Add executables open the editor at the section; messages and tool
 *        descriptions name the editor, not a removed section of the Status Page
 *   SP-4 the editor: the choices and section buttons (the Status Page's), only its own actions run, opened at a
 *        section it unfolds and scrolls to that section
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'status-to-editor-')));
fs.mkdirSync(path.join(ws, '.tom'), { recursive: true });
fs.writeFileSync(path.join(ws, '.tom', 'tom_vscode_extension.json'), JSON.stringify({ compaction: { templates: [{ id: 'c1', name: 'C one', template: 'x' }] } }, null, 2));
const stubbed = installVscodeStub({ workspaceFolders: [ws] });

import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { TrailService } from '../../services/trailService.js';
import { setExtensionPath } from '../handler_shared.js';
import { gatherStatusData, getEmbeddedStatusHtml, getStatusPanelListenersScript, handleStatusAction, showStatusPageHandler } from '../statusPage-handler.js';
import { CONFIG_EDITOR_STATUS_ACTIONS, configEditorExtras } from '../../utils/configEditorExtras.js';
import { buildConfigEditorState, CONFIG_EDITOR_SECTIONS, EXTERNAL_SETTINGS, MOVED_STATUS_SECTIONS, schemaInfoAt } from '../../utils/configEditorState.js';
import { CONFIG_KEY_OWNERS, ownerOf } from '../../utils/configKeyOwners.js';
import { QUEST_SETTINGS } from '../../utils/questSettingsLayers.js';
import { describeConfig, type ConfigLayer } from '../../utils/configLayerModel.js';
import { EXTENSION_TOOLS, openExtensionTool } from '../../utils/extensionToolsCatalog.js';
import { handleConfigEditorMessage, isConfigEditorSection, type ConfigEditorHost, type ConfigEditorModel } from '../configEditor-handler.js';

const EXT = path.join(__dirname, '..', '..', '..');
setExtensionPath(EXT);
TomAiConfiguration.init({} as never);
TrailService.init({} as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const read = (...p: string[]): string => fs.readFileSync(path.join(EXT, ...p), 'utf8');
const SCHEMA = JSON.parse(read('src', 'config', 'tom_vscode_extension.schema.json'));
const commands = (): unknown[][] => stubbed.spies.byMethod('commands.executeCommand').map((c) => c.args as unknown[]);
const statusActions = (): string[] => {
    const src = read('src', 'handlers', 'statusPage-handler.ts');
    const body = src.slice(src.indexOf('export async function handleStatusAction'));
    return [...body.slice(0, body.indexOf('\n}\n')).matchAll(/case '([A-Za-z]+)':/g)].map((m) => m[1]);
};

/** The status sections' actions (the Status Page keeps them): queue, timer, trail, CLI server, bridge, MCP, setup, the editors. */
const STATUS_ACTIONS = new Set([
    'removeStaleSchemaCopies', 'addUseAgentsMdFile', 'reloadWindow', 'setupWorkspaceFolder', 'createQuest', 'openProviderSdks', 'showDartBinariesHelp',
    'resetUsage', 'setQueueOn', 'setQueueOff', 'setQueueAutoStartOn', 'setQueueAutoStartOff', 'setQueueAutoPauseOn', 'setQueueAutoPauseOff',
    'setQueueAutoContinueOn', 'setQueueAutoContinueOff', 'setTimerOn', 'setTimerOff', 'saveReloadPromptAfterReload', 'startCliServer', 'stopCliServer',
    'setCliAutostart', 'saveMcpServer', 'startMcpServer', 'stopMcpServer', 'restartMcpServer', 'restartBridge', 'switchProfile', 'switchToDevelopment',
    'switchToProduction', 'setTrailOn', 'setTrailOff', 'updateTrailSettings', 'openExtensionTool', 'openFullStatusPage', 'openGlobalTemplateEditor',
    'openReusablePromptEditor', 'openChatVariablesEditor', 'openTrailViewer', 'openTimedRequestsEditor', 'openConfigurationEditor', 'openQueueEditor',
    // Issue flow (11_cex1): reads, not configuration — the global test repository is edited in buildkit_master.yaml.
    'readIssueFlow', 'findUnownedRepos', 'editIssuekitSettings',
    // The remote control card (02_rmc5): the server, its devices, pairings and authority; its settings form writes the
    // user-global section `remoteControl`, whose keys the editor's section of the same name edits too (statusPage: true).
    'startRemoteServer', 'stopRemoteServer', 'restartRemoteServer', 'revokeRemoteDevice', 'renameRemoteDevice', 'renewRemoteCertificate',
    'showRemoteAuthorityQr', 'copyRemoteUrl', 'openRemoteStartPage', 'saveRemoteAuthorityCertificate', 'saveRemoteControl', 'makeRemoteMaster',
    'allowRemotePairing', 'denyRemotePairing', 'setRemotePushEnabled', 'sendRemoteTestPush', 'renewRemotePushKey',
]);

type Counterpart = { key: string } | { owner: string } | { quest: string } | { external: string } | { action: string } | { none: string };
/**
 * The configuration functions the Status Page had (its save / edit actions, with their forms' fields) and where
 * each is in the editor.
 */
const CHECKLIST: Record<string, Counterpart[]> = {
    setTelegramAutostart: [{ quest: 'telegram.autostart' }],
    updateTelegram: [{ quest: 'telegram.enabled' }, { quest: 'telegram.botTokenEnv' }, { quest: 'telegram.defaultChatId' }, { quest: 'telegram.allowedUserIds' }, { quest: 'telegram.pollIntervalMs' }, { external: 'telegram' }],
    startTelegram: [{ action: 'startTelegram' }], stopTelegram: [{ action: 'stopTelegram' }], testTelegram: [{ action: 'testTelegram' }],
    updateChatQuestions: [{ quest: 'chatQuestions.maxWaitMinutes' }, { quest: 'chatQuestions.fallbackPrompt' }, { external: 'chatQuestions' }],
    updateCompactionSettings: ['disabled', 'compactionModel', 'memoryExtractionModel', 'compactionTemplateId', 'memoryExtractionTemplateId', 'compactionMaxRounds',
        'maxHistoryTokens', 'historyMaxChars', 'memoryMaxChars', 'fullTrailMaxTurns', 'runMemoryExtractionOnCompaction', 'rebuildFromLastNPrompts',
        'archiveHistoryEveryTurn', 'toolTrailMaxResultChars', 'toolTrailKeepRounds', 'toolTrailCollapseRounds', 'toolTrailCollapseChars', 'rawTurnsKept',
        'runEveryNRounds'].map((f) => ({ key: `compaction.${f}` }))
        .concat([{ key: 'anthropic.memory.memoryToolsEnabled' }, { key: 'anthropic.memory.maxInjectedTokens' }]),
    runCompactionDryRun: [{ action: 'runCompactionDryRun' }],
    updateTransportRetrySettings: [{ key: 'anthropic.transportRetry.maxAttempts' }, { key: 'anthropic.transportRetry.templateId' }],
    updateAnthropicApiKeyEnvVar: [{ key: 'anthropic.apiKeyEnvVar' }],
    testAnthropicApiKey: [{ action: 'testAnthropicApiKey' }],
    addAnthropicConfiguration: [{ owner: 'anthropicConfigurations' }], editAnthropicConfiguration: [{ owner: 'anthropicConfigurations' }], deleteAnthropicConfiguration: [{ owner: 'anthropicConfigurations' }],
    editCompactionTemplate: [{ action: 'editCompactionTemplate' }, { owner: 'compactionTemplates' }], addCompactionTemplate: [{ action: 'addCompactionTemplate' }], deleteCompactionTemplate: [{ action: 'deleteCompactionTemplate' }],
    editMemoryExtractionTemplate: [{ action: 'editMemoryExtractionTemplate' }, { owner: 'memoryExtractionTemplates' }], addMemoryExtractionTemplate: [{ action: 'addMemoryExtractionTemplate' }], deleteMemoryExtractionTemplate: [{ action: 'deleteMemoryExtractionTemplate' }],
    editTransportRetryTemplate: [{ action: 'editTransportRetryTemplate' }, { owner: 'transportRetryTemplates' }], addTransportRetryTemplate: [{ action: 'addTransportRetryTemplate' }], deleteTransportRetryTemplate: [{ action: 'deleteTransportRetryTemplate' }],
    updateAssistPrompts: ['grillMe', 'explainInDetail', 'explainDecision', 'grillMeDecision', 'finishReviewRound', 'gateDecision', 'outOfBudget', 'backgroundWork', 'promoteMemory'].map((u) => ({ key: `assistPrompts.selected.${u}` })),
    editAssistPrompt: [{ action: 'editAssistPrompt' }, { owner: 'assistPromptTemplates' }], addAssistPrompt: [{ action: 'addAssistPrompt' }], deleteAssistPrompt: [{ action: 'deleteAssistPrompt' }],
    updateReviewMemberId: [{ key: 'review.memberId' }],
    updateProcessNesting: [{ key: 'processNesting.maxDepth' }],
    updateTodoButtonTemplates: [{ key: 'anthropic.todoButtonTemplates.userAction' }, { key: 'anthropic.todoButtonTemplates.other' }],
    editTodoButtonTemplate: [{ action: 'editTodoButtonTemplate' }, { owner: 'anthropicUserMessage' }],
    saveSchedule: [{ external: 'timerSchedule' }],
    saveExecutables: [{ owner: 'executables' }, { owner: 'binaryPath' }],
    saveCommandlines: [{ owner: 'commandlines' }],
    saveFavorites: [{ owner: 'favorites' }],
    saveLlmConfigurations: [{ owner: 'llmConfigurations' }], deleteLlmConfiguration: [{ owner: 'llmConfigurations' }],
    updateLocalLlm: [{ none: 'no form on the page any more (the LLM Configurations editor holds those fields)' }],
};

describe('the Status Page\'s configuration in the Configuration editor', () => {
    after(() => { fs.rmSync(ws, { recursive: true, force: true }); });

    test('SPTE-1: the checklist', () => {
        // Every action the Status Page has: a status action or one the editor runs.
        for (const action of statusActions()) {
            assert.ok(STATUS_ACTIONS.has(action) || CONFIG_EDITOR_STATUS_ACTIONS.includes(action), `${action}: a status action or the editor's`);
        }
        // Every configuration function it had: its counterpart exists in the editor.
        // A template chosen for each use: its Delete button shows too.
        const chosen = { compaction: { compactionTemplateId: 'c', memoryExtractionTemplateId: 'm' }, anthropic: { transportRetry: { templateId: 'r' } }, assistPrompts: { selected: { grillMe: 'g' } } };
        const extras = configEditorExtras({ config: chosen, modelChoices: [], uses: { assist: [{ use: 'grillMe', label: 'Grill me', defaultName: 'Grill me' }], todoButtons: [{ use: 'other', label: 'Other', defaultName: 'Execute TODO' }] }, telegramPolling: false });
        const actionsOffered = new Set(Object.values(extras.actions).flat().map((a) => a.action));
        actionsOffered.add('stopTelegram'); // offered instead of Start while the bot polls
        for (const [fn, counterparts] of Object.entries(CHECKLIST)) {
            for (const c of counterparts) {
                if ('key' in c) {
                    const p = c.key.split('.');
                    assert.ok(Object.keys(schemaInfoAt(SCHEMA, p)).length, `${fn}: ${c.key} is a key of the schema`);
                    assert.ok(!ownerOf(p) || ownerOf(p)!.overlay, `${fn}: ${c.key} is edited in a row or an overlay`);
                } else if ('owner' in c) {
                    assert.ok(CONFIG_KEY_OWNERS.some((o) => o.id === c.owner), `${fn}: the owner ${c.owner}`);
                } else if ('quest' in c) {
                    const [id, field] = c.quest.split('.');
                    assert.ok(QUEST_SETTINGS.find((q) => q.id === id)?.fields.some((f) => f.name === field), `${fn}: ${c.quest}`);
                } else if ('external' in c) {
                    assert.ok(EXTERNAL_SETTINGS.some((e) => e.id === c.external), `${fn}: ${c.external} kept elsewhere`);
                } else if ('action' in c) {
                    assert.ok(actionsOffered.has(c.action) && CONFIG_EDITOR_STATUS_ACTIONS.includes(c.action), `${fn}: the button ${c.action}`);
                }
            }
        }
        // The listed functions are every configuration action the Status Page had and no longer has.
        const gone = Object.keys(CHECKLIST).filter((a) => !statusActions().includes(a));
        assert.ok(gone.length >= 20, `${gone.length} actions moved`);
        for (const a of CONFIG_EDITOR_STATUS_ACTIONS) { assert.ok(statusActions().includes(a), `${a}: still a host action of the Status Page, run by the editor`); }
    });

    test('SPTE-2: the Status Page', async (t) => {
        const html = getEmbeddedStatusHtml(await gatherStatusData());
        const dom = new JSDOM(`<body>${html}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Json;
        t.after(() => w.close());
        const posted: Json[] = [];
        w.vscode = { postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) };
        w.eval(getStatusPanelListenersScript());
        w.eval('attachStatusPanelListeners()');
        const doc = w.document;
        const titles = [...doc.querySelectorAll('.sp-section-title')].map((e: Json) => e.textContent.replace(/[▶▼]/g, '').trim());
        // (Extension build and Dart binaries show when their status is known: not under the test stub.)
        for (const status of ['Queue & Timer', 'AI Trail', 'CLI Server', 'Bridge', 'Configuration']) {
            assert.ok(titles.some((x: string) => x.endsWith(status)), `${status} stays`);
        }
        for (const m of MOVED_STATUS_SECTIONS) {
            assert.ok(!titles.some((x: string) => x.endsWith(m.title)), `${m.title}: no section on the page`);
            assert.equal(doc.getElementById(`sp-${m.id}-content`), null, `${m.id}: its content is gone`);
        }
        assert.ok(doc.querySelector('[data-mcp-card]'), 'the MCP server status stays');
        // The header button and one link per former section, each opening the editor at its section.
        posted.length = 0;
        doc.querySelector('.sp-header-actions [data-status-action="openConfigurationEditor"]').click();
        assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'openConfigurationEditor' });
        const links = [...doc.querySelectorAll('.sp-config-link')];
        assert.deepEqual(links.map((a: Json) => a.textContent), MOVED_STATUS_SECTIONS.map((m) => m.title));
        for (const m of MOVED_STATUS_SECTIONS) {
            assert.ok(isConfigEditorSection(m.editorSection), `${m.editorSection} is a section of the editor`);
            doc.querySelector(`.sp-config-link[data-section="${m.editorSection}"]`).click();
            assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'openConfigurationEditor', section: m.editorSection });
        }
    });

    test('SPTE-3: the entry points', async () => {
        stubbed.spies.clear();
        for (const m of MOVED_STATUS_SECTIONS) { await showStatusPageHandler(m.id); }
        assert.deepEqual(commands(), MOVED_STATUS_SECTIONS.map((m) => ['tomAi.configurationEditor', m.editorSection]), 'tomAi.statusPage <former section>');
        stubbed.spies.clear();
        await handleStatusAction('openConfigurationEditor', { section: 'compaction' });
        await handleStatusAction('openConfigurationEditor', {});
        await handleStatusAction('openExtensionTool', { toolId: 'telegram' });
        assert.deepEqual(commands(), [['tomAi.configurationEditor', 'compaction'], ['tomAi.configurationEditor'], ['tomAi.configurationEditor', 'quest-telegram']]);
        // The catalogue: no entry opens a section the page does not have.
        const runs: unknown[][] = [];
        for (const tool of EXTENSION_TOOLS.filter((x) => x.statusSection)) {
            assert.ok(!MOVED_STATUS_SECTIONS.some((m) => m.id === tool.statusSection), `${tool.id}: a section the Status Page still has`);
        }
        await openExtensionTool('assistPrompts', async (...a: unknown[]) => { runs.push(a); });
        assert.deepEqual(runs, [['tomAi.configurationEditor', 'assistPrompts']]);
        // The commandline wizard's Add executables.
        assert.match(read('src', 'handlers', 'commandline-handler.ts'), /executeCommand\('tomAi\.configurationEditor', 'executables'\)/);
        // Messages and tool descriptions name the editor, not a removed section of the Status Page.
        const names = MOVED_STATUS_SECTIONS.map((m) => m.title.replace(/[/—]/g, '.')).join('|');
        const stale = new RegExp(`Status Page(?:'s)?(?: \\(| → |, |: | )(?:${names})`);
        const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? (d.name === '__tests__' ? [] : walk(path.join(dir, d.name))) : [path.join(dir, d.name)]);
        const offenders = walk(path.join(EXT, 'src')).concat(walk(path.join(EXT, 'media')))
            .filter((f) => /\.(ts|js|json|html)$/.test(f) && !f.endsWith('statusPage-handler.ts'))
            .filter((f) => stale.test(fs.readFileSync(f, 'utf8')))
            .map((f) => path.relative(EXT, f));
        assert.deepEqual(offenders, []);
    });

    test('SPTE-4: the editor', (t) => {
        // The choices and section buttons.
        const extras = configEditorExtras({
            config: { compaction: { templates: [{ id: 'c1', name: 'C one' }], compactionTemplateId: 'c1' } },
            modelChoices: [{ value: 'anthropic:a', label: 'A' }],
            uses: { assist: [], todoButtons: [] },
            telegramPolling: true,
        });
        assert.deepEqual(extras.choices['compaction.compactionTemplateId'], [{ value: 'c1', label: 'C one' }]);
        assert.deepEqual(extras.choices['compaction.compactionModel'], [{ value: 'anthropic:a', label: 'A' }]);
        assert.deepEqual(extras.actions['quest-telegram'].map((a) => a.action), ['stopTelegram', 'testTelegram'], 'the bot polls: Stop');
        assert.deepEqual(extras.actions.compaction.find((a) => a.action === 'deleteCompactionTemplate')?.params, { itemId: 'c1' });
        for (const id of Object.keys(extras.actions)) { assert.ok(isConfigEditorSection(id), `${id} is a section of the editor`); }
        // In the state: a select of choices, the section's buttons.
        const layers: ConfigLayer[] = [{ kind: 'root', label: 'Root', file: '/r.json', exists: true, writable: true, content: {} }];
        const state = buildConfigEditorState({ layers, views: describeConfig(layers, SCHEMA), schema: SCHEMA, extras, reveal: 'compaction' });
        const compaction = state.sections.find((s) => s.id === 'compaction')!;
        assert.deepEqual(compaction.actions?.map((a) => a.action).slice(0, 2), ['runCompactionDryRun', 'editCompactionTemplate']);
        assert.deepEqual(compaction.keys.find((k) => k.key === 'compaction.compactionModel')?.choices, [{ value: 'anthropic:a', label: 'A' }]);
        assert.equal(state.reveal, 'compaction');
        // The page: the select, a button posting its action, the section unfolded and outlined.
        const html = read('media', 'configEditor', 'index.html');
        const w = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' }).window as Json;
        t.after(() => w.close());
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(read('media', 'shared', 'configSubEditors.js'));
        w.eval(read('media', 'configEditor', 'main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: state }));
        const doc = w.document;
        const section = doc.querySelector('details.section[data-section="compaction"]');
        assert.equal(section.open, true);
        assert.ok(section.classList.contains('revealed'), 'opened at it');
        const select = doc.querySelector('.key-row[data-key="compaction.compactionModel"] select.value');
        assert.deepEqual([...select.options].map((o: Json) => o.textContent), ['(none: the default)', 'A']);
        posted.length = 0;
        section.querySelector('[data-action="statusAction"]').click();
        assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'runCompactionDryRun', params: { settings: {} } });
        // The host: only the editor's actions run.
        const ran: Array<[string, Json]> = [];
        const errors: string[] = [];
        const model: ConfigEditorModel = {
            layers: () => layers, describe: () => describeConfig(layers, SCHEMA), schema: () => SCHEMA, standalone: () => false, write: () => {},
            statusAction: async (action, message) => { ran.push([action, message]); },
        };
        const host: ConfigEditorHost = { post: (m) => { if (m.type === 'error') { errors.push(m.message); } }, getTarget: () => 'root', setTarget: () => {}, runCommand: () => {} };
        handleConfigEditorMessage({ type: 'statusAction', action: 'testTelegram', params: {} }, model, host);
        handleConfigEditorMessage({ type: 'statusAction', action: 'reloadWindow', params: {} }, model, host);
        assert.deepEqual(ran, [['testTelegram', { type: 'statusAction', action: 'testTelegram' }]]);
        assert.match(errors.pop() ?? '', /not an action of the editor: reloadWindow/);
        // Every section the editor names exists.
        assert.ok(CONFIG_EDITOR_SECTIONS.every((s) => isConfigEditorSection(s.id)));
    });
});
