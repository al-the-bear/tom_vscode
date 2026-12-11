/**
 * The watch on the layout's marker files (utils/workspaceLayout.ts, layoutMarkerWatchTargets).
 *
 *   LMW-1 one target per `.tom` folder of the workspace folder and the root, each once: the base is the `.tom`
 *         folder itself and the pattern a plain file pattern. VS Code watches a pattern with a path separator or
 *         `**` recursively from its base, and outside the workspace folder without `files.watcherExclude`; a
 *         `.tom/…` pattern on the root made every window watch the whole tree. No layout: no target.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { layoutMarkerWatchTargets } from '../workspaceLayout';

describe('the layout marker watch', () => {
    test('LMW-1: the .tom folders, non-recursively', () => {
        const targets = layoutMarkerWatchTargets({ workspaceFolder: '/r/ws', root: '/r' });
        assert.deepEqual(targets.map((t) => t.base), [path.join('/r/ws', '.tom'), path.join('/r', '.tom')]);
        for (const t of targets) {
            assert.equal(t.pattern, '{tom_root,tom_workspace}.yaml');
            assert.ok(!/[\\/]|\*\*/.test(t.pattern), 'a plain file pattern: VS Code watches it without recursion');
        }
        assert.deepEqual(layoutMarkerWatchTargets({ workspaceFolder: '/r', root: '/r' }).map((t) => t.base), [path.join('/r', '.tom')]);
        assert.deepEqual(layoutMarkerWatchTargets(undefined), []);
    });
});
