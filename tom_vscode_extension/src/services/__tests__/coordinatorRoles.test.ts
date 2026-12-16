/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The coordinating roles and the role type `coordinator` (vscode_extension 09_cex1) as the workspace's `_ai` holds
 * them: `_ai/role-types/coordinator/`, `_ai/roles/release_master/`, `_ai/roles/quest_master/` and their shared
 * include `_ai/roles/_shared/coordination.md`.
 *
 *   CRO-1 the role store lists both roles with the type `coordinator`, and the type with both as its users; the type
 *         validates and names only known tools
 *   CRO-2 the tools: the coordination tools (queue, release todo, lease, exchange, notification, timed requests,
 *         tomAi_getReleaseState, the todo tools, the read tools) and none of the editing, writing or shell tools
 *   CRO-3 the texts: each role imports the shared rules, and its text (imports expanded) carries the five points of
 *         handling an item without a process, the escalation of its level and the work-type rule; no `master_control`
 *         or `feature_master` role exists
 *   CRO-4 the fixture: an event of a todo in a running release is routed to the release lane as `release_master`, one
 *         without a release to the `quest-master` run as `quest_master`; the standard `quest-master` run defaults to
 *         `quest_master`; each target's role resolves to the coordinator's tools
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { parseRoleType, resolveRoleTools } from '../../utils/roleTypes.js';
import { RoleStore } from '../roleStore.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { expandLineImports } from '../../utils/lineImports.js';
import { coordinatorRoleOfRun, STANDARD_RUN_LANES } from '../../utils/processRuns.js';
import { resolverRoutingIndex, routeEvent } from '../../utils/releaseEventRouting.js';
import { memoryTodoSource, TodoResolver } from '../../utils/todoResolver.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const WS = path.resolve(EXT, '..', '..', '..');
const AI = path.join(WS, '_ai');
const ROLES = ['release_master', 'quest_master'] as const;

const COORDINATION = [
    'tomAi_addQueueItem', 'tomAi_updateQueueItem', 'tomAi_listQueue', 'tomAi_sendItemToQuest',
    'tomAi_getReleaseState', 'tomAi_updateReleaseTodo', 'tomAi_queueReleaseTodo', 'tomAi_releaseTodoAction',
    'tomAi_claimLeases', 'tomAi_listLeases', 'tomAi_claimReleaseLease',
    'tomAi_sendToAgent', 'tomAi_answerAgent', 'tomAi_getInbox', 'tomAi_answerForUser',
    'tomAi_notify', 'tomAi_notifyUser', 'tomAi_needsAttention',
    'tomAi_addTimedRequest', 'tomAi_listTimedRequests', 'tomAi_removeTimedRequest',
    'tomAi_listQuestTodos', 'tomAi_updateQuestTodo', 'tomAi_createQuestTodo',
    'tomAi_readFile', 'tomAi_findTextInFiles', 'tomAi_gitRead',
    'tomAi_suggestSubprocess', 'tomAi_decideGate', 'tomAi_setWorkType',
];
const NEVER = [
    'tomAi_createFile', 'tomAi_editFile', 'tomAi_multiEditFile', 'tomAi_deleteFile', 'tomAi_moveFile', 'tomAi_applyEdit', 'tomAi_rename',
    'tomAi_runCommand', 'tomAi_runCommandStream', 'tomAi_runTask', 'tomAi_runVscodeCommand', 'tomAi_runVscodeCommandTyped',
    'tomAi_gitWrite', 'tomAi_mergeBranch', 'tomAi_createBranch', 'tomAi_notebookEdit',
    'tomAi_specSetContent', 'tomAi_specApplyEdits', 'tomAi_docspecsReplaceSection', 'tomAi_writeProcess',
];

const roleText = (role: string): string => {
    const file = path.join(AI, 'roles', role, 'role.md');
    return expandLineImports(fs.readFileSync(file, 'utf8'), file);
};

describe('the coordinating roles', () => {
    test('CRO-1: the store lists the roles and the type', () => {
        const store = new RoleStore(path.join(WS, '.tom'), AI);
        const roles = store.roles();
        for (const id of ROLES) {
            const r = roles.find((x) => x.id === id);
            assert.ok(r, `${id} is listed`);
            assert.equal(r!.roleType, 'coordinator', `${id} names the role type`);
            assert.equal(r!.configError, undefined);
        }
        assert.ok(!roles.some((r) => r.id === '_shared'), 'the include folder is no role');
        const type = store.roleTypes().find((t) => t.id === 'coordinator');
        assert.ok(type?.value, type?.error ?? 'the role type is listed');
        assert.deepEqual([...type!.usedBy].sort(), [...ROLES].sort());
        const parsed = parseRoleType(fs.readFileSync(path.join(AI, 'role-types', 'coordinator', 'role-type.yaml'), 'utf8'));
        assert.ok(parsed.ok);
        const unknown = (parsed.ok ? parsed.value.tools.enabled ?? [] : []).filter((t) => !(AVAILABLE_LLM_TOOLS as readonly string[]).includes(t));
        assert.deepEqual(unknown, [], 'every tool is known');
    });

    test('CRO-2: the coordinator\'s tools', () => {
        for (const role of ROLES) {
            const r = resolveRoleTools(AI, role);
            assert.equal(r.roleType, 'coordinator');
            const tools = new Set(r.tools ?? []);
            assert.deepEqual(COORDINATION.filter((t) => !tools.has(t)), [], `${role}: the coordination tools`);
            assert.deepEqual(NEVER.filter((t) => tools.has(t)), [], `${role}: no editing, writing or shell tools`);
        }
    });

    test('CRO-3: the texts', () => {
        for (const role of ROLES) {
            const raw = fs.readFileSync(path.join(AI, 'roles', role, 'role.md'), 'utf8');
            assert.match(raw, /^@\.\.\/_shared\/coordination\.md$/m, `${role} imports the shared rules`);
            const text = roleText(role);
            assert.match(text, /## Handling an item without a process/);
            for (const point of ['Read the item and its sender', 'Classify it', 'Read the state it needs', 'Answer, act, or escalate', 'Record what was decided']) {
                assert.ok(text.includes(point), `${role}: ${point}`);
            }
            assert.match(text, /Never do the work you coordinate/);
            assert.match(text, /tomAi_updateReleaseTodo/, 'the re-planning tool');
            assert.match(text, /`urgent` only when/);
            assert.match(text, /\*\*todo\*\* work type is the user's choice/);
            assert.match(text, /A change by hand/);
        }
        assert.match(roleText('release_master'), /release-tagged event/);
        assert.match(roleText('quest_master'), /that quest's quest master/);
        assert.match(roleText('quest_master'), /tomAi_acceptPartnerMember/);
        for (const gone of ['master_control', 'feature_master']) {
            assert.ok(!fs.existsSync(path.join(AI, 'roles', gone)), `no ${gone}`);
        }
    });

    test('CRO-4: a fixture release run and quest-master run get them', () => {
        const todos = {
            uam: [
                { id: 'rel120', status: 'group', group_kind: 'release', release: 'tom_uam@1.2.0', comprised_of: ['g1'], processes: [{ process: 'release', run: 'rel-tom_uam-1_2_0', position: { levels: [{ process: 'release', phase: 'p1', step: 's1' }] } }] },
                { id: 'g1', status: 'group', comprised_of: ['t1'] },
                { id: 't1', status: 'failed' },
                { id: 'loose', status: 'not-started' },
            ],
        };
        const texts = Object.fromEntries(Object.entries(todos).map(([q, list]) => [q, { [`todos.${q}.todo.yaml`]: YAML.stringify({ todos: list }) }]));
        const index = resolverRoutingIndex(new TodoResolver(memoryTodoSource(texts)), ['uam'], (p) => (p === 'tom_uam' ? 'uam' : undefined));
        const [release] = routeEvent('uam', 't1', index);
        assert.deepEqual([release.run, release.role], ['rel-tom_uam-1_2_0', 'release_master']);
        const [master] = routeEvent('uam', 'loose', index);
        assert.deepEqual([master.run, master.role], ['quest-master', 'quest_master']);
        assert.equal(coordinatorRoleOfRun(release.run), release.role, 'its event item runs as the routed role');
        assert.equal(coordinatorRoleOfRun(master.run), master.role);
        assert.equal(coordinatorRoleOfRun('default'), undefined);
        assert.equal(STANDARD_RUN_LANES.find((l) => l.run === 'quest-master')?.role, 'quest_master');
        for (const t of [release, master]) {
            const r = resolveRoleTools(AI, t.role);
            assert.equal(r.roleType, 'coordinator', `${t.role} gets the coordinator's tools`);
            assert.ok(r.tools?.includes('tomAi_getReleaseState'));
        }
    });
});
