/**
 * The Selected quests pick list's source (vscimpb208; src/services/qaPageData.ts qaQuestChoiceList): a sandbox `_ai`
 * whose quests each hold a Q&A journal and a todo file; while the list is built, every file read is recorded.
 *
 *   QC-1 the list is every quest folder with its short description, the workspace's quests first; it reads the quest
 *        folders, the short descriptions and each quest's recorded workspace folder only — no journal, no todo file —
 *        and a second call within the cache's time reads nothing
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb208_qc-')));
const put = (p: string, text: string): void => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const QUESTS = path.join(SANDBOX, '_ai', 'quests');
for (const [quest, about] of [['alpha', 'The alpha quest'], ['beta', 'The beta quest'], ['gamma', '']] as const) {
    if (about) { put(path.join(QUESTS, quest, `short_description.${quest}.md`), `# ${quest}\n\n${about}\n`); }
    put(path.join(QUESTS, quest, `qa.mbp.${quest}.md`), '# Q&A\n');
    put(path.join(QUESTS, quest, `todos.${quest}.todo.yaml`), 'todos:\n  - id: x1_alda-one\n');
}
installVscodeStub({ workspaceFolders: [SANDBOX] });

import { qaQuestChoiceList } from '../qaPageData.js';

after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

describe('the Selected quests pick list', () => {
    test('QQC-1: from the quest folders and their short descriptions only', () => {
        const read: string[] = [];
        // The module object itself: the namespace import only has getters onto it.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const realFs = require('fs') as { readFileSync: typeof fs.readFileSync };
        const original = realFs.readFileSync;
        realFs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
            read.push(String(file));
            return (original as (...a: unknown[]) => unknown)(file, ...rest);
        }) as typeof fs.readFileSync;
        try {
            const choices = qaQuestChoiceList(1_000_000);
            assert.deepEqual(choices.map((c) => [c.id, c.description]), [['alpha', 'The alpha quest'], ['beta', 'The beta quest'], ['gamma', '']]);
            const inQuests = read.filter((f) => f.startsWith(QUESTS));
            // The short descriptions (gamma has none: tried, not there) and, to know the workspace's quests without a
            // workspace list, each quest's recorded workspace folder (its small config/extension_config.<quest>.yaml).
            assert.deepEqual(inQuests.map((f) => path.basename(f)).sort(), [
                'extension_config.alpha.yaml', 'extension_config.beta.yaml', 'extension_config.gamma.yaml',
                'short_description.alpha.md', 'short_description.beta.md', 'short_description.gamma.md',
            ]);
            assert.ok(!read.some((f) => /qa\.|\.todo\.yaml$/.test(path.basename(f))), 'no journal, no todo file');
            read.length = 0;
            qaQuestChoiceList(1_000_500);
            assert.deepEqual(read.filter((f) => f.startsWith(QUESTS)), [], 'cached: nothing read again');
        } finally {
            realFs.readFileSync = original;
        }
    });
});
