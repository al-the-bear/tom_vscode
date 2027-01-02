/**
 * The `local:` bracket notation (aog4): a rule heading names a project-local guideline where it is,
 * `## [local:<project path>/_agent_guidelines/<file> § n] rule`, and both guideline readers resolve it directly.
 *
 *   LR-1 tomAi_readGlobalGuideline reads a local reference: the whole file, `.md` added; with `§ <n>` and `§ <title>`
 *        only that section, the header naming the file; a section the file lacks answers its headings
 *   LR-2 a project with `_copilot_guidelines/` only: a reference writing `_agent_guidelines/` finds the file there,
 *        and the other way round
 *   LR-3 a missing file answers the paths looked for (both folder names, relative to the workspace folder) and no
 *        file found by its name elsewhere; a missing project the same
 *   LR-4 a reference that is none: no guidelines folder, an absolute path, `..` — refused with the form to write
 *   LR-5 tomAi_readProjectGuideline reads a local reference (no projectPath needed), and `§` sections of a plain file
 *        name too
 *   LR-6 the parser (utils/guidelineFolders.ts): project path and file, `.md` added, backslashes, the marker only
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { readGlobalGuidelineImpl, readProjectGuidelineImpl } from '../guideline-tools.js';
import { guidelineLevels, isLocalGuidelineReference, parseLocalGuidelineReference } from '../../utils/guidelineFolders.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_270102_aog4_local-')));
after(() => { fs.rmSync(ws, { recursive: true, force: true }); });
const put = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text);
};
put('_agent_guidelines/index_workspace.md', '# Index\n');
put('_agent_guidelines/bridging.md', 'A WORKSPACE GUIDELINE of the same name\n');
put('tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md',
    '# Bridging\n\n## 1. What a bridge is\n\nA bridge wraps a class.\n\n## 2. Regenerating\n\nRun `d4rtgen` after an API change.\n\n## 3. Tests\n\nBRIDGE-FRESH-01.\n');
put('tom_ai/d4rt/tom_d4rt/_agent_guidelines/nested/deep.md', '# Deep\n\nNested file.\n');
put('tom_ai/old/legacy_pkg/_copilot_guidelines/notes.md', '# Notes\n\n## Publishing\n\nPublish by hand.\n');
const scope = { wsRoot: ws, levels: guidelineLevels([path.join(ws, '_agent_guidelines')]) };
const global = (fileName: string): Promise<string> => readGlobalGuidelineImpl(scope, { fileName });

describe('the local: bracket notation (aog4)', () => {
    test('LR-1: a local reference, with and without a section', async () => {
        const whole = await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md');
        assert.match(whole, /^# Bridging\n\n## 1\. What a bridge is/, 'the whole file, no header');
        assert.doesNotMatch(whole, /WORKSPACE GUIDELINE/, 'the project\'s file, not a guideline of the same name');
        assert.equal(await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging'), whole, '.md added');
        assert.equal(await global('[local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md]'), whole, 'brackets dropped');
        const two = await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md § 2');
        assert.match(two, /^Read tom_ai\/d4rt\/tom_d4rt\/_agent_guidelines\/bridging\.md \(project\), § 2: "2\. Regenerating"\./);
        assert.match(two, /Run `d4rtgen` after an API change\./);
        assert.doesNotMatch(two, /BRIDGE-FRESH-01|A bridge wraps/, 'only the section');
        assert.match(await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md § Tests'), /§ Tests: "3\. Tests"[\s\S]*BRIDGE-FRESH-01/, 'by its title');
        assert.match(await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/nested/deep.md'), /^# Deep/, 'a file in a subfolder');
        const noSection = await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md § 9');
        assert.match(noSection, /has no section § 9; the whole file follows\. Its headings:\n {2}- 1\. What a bridge is/);
    });

    test('LR-2: a project with _copilot_guidelines/', async () => {
        const viaNew = await global('local:tom_ai/old/legacy_pkg/_agent_guidelines/notes.md § Publishing');
        assert.match(viaNew, /_copilot_guidelines\/notes\.md \(project\), § Publishing[\s\S]*Publish by hand\./, 'the reference\'s folder name need not match');
        assert.match(await global('local:tom_ai/old/legacy_pkg/_copilot_guidelines/notes.md'), /^# Notes/);
        assert.match(await global('local:tom_ai/d4rt/tom_d4rt/_copilot_guidelines/bridging.md'), /^# Bridging/, 'and the other way round');
    });

    test('LR-3: a missing file answers the paths looked for', async () => {
        const missing = await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/nothere.md § 2');
        assert.match(missing, /^Local guideline not found: 'local:tom_ai\/d4rt\/tom_d4rt\/_agent_guidelines\/nothere\.md § 2'\. Looked for/);
        assert.match(missing, /\n {2}- tom_ai\/d4rt\/tom_d4rt\/_agent_guidelines\/nothere\.md\n {2}- tom_ai\/d4rt\/tom_d4rt\/_copilot_guidelines\/nothere\.md\n/);
        assert.match(missing, /tomAi_listProjectGuidelines \{projectPath: "tom_ai\/d4rt\/tom_d4rt"\}/);
        const byName = await global('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/deep.md');
        assert.match(byName, /^Local guideline not found/, 'no search by the file\'s name (nested/deep.md is not deep.md)');
        assert.match(await global('local:tom_ai/nowhere/_agent_guidelines/bridging.md'), /^Local guideline not found[\s\S]*tom_ai\/nowhere\/_agent_guidelines\/bridging\.md/, 'a missing project');
    });

    test('LR-4: a reference that is none', async () => {
        for (const [ref, why] of [
            ['local:tom_ai/d4rt/tom_d4rt/bridging.md', /names no project guidelines folder/],
            ['local:_agent_guidelines/bridging.md', /names no project guidelines folder/],
            ['local:/etc/_agent_guidelines/x.md', /must stay inside the workspace folder/],
            ['local:../outside/_agent_guidelines/x.md', /must stay inside the workspace folder/],
            ['local:', /names no file/],
        ] as const) {
            const text = await global(ref);
            assert.match(text, /is not readable: /, ref);
            assert.match(text, why, ref);
            assert.match(text, /write local:<project path>\/_agent_guidelines\/<file>/, ref);
        }
    });

    test('LR-5: tomAi_readProjectGuideline', async () => {
        const viaProject = await readProjectGuidelineImpl(scope, { projectPath: '', fileName: 'local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md § 2' });
        assert.match(viaProject, /§ 2: "2\. Regenerating"[\s\S]*d4rtgen/, 'no projectPath needed');
        assert.match(await readProjectGuidelineImpl(scope, { projectPath: 'tom_ai/d4rt/tom_d4rt', fileName: 'bridging.md § 3' }), /§ 3: "3\. Tests"[\s\S]*BRIDGE-FRESH-01/, 'a section of a plain file name');
        assert.equal(await readProjectGuidelineImpl(scope, { projectPath: 'tom_ai/d4rt/tom_d4rt', fileName: 'bridging.md' }),
            fs.readFileSync(path.join(ws, 'tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md'), 'utf8'), 'without a section: the file as it is');
        assert.match(await readProjectGuidelineImpl(scope, { projectPath: '', fileName: 'bridging.md' }), /projectPath is required[\s\S]*unless fileName is a local: reference/);
    });

    test('LR-6: the parser', () => {
        assert.deepEqual(parseLocalGuidelineReference('local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md'), { ok: true, projectPath: 'tom_ai/d4rt/tom_d4rt', relPath: 'bridging.md' });
        assert.deepEqual(parseLocalGuidelineReference(' local: tom_ai\\x\\_copilot_guidelines\\sub\\a '), { ok: true, projectPath: 'tom_ai/x', relPath: 'sub/a.md' });
        assert.equal(parseLocalGuidelineReference('bridging.md'), undefined, 'no marker');
        assert.equal(isLocalGuidelineReference('tom_ai/local:x.md'), false, 'the marker only at the start');
        assert.equal(isLocalGuidelineReference('local:x'), true);
    });
});
