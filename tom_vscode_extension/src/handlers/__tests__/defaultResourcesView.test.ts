/**
 * @TOM QUEST › DEFAULT RESOURCES (handlers/defaultResources-handler.ts, media/defaultResources/, collab_execution
 * 02_cex7): the page in a JSDOM with the host stubbed, and the flows with a scripted dialog over a fake store.
 *
 *   DRV-1 the page: each resource with its folder (or *not cloned here*) and its projects collapsed, Open folder only
 *         when cloned here, the actions it posts (openFolder, remove, addProjects, addResource, refresh); "no default
 *         resources"; a window without a quest: the add buttons off
 *   DRV-2 Add package…: the todo panel's project picker over the listing (duplicates told apart), the picked
 *         packages' folders added; a refusal shown
 *   DRV-3 Add resource…: checked as it is typed; added; Remove asks first
 *   DRV-4 the rows: the projects of the listing at or below each folder
 *   DRV-5 the manifest: the side bar @TOM QUEST with DEFAULT RESOURCES, its icon, the command, the registration
 *   DRV-6 the revisioning mode (06_cex1): the line with the quest's mode (default marked), Change… posts
 *         revisioningMode; the flow: picked, set (the confirmations are the mode change's), dismissed or declined:
 *         nothing; a refusal shown
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [path.resolve(__dirname, '..', '..', '..')] });

import {
    addProjectsFlow, addResourceFlow, defaultResourceRows, removeResourceFlow, revisioningModeFlow,
    type DefaultResourcesState, type RevisioningModeView, type ResourceDialog, type ResourcePickItem,
} from '../defaultResources-handler.js';
import { normalizeDefaultResources } from '../../utils/defaultResources.js';
import type { DefaultResourcesDeps } from '../../tools/default-resources-tools.js';
import type { WorkspaceProject } from '../../services/workspaceProjects.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
after(() => { stubbed.restore(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const ROOT = '/root';
const project = (name: string, rel: string): WorkspaceProject =>
    ({ id: name, name, path: rel, absolutePath: `${ROOT}/${rel}`, language: 'dart', type: 'dart_package', natures: [] } as unknown as WorkspaceProject);
const LISTING = [project('tom_core_kernel', 'tom_ai/core/tom_core_kernel'), project('tom_core_server', 'tom_ai/core/tom_core_server'), project('twin', 'a/twin'), project('twin', 'b/twin')];

/** A store in memory, through the real set logic. */
function fakeDeps(initial: string[] = []): DefaultResourcesDeps & { stored: string[] } {
    const d = {
        stored: [...initial],
        currentQuest: () => 'qa',
        questExists: (q: string) => q === 'qa',
        read: () => [...d.stored],
        write: (_q: string, list: readonly string[]) => {
            const n = normalizeDefaultResources(list);
            if (n.refused.length) { return { ok: false as const, refused: n.refused }; }
            d.stored = n.resources;
            return { ok: true as const, resources: n.resources };
        },
        repositories: () => [{ absolutePath: `${ROOT}/tom_ai/core`, url: 'git@github.com:al-the-bear/tom_core.git' }],
        root: () => ROOT,
        listProjects: async () => LISTING,
    };
    return d;
}

/** A dialog answering from a script, recording what it was asked. */
function scripted(answers: Array<string | string[] | boolean | undefined>): ResourceDialog & { asked: Json[] } {
    const asked: Json[] = [];
    const next = (): Json => answers.shift();
    return {
        asked,
        pickMany: async (items: ResourcePickItem[], title: string) => { asked.push({ pickMany: title, items: items.map((i) => `${i.label} — ${i.description}`) }); return next(); },
        input: async (o) => {
            const v = next();
            asked.push({ input: o.title, problems: ['', 'not one', 'named://ok'].map((x) => o.validate?.(x) ?? null) });
            return v;
        },
        confirm: async (message: string) => { asked.push({ confirm: message }); return next(); },
    };
}

function page(state: DefaultResourcesState): { w: Json; posted: Json[] } {
    const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'defaultResources', f), 'utf8');
    const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {};
    w.eval(read('main.js'));
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state } }));
    return { w, posted };
}

describe('DEFAULT RESOURCES', () => {
    test('DRV-1: the page', () => {
        const cloned = 'git://github.com/al-the-bear/tom_core#tom_core_kernel/';
        const elsewhere = 'git://github.com/someone/else';
        const { w, posted } = page({
            quest: 'qa',
            resources: [
                { resource: cloned, folder: 'tom_ai/core/tom_core_kernel', absoluteFolder: '/root/tom_ai/core/tom_core_kernel', projects: [{ name: 'tom_core_kernel', path: 'tom_ai/core/tom_core_kernel' }] },
                { resource: elsewhere, projects: [] },
            ],
            message: 'Added it.',
        });
        const d = w.document;
        assert.equal(d.getElementById('quest').textContent, 'qa');
        assert.equal(d.getElementById('message').textContent, 'Added it.');
        const rows = [...d.querySelectorAll('.resource')];
        assert.deepEqual(rows.map((r: Json) => r.querySelector('.resource-text').textContent), [cloned, elsewhere]);
        assert.equal(rows[0].querySelector('.folder').textContent, 'tom_ai/core/tom_core_kernel');
        assert.match(rows[0].querySelector('.projects summary').textContent, /1 project/);
        assert.equal(rows[0].querySelector('.projects').open, false, 'collapsed');
        assert.equal(rows[1].querySelector('.not-cloned').textContent, 'not cloned here');
        assert.equal(rows[1].querySelector('button[data-action="openFolder"]'), null, 'Open folder only when cloned here');
        rows[0].querySelector('button[data-action="openFolder"]').click();
        assert.deepEqual(posted.at(-1), { type: 'openFolder', resource: cloned });
        rows[1].querySelector('button[data-action="remove"]').click();
        assert.deepEqual(posted.at(-1), { type: 'remove', resource: elsewhere });
        for (const a of ['addProjects', 'addResource', 'refresh']) {
            d.querySelector(`#head button[data-action="${a}"]`).click();
            assert.deepEqual(posted.at(-1), { type: a });
        }
        w.close();
        const empty = page({ quest: 'qa', resources: [] });
        assert.match(empty.w.document.querySelector('.no-resources').textContent, /qa has no default resources/);
        empty.w.close();
        const none = page({ resources: [] });
        assert.equal(none.w.document.querySelector('#head button[data-action="addProjects"]').disabled, true, 'no quest: nothing to add to');
        none.w.close();
    });

    test('DRV-2: Add package…', async () => {
        const deps = fakeDeps();
        const dialog = scripted([['tom_core_kernel', 'tom_core_server']]);
        const r = await addProjectsFlow(deps, dialog, 'qa');
        assert.equal(r.message, 'Added tom_core_kernel, tom_core_server.');
        assert.deepEqual(dialog.asked[0].items, [
            'tom_core_kernel — tom_ai/core/tom_core_kernel · dart', 'tom_core_server — tom_ai/core/tom_core_server · dart',
            'twin — a/twin (same name elsewhere) · dart', 'twin — b/twin (same name elsewhere) · dart',
        ], 'the todo panel\'s picker: by name, duplicates told apart');
        assert.deepEqual(deps.stored, ['git://github.com/al-the-bear/tom_core#tom_core_kernel/', 'git://github.com/al-the-bear/tom_core#tom_core_server/']);
        const refused = await addProjectsFlow(deps, scripted([['twin']]), 'qa');
        assert.match(refused.error!, /twin: ambiguous/);
        assert.deepEqual(await addProjectsFlow(deps, scripted([undefined]), 'qa'), {}, 'cancelled');
    });

    test('DRV-3: Add resource… and Remove', async () => {
        const deps = fakeDeps(['named://a']);
        const dialog = scripted(['named://release/x@1']);
        assert.deepEqual(await addResourceFlow(deps, dialog, 'qa'), { message: 'Added named://release/x@1.' });
        const problems = dialog.asked[0].problems;
        assert.equal(problems[0], 'A resource is required.');
        assert.ok(problems[1], 'not one: refused as typed');
        assert.equal(problems[2], null, 'a resource passes');
        assert.deepEqual(deps.stored, ['named://a', 'named://release/x@1']);
        assert.deepEqual(await removeResourceFlow(deps, scripted([false]), 'qa', 'named://a'), {}, 'not confirmed: kept');
        assert.deepEqual(deps.stored, ['named://a', 'named://release/x@1']);
        assert.deepEqual(await removeResourceFlow(deps, scripted([true]), 'qa', 'named://a'), { message: 'Removed named://a.' });
        assert.deepEqual(deps.stored, ['named://release/x@1']);
    });

    test('DRV-4: the rows', async () => {
        const deps = fakeDeps(['git://github.com/al-the-bear/tom_core', 'named://n']);
        const rows = await defaultResourceRows(deps, 'qa');
        assert.deepEqual(rows[0].projects.map((p) => p.name), ['tom_core_kernel', 'tom_core_server'], 'the projects at or below the folder');
        assert.equal(rows[0].folder, 'tom_ai/core');
        assert.deepEqual(rows[1], { resource: 'named://n', projects: [] });
    });

    test('DRV-5: the manifest and the registration', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        const container = pkg.contributes.viewsContainers.activitybar.find((c: Json) => c.id === 'tomAi-quest-sidebar');
        assert.deepEqual([container?.title, container?.icon], ['@TOM QUEST', 'resources/tom-quest-sidebar.svg']);
        assert.ok(fs.existsSync(path.join(EXT, 'resources', 'tom-quest-sidebar.svg')));
        assert.deepEqual(pkg.contributes.views['tomAi-quest-sidebar'].map((v: Json) => [v.id, v.name, v.type]), [['tomAi.defaultResources', 'DEFAULT RESOURCES', 'webview']]);
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.showDefaultResources')?.title, '@T: Default Resources');
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerDefaultResourcesView\(context\)/);
    });

    test('DRV-6: the revisioning mode', async () => {
        const shown = page({ quest: 'qa', resources: [], revisioningMode: { mode: 'main', written: false } });
        assert.equal(shown.w.document.getElementById('mode').hidden, false);
        assert.equal(shown.w.document.getElementById('modeValue').textContent, 'main (default)');
        shown.w.document.querySelector('#mode button[data-action="revisioningMode"]').click();
        assert.deepEqual(shown.posted.at(-1), { type: 'revisioningMode' });
        shown.w.close();
        const written = page({ quest: 'qa', resources: [], revisioningMode: { mode: 'releasebranch-free', written: true } });
        assert.equal(written.w.document.getElementById('modeValue').textContent, 'releasebranch-free');
        written.w.close();
        const none = page({ resources: [] });
        assert.equal(none.w.document.getElementById('mode').hidden, true, 'no quest: no mode');
        none.w.close();

        const calls: Json[] = [];
        const view = (pick: string | undefined, answer: Json): RevisioningModeView => ({
            read: () => ({ mode: 'main', written: false }),
            pick: async (current) => { calls.push({ pick: current }); return pick; },
            set: async (mode) => { calls.push({ set: mode }); return answer; },
        });
        assert.deepEqual(await revisioningModeFlow(view('releasebranch-strict', { ok: true, changed: true, cleared: [{}, {}] }), 'qa'), { message: 'Revisioning mode of qa: releasebranch-strict; 2 work type value(s) cleared.' });
        assert.deepEqual(calls, [{ pick: 'main' }, { set: 'releasebranch-strict' }]);
        assert.deepEqual(await revisioningModeFlow(view('main', { ok: true, changed: false }), 'qa'), { message: 'The revisioning mode stays main.' });
        calls.length = 0;
        assert.deepEqual(await revisioningModeFlow(view(undefined, { ok: true }), 'qa'), {}, 'dismissed');
        assert.deepEqual(calls, [{ pick: 'main' }], 'nothing set');
        assert.deepEqual(await revisioningModeFlow(view('releasebranch-free', { ok: false, code: 'declined', error: 'no' }), 'qa'), {}, 'declined');
        assert.deepEqual(await revisioningModeFlow(view('releasebranch-free', { ok: false, code: 'noQuest', error: 'This window has no quest.' }), 'qa'), { error: 'This window has no quest.' });
    });
});
