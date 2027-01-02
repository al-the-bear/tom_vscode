/**
 * The window links of a Q&A editor entry (qawinlink1; src/utils/qaWindowLinks.ts).
 *
 *   QWL-1 a Needs attention item of another quest links `from` that quest's live window; one whose `queueTodo`
 *         action goes into a third quest also links `concerns` it (the first action naming another quest)
 *   QWL-2 a suggestion links `from` the quest that filed it and `concerns` the quest it is suggested for
 *   QWL-3 both the same window: one link (`both`); this window: no link; a window reloaded since resolves to the
 *         live window of its quest; a quest with no open window: a link without a window (the click opens one)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { attentionConcernsQuest, entryWindowLinks, questFrontWindow, type WindowLinkContext } from '../qaWindowLinks.js';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const live = new Date(NOW - 5_000).toISOString();
const gone = new Date(NOW - 3_600_000).toISOString();
const CTX: WindowLinkContext = {
    ownWindowId: 'w-me', ownQuest: 'vscode_extension', now: NOW,
    states: [
        { windowId: 'w-me', activeQuest: 'vscode_extension', heartbeat: live },
        { windowId: 'w-core', activeQuest: 'tom_core', heartbeat: live },
        { windowId: 'w-build', activeQuest: 'build_tom', heartbeat: live },
        { windowId: 'w-old', activeQuest: 'tom_core', heartbeat: gone },
    ],
};

describe('an entry\'s window links', () => {
    test('QWL-1: a Needs attention item', () => {
        assert.deepEqual(entryWindowLinks({ fromQuest: 'tom_core' }, CTX), [{ role: 'from', quest: 'tom_core', windowId: 'w-core' }]);
        const concerns = attentionConcernsQuest([{ kind: 'answer' }, { kind: 'queueTodo', todo: 'build_tom/t1' }, { kind: 'sendPrompt', quest: 'tom_uam' }], 'tom_core');
        assert.equal(concerns, 'build_tom', 'the first action naming another quest');
        assert.equal(attentionConcernsQuest([{ kind: 'queueTodo', todo: 'tom_core/t1' }], 'tom_core'), undefined, 'its own quest: none');
        assert.deepEqual(entryWindowLinks({ fromQuest: 'tom_core', concernsQuest: concerns }, CTX), [
            { role: 'from', quest: 'tom_core', windowId: 'w-core' },
            { role: 'concerns', quest: 'build_tom', windowId: 'w-build' },
        ]);
    });

    test('QWL-2: a suggestion', () => {
        assert.deepEqual(entryWindowLinks({ fromQuest: 'build_tom', concernsQuest: 'tom_core' }, CTX), [
            { role: 'from', quest: 'build_tom', windowId: 'w-build' },
            { role: 'concerns', quest: 'tom_core', windowId: 'w-core' },
        ]);
    });

    test('QWL-3: one link, none, a reloaded window, no window open', () => {
        assert.deepEqual(entryWindowLinks({ fromQuest: 'tom_core', concernsQuest: 'tom_core' }, CTX), [{ role: 'both', quest: 'tom_core', windowId: 'w-core' }]);
        assert.deepEqual(entryWindowLinks({ fromQuest: 'vscode_extension', concernsQuest: 'vscode_extension' }, CTX), [], 'this window: none');
        assert.deepEqual(entryWindowLinks({ fromQuest: 'vscode_extension', concernsQuest: 'tom_core' }, CTX), [{ role: 'concerns', quest: 'tom_core', windowId: 'w-core' }]);
        assert.equal(questFrontWindow(CTX, 'tom_core', 'w-old'), 'w-core', 'reloaded since: its quest\'s live window');
        assert.deepEqual(entryWindowLinks({ fromQuest: 'tom_core', fromWindowId: 'w-old' }, CTX), [{ role: 'from', quest: 'tom_core', windowId: 'w-core' }]);
        assert.deepEqual(entryWindowLinks({ fromQuest: 'tom_uam', concernsQuest: 'tom_uam' }, CTX), [{ role: 'both', quest: 'tom_uam' }], 'no open window: the link opens one');
        assert.deepEqual(entryWindowLinks({ fromQuest: 'default' }, CTX), [], 'no quest: none');
    });
});
