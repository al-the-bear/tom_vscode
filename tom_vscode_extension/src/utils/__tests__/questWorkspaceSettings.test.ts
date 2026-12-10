/**
 * The exclusions of a quest's `.code-workspace` (src/utils/questWorkspaceSettings.ts, vscimpb201): every quest
 * window opens the whole root, so the generated and churning folders of every language are kept out of the file
 * watcher (FSEvents overflowed in every window at once), search and, for the caches, the Explorer.
 *
 *   QW-1 the watcher skips the generated folders of Dart/Flutter, JavaScript/TypeScript, Rust/Java, C/C++ and
 *        Python, test output and scratch, the churning parts of `.git`, the `_ai` trails and machine-local state,
 *        packaged VSIX files — and not the tracked sources (`vendor/`, `bin/`, `lib/`, `src/`) or the `.git`
 *        index and refs the Git views follow
 *   QW-2 search skips the generated folders and the trails; the Explorer only hides caches, never build output
 *        that is looked at (`out/`, `dist/`, `target/`) or sources
 *   QW-3 a new quest's settings: AGENTS.md for Copilot and the three exclusions, written by questCodeWorkspaceText
 *   QW-4 an existing file: what it lacks is added, a pattern it has keeps its value (`false` too), its other
 *        settings and folders stay; a file that has everything is unchanged; one that is no JSON is left alone
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    QUEST_FILES_EXCLUDE, QUEST_SEARCH_EXCLUDE, QUEST_WATCHER_EXCLUDE, questWorkspaceSettings, questWorkspaceTextWithExcludes, withQuestExcludes,
} from '../questWorkspaceSettings.js';
import { questCodeWorkspaceText } from '../workspaceSetup.js';

describe('quest workspace exclusions', () => {
    test('QUWOSE-1: the watcher', () => {
        const generated = ['build', '.dart_tool', 'Pods', '.gradle', 'node_modules', 'out', 'dist', '.next', '.vscode-test', 'target', 'CMakeFiles', '__pycache__', '.venv', '.pytest_cache', 'testlog', 'coverage', 'ztmp'];
        for (const folder of generated) { assert.equal(QUEST_WATCHER_EXCLUDE[`**/${folder}/**`], true, folder); }
        for (const p of ['**/cmake-build-*/**', '**/.git/objects/**', '**/.git/logs/**', '**/_ai/quests/*/history/**', '**/_ai/local/**', '**/*.vsix', '**/.tom/analyzer-cache/**']) {
            assert.equal(QUEST_WATCHER_EXCLUDE[p], true, p);
        }
        for (const kept of ['**/vendor/**', '**/bin/**', '**/lib/**', '**/src/**', '**/.git/**', '**/.git/refs/**', '**/_ai/**', '**/_ai/quests/**']) {
            assert.equal(kept in QUEST_WATCHER_EXCLUDE, false, `${kept} stays watched`);
        }
    });

    test('QUWOSE-2: search and the Explorer', () => {
        for (const p of ['**/out', '**/dist', '**/target', '**/node_modules', '**/__pycache__', '**/_ai/quests/*/history', '**/.tom/analyzer-cache', '**/*.g.dart']) {
            assert.equal(QUEST_SEARCH_EXCLUDE[p], true, p);
        }
        assert.deepEqual(Object.keys(QUEST_FILES_EXCLUDE).sort(),
            ['**/.dart_tool', '**/.idea', '**/.mypy_cache', '**/.pytest_cache', '**/.ruff_cache', '**/__pycache__', '**/build'].sort());
    });

    test('QUWOSE-3: a new quest', () => {
        const s = questWorkspaceSettings();
        assert.equal(s['chat.useAgentsMdFile'], true);
        assert.deepEqual(s['files.watcherExclude'], QUEST_WATCHER_EXCLUDE);
        assert.deepEqual(s['search.exclude'], QUEST_SEARCH_EXCLUDE);
        assert.deepEqual(s['files.exclude'], QUEST_FILES_EXCLUDE);
        assert.deepEqual(JSON.parse(questCodeWorkspaceText()), { folders: [{ path: '../../..' }], settings: s });
        assert.equal(questWorkspaceTextWithExcludes(questCodeWorkspaceText()), null, 'a new quest has them all');
    });

    test('QUWOSE-4: an existing file', () => {
        const existing = {
            folders: [{ path: '../../..' }],
            settings: {
                'chat.useAgentsMdFile': true,
                'files.watcherExclude': { '**/build/**': true, '**/out/**': false, '**/mine/**': true },
                'java.autobuild.enabled': false,
            },
            extensions: { recommendations: ['dart-code.dart-code'] },
        };
        const { workspace, added } = withQuestExcludes(existing);
        const settings = workspace.settings as Record<string, Record<string, unknown>>;
        assert.equal(settings['files.watcherExclude']['**/out/**'], false, 'a pattern switched off stays off');
        assert.equal(settings['files.watcherExclude']['**/mine/**'], true, 'the file\'s own patterns stay');
        assert.equal(settings['files.watcherExclude']['**/target/**'], true);
        assert.equal(added['files.watcherExclude'].includes('**/build/**'), false);
        assert.equal(added['files.watcherExclude'].includes('**/out/**'), false);
        assert.deepEqual(Object.keys(added).sort(), ['files.exclude', 'files.watcherExclude', 'search.exclude']);
        assert.equal(settings['java.autobuild.enabled'] as unknown, false);
        assert.deepEqual(workspace.folders, existing.folders);
        assert.deepEqual(workspace.extensions, existing.extensions);
        assert.equal(existing.settings['files.watcherExclude']['**/target/**' as '**/build/**'], undefined, 'the input is not changed');

        const once = questWorkspaceTextWithExcludes(JSON.stringify(existing))!;
        assert.match(once.text, /^\{\n\t"folders"/);
        assert.equal(questWorkspaceTextWithExcludes(once.text), null, 'a second run changes nothing');
        assert.equal(questWorkspaceTextWithExcludes('{ // comment\n}'), null, 'no JSON: left alone');
        assert.equal(questWorkspaceTextWithExcludes('[1]'), null);
    });
});
