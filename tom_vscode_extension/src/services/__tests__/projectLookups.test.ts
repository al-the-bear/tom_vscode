/**
 * The lookups on the project listing (services/projectLookups.ts, 01a_cex7) and the listing watcher's event filter
 * and debounce (services/projectListingWatch.ts).
 *
 *   PLK-1 mainClonePath strips `@<branch>` from a worktree segment (a scoped `@scope` folder stays);
 *         nearestListedProject resolves a worktree path to the main clone's project
 *   PLK-2 projectByName: found, ambiguous with every candidate, unknown
 *   PLK-3 projectsUnder: an absolute folder, a relative one, `.` (whole segments)
 *   PLK-4 resourceOfProject: the innermost repository of nested ones, a project at a repository's folder, a project
 *         outside every repository, a repository without a usable remote
 *   PLW-1 the events that invalidate: a marker file created or deleted, a content marker changed; not a changed
 *         pubspec, another file, an excluded folder or a worktree folder; the glob names every marker
 *   PLW-2 the debounce: 100 events are one invalidation with every folder; ignored events start no timer
 *   PLW-3 the watched roots: the Tom root, and the workspace folder only when the root does not hold it
 *   PLW-4 the command is contributed (@T: Refresh Project Listing) and registered at activation
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { mainClonePath, nearestListedProject, projectByName, projectsUnder, resourceOfProject } from '../projectLookups.js';
import { ListingInvalidationDebouncer, listingWatchRoots, markerEventInvalidates, markerFilesGlob, type DebounceTimer } from '../projectListingWatch.js';
import { PROJECT_MARKER_FILES } from '../projectListingJs.js';
import type { WorkspaceProject } from '../workspaceProjects.js';

const EXT = path.resolve(__dirname, '..', '..', '..');

const project = (rel: string, name = path.basename(rel)): WorkspaceProject => ({
    id: name, name, path: rel, absolutePath: `/ws/${rel}`, language: 'dart', type: 'dart_package', natures: [],
});

const projects = [
    project('tom_ai/vscode/tom_vscode_extension'),
    project('tom_ai/vscode/tom_vscode_bridge'),
    project('tom_ai/core/tom_core'),
    project('tom_ai/core/sub/tom_core_kernel'),
    project('app/utils', 'utils'),
    project('lib/utils', 'utils'),
    project('outside/tool'),
];

describe('projectLookups', () => {
    test('PLK-1: worktree paths resolve to the main clone', () => {
        assert.equal(mainClonePath('/ws/tom_ai/vscode@feature-x/tom_vscode_extension/src'), '/ws/tom_ai/vscode/tom_vscode_extension/src');
        assert.equal(mainClonePath('C:\\ws\\repo@b\\pkg'), 'C:\\ws\\repo\\pkg');
        assert.equal(mainClonePath('/ws/node_modules/@types/node'), '/ws/node_modules/@types/node', 'a scoped folder stays');
        assert.equal(mainClonePath('/ws/plain/path'), '/ws/plain/path');
        assert.equal(nearestListedProject(projects, '/ws/tom_ai/vscode@feature-x/tom_vscode_extension/src/x.ts')?.name, 'tom_vscode_extension');
        assert.equal(nearestListedProject(projects, '/ws/tom_ai/core/sub/tom_core_kernel/lib')?.name, 'tom_core_kernel');
        assert.equal(nearestListedProject(projects, '/ws/tom_ai/vscode'), undefined);
    });

    test('PLK-2: projectByName', () => {
        const found = projectByName(projects, 'tom_core');
        assert.equal(found.kind === 'found' && found.project.path, 'tom_ai/core/tom_core');
        const ambiguous = projectByName(projects, 'utils');
        assert.deepEqual(ambiguous.kind === 'ambiguous' && ambiguous.candidates.map((p) => p.path), ['app/utils', 'lib/utils']);
        assert.deepEqual(projectByName(projects, 'tom'), { kind: 'unknown' }, 'the full name, not a part');
    });

    test('PLK-3: projectsUnder', () => {
        assert.deepEqual(projectsUnder(projects, '/ws/tom_ai/core').map((p) => p.name), ['tom_core', 'tom_core_kernel']);
        assert.deepEqual(projectsUnder(projects, './tom_ai/vscode/').map((p) => p.name), ['tom_vscode_extension', 'tom_vscode_bridge']);
        assert.deepEqual(projectsUnder(projects, 'tom_ai/core/tom_core').map((p) => p.name), ['tom_core'], 'whole segments: not tom_core_kernel');
        assert.equal(projectsUnder(projects, '.').length, projects.length);
        assert.deepEqual(projectsUnder(projects, 'tom_ai/vs'), []);
    });

    test('PLK-4: resourceOfProject', () => {
        const repos = [
            { absolutePath: '/ws/tom_ai/vscode', url: 'git@github.com:al-the-bear/tom_vscode.git' },
            { absolutePath: '/ws/tom_ai/core', url: 'https://github.com/al-the-bear/tom_core' },
            { absolutePath: '/ws/tom_ai/core/sub', url: 'git@github.com:al-the-bear/tom_core_sub.git' },
            { absolutePath: '/ws/app', url: 'not a remote' },
        ];
        const ext = resourceOfProject(projects[0], repos);
        assert.deepEqual(ext.ok && ext.resource, 'git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/');
        const kernel = resourceOfProject(projects[3], repos);
        assert.equal(kernel.ok && kernel.resource, 'git://github.com/al-the-bear/tom_core_sub#tom_core_kernel/', 'the inner repository');
        const atRoot = resourceOfProject(project('tom_ai/core/sub'), repos);
        assert.equal(atRoot.ok && atRoot.resource, 'git://github.com/al-the-bear/tom_core_sub', 'the whole repository');
        const outside = resourceOfProject(projects[6], repos);
        assert.equal(outside.ok, false);
        assert.match(!outside.ok ? outside.reason : '', /lies in no listed repository/);
        const badRemote = resourceOfProject(projects[4], repos);
        assert.match(!badRemote.ok ? badRemote.reason : '', /no usable remote/);
    });
});

describe('projectListingWatch', () => {
    test('PLW-1: the events that invalidate', () => {
        assert.equal(markerEventInvalidates('/ws/pkg/pubspec.yaml', 'create'), true);
        assert.equal(markerEventInvalidates('/ws/pkg/package.json', 'delete'), true);
        assert.equal(markerEventInvalidates('/ws/pkg/pubspec.yaml', 'change'), false, 'a version change does not invalidate');
        assert.equal(markerEventInvalidates('/ws/pkg/buildkit.yaml', 'change'), true, 'a rename through buildkit.yaml does');
        assert.equal(markerEventInvalidates('/ws/tom_skip.yaml', 'change'), true);
        assert.equal(markerEventInvalidates('/ws/pkg/lib/x.dart', 'create'), false);
        assert.equal(markerEventInvalidates('/ws/pkg/node_modules/dep/package.json', 'create'), false);
        assert.equal(markerEventInvalidates('/ws/pkg/build/x/pubspec.yaml', 'create'), false);
        assert.equal(markerEventInvalidates('/ws/repo@feature-x/pkg/pubspec.yaml', 'create'), false, 'a worktree');
        const glob = markerFilesGlob();
        for (const f of ['pubspec.yaml', 'package.json', 'buildkit.yaml', 'buildkit_master.yaml', 'tom_skip.yaml', 'Cargo.toml', 'CMakeLists.txt', 'MODULE.bazel', 'project.yml', 'build.sbt']) {
            assert.ok(PROJECT_MARKER_FILES.includes(f), f);
            assert.ok(glob.includes(f), f);
        }
    });

    test('PLW-2: 100 events, one invalidation', () => {
        let pending: (() => void) | undefined;
        let sets = 0;
        const timer: DebounceTimer = { set: (fn) => { sets++; pending = fn; return sets; }, clear: () => { pending = undefined; } };
        const flushed: string[][] = [];
        const d = new ListingInvalidationDebouncer((folders) => flushed.push(folders), 2_000, timer);
        assert.equal(d.event('/ws/a.txt', 'create'), false);
        assert.equal(sets, 0, 'an ignored event starts no timer');
        for (let i = 0; i < 100; i++) { d.event(`/ws/pkg${i % 3}/pubspec.yaml`, 'create'); }
        assert.equal(flushed.length, 0, 'nothing before the delay');
        pending?.();
        assert.equal(flushed.length, 1);
        assert.deepEqual(flushed[0].sort(), ['/ws/pkg0', '/ws/pkg1', '/ws/pkg2']);
        d.fire();
        assert.equal(flushed.length, 1, 'nothing left');
    });

    test('PLW-3: the watched roots: the workspace folder only, never the Tom root', () => {
        // A recursive watch on the root ignores files.watcherExclude and floods every window with the events of
        // every build under the root; inside the workspace folder VS Code applies the excludes.
        assert.deepEqual(listingWatchRoots('/ws'), [path.resolve('/ws')]);
        assert.deepEqual(listingWatchRoots(undefined), []);
    });

    test('PLW-4: @T: Refresh Project Listing', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        const cmd = pkg.contributes.commands.find((c: { command: string }) => c.command === 'tomAi.refreshProjectListing');
        assert.equal(cmd?.title, '@T: Refresh Project Listing');
        const handler = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'projectListingWatcher-handler.ts'), 'utf8');
        assert.match(handler, /registerCommand\(REFRESH_PROJECT_LISTING_COMMAND/);
        assert.match(handler, /'tomAi\.refreshProjectListing'/);
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /initProjectListing\(context\)/);
    });
});
