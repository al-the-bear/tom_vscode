/**
 * Every registered tool, called once through the standalone MCP server (qrf1).
 *
 * The server is the one the extension starts (buildToolMcpServer over the tool
 * set resolveEffectiveMcpTools serves an authenticated client: every tool in
 * ALL_SHARED_TOOLS), started in-process with the vscode stub and called by a
 * real MCP Client over an in-memory transport. The tools run their real
 * executors — the code the chat panels run in-process.
 *
 * The test mode is a SANDBOX: the workspace is a throwaway copy of a small
 * fixture workspace (a git repository with no remote, a quest with todos, a
 * spec, guidelines), HOME points into the sandbox, and outgoing HTTP is
 * refused, so writes are real but land in the sandbox and nothing leaves the
 * machine.
 *
 *   MA-1 the server lists every registered tool, its resources and prompts
 *   MA-2 every registered tool is called with a representative input and answers (a result or a tool error,
 *        never a hang or a protocol failure); the per-tool outcome is reported
 *   MA-3 the sandbox holds: a write tool's write lands in the sandbox, and after every tool ran, nothing
 *        changed outside it — the extension's repository and HOME are as they were, no request left
 *   MA-4 a handful of tools are checked for the RIGHT answer, not just an answer: a read sees the fixture, a
 *        write is read back, git sees its own commit
 *   MA-5 the process store (through tomAi_setProcessState) records the iteration of the step it leaves:
 *        a step entered again continues at its next iteration, and the state file holds the record
 *   MA-6 tomAi_addQueueItem's default (deferSend) creates a staged item, which auto-send leaves alone;
 *        deferSend: false creates a pending one — against the real queue manager
 *   MA-8 the tools that need what a window provides do their work in the sandbox: an issue tracker in a file
 *        (issues and tests), the tool trail of the run (past-tool access), a sub-agent spawner, a Tom AI Chat
 *        todo session, a task and a launch configuration, a notebook, and a language server's answers (symbols,
 *        definitions, references, a code action, a rename), the window's output channels — each read back
 *   MA-9 an item queued on a direct-API profile whose key variable is unset is queued with a `warning` naming
 *        the stages it affects; on the Agent SDK profile, or with the key set, there is none — the real manager;
 *        the profile pickers' list marks that profile as having no API key
 *   MA-10 an item queued with a session is listed by tomAi_listQueue with that session — the live projection
 *        of the real manager's item, which once left the field out
 *   MA-11 a send that fails because the direct transport has no key goes to `error` at once — not `retry` —
 *        with the cause and the fix, auto-send stays on, the user is told once; any other failure still retries
 *   MA-12 an item whose main prompt is a `prefix*` walk with nothing to walk over (no todo of the prefix, or only
 *        completed / cancelled / the user's own; an in-progress one is work: a walk runs a stale claim) is held in `error` at once, its reason in `warning`; setting its
 *        status checks again, a pre-prompt (which may create the todos) stages it again; blocked todos count as work;
 *        an item queued with pre-prompts is not judged
 *   MA-13 (qrfix10) a merged plain Markdown team review through the server: tomAi_specAnnotations lists its
 *        conflict (base, alternatives with members) and the members' individual answers, tomAi_mdQuestions the
 *        individual answers too
 *   MA-0 before the stores start: a queue tool answers the error, not `ok` — tomAi_removeQueueItem answered
 *        `ok` and left a rejection unhandled (found by this suite)
 */

/* eslint-disable @typescript-eslint/naming-convention -- the input and answer tables are keyed by tool name */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// ---------------------------------------------------------------------------
// The sandbox — set up before any extension module is loaded, so every path
// a module computes at load time (HOME, the workspace root) is the sandbox's.
// ---------------------------------------------------------------------------

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-all-tools-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const REAL_HOME = os.homedir();
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const AI_BUILD = path.resolve(EXT_ROOT, '..', '..', 'ai_build');
const QUEST = 'demo';
const TODO_FILE = `todos.${QUEST}.todo.yaml`;
/** The todo the process tools work on (MA-2 creates it; tomAi_startProcess starts flow on it). */
const MCP_PROCESS_TODO = 'mcpproc1_aaaa-flow';
const SPEC = 'specs/meridian.tomspecs.yaml';
const FR = 'SBP/introductionAndScope/requirements/functionalRequirements';
const ISSUE_REPO = 'sandbox/issues';
const TEST_REPO = 'sandbox/tests';
const NO_SUCH_KEY = 'MCP_ALL_TOOLS_NO_SUCH_KEY';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function seedFixture(): void {
    fs.mkdirSync(HOME, { recursive: true });
    put('README.md', '# Demo workspace\n\nThe fixture of the all-tools MCP test.\n');
    put('src/greeting.ts', 'export function greet(name: string): string {\n    return `hello ${name}`;\n}\n');
    put('notes/plain.md', '# Notes\n\nalpha beta gamma\n');
    // A merged plain Markdown team review: a conflict and a question with individual answers.
    put('notes/merged-review.md', [
        '# Limits', '', 'The limit is 100 EUR.', '',
        '> ⚖️ **X-1 — Conflicting changes:** Limits, paragraph 0',
        '> - (base) The limit is 100 EUR.', '> - (a) **alice:** The limit is 200 EUR.', '> - (b) **bob:** The limit is 300 EUR.',
        '>', '> **Decision:**', '',
        '> **❓ Q-1 — Currency:** EUR only?', '> - **(a)** yes', '> - (b) also CHF', '>',
        '> **Answer (alice):** (a)', '> **Answer (bob):** (b)', '>', '> **Answer:**', '',
    ].join('\n'));
    put('notebook.ipynb', JSON.stringify({ cells: [{ cell_type: 'code', source: 'print(1)', metadata: {}, outputs: [], execution_count: null }], metadata: {}, nbformat: 4, nbformat_minor: 5 }));
    put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Quest Overview: Demo\n\n**Quest ID:** demo\n');
    // A second quest, for tomAi_sendItemToQuest.
    put('_ai/quests/other/overview.other.md', '# Quest Overview: Other\n\n**Quest ID:** other\n');
    put(`_ai/quests/${QUEST}/${TODO_FILE}`, [
        'todos:',
        '  - id: demo1_aaaa-first',
        '    title: The first todo',
        '    description: A todo the tools read, move and archive.',
        '    status: not-started',
        '    priority: medium',
        '  - id: demo2_aaaa-done',
        '    title: A completed todo',
        '    description: Archived by the test.',
        '    status: completed',
        '    priority: low',
        '',
    ].join('\n'));
    // The root's repository manifest, for tomAi_listRepositories (the sandbox is a standalone root).
    put('repos.yaml', [
        'version: 1',
        'root: {url: git@github.com:sandbox/ws.git, branch: main}',
        'repos:',
        '  - {path: pkg, url: git@github.com:sandbox/pkg.git, kind: code, branch: main}',
        '  - {path: vendor/lib, url: https://github.com/sandbox/lib.git, kind: upstream, pin: 0123456789abcdef0123456789abcdef01234567}',
        '',
    ].join('\n'));
    put('_copilot_guidelines/index.md', '# Guidelines\n\nThe fixture guidelines.\n');
    put('pkg/_copilot_guidelines/index.md', '# Package guidelines\n');
    put('notes/doc.md', '<!-- docspec: none -->\n# <!--[notes]--> Notes\n\nalpha beta\n\n## <!--[more]--> More\n\ngamma\n');
    // One Anthropic profile on the direct API, one (the default) on the Agent SDK; the direct key variable is
    // one no machine sets, so the queue's missing-key check has something to find (MA-9).
    put('.tom/tom_vscode_extension.json', JSON.stringify({ anthropic: {
        apiKeyEnvVar: NO_SUCH_KEY,
        profiles: [{ id: 'direct-p', configurationId: 'direct-c' }, { id: 'sdk-p', configurationId: 'sdk-c', isDefault: true }],
        configurations: [{ id: 'direct-c', model: 'claude-sonnet-4-6', transport: 'direct' }, { id: 'sdk-c', model: 'claude-sonnet-4-6', transport: 'agentSdk' }],
    } }, null, 2) + '\n');
    put(`${QUEST}.code-workspace`, '{ "folders": [{ "path": "." }] }\n');
    put('_ai/processes/flow/flow.process.yaml', [
        'id: flow', 'name: Flow', 'phases:', '  - id: build', '    steps:', '      - id: code', '      - id: review',
        '        repeatable: true', '    gate:', '      id: gate', '',
    ].join('\n'));
    put('_ai/processes/flow/flow.md', '# Flow\n\nBuild, then review.\n');
    put(SPEC, fs.readFileSync(path.join(AI_BUILD, 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.yaml'), 'utf8'));
    git(WS, 'init', '-q');
    git(WS, 'config', 'user.email', 'mcp-test@example.invalid');
    git(WS, 'config', 'user.name', 'mcp test');
    git(WS, 'config', 'commit.gpgsign', 'false');
    git(WS, 'add', '.');
    git(WS, 'commit', '-qm', 'fixture');
}
seedFixture();
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

// Outgoing HTTP is refused: a tool that would leave the machine gets an error instead.
const refusedRequests: string[] = [];
function refuse(scheme: string) {
    return (...args: unknown[]): never => {
        const a = args[0] as { hostname?: string; host?: string } | string | URL;
        refusedRequests.push(`${scheme} ${typeof a === 'string' || a instanceof URL ? String(a) : (a.hostname ?? a.host ?? '?')}`);
        throw new Error('network access is refused in the MCP test sandbox');
    };
}
// The module objects themselves (an `import * as` namespace is read-only); every importer reads through them.
// eslint-disable-next-line @typescript-eslint/no-require-imports
for (const scheme of ['http', 'https']) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(scheme) as Record<string, unknown>;
    mod.request = refuse(scheme);
    mod.get = refuse(scheme);
}
globalThis.fetch = (async (input: unknown) => refuse('fetch')(String(input))) as unknown as typeof fetch;

// Every path the tools write through fs, recorded so MA-3 can show it is in the sandbox.
const writes: string[] = [];
function recordWrites(): void {
    const record = (p: unknown): void => {
        if (typeof p === 'string') { writes.push(path.resolve(p)); } else if (p instanceof URL) { writes.push(p.pathname); }
    };
    const one = ['writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'createWriteStream', 'truncateSync'];
    const two = ['renameSync', 'copyFileSync', 'cpSync', 'symlinkSync'];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const target = require('fs') as Record<string, (...a: unknown[]) => unknown>;
    const wrap = (obj: Record<string, (...a: unknown[]) => unknown>, name: string, both: boolean): void => {
        const orig = obj[name];
        if (typeof orig !== 'function') { return; }
        obj[name] = function (this: unknown, ...a: unknown[]) { record(a[0]); if (both) { record(a[1]); } return orig.apply(this, a); };
    };
    for (const n of one) { wrap(target, n, false); }
    for (const n of two) { wrap(target, n, true); }
    for (const n of ['writeFile', 'appendFile', 'mkdir', 'unlink', 'rm', 'rmdir', 'truncate']) { wrap(target, n, false); }
    for (const n of ['rename', 'copyFile', 'cp', 'symlink']) { wrap(target, n, true); }
    const promises = target.promises as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const n of ['writeFile', 'appendFile', 'mkdir', 'unlink', 'rm', 'rmdir', 'truncate']) { wrap(promises, n, false); }
    for (const n of ['rename', 'copyFile', 'cp', 'symlink']) { wrap(promises, n, true); }
}

import { installVscodeStub, StubPosition, StubRange, StubWorkspaceEdit } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
// The window has the quest's workspace file open, as the extension does.
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { buildToolMcpServer, resolveEffectiveMcpTools, type McpToolTrailSink } from '../../handlers/mcpServer-handler.js';
import { registerIssueProvider, type IssueComment, type IssueItem, type IssueProvider } from '../../services/issueProvider.js';
import { ToolTrail, setActiveToolTrail } from '../../services/tool-trail.js';
import { registerSubagentSpawner } from '../planning-tools.js';
import { ALL_SHARED_TOOLS } from '../tool-executors.js';
import type { ResolvedMcpServerSettings } from '../../utils/sendToChatConfig.js';
import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { SessionTodoStore } from '../../managers/sessionTodoStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TrailService } from '../../services/trailService.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { answersDir, configureAnswersStore } from '../../services/userAnswersStore.js';
import { readAnswers } from '../../utils/userAnswers.js';
import { setExtensionLogUri } from '../../utils/outputChannelLogs.js';
import { loadSendToChatConfig } from '../../utils/sendToChatConfig.js';
import { ANTHROPIC_CLIENT_UNAVAILABLE, profileKeyStates } from '../../utils/anthropicApiKeyCheck.js';
import { registerLiveHostPorts } from '../../handlers/hostPortsLive.js';
// The live tools and services reach the handlers through their ports (services/hostPorts.ts, tools/toolPorts.ts).
registerLiveHostPorts();

const KEY_ENV = 'TOM_MCP_ALL_TOOLS_KEY';
const env = { [KEY_ENV]: 'all-tools-secret' };
const settings: ResolvedMcpServerSettings = {
    enabled: true, host: '127.0.0.1', basePort: 19930, apiKeyEnv: KEY_ENV,
    allowWriteWithoutAuth: false, keylessNetworks: [], toolsEnabled: true, enabledTools: [],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
interface Outcome { tool: string; ok: boolean; ms: number; text: string }

/** A call that does not answer in this time is a hang, and fails MA-2. */
const CALL_TIMEOUT_MS = 8000;

/**
 * The input each tool is called with. A tool not named here gets one built
 * from its schema's required fields. These name real things of the fixture,
 * and keep the tools that would wait for a person, start something or leave
 * the machine short and inside the sandbox.
 */
type Input = Json | ((prev: Record<string, Json>) => Json);

/** The first value of one of `keys` anywhere in an earlier answer: the id a create returned. */
function find(answer: Json, ...keys: string[]): Json {
    if (answer === null || typeof answer !== 'object') { return undefined; }
    for (const k of keys) { if (answer[k] !== undefined && typeof answer[k] !== 'object') { return answer[k]; } }
    for (const v of Object.values(answer)) {
        const hit = find(v, ...keys);
        if (hit !== undefined) { return hit; }
    }
    return undefined;
}

function inputs(): Record<string, Input> {
    const todo = (id: string) => ({ questId: QUEST, todoId: id });
    const queued = (p: Record<string, Json>) => find(p.tomAi_addQueueItem, 'id');
    const followUp = (p: Record<string, Json>) => find(p.tomAi_addQueueFollowUp?.followUps ?? p.tomAi_addQueueFollowUp, 'followUpId', 'id');
    const timed = (p: Record<string, Json>) => find(p.tomAi_addTimedRequest, 'id', 'entryId');
    const sessionTodo = (p: Record<string, Json>) => find(p.tomAi_addSessionTodo, 'id');
    const handle = (p: Record<string, Json>) => find(p.tomAi_runCommandStream, 'handle');
    return {
        tomAi_addQueueItem: { text: 'a prompt queued by the MCP test' },
        tomAi_addQueueFollowUp: (p: Record<string, Json>) => ({ queueItemId: queued(p), text: 'a follow-up' }),
        tomAi_addQueuePrePrompt: (p: Record<string, Json>) => ({ queueItemId: queued(p), text: 'a pre-prompt' }),
        tomAi_updateQueuePrePrompt: (p: Record<string, Json>) => ({ queueItemId: queued(p), index: 0, text: 'the pre-prompt, changed' }),
        tomAi_removeQueuePrePrompt: (p: Record<string, Json>) => ({ queueItemId: queued(p), index: 0 }),
        tomAi_updateQueueItem: (p: Record<string, Json>) => ({ queueItemId: queued(p), text: 'the queued prompt, changed' }),
        tomAi_setQueueItemStatus: (p: Record<string, Json>) => ({ queueItemId: queued(p), status: 'staged' }),
        tomAi_updateQueueFollowUp: (p: Record<string, Json>) => ({ queueItemId: queued(p), followUpId: followUp(p), text: 'the follow-up, changed' }),
        tomAi_removeQueueFollowUp: (p: Record<string, Json>) => ({ queueItemId: queued(p), followUpId: followUp(p) }),
        tomAi_removeQueueItem: (p: Record<string, Json>) => ({ queueItemId: queued(p) }),
        tomAi_sendQueuedPrompt: { queueItemId: 'no-such-item' },
        tomAi_getQuestWindowStatus: { quest: 'other', includeGone: true },
        tomAi_sendItemToQuest: { quest: 'other', text: 'sent by the MCP test', doneNotificationPrompt: 'tell ${senderQuest}: ${itemOutcome}' },
        tomAi_resendQueueItem: { queueItemId: 'no-such-item' },
        tomAi_addTimedRequest: { text: 'a timed prompt from the MCP test', intervalMinutes: 60 },
        tomAi_updateTimedRequest: (p: Record<string, Json>) => ({ entryId: timed(p), patch: { intervalMinutes: 90 } }),
        tomAi_removeTimedRequest: (p: Record<string, Json>) => ({ entryId: timed(p) }),
        tomAi_createPromptTemplate: { name: 'mcp-test', template: 'Sandbox: ${originalPrompt}' },
        tomAi_updatePromptTemplate: { name: 'mcp-test', template: 'Sandbox, changed: ${originalPrompt}' },
        tomAi_deletePromptTemplate: { name: 'mcp-test' },
        tomAi_addSessionTodo: { title: 'a session todo from the MCP test' },
        tomAi_updateSessionTodo: (p: Record<string, Json>) => ({ id: sessionTodo(p), status: 'done' }),
        tomAi_deleteSessionTodo: (p: Record<string, Json>) => ({ id: sessionTodo(p) }),
        tomAi_readCommandOutput: (p: Record<string, Json>) => ({ handle: handle(p), since: 'all' }),
        tomAi_killCommand: (p: Record<string, Json>) => ({ handle: handle(p) }),
        tomAi_readFile: { filePath: 'README.md' },
        tomAi_listDirectory: { dirPath: '.' },
        tomAi_findFiles: { pattern: '**/*.md' },
        tomAi_findTextInFiles: { searchText: 'alpha' },
        tomAi_createFile: { filePath: 'created/by-test.md', content: 'written by the MCP test\n' },
        tomAi_editFile: { filePath: 'notes/plain.md', oldText: 'alpha', newText: 'ALPHA' },
        tomAi_multiEditFile: { edits: [{ filePath: 'notes/plain.md', oldText: 'gamma', newText: 'GAMMA' }] },
        tomAi_moveFile: { from: 'created/by-test.md', to: 'created/moved.md' },
        tomAi_deleteFile: { path: 'created/moved.md' },
        tomAi_applyEdit: { operations: [
            { op: 'createFile', filePath: 'created/applied.md' },
            { op: 'insert', filePath: 'created/applied.md', position: { line: 1, character: 1 }, text: 'applied\n' },
        ] },
        tomAi_openFile: { filePath: 'README.md', line: 1 },
        tomAi_gotoDefinition: { filePath: 'src/greeting.ts', line: 1, character: 17 },
        tomAi_applyCodeAction: (p: Record<string, Json>) => ({ actionId: find(p.tomAi_getCodeActionsCached, 'actionId') }),
        tomAi_findReferences: { filePath: 'src/greeting.ts', line: 1, character: 17 },
        tomAi_getCodeActions: { filePath: 'src/greeting.ts', startLine: 1, startCharacter: 1 },
        tomAi_getCodeActionsCached: { filePath: 'src/greeting.ts', startLine: 1, startCharacter: 1 },
        tomAi_rename: { filePath: 'src/greeting.ts', line: 1, character: 17, newName: 'welcome' },
        tomAi_findSymbol: { query: 'greet' },
        tomAi_getPromptPair: { index: 0 },
        tomAi_listCommands: { filter: 'editor' },
        tomAi_runCommand: { command: 'echo sandbox' },
        tomAi_runCommandStream: { command: 'echo streamed' },
        tomAi_gitRead: { subcommand: 'log', args: ['--oneline', '-n', '3'] },
        tomAi_gitShow: { ref: 'HEAD' },
        tomAi_gitWrite: { subcommand: 'commit', args: ['--allow-empty', '-qm', 'written by the MCP test'] },
        tomAi_askUser: { questions: ['Is this the sandbox?'] },
        tomAi_askUserPicker: { items: ['yes', 'no'] },
        tomAi_notifyUser: { message: 'from the MCP test', channel: 'vscode' },
        tomAi_answerUser: { title: 'Is this the sandbox?', answer: 'Yes: **the sandbox**.', suggestedPrompts: [{ text: 'Go on in the sandbox' }] },
        tomAi_waitFor: { reason: 'the MCP test waits a moment', minutes: 0.002 },
        tomAi_readyForReload: { note: 'the MCP test: outside a round it answers at once' },
        tomAi_fetchWebpage: { url: 'https://example.invalid/' },
        tomAi_webSearch: { query: 'sandbox' },
        tomAi_spawnSubagent: { prompt: 'Summarise the sandbox.', maxRounds: 1 },
        tomAi_listIssues: { repoId: ISSUE_REPO },
        tomAi_getIssue: { repoId: ISSUE_REPO, issueNumber: 1 },
        tomAi_listIssueComments: { repoId: ISSUE_REPO, issueNumber: 1 },
        tomAi_createIssue: { repoId: ISSUE_REPO, title: 'Filed by the MCP test', body: 'in the sandbox' },
        tomAi_addIssueComment: { repoId: ISSUE_REPO, issueNumber: 1, body: 'A comment from the MCP test.' },
        tomAi_setIssueStatus: { repoId: ISSUE_REPO, issueNumber: 1, status: 'closed' },
        tomAi_toggleIssueLabel: { repoId: ISSUE_REPO, issueNumber: 1, label: 'bug' },
        tomAi_listTests: { repoId: TEST_REPO },
        tomAi_getTest: { repoId: TEST_REPO, issueNumber: 1 },
        tomAi_listTestComments: { repoId: TEST_REPO, issueNumber: 1 },
        tomAi_createTest: { repoId: TEST_REPO, title: 'Flaky: filed by the MCP test' },
        tomAi_addTestComment: { repoId: TEST_REPO, issueNumber: 1, body: 'Seen again.' },
        tomAi_setTestStatus: { repoId: TEST_REPO, issueNumber: 1, status: 'closed' },
        tomAi_toggleTestLabel: { repoId: TEST_REPO, issueNumber: 1, label: 'flaky' },
        tomAi_listPastToolCalls: { limit: 200 },
        tomAi_searchPastToolResults: { pattern: 'Demo workspace' },
        tomAi_readPastToolResult: (p: Record<string, Json>) => ({ key: (p.tomAi_listPastToolCalls?.entries ?? []).find((e: Json) => e.toolName === 'tomAi_readFile')?.key }),
        tomAi_listQuestTodos: { questId: QUEST },
        tomAi_getQuestTodo: todo('demo1_aaaa-first'),
        tomAi_getCombinedTodos: { questId: QUEST },
        tomAi_createQuestTodo: { questId: QUEST, todo: { id: 'demo3_aaaa-created', title: 'Created', description: 'by the test', status: 'not-started' } },
        tomAi_updateQuestTodo: { ...todo('demo3_aaaa-created'), updates: { priority: 'high' } },
        tomAi_moveQuestTodo: { ...todo('demo3_aaaa-created'), targetFile: `topic.${QUEST}.todo.yaml` },
        tomAi_deleteQuestTodo: todo('demo3_aaaa-created'),
        tomAi_archiveQuestTodos: { questId: QUEST, todoIds: ['demo2_aaaa-done'] },
        tomAi_deleteQuestTodos: { questId: QUEST, todoIds: ['demo1_aaaa-first'] },
        tomAi_transferTodos: { todoIds: ['demo1_aaaa-first'], sourceQuestId: QUEST, toWorkspace: true },
        tomAi_renameTodoPrefix: { questId: QUEST, from: 'demo', to: 'sample', dryRun: true },
        tomAi_renameQuestTodo: { questId: QUEST, todoId: 'demo1_aaaa-first', newId: 'sample1_aaaa-first', dryRun: true },
        tomAi_readProjectGuideline: { projectPath: 'pkg' },
        tomAi_listProjectGuidelines: { projectPath: 'pkg' },
        tomAi_searchProjectGuidelines: { projectPath: 'pkg', query: 'Package' },
        tomAi_searchGlobalGuidelines: { query: 'fixture' },
        tomAi_listDocuments: { category: 'guidelines' },
        tomAi_listRepositories: { kind: 'code' },
        tomAi_saveMemory: { content: 'a fact from the MCP test' },
        tomAi_updateMemory: { file: 'facts.md', heading: 'Test', content: 'updated' },
        tomAi_forgetMemory: { file: 'facts.md', heading: 'Test' },
        tomAi_writeChatVariable: { variables: { mcpTest: 'yes' } },
        tomAi_setTimerEngineState: { activated: false },
        tomAi_readChatVariable: { key: 'mcpTest' },
        // A process runs on a todo (MA-2 creates it): started in the lane mcpRun, then moved and read by its todo.
        tomAi_startProcess: { todoId: MCP_PROCESS_TODO, process: 'flow', run: 'mcpRun' },
        tomAi_setProcessState: { todoId: MCP_PROCESS_TODO, step: 'code' },
        tomAi_getProcessState: { todoId: MCP_PROCESS_TODO, level: -1 },
        // Another lane, not selected; it runs no process of its own.
        tomAi_createProcessRun: { run: 'mcpRun2', select: false },
        // Reset Process of the todo's process: back to its first position (its declared variables cleared).
        tomAi_resetProcess: { mode: 'process', todoId: MCP_PROCESS_TODO },
        tomAi_deleteProcessRuns: { runs: ['mcpRun2'] },
        tomAi_getSubprocessRuns: { all: true },
        // The sandbox's flow lists no processes to start: the suggestion is refused, nothing starts.
        tomAi_suggestSubprocess: { suggestions: [{ process: 'flow', reason: 'asked by the MCP test' }] },
        tomAi_getProcess: { id: 'flow' },
        tomAi_readOutputChannel: { channel: 'Tom Prompt Queue', grep: 'sandbox' },
        tomAi_notebookEdit: { filePath: 'notebook.ipynb', operations: [{ op: 'insert', index: 0, cells: [{ kind: 'markdown', text: '# Written by the MCP test' }] }] },
        tomAi_notebookRun: { filePath: 'notebook.ipynb', runAll: true },
        tomAi_runTask: { name: 'build' },
        tomAi_runDebugConfig: { configName: 'Launch sandbox' },
        tomAi_runVscodeCommand: { command: 'workbench.action.files.save' },
        tomAi_runVscodeCommandTyped: { command: 'workbench.action.files.save', args: [] },
        tomAi_docspecsOutline: { file: 'notes/doc.md' },
        tomAi_docspecsValidate: { file: 'notes/doc.md' },
        tomAi_docspecsGetSection: { file: 'notes/doc.md', sectionId: 'more' },
        tomAi_docspecsReplaceSection: { file: 'notes/doc.md', sectionId: 'more', body: 'delta, written by the MCP test' },
        tomAi_specListDocuments: { dir: 'specs' },
        tomAi_specOutline: { file: SPEC },
        tomAi_specValidate: { file: SPEC },
        tomAi_specRender: { file: SPEC, path: 'SBP/introductionAndScope' },
        tomAi_specReflect: { path: 'SBP' },
        tomAi_specSearch: { file: SPEC, text: 'order', pageSize: 1 },
        tomAi_specAnnotations: { file: SPEC },
        tomAi_mdQuestions: { file: 'notes/merged-review.md' },
        tomAi_specExtractAnswers: { file: SPEC },
        tomAi_specWriteAnswers: { file: SPEC, output: 'specs/answers.md' },
        // A team review round of a plain Markdown file: created, nobody has returned a copy yet.
        tomAi_specReviewRoundCreate: { file: 'notes/plain.md', review: 'notes/review', members: [{ memberId: 'alice', displayName: 'Alice', role: 'Owner' }, { memberId: 'bob', displayName: 'Bob', role: 'Developer' }] },
        tomAi_specReviewRoundStatus: { round: 'notes/review' },
        tomAi_specMergeReviews: { round: 'notes/review', dryRun: true },
        tomAi_specDecideConflicts: { file: 'notes/review/round-1/outbound/base/plain.md', decisions: { 'X-1': 'a' }, dryRun: true },
        tomAi_mdInsertQuestion: { file: 'notes/plain.md', question: { id: 'RQ-1', topic: 'scope', text: 'In scope?', options: ['(a) yes', '(b) no'], recommended: 'a' }, dryRun: true },
        tomAi_specGetSection: { file: SPEC, path: 'SBP' },
        tomAi_specSetHeadline: { file: SPEC, path: 'SBP/introductionAndScope', headline: 'Introduction (by the MCP test)' },
        tomAi_specAddNode: { file: SPEC, parentPath: 'SBP/introductionAndScope/requirements/functionalRequirements', childSegment: 'FRE-REQU-LST', dryRun: true },
        tomAi_specApplyEdits: { file: SPEC, edits: [{ op: 'setHeadline', path: 'SBP/introductionAndScope', headline: 'Introduction' }], dryRun: true },
        tomAi_specSearchIterate: (p: Record<string, Json>) => ({ cursorId: p.tomAi_specSearch?.cursorId }),
        tomAi_specSetContent: { file: SPEC, path: 'SBP/content', text: 'Written by the MCP test.' },
        tomAi_specSetFormField: { file: SPEC, path: `${FR}/FRE-REQU-LST-1/FREP`, field: 'priority', value: 'could' },
        tomAi_specSetCodeSpec: { file: SPEC, path: `${FR}/FRE-REQU-LST-1`, codeSpec: 'CsMcpTest' },
        tomAi_specSetUnits: { file: SPEC, path: `${FR}/FRE-REQU-LST-1`, units: ['server'] },
        tomAi_specSetItemSectionId: { file: SPEC, itemPath: `${FR}/FRE-REQU-LST-1`, sectionId: 'FRE-REQU-MCP-TEST' },
        tomAi_specMoveListItem: { file: SPEC, itemPath: `${FR}/FRE-REQU-LST-1`, toIndex: 1 },
        tomAi_specRemoveListItem: { file: SPEC, itemPath: `${FR}/FRE-REQU-LST-2` },
        tomAi_specClearSection: { file: SPEC, path: 'SBP/introductionAndScope/summary/SYSCL' },
        tomAi_specInsertComment: { file: SPEC, path: 'SBP/content', afterParagraph: 0, text: 'A comment from the MCP test.', author: 'mcp' },
        tomAi_specInsertQuestion: (p: Record<string, Json>) => ({
            file: SPEC, afterComment: find(p.tomAi_specInsertComment, 'id'),
            question: { id: 'BQ-9001', topic: 'Sandbox', text: 'Is this the sandbox?', options: ['(a) yes', '(b) no'], recommended: 'a' },
        }),
        tomAi_specSetAnswer: { file: SPEC, questionId: 'BQ-9001', answer: '(a) because it is' },
        tomAi_specEditComment: (p: Record<string, Json>) => ({ file: SPEC, commentId: find(p.tomAi_specInsertComment, 'id'), text: 'The comment, edited.' }),
        tomAi_specAssignCommentIds: { file: SPEC },
        tomAi_specResolveAnnotation: { file: SPEC, id: 'BQ-9001' },
        tomAi_specCommentChange: { file: SPEC, markId: 'M-1', text: 'A comment on a change from the MCP test.' },
        tomAi_specEditMarkComment: { file: SPEC, markId: 'M-1', text: 'An inline comment, edited by the MCP test.' },
        tomAi_specDecideMarks: { file: SPEC, all: 'accept' },
        tomAi_specRemoveAllAnnotations: { file: SPEC },
        tomAi_describeTool: { name: 'tomAi_createQuestTodo' },
        tomAi_specCodeSpecsGate: { file: SPEC },
        tomAi_specCodeSpecsRouting: { file: SPEC, limit: 5 },
        tomAi_specCodeSpecsExtract: { file: SPEC },
        tomAi_specCodeSpecsStatus: { file: SPEC, questId: QUEST },
        tomAi_specCodeSpecsWriteExtracts: { file: SPEC },
        tomAi_specCodeSpecsVerdicts: { file: SPEC },
        tomAi_specCodeSpecsSetVerdict: { file: SPEC, area: 'CE-EN', verdict: 'sufficient', note: 'set by the MCP test' },
        tomAi_specCodeSpecsPlanTodos: { questId: QUEST, file: SPEC, dryRun: true },
        tomAi_specCodeSpecsQueryExtracts: { file: SPEC },
        tomAi_specCodeSpecsTrace: { file: SPEC, specPath: 'SBP/introductionAndScope' },
        tomAi_specCodeSpecsStepContext: { file: SPEC, step: 1 },
        tomAi_specCodeSpecsValidate: { shared: 'specs/none_codespec_shared' },
        tomAi_specCodeSpecsMap: { file: 'specs/none.tomspecs.yaml', out: 'specs/mapped', dryRun: true },
        tomAi_specConvert: { file: SPEC, target: 'specs/meridian.md' },
        // The process checks (bundled tomspecs :spec-*): the sandbox has no checks/ data, so authorization and
        // coverage answer the usage error naming it; the import is a dry run on the rendition specConvert wrote.
        tomAi_specRequiredFields: { file: SPEC },
        tomAi_specFeatureRegister: { file: SPEC },
        tomAi_specBlueprintCoverage: { file: SPEC },
        tomAi_specQuestionRegister: { file: SPEC, index: 'notes/doc.md' },
        tomAi_specProjectIdeaCoverage: { projectIdea: 'notes/doc.md', file: SPEC },
        tomAi_specAuthorizationCheck: { file: SPEC },
        tomAi_specCoverage: { sample: SPEC, file: SPEC },
        tomAi_specImportAnswers: { file: SPEC, rendition: 'specs/meridian.md', dryRun: true },
        tomAi_specFillFrem: { file: SPEC, dryRun: true },
        tomAi_specStatus: { specRoot: 'specs' },
        // The document set of the one sandbox document: its own findings, every pair not started.
        tomAi_specSyncReport: { files: [SPEC] },
        // The identifiers the sandbox document's texts name (warnings only, exit 0).
        tomAi_specTextReferences: { files: [SPEC] },
        // The impact walk of the one sandbox document: every other root absent; the answer only, no `out`.
        tomAi_specImpactWalk: { files: [SPEC], roots: ['SBP'], limit: 5 },
        // The document-set writes as dry runs on the one sandbox document: nothing is written.
        tomAi_specBackfill: { files: [SPEC], dryRun: true },
        tomAi_specPrefill: { files: [SPEC], root: 'RSP', target: 'specs/meridian.rsp.tomspecs.yaml', dryRun: true },
        tomAi_specDeriveFields: { file: SPEC, dryRun: true },
        tomAi_specRenameId: { files: [SPEC], from: 'NO-SUCH-ID', to: 'NO-SUCH-ID-2', dryRun: true },
        tomAi_specNormalize: { files: [SPEC], dryRun: true },
        // The release tools: the sandbox quest records no product, so each answers its refusal before running.
        tomAi_createReleaseFolder: { version: '1.0.0', kind: 'initial', dryRun: true },
        tomAi_specRoundEnd: { release: '1.1.0', fromCommit: 'HEAD', dryRun: true },
        tomAi_specDiff: { from: { release: '1.0.0' }, to: { release: '1.1.0' } },
        tomAi_releaseImpact: { release: '1.1.0' },
        tomAi_releaseReport: { release: '1.1.0', dryRun: true },
        // The release-wide tools (10_rcy1): no product in the sandbox quest, so each refuses before it runs or asks.
        tomAi_checkSyncPoints: { release: '1.1.0' },
        tomAi_consolidate: { product: 'app' },
        tomAi_majorBaseline: { release: '2.0.0', dryRun: true },
        tomAi_specTrace: { release: '1.1.0', item: 'CHI-ITEM-1' },
        tomAi_releaseNotes: { release: '1.1.0' },
        tomAi_releaseView: { release: '1.1.0' },
        tomAi_defectCheck: { release: '1.1.0', check: 'derivation' },
        tomAi_defectRedGreen: { release: '1.1.0', item: 'CHI-ITEM-1', dryRun: true },
        tomAi_migrateSpecRoot: { product: 'app', dryRun: true },
        tomAi_specCreateDocument: { file: 'specs/new.tomspecs.yaml', root: 'SBP' },
        tomAi_createSession: { name: 'mcp-test' },
    };
}

/**
 * The tools that wait for a person are answered as a person would answer
 * them: the ask through the registry the webview and Telegram submit to, the
 * picker by accepting its first item. Each answerer is polled until it could
 * answer.
 */
const ANSWERS: Record<string, { answer: () => boolean; expect: RegExp }> = {
    tomAi_askUser: {
        answer: () => {
            const pending = AskUserRegistry.instance.getPending();
            return pending !== undefined && AskUserRegistry.instance.submit(pending.requestId, 'yes, the sandbox', 'vscode');
        },
        expect: /yes, the sandbox/,
    },
    tomAi_askUserPicker: {
        answer: () => {
            const picks = (vscodeStub.stub.window as { __quickPicks: Array<{ visible: boolean; __accept(): void }> }).__quickPicks;
            const open = picks.find((q) => q.visible);
            if (!open) { return false; }
            open.__accept();
            return true;
        },
        expect: /"value":\s*"yes"/,
    },
};

async function answerWhenAsked(answer: () => boolean): Promise<void> {
    for (let i = 0; i < 200; i++) {
        if (answer()) { return; }
        await new Promise((r) => setTimeout(r, 10));
    }
}

/** An input from a schema's required fields, for the tools `inputs()` does not name. */
function fromSchema(schema: Json): Json {
    const out: Json = {};
    for (const key of (schema?.required ?? []) as string[]) {
        const p = schema.properties?.[key] ?? {};
        const type = Array.isArray(p.type) ? p.type[0] : p.type;
        out[key] = p.enum ? p.enum[0]
            : type === 'number' || type === 'integer' ? 1
            : type === 'boolean' ? false
            : type === 'array' ? []
            : type === 'object' ? {}
            : 'x';
    }
    return out;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([
        p.finally(() => clearTimeout(timer)),
        new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what}: no answer in ${ms} ms`)), ms); }),
    ]);
}

function gitStatus(dir: string): string {
    try { return git(dir, 'status', '--porcelain', '--untracked-files=all'); } catch { return '(not a repository)'; }
}

/**
 * The extension's stores, started as activation starts them, on a context whose
 * storage lives in the sandbox — so the tools that keep their state there
 * (chat variables, session todos, the process position, the queue, timed
 * requests) run their real writes.
 */
const subscriptions: Array<{ dispose(): unknown }> = [];
// ---------------------------------------------------------------------------
// The sandbox workbench: what the window provides around the tools, stood in
// at VS Code's boundary so the tools' own code runs — an issue tracker kept in
// a file of the sandbox, the tool trail of an Anthropic session, a sub-agent
// spawner, a Tom AI Chat todo session, a task and a launch configuration that
// end at once, and the answers a language server gives.
// ---------------------------------------------------------------------------

/** An issue tracker in a file of the sandbox: every write lands there. */
class SandboxIssueProvider implements IssueProvider {
    readonly providerId = 'sandbox';
    readonly displayName = 'Sandbox issues';
    private readonly file = path.join(SANDBOX, 'issues.json');
    constructor() {
        const issue = (repo: string): IssueItem => this.item(repo, 1, 'The first one', 'seeded');
        this.save({ issues: { [ISSUE_REPO]: [issue(ISSUE_REPO)], [TEST_REPO]: [issue(TEST_REPO)] }, comments: {} });
    }
    private load(): { issues: Record<string, IssueItem[]>; comments: Record<string, IssueComment[]> } { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    private save(data: object): void { fs.writeFileSync(this.file, JSON.stringify(data, null, 1)); }
    private item(repo: string, n: number, title: string, body: string): IssueItem {
        const at = new Date().toISOString();
        return { id: `${repo}#${n}`, number: n, title, body, state: 'open', labels: [], author: { name: 'mcp', avatarUrl: '' }, createdAt: at, updatedAt: at, commentCount: 0, url: `sandbox://${repo}/${n}` };
    }
    private change(repo: string, n: number, fn: (i: IssueItem) => void): IssueItem {
        const data = this.load();
        const issue = (data.issues[repo] ?? []).find((i) => i.number === n);
        if (!issue) { throw new Error(`no issue ${repo}#${n}`); }
        fn(issue);
        this.save(data);
        return issue;
    }
    discoverRepos() { return [{ id: ISSUE_REPO, displayName: 'Sandbox issues' }]; }
    async listIssues(repo: string, state: string) { return (this.load().issues[repo] ?? []).filter((i) => state === 'all' || i.state === state); }
    async getIssue(repo: string, n: number) { return this.change(repo, n, () => undefined); }
    async createIssue(repo: string, title: string, body: string) {
        const data = this.load();
        const list = (data.issues[repo] ??= []);
        const issue = this.item(repo, list.length + 1, title, body);
        list.push(issue);
        this.save(data);
        return issue;
    }
    async addComment(repo: string, n: number, body: string) {
        const data = this.load();
        const at = new Date().toISOString();
        const comment: IssueComment = { id: `c${Date.now()}`, body, author: { name: 'mcp', avatarUrl: '' }, createdAt: at, updatedAt: at, url: '' };
        (data.comments[`${repo}#${n}`] ??= []).push(comment);
        const issue = data.issues[repo].find((i) => i.number === n)!;
        issue.commentCount += 1;
        this.save(data);
        return comment;
    }
    async listComments(repo: string, n: number) { return this.load().comments[`${repo}#${n}`] ?? []; }
    async changeStatus(repo: string, n: number, status: string) { return this.change(repo, n, (i) => { i.state = status; }); }
    async toggleLabel(repo: string, n: number, label: string) {
        return this.change(repo, n, (i) => { i.labels = i.labels.includes(label) ? i.labels.filter((l) => l !== label) : [...i.labels, label]; });
    }
}

/** The tool trail of an Anthropic session, fed by the server's trail sink. */
const toolTrail = new ToolTrail({ keepEntries: 400 });
const lastInput = new Map<string, Record<string, unknown>>();
const trailSink: McpToolTrailSink = {
    writeRequest: (r) => { lastInput.set(r.name, r.input); },
    writeAnswer: (r) => {
        const inputSummary = JSON.stringify(lastInput.get(r.name) ?? {}).slice(0, 120);
        toolTrail.add({ timestamp: new Date().toISOString().slice(11, 19), round: 1, toolName: r.name, inputSummary, result: r.result, durationMs: r.durationMs, error: r.error });
    },
};
const spawned: string[] = [];

function startWorkbench(): void {
    registerIssueProvider(new SandboxIssueProvider());
    setActiveToolTrail(toolTrail);
    registerSubagentSpawner(async (o) => { spawned.push(o.prompt); return { summary: `Summary of: ${o.prompt}`, rounds: 1, toolCalls: 0, stopReason: 'end_turn' }; });
    // The window's output channels as VS Code writes them: exthost/output_logging_<start>/<n>-<channel>.log.
    const outputRun = path.join(SANDBOX, 'exthost', 'output_logging_20261021T000000');
    fs.mkdirSync(outputRun, { recursive: true });
    fs.writeFileSync(path.join(outputRun, '12-Tom Prompt Queue.log'), 'queue started\nsent a prompt in the sandbox\n');
    setExtensionLogUri(path.join(SANDBOX, 'exthost', 'tom-ai-extension'));
    const stub = vscodeStub.stub as Record<string, Record<string, unknown>>;
    stub.tasks.__tasks = [{ name: 'build', source: 'Workspace', definition: { type: 'shell' }, scope: 2 }];
    // A language server's answers for src/greeting.ts: greet at line 0, characters 16–21.
    const uri = (stub.Uri.file as (p: string) => unknown)(path.join(WS, 'src/greeting.ts'));
    const greet = new StubRange(new StubPosition(0, 16), new StubPosition(0, 21));
    const rename = new StubWorkspaceEdit();
    rename.replace(uri as { fsPath: string }, greet, 'welcome');
    const fix = new StubWorkspaceEdit();
    fix.insert(uri as { fsPath: string }, new StubPosition(3, 0), '// checked by the MCP test\n');
    installVscodeStub({ commandResults: {
        'vscode.executeWorkspaceSymbolProvider': [{ name: 'greet', kind: 11, containerName: '', location: { uri, range: greet } }],
        'vscode.executeDefinitionProvider': [{ uri, range: greet }],
        'vscode.executeReferenceProvider': [{ uri, range: greet }, { uri, range: new StubRange(new StubPosition(2, 0), new StubPosition(2, 5)) }],
        'vscode.executeCodeActionProvider': [{ title: 'Add a checked-by comment', kind: { value: 'quickfix' }, isPreferred: true, edit: fix }],
        'vscode.executeDocumentRenameProvider': rename,
    } });
}

function startStores(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions,
        extensionPath: EXT_ROOT,
        extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' },
        storageUri: { fsPath: storage, scheme: 'file' },
        logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage,
        storagePath: storage,
        logPath: storage,
        globalState: memento(),
        workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    configureAnswersStore(path.join(SANDBOX, 'global-storage'), () => path.join(WS, '_ai'));
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    ProcessStateStore.init(context);
    SessionTodoStore.init(context);
    TrailService.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
}
function stopStores(): void {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
}

test('MA-0: without a running queue, removing an item is an error', async () => {
    const tool = ALL_SHARED_TOOLS.find((t) => t.name === 'tomAi_removeQueueItem')!;
    const answer = JSON.parse(String(await tool.execute({ queueItemId: 'q-1' } as never)));
    assert.equal(answer.ok, false);
    assert.match(answer.error, /not initialised/);
});

describe('every tool over MCP, in a sandbox', () => {
    let client: Client;
    let listed: Array<{ name: string; inputSchema: Json }>;
    const outcomes: Outcome[] = [];
    const repoBefore = gitStatus(EXT_ROOT);
    const headBefore = git(EXT_ROOT, 'rev-parse', 'HEAD');
    const answerOf = (tool: string): string => outcomes.find((o) => o.tool === tool)?.text ?? '';

    before(async () => {
        recordWrites();
        startStores();
        startWorkbench();
        const tools = resolveEffectiveMcpTools(settings, env[KEY_ENV], env);
        const { server } = buildToolMcpServer(tools, trailSink);
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await server.connect(serverTransport);
        client = new Client({ name: 'mcp-all-tools-test', version: '1.0.0' });
        await client.connect(clientTransport);
        listed = (await client.listTools()).tools as Array<{ name: string; inputSchema: Json }>;
    });

    after(async () => {
        await client?.close();
        stopStores();
        if (process.env.MCP_ALL_TOOLS_REPORT) {
            for (const o of outcomes) {
                process.stdout.write(`${o.ok ? 'ok ' : 'ERR'} ${String(o.ms).padStart(5)} ms  ${o.tool}  ${o.text.replace(/\s+/g, ' ').slice(0, 160)}\n`);
            }
        }
    });

    test('MA-1: every registered tool is listed, with resources and prompts', async () => {
        const names = new Set(listed.map((t) => t.name));
        const missing = ALL_SHARED_TOOLS.map((t) => t.name).filter((n) => !names.has(n));
        assert.deepEqual(missing, [], 'registered but not served');
        assert.equal(names.size, ALL_SHARED_TOOLS.length);
        const resources = await client.listResources();
        assert.ok(resources.resources.length > 0, 'resources');
        const prompts = await client.listPrompts();
        assert.ok(prompts.prompts.length > 0, 'prompts');
    });

    test('MA-2: every registered tool answers', async (t) => {
        // The process tools work on a run of their own: the `default` run runs no process. The window goes back to
        // `default` when the test ends, failed or not: the tests after it queue on `default` (MA-10 names its session
        // unqualified), and an assertion failing half-way must not leave the window on mcpRun.
        t.after(() => { ProcessStateStore.instance!.selectRun('default'); });
        const run = ProcessStateStore.instance!.createRun('mcpRun', undefined, 'user', true);
        assert.equal(run.ok, true, JSON.stringify(run));
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('../../managers/questTodoManager.js') as typeof import('../../managers/questTodoManager')).createTodoFromJson(QUEST, { id: MCP_PROCESS_TODO, title: 'The process todo', description: 'flow runs on it', status: 'in-progress', priority: 'medium' } as never);
        const given = inputs();
        const unknown = Object.keys(given).filter((n) => !listed.some((t) => t.name === n));
        assert.deepEqual(unknown, [], 'inputs for tools that are not registered');
        const hung: string[] = [];
        const prev: Record<string, Json> = {};
        // A tool that removes what another one created runs after everything else.
        const last = (n: string): boolean => /^tomAi_(remove|delete)[A-Z]/.test(n) || n === 'tomAi_killCommand';
        // The queue item is created (staged) before anything edits it; only a staged item is editable.
        const rank = (n: string): number => n === 'tomAi_addQueueItem' ? -1
            : n === 'tomAi_removeQueueItem' ? 2 : last(n) ? 1 : 0;
        const order = listed.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t.name) - rank(b.t.name) || a.i - b.i).map((x) => x.t);
        for (const tool of order) {
            const input = given[tool.name];
            const args = typeof input === 'function' ? input(prev) : input ?? fromSchema(tool.inputSchema);
            const start = Date.now();
            try {
                const call = client.callTool({ name: tool.name, arguments: args });
                if (ANSWERS[tool.name]) { await answerWhenAsked(ANSWERS[tool.name].answer); }
                const r = await withTimeout(call, CALL_TIMEOUT_MS, tool.name);
                const content = r.content as Array<{ type: string; text?: string }>;
                const text = content?.[0]?.text ?? '';
                try { prev[tool.name] = JSON.parse(text); } catch { prev[tool.name] = text; }
                outcomes.push({ tool: tool.name, ok: !r.isError, ms: Date.now() - start, text });
            } catch (err) {
                hung.push(`${tool.name}: ${(err as Error).message}`);
                outcomes.push({ tool: tool.name, ok: false, ms: Date.now() - start, text: `THREW ${(err as Error).message}` });
            }
        }
        assert.deepEqual(hung, [], 'a call that hung or failed at the protocol level');
        assert.equal(outcomes.length, ALL_SHARED_TOOLS.length);
    });

    test('MA-3: every write landed in the sandbox, nothing outside changed, nothing left the machine', () => {
        assert.ok(outcomes.length > 0, 'MA-2 ran first');
        const outside = [...new Set(writes)].filter((w) => w !== SANDBOX && !w.startsWith(SANDBOX + path.sep));
        assert.deepEqual(outside, [], 'written outside the sandbox');
        assert.ok(writes.some((w) => w.startsWith(WS + path.sep)), 'the write tools did write (into the sandbox)');
        assert.equal(gitStatus(EXT_ROOT), repoBefore, "the extension's repository is as it was");
        assert.equal(git(EXT_ROOT, 'rev-parse', 'HEAD'), headBefore, "and has no new commit (gitWrite committed in the sandbox's)");
        assert.equal(os.homedir(), HOME, 'HOME is the sandbox home while the tools run');
        assert.notEqual(HOME, REAL_HOME);
        // tomAi_answerUser stored its answer in the sandbox's store and returned without waiting.
        assert.match(answerOf('tomAi_answerUser'), /"ok": ?true[\s\S]*"stored": ?true/);
        assert.ok(answersDir()!.startsWith(SANDBOX + path.sep));
        assert.deepEqual(readAnswers(answersDir()!).map((a) => [a.title, a.suggestedPrompts.length, a.read]), [['Is this the sandbox?', 1, false]]);
        assert.ok(refusedRequests.length >= 2, `the web tools tried to go out and were refused: ${refusedRequests.join(', ')}`);
        // What the write tools wrote is there, in the sandbox.
        assert.equal(fs.readFileSync(path.join(WS, 'created/applied.md'), 'utf8'), 'applied\n', 'tomAi_applyEdit');
        assert.match(fs.readFileSync(path.join(WS, 'notes/plain.md'), 'utf8'), /ALPHA beta GAMMA/, 'tomAi_editFile + tomAi_multiEditFile');
        assert.ok(!fs.existsSync(path.join(WS, 'created/moved.md')), 'tomAi_moveFile then tomAi_deleteFile');
        assert.match(git(WS, 'log', '--format=%s'), /^written by the MCP test\nfixture$/, "tomAi_gitWrite's commit, in the sandbox repository");
        assert.match(fs.readFileSync(path.join(WS, 'notes/doc.md'), 'utf8'), /delta, written by the MCP test/, 'tomAi_docspecsReplaceSection');
        // tomAi_setProcessState started the process on a todo of its own in the lane mcpRun: the position is that todo's.
        assert.match(fs.readFileSync(path.join(WS, `_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`), 'utf8'), /processes:[\s\S]*process: flow[\s\S]*run: mcpRun/, 'tomAi_setProcessState');
        assert.ok(fs.existsSync(path.join(WS, 'specs/generated-doc/codespecs_extracts/gate.verdicts.yaml')), 'tomAi_specCodeSpecsSetVerdict');
        const inbox = fs.readdirSync(path.join(WS, '_ai/queue')).filter((f) => f.endsWith('.inbox.queue.yaml'));
        assert.equal(inbox.length, 1, 'tomAi_sendItemToQuest wrote one inbox file');
        assert.match(inbox[0], /_other_\d{6}_\d{6}-[a-z0-9]+\.inbox\.queue\.yaml$/, 'for the workspace of quest "other"');
        assert.match(fs.readFileSync(path.join(WS, '_ai/queue', inbox[0]), 'utf8'), /text: sent by the MCP test/);
    });

    test('MA-4: the right answers', () => {
        assert.match(answerOf('tomAi_readFile'), /# Demo workspace/);
        assert.match(answerOf('tomAi_listRepositories'), /"count": 1,[\s\S]*"path": "pkg",[\s\S]*"cloned": true/, 'the sandbox repos.yaml, kind code only');
        assert.match(answerOf('tomAi_getQuestWindowStatus'), /"quest": "other"[\s\S]*"name": "default@default"/, 'the quest asked for, with its implicit sessions');
        assert.match(answerOf('tomAi_findTextInFiles'), /notes\/plain\.md:3:alpha/);
        assert.match(answerOf('tomAi_gitRead'), /fixture/);
        assert.match(answerOf('tomAi_runCommand'), /sandbox/);
        assert.match(answerOf('tomAi_askUser'), ANSWERS.tomAi_askUser.expect, 'the ask returns what the user typed');
        assert.match(answerOf('tomAi_askUserPicker'), ANSWERS.tomAi_askUserPicker.expect, 'the picker returns the item picked');
        assert.match(answerOf('tomAi_listQuestTodos'), /demo1_aaaa-first/);
        assert.match(answerOf('tomAi_getProcess'), /"id": "flow"/);
        assert.match(answerOf('tomAi_getProcessStack'), /"levels": \[\s*\{\s*"level": 0/, 'the stack, bottom first');
        assert.match(answerOf('tomAi_getSubprocessRuns'), /"runs": \[\]/);
        assert.match(answerOf('tomAi_suggestSubprocess'), /"ok": ?false[\s\S]*the step lists no process/, 'refused: the step lists nothing, nothing starts');
        assert.match(answerOf('tomAi_deleteProcessRuns'), /"ok": ?true/, 'mcpRun2 deleted');
        // The queue tools worked on one item, which the last of them removed.
        assert.match(answerOf('tomAi_updateQueueFollowUp'), /"ok": ?true/);
        assert.match(answerOf('tomAi_removeQueueItem'), /"ok": ?true/);
        assert.equal(PromptQueueManager.instance.items.length, 0, 'the queue is empty again');
        // A spec edit is read back from the file.
        assert.match(fs.readFileSync(path.join(WS, SPEC), 'utf8'), /Written by the MCP test\./, 'tomAi_specSetContent');
        assert.match(answerOf('tomAi_specValidate'), /"ok": ?true/);
        // The review: review.yaml and the base everyone gets, nobody returned, so nothing to merge.
        assert.match(answerOf('tomAi_specReviewRoundCreate'), /"notes\/review\/round-1\/outbound\/base\/plain\.md"/);
        assert.ok(fs.existsSync(path.join(WS, 'notes', 'review', 'review.yaml')), 'review.yaml written');
        assert.match(answerOf('tomAi_specReviewRoundStatus'), /"returned": ?0/);
        assert.match(answerOf('tomAi_specMergeReviews'), /nothingReturned/);
        assert.match(answerOf('tomAi_specDecideConflicts'), /unknownConflict/);
        assert.match(answerOf('tomAi_mdInsertQuestion'), /"written": ?false[\s\S]*\*\*❓ RQ-1/);
        // The tests after this one queue on `default` again (also t.after above); MA-5 names mcpRun.
        assert.equal(ProcessStateStore.instance!.selectRun('default').ok, true);
    });

    test('MA-8: the families the window provides for did their work in the sandbox', () => {
        // Issues and tests: the sandbox tracker holds what the tools wrote.
        const tracker = JSON.parse(fs.readFileSync(path.join(SANDBOX, 'issues.json'), 'utf8'));
        const issue1 = tracker.issues[ISSUE_REPO].find((i: Json) => i.number === 1);
        assert.deepEqual([issue1.state, issue1.labels, issue1.commentCount], ['closed', ['bug'], 1]);
        assert.ok(tracker.issues[ISSUE_REPO].some((i: Json) => i.title === 'Filed by the MCP test'), 'tomAi_createIssue');
        const test1 = tracker.issues[TEST_REPO].find((i: Json) => i.number === 1);
        assert.deepEqual([test1.state, test1.labels, test1.commentCount], ['closed', ['flaky'], 1]);
        assert.ok(tracker.issues[TEST_REPO].some((i: Json) => i.title === 'Flaky: filed by the MCP test'), 'tomAi_createTest');
        // Past tool access: the trail of this very run.
        assert.match(answerOf('tomAi_readPastToolResult'), /Demo workspace/, 'reads back tomAi_readFile\'s result');
        assert.match(answerOf('tomAi_searchPastToolResults'), /"hitCount": ?[1-9]/);
        // The window's output channels, read from the files VS Code writes.
        assert.match(answerOf('tomAi_readOutputChannel'), /"text": ?"2: sent a prompt in the sandbox"/);
        // Sub-agent.
        assert.deepEqual(spawned, ['Summarise the sandbox.']);
        // Tasks and debug: started, waited for, ended.
        assert.match(answerOf('tomAi_runTask'), /"exitCode": ?0/);
        assert.match(answerOf('tomAi_runDebugConfig'), /"sessionName": ?"Launch sandbox"/);
        // Notebook: the inserted cell is in the file.
        const nb = JSON.parse(fs.readFileSync(path.join(WS, 'notebook.ipynb'), 'utf8'));
        assert.deepEqual(nb.cells.map((c: Json) => [c.cell_type, c.source]), [['markdown', '# Written by the MCP test'], ['code', 'print(1)']]);
        // Language tools: found, then the code action and the rename changed the file.
        assert.match(answerOf('tomAi_findSymbol'), /"kind": ?"Function"/);
        assert.match(answerOf('tomAi_findReferences'), /"count": ?2/);
        assert.equal(fs.readFileSync(path.join(WS, 'src/greeting.ts'), 'utf8'),
            'export function welcome(name: string): string {\n    return `hello ${name}`;\n}\n// checked by the MCP test\n');
    });

    test('MA-6: tomAi_addQueueItem stages by default, and auto-send leaves a staged item alone', async () => {
        const add = async (args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name: 'tomAi_addQueueItem', arguments: args });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        const manager = PromptQueueManager.instance;
        assert.equal(manager.items.length, 0, 'the queue is empty after MA-2');
        manager.autoSendEnabled = true;
        try {
            const staged = await add({ text: 'staged by default' });
            assert.equal(staged.status, 'staged', 'the default (deferSend) creates a staged item');
            await new Promise((r) => setTimeout(r, 50));
            assert.equal(manager.getById(staged.id)?.status, 'staged', 'auto-send did not pick it');
            assert.ok(!manager.items.some((i) => i.status === 'sending'), 'nothing is sending');
            const explicit = await add({ text: 'staged explicitly', deferSend: true });
            assert.equal(explicit.status, 'staged');
            manager.remove(staged.id);
            manager.remove(explicit.id);
        } finally {
            manager.autoSendEnabled = false;
        }
        const pending = await add({ text: 'sent when its turn comes', deferSend: false });
        assert.equal(pending.status, 'pending', 'deferSend: false still creates a pending item');
        manager.remove(pending.id);
    });

    test('MA-9: a stage on a direct-API profile without its key is said when it is queued', async () => {
        const call = async (name: string, args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name, arguments: args });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        assert.equal(process.env[NO_SUCH_KEY], undefined, 'the key variable is unset on this machine');
        const manager = PromptQueueManager.instance;
        const direct = await call('tomAi_addQueueItem', { text: 'on the direct API', transport: 'anthropic', anthropicProfileId: 'direct-p' });
        assert.equal(direct.ok, true, 'queued all the same');
        assert.match(direct.warning, new RegExp(`^the main prompt: Anthropic profile "direct-p" \\(configuration "direct-c"\\).*${NO_SUCH_KEY} is not set`));
        const follow = await call('tomAi_addQueueFollowUp', { queueItemId: direct.id, text: 'and then', transport: 'anthropic', anthropicProfileId: 'direct-p' });
        assert.match(follow.warning, /^the main prompt, follow-up 1: /, 'one line per cause, naming every stage it affects');
        const sdk = await call('tomAi_addQueueItem', { text: 'on the Agent SDK', transport: 'anthropic', anthropicProfileId: 'sdk-p' });
        assert.equal(sdk.warning, undefined);
        const byDefault = await call('tomAi_addQueueItem', { text: 'the default profile', transport: 'anthropic' });
        assert.equal(byDefault.warning, undefined, 'the default profile is the Agent SDK one');
        const plain = await call('tomAi_addQueueItem', { text: 'no transport named' });
        assert.equal(plain.warning, undefined, 'no transport named: anthropic, on the default profile');
        // A stage that overrides the item's profile is judged by its own.
        const pre = await call('tomAi_addQueuePrePrompt', { queueItemId: sdk.id, text: 'first', transport: 'anthropic', anthropicProfileId: 'direct-p' });
        assert.match(pre.warning, /^pre-prompt 1: /);
        assert.deepEqual(manager.missingApiKeyWarnings(direct.id, { [NO_SUCH_KEY]: 'sk-set' }), [], 'with the key set there is nothing to say');
        for (const item of [direct, sdk, byDefault, plain]) { manager.remove(item.id); }
        // What the profile pickers list marks the profile that cannot send.
        const states = profileKeyStates(loadSendToChatConfig()?.anthropic, process.env);
        assert.deepEqual(states.map((k) => [k.id, k.noApiKey, k.isDefault]), [['direct-p', true, false], ['sdk-p', false, true]], 'the default is the Agent SDK profile');
    });

    test('MA-10: tomAi_listQueue shows the session an item was queued with', async () => {
        // Queued in the window's run `default`: a session of another run is qualified (`per-todo@<run>`).
        assert.equal(ProcessStateStore.instance!.selectRun('default').ok, true);
        assert.equal(ProcessStateStore.instance!.currentRun, 'default');
        const call = async (name: string, args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name, arguments: args });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        const added = await call('tomAi_addQueueItem', { text: 'in a session', transport: 'anthropic', anthropicProfileId: 'sdk-p', session: 'per-todo' });
        assert.equal(added.ok, true);
        assert.equal(PromptQueueManager.instance.getById(added.id)?.session, 'per-todo', 'the queue has it');
        const listed = await call('tomAi_listQueue', {});
        const item = listed.items.find((i: Json) => i.id === added.id);
        assert.equal(item.session, 'per-todo', 'and the list shows it');
        PromptQueueManager.instance.remove(added.id);
    });

    test('MA-11: no API key is not retried', async () => {
        const call = async (name: string, args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name, arguments: args });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        const manager = PromptQueueManager.instance;
        // The error path every dispatch failure goes through (private: driven here with the transport's real error).
        const markError = (item: unknown, err: unknown): void =>
            (manager as unknown as { _markItemError(item: unknown, err: unknown, scope: string): void })._markItemError(item, err, 'MA-11');
        const noKey = new Error(ANTHROPIC_CLIENT_UNAVAILABLE);
        const notices = (): number => vscodeStub.spies.byMethod('window.showErrorMessage')
            .filter((c) => String(c.args[0]).includes('no API key')).length;
        manager.autoSendEnabled = true;
        try {
            const a = await call('tomAi_addQueueItem', { text: 'needs the key', transport: 'anthropic', anthropicProfileId: 'direct-p' });
            const b = await call('tomAi_addQueueItem', { text: 'needs it too', transport: 'anthropic', anthropicProfileId: 'direct-p' });
            const before = notices();
            for (const id of [a.id, b.id]) {
                const item = manager.getById(id)!;
                item.status = 'sending';
                markError(item, noKey);
                assert.equal(item.status, 'error', 'straight to error');
                assert.equal(item.retryAttempt, undefined, 'no retry scheduled');
                assert.match(item.error ?? '', /^Not sent: no API key\. the main prompt: Anthropic profile "direct-p"/);
                assert.match(item.error ?? '', new RegExp(`${NO_SUCH_KEY} is not set[\\s\\S]*then resend the item`));
            }
            assert.equal(manager.autoSendEnabled, true, 'the other items keep running');
            await new Promise((r) => setTimeout(r, 20));
            assert.equal(notices() - before, 1, 'told once, not once per item');
            // Any other failure still goes through the retry schedule.
            const c = await call('tomAi_addQueueItem', { text: 'overloaded', transport: 'anthropic', anthropicProfileId: 'sdk-p' });
            const other = manager.getById(c.id)!;
            other.status = 'sending';
            markError(other, new Error('529 overloaded'));
            assert.equal(other.status, 'retry');
            for (const id of [a.id, b.id, c.id]) { manager.remove(id); }
        } finally {
            manager.autoSendEnabled = false;
        }
    });

    test('MA-12: a walk with nothing to walk over is held in error when it is queued', async () => {
        const call = async (name: string, args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name, arguments: args });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        const manager = PromptQueueManager.instance;
        const created: string[] = [];
        const todo = async (id: string, status: string): Promise<void> => {
            const r = await call('tomAi_createQuestTodo', { questId: QUEST, todo: { id, title: id, description: 'by MA-12', status } });
            assert.equal(r.ok, true, `todo ${id} created: ${JSON.stringify(r)}`);
            created.push(id);
        };
        const items: string[] = [];
        try {
            // No todo has the prefix.
            const none = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-none-*' });
            items.push(none.id);
            assert.equal(none.ok, true, 'queued all the same');
            assert.equal(none.status, 'error');
            assert.match(none.warning, /^The item is held in error: Nothing to iterate over: no todo of quest "demo" has an id starting with "ma-none-"/);
            assert.match(manager.getById(none.id)?.error ?? '', /^Nothing to iterate over/);
            // Only todos the walk passes: completed, cancelled, the user's own.
            await todo('ma-walk-1_aaaa-done', 'completed');
            await todo('ma-walk-2_aaaa-dropped', 'cancelled');
            const passed = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-walk-*' });
            items.push(passed.id);
            assert.equal(passed.status, 'error');
            assert.match(passed.warning, /none of the 2 todos of "ma-walk-\*" in quest "demo" is open \(1 completed, 1 cancelled\)/);
            // Setting the status checks again: still nothing, then work.
            assert.equal((await call('tomAi_setQueueItemStatus', { queueItemId: passed.id, status: 'staged' })).ok, false, 'still nothing to walk over');
            assert.equal(manager.getById(passed.id)?.status, 'error');
            assert.throws(() => manager.resetItemToPending(passed.id), /^Error: Nothing to iterate over/, "the editor's Set to Pending says why");
            await todo('ma-walk-3_aaaa-open', 'not-started');
            assert.equal((await call('tomAi_setQueueItemStatus', { queueItemId: passed.id, status: 'staged' })).ok, true);
            assert.equal(manager.getById(passed.id)?.status, 'staged');
            assert.equal(manager.getById(passed.id)?.error, undefined);
            // A walk with work is queued as asked; blocked and decision-needed todos count as work.
            // The same walk is still staged (`passed`): queuing it again is a deliberate repeat (vscimpb77).
            const refused = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-walk-*' });
            assert.equal(refused.ok, false);
            assert.match(refused.error, /^The walk over ma-walk-\* is already in the prompt queue \(staged, item /);
            const open = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-walk-*', allowDuplicateTodo: true });
            items.push(open.id);
            assert.equal(open.status, 'staged');
            assert.equal(open.warning, undefined);
            await todo('ma-blk-1_aaaa-waits', 'blocked');
            const blocked = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-blk-*' });
            items.push(blocked.id);
            assert.equal(blocked.status, 'staged', 'a blocked todo may be released while the walk runs');
            // A pre-prompt runs first and may create the todos: the item is staged again.
            const later = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-later-*' });
            items.push(later.id);
            assert.equal(later.status, 'error');
            assert.equal((await call('tomAi_addQueuePrePrompt', { queueItemId: later.id, text: 'create the ma-later todos' })).ok, true);
            assert.equal(manager.getById(later.id)?.status, 'staged');
            const withPre = await call('tomAi_addQueueItem', { text: 'do ${repeatTodoId}', repeatCount: 'ma-later-*', prePrompts: [{ text: 'create them' }], allowDuplicateTodo: true });
            items.push(withPre.id);
            assert.equal(withPre.status, 'staged', 'its pre-prompt may create the todos');
            // A plain repeat count is not checked.
            const plain = await call('tomAi_addQueueItem', { text: 'three times', repeatCount: 3 });
            items.push(plain.id);
            assert.equal(plain.status, 'staged');
        } finally {
            for (const id of items) { if (id) { manager.remove(id); } }
            await call('tomAi_deleteQuestTodos', { questId: QUEST, todoIds: created.filter((id) => !id.endsWith('-done')) });
            await call('tomAi_archiveQuestTodos', { questId: QUEST, todoIds: created.filter((id) => id.endsWith('-done')) });
        }
    });

    test('MA-5: the process store remembers a step\'s iteration when it is left', async () => {
        const set = async (args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name: 'tomAi_setProcessState', arguments: { todoId: MCP_PROCESS_TODO, ...args } });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        assert.equal((await set({ step: 'review', stepIteration: 3 })).state.stepIteration, 3);
        assert.equal((await set({ step: 'gate' })).state.step, 'gate');
        const back = await set({ step: 'review' });
        assert.equal(back.state.stepIteration, 4, 'entered again: the iteration after its last');
        const file = fs.readFileSync(path.join(WS, `_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`), 'utf8');
        assert.match(file, /stepIterations:[\s\S]*review: 3/, 'the record is in the todo\'s entry');
    });

    test('MA-13: a merged plain Markdown team review read through the server', async () => {
        const call = async (name: string, args: Record<string, unknown>): Promise<Json> => {
            const r = await client.callTool({ name, arguments: args });
            return JSON.parse((r.content as Array<{ text: string }>)[0].text);
        };
        const notes = await call('tomAi_specAnnotations', { file: 'notes/merged-review.md' });
        assert.equal(notes.ok, true, JSON.stringify(notes));
        assert.equal(notes.document?.plainMarkdown, true, JSON.stringify(notes).slice(0, 600));
        assert.deepEqual(notes.conflicts.map((c: Json) => [c.id, c.base, c.alternatives.map((a: Json) => [a.letter, a.members]), c.open]),
            [['X-1', 'The limit is 100 EUR.', [['a', ['alice']], ['b', ['bob']]], true]]);
        assert.deepEqual(notes.questions[0].answers.map((a: Json) => [a.members, a.answer]), [[['alice'], '(a)'], [['bob'], '(b)']]);
        const md = await call('tomAi_mdQuestions', { file: 'notes/merged-review.md' });
        assert.deepEqual(md.questions.map((q: Json) => q.id), ['Q-1'], 'the conflict block is no question');
        assert.deepEqual(md.questions[0].answers.map((a: Json) => [a.members, a.letter]), [[['alice'], 'a'], [['bob'], 'b']]);
    });
});
