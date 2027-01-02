/**
 * The activity-bar containers (package.json contributes.viewsContainers / views; release_cycles 01b_rcy2, 10_rcy6).
 *
 *   SB-1 eleven containers, in this order, each with its icon on disk: @TOM (the quest: PROCESS, QUEST TODOS, SESSIONS,
 *        SESSION TODOS, RUNS), @TOM WS (the workspace: VS CODE NOTES, WORKSPACE NOTES, WORKSPACE TODOS, QUEST NOTES),
 *        @TOM VSC (RESOURCES, PREREQUISITES, TOOL USE), @TOM INFO (USER NOTIFICATIONS, NOTIFICATIONS), @TOM MANAGEMENT
 *        (QUEST MANAGEMENT, PRODUCT MANAGEMENT), @TOM QUEST (DEFAULT RESOURCES), @TOM TODO (TODO, QUEST TODOS, PRODUCT TODOS), @TOM PRODUCT (PRODUCT,
 *        PRODUCT TODOS, CANDIDATES, INCOMING REQUESTS and the issue views), @TOM RELEASE (RELEASES and the release's views),
 *        @TOM COLLAB (AGENT COLLABORATION, RESOURCE LEASES, BRANCHES, BRANCH LOG) and @TOM DEPLOY (DEPLOY AND PUBLISH);
 *        nothing in the Explorer
 *   SB-2 the moved views keep their ids; the removed views (@TOM's QUEST NOTES, TODO LOG, WINDOW STATUS) and their
 *        handlers and assets are gone, and nothing names them; nothing opens a view through the @TOM container
 *   SB-3 each container with views has a focus command
 *   SB-4 @TOM TODO's QUEST TODOS: the same provider as @TOM's under a second id, an instance of its own, whose
 *        filter, sort and scope are kept under its own name (the panel state is saved per instance)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));
const MOVED = ['tomAi.runsOverview', 'tomAi.questNotesPanel', 'tomAi.questManagement'];
const REMOVED = ['tomAi.questNotes', 'tomAi.todoLog', 'tomAi.todoLogTom', 'tomAi.windowStatus', 'tomAi.windowStatusTom'];

function files(dir: string, ext: RegExp): string[] {
    return readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { return f === '__tests__' ? [] : files(p, ext); }
        return ext.test(f) ? [p] : [];
    });
}

describe('activity-bar containers', () => {
    test('SICO-1: the eleven containers and their views', () => {
        const containers = pkg.contributes.viewsContainers.activitybar as Array<{ id: string; title: string; icon: string }>;
        assert.deepEqual(containers.map((c) => [c.id, c.title]), [
            ['tomAi-sidebar', '@TOM'], ['tomAi-ws-sidebar', '@TOM WS'], ['tomAi-vsc-sidebar', '@TOM VSC'], ['tomAi-info-sidebar', '@TOM INFO'],
            ['tomAi-management-sidebar', '@TOM MANAGEMENT'], ['tomAi-quest-sidebar', '@TOM QUEST'], ['tomAi-todo-sidebar', '@TOM TODO'], ['tomAi-product-sidebar', '@TOM PRODUCT'],
            ['tomAi-release-sidebar', '@TOM RELEASE'], ['tomAi-collab-sidebar', '@TOM COLLAB'], ['tomAi-deploy-sidebar', '@TOM DEPLOY'],
        ]);
        for (const c of containers) { assert.ok(existsSync(join(ROOT, c.icon)), `${c.icon} exists`); }
        const views = (id: string): string[][] => ((pkg.contributes.views[id] ?? []) as Array<{ id: string; name: string }>).map((v) => [v.id, v.name]);
        assert.deepEqual(views('tomAi-sidebar'), [
            ['tomAi.process', 'PROCESS'], ['tomAi.questTodos', 'QUEST TODOS'], ['tomAi.sessions', 'SESSIONS'], ['tomAi.sessionTodos', 'SESSION TODOS'],
            ['tomAi.runsOverview', 'RUNS'],
        ]);
        assert.deepEqual(views('tomAi-ws-sidebar'), [
            ['tomAi.vscodeNotes', 'VS CODE NOTES'], ['tomAi.workspaceNotes', 'WORKSPACE NOTES'], ['tomAi.workspaceTodos', 'WORKSPACE TODOS'],
            ['tomAi.questNotesPanel', 'QUEST NOTES'], ['tomAi.workspaceRepos', 'WORKSPACE REPOS'],
        ]);
        assert.deepEqual(views('tomAi-vsc-sidebar'), [['tomAi.vscResources', 'RESOURCES'], ['tomAi.prerequisites', 'PREREQUISITES'], ['tomAi.toolUse', 'TOOL USE']]);
        assert.deepEqual(views('tomAi-info-sidebar'), [['tomAi.userNotifications', 'USER NOTIFICATIONS'], ['tomAi.notifications', 'NOTIFICATIONS']]);
        assert.deepEqual(views('tomAi-management-sidebar'), [['tomAi.questManagement', 'QUEST MANAGEMENT'], ['tomAi.productManagement', 'PRODUCT MANAGEMENT'], ['tomAi.workspaces', 'WORKSPACES']]);
        assert.deepEqual(views('tomAi-quest-sidebar'), [['tomAi.defaultResources', 'DEFAULT RESOURCES']]);
        assert.deepEqual(views('tomAi-todo-sidebar'), [['tomAi.tomTodo', 'TODO'], ['tomAi.questTodosTodo', 'QUEST TODOS'], ['tomAi.productTodos', 'PRODUCT TODOS']],
            '@TOM TODO holds only todo lists: the issue views moved to @TOM PRODUCT (10_rcy7) and @TOM RELEASE (10_rcy6)');
        // @TOM PRODUCT (10_rcy7): PRODUCT, PRODUCT TODOS, CANDIDATES, INCOMING REQUESTS, then the two issue views moved here with their ids.
        assert.deepEqual(views('tomAi-product-sidebar'), [['tomAi.product', 'PRODUCT'], ['tomAi.productTodosProduct', 'PRODUCT TODOS'], ['tomAi.productCandidates', 'CANDIDATES'],
            ['tomAi.incomingRequests', 'INCOMING REQUESTS'], ['tomAi.incomingIssues', 'INCOMING ISSUES'], ['tomAi.acceptedIssues', 'ACCEPTED ISSUES']]);
        // @TOM RELEASE: RELEASES first (10_rcy3), then the selected release's views and ISSUE VERIFICATION, moved here with its id (10_rcy6).
        assert.deepEqual(views('tomAi-release-sidebar'), [['tomAi.releases', 'RELEASES'], ['tomAi.release', 'RELEASE'], ['tomAi.releaseChangeSet', 'CHANGE SET'],
            ['tomAi.releaseDependencies', 'DEPENDENCIES'], ['tomAi.releaseTodosView', 'RELEASE TODOS'], ['tomAi.issueVerification', 'ISSUE VERIFICATION']]);
        const everyId = (Object.values(pkg.contributes.views) as Array<Array<{ id: string }>>).flat().map((v) => v.id);
        for (const id of ['tomAi.issueVerification', 'tomAi.incomingIssues', 'tomAi.acceptedIssues']) { assert.equal(everyId.filter((x) => x === id).length, 1, `${id} once, under its own id`); }
        // @TOM COLLAB: AGENT COLLABORATION first, then RESOURCE LEASES, BRANCHES, BRANCH LOG; RELEASES is @TOM RELEASE's, never here.
        assert.deepEqual(views('tomAi-collab-sidebar'), [['tomAi.agentCollaboration', 'AGENT COLLABORATION'], ['tomAi.resourceLeases', 'RESOURCE LEASES'], ['tomAi.branches', 'BRANCHES'], ['tomAi.branchLog', 'BRANCH LOG']]);
        assert.ok(!views('tomAi-collab-sidebar').some(([id]) => id === 'tomAi.releases'));
        // @TOM DEPLOY (tom_deploy dpvsx2): Tom Deploy's DEPLOY AND PUBLISH.
        assert.deepEqual(views('tomAi-deploy-sidebar'), [['tomAi.deployPublish', 'DEPLOY AND PUBLISH']]);
        assert.equal(pkg.contributes.views.explorer, undefined, 'nothing in the Explorer');
        // Every view is a webview but RELEASES (10_rcy3) and WORKSPACE REPOS (10_cex5), native trees.
        const nativeTrees = ['tomAi.releases', 'tomAi.workspaceRepos'];
        for (const list of Object.values(pkg.contributes.views) as Array<Array<{ id: string; type?: string }>>) {
            for (const v of list) { assert.equal(v.type, nativeTrees.includes(v.id) ? undefined : 'webview', v.id); }
        }
    });

    test('SICO-2: moved views by their own ids, removed views gone', () => {
        const src = files(join(ROOT, 'src'), /\.ts$/).map((f) => readFileSync(f, 'utf-8')).join('\n');
        const media = files(join(ROOT, 'media'), /\.(js|html|css)$/).map((f) => readFileSync(f, 'utf-8')).join('\n');
        for (const id of MOVED) { assert.ok(src.includes(`'${id}'`), `${id} is still registered by its id`); }
        const manifest = JSON.stringify(pkg);
        for (const id of REMOVED) {
            for (const [where, text] of [['src', src], ['media', media], ['package.json', manifest]]) {
                assert.ok(!new RegExp(`['"\`]${id.replace('.', '\\.')}['"\`.]`).test(text), `${id} is named in ${where}`);
            }
        }
        for (const gone of ['src/handlers/todoLogPanel-handler.ts', 'src/handlers/windowStatusPanel-handler.ts', 'media/todoLogPanel', 'media/windowStatusPanel', 'media/sidebarNotes/questNotes']) {
            assert.ok(!existsSync(join(ROOT, gone)), `${gone} removed`);
        }
        assert.doesNotMatch(src, /class QuestNotesProvider\b/, '@TOM\'s QUEST NOTES provider removed');
        // The window state the WINDOW STATUS view read lives on, for RUNS, the window links and the queue.
        assert.match(readFileSync(join(ROOT, 'src', 'services', 'windowState.ts'), 'utf-8'), /export function loadAllWindowStates\(\)/);
        // Opening @TOM is a quest action; nothing focuses @TOM to reach another view.
        assert.equal((src.match(/workbench\.view\.extension\.tomAi-sidebar/g) ?? []).length, 1, 'only tomAi.tomSidebar.focus opens @TOM');
        assert.doesNotMatch(JSON.stringify(pkg.contributes.keybindings ?? []), /workbench\.view\.extension\.tomAi-sidebar/);
        assert.doesNotMatch(src + manifest, /tomAi-notes-sidebar|notesSidebar|@NOTES/);
        // The minimal mode's fallback list names no removed view.
        const minimal = readFileSync(join(ROOT, 'src', 'handlers', 'minimalMode-handler.ts'), 'utf-8');
        for (const id of REMOVED) { assert.ok(!minimal.includes(`'${id}'`), `minimal mode: ${id}`); }
    });

    test('SICO-3: a focus command per container with views', () => {
        const declared = (pkg.contributes.commands as Array<{ command: string }>).map((c) => c.command);
        const ext = readFileSync(join(ROOT, 'src', 'extension.ts'), 'utf-8');
        for (const [cmd, container] of [['tomAi.tomSidebar.focus', 'tomAi-sidebar'], ['tomAi.tomWsSidebar.focus', 'tomAi-ws-sidebar'], ['tomAi.tomVscSidebar.focus', 'tomAi-vsc-sidebar'],
            ['tomAi.tomInfoSidebar.focus', 'tomAi-info-sidebar'], ['tomAi.tomManagementSidebar.focus', 'tomAi-management-sidebar'], ['tomAi.tomQuestSidebar.focus', 'tomAi-quest-sidebar'],
            ['tomAi.tomTodoSidebar.focus', 'tomAi-todo-sidebar'], ['tomAi.tomDeploySidebar.focus', 'tomAi-deploy-sidebar']]) {
            assert.ok(declared.includes(cmd), `${cmd} declared`);
            assert.match(ext, new RegExp(`'${cmd.replace(/\./g, '\\.')}',\\s*async \\(\\) => \\{\\s*await vscode\\.commands\\.executeCommand\\('workbench\\.view\\.extension\\.${container}'\\)`));
        }
        assert.equal((pkg.contributes.commands as Array<{ command: string; title: string }>).find((c) => c.command === 'tomAi.tomTodoSidebar.focus')!.title, '@T: Focus @TOM TODO');
    });

    test('SICO-4: the two QUEST TODOS instances', () => {
        const sidebar = readFileSync(join(ROOT, 'src', 'handlers', 'sidebarNotes-handler.ts'), 'utf-8');
        assert.match(sidebar, /questTodosTodo: 'tomAi\.questTodosTodo'/);
        assert.match(sidebar, /registerGatedWebviewViewProvider\(VIEW_IDS\.questTodos, questTodosProvider/);
        assert.match(sidebar, /registerGatedWebviewViewProvider\(VIEW_IDS\.questTodosTodo, questTodosTodoProvider/);
        // The same provider class, the same view of the quest's todos, an instance name of its own.
        const own = sidebar.slice(sidebar.indexOf('const questTodosTodoProvider = new QuestTodoEmbeddedViewProvider('));
        assert.match(own.slice(0, 600), /mode: 'fixed-file',\s*fixedQuestId: resolvedQuestId,[\s\S]*scopeInstance: QUEST_TODOS_TODO_INSTANCE,/);
        assert.match(sidebar, /export const QUEST_TODOS_TODO_INSTANCE = 'quest-todos-todo';/);
        const questTodos = sidebar.slice(sidebar.indexOf('const questTodosProvider = new QuestTodoEmbeddedViewProvider('), sidebar.indexOf('const questTodosTodoProvider'));
        assert.doesNotMatch(questTodos, /scopeInstance/, '@TOM\'s QUEST TODOS keeps its state where it was');
        // The panel's state (filter, sort) and its scope are kept per instance name.
        const panel = readFileSync(join(ROOT, 'src', 'handlers', 'questTodoPanel-handler.ts'), 'utf-8');
        assert.match(panel, /await _savePanelState\(msg\.state as QtPanelState, cfg\.scopeInstance\);/);
        assert.match(panel, /const saved = _loadPanelState\(cfg\.scopeInstance\);/);
        assert.match(panel, /if \(cfg\.scopeInstance\) \{ return cfg\.scopeInstance; \}/);
    });
});
