/**
 * The PomContext the extension passes to tom_aiom_ts_api (idea agentkit_and_om, part Extension Migration).
 *
 *   POMC-1 built from the window's layout: the `_ai` folder at its real path (a linked `_ai` resolved), the host
 *          slug, the Tom root
 *   POMC-2 the attention folder: `TOM_ATTENTION_DIR` when set (trimmed, made absolute), else `~/.tom/attention`
 *   POMC-3 kept: the same object on every call while the `_ai` folder stays; reset builds it again
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pom-context-')));
const REAL_AI = path.join(BASE, 'shared_ai');
const WS = path.join(BASE, 'ws');
fs.mkdirSync(path.join(REAL_AI, 'quests'), { recursive: true });
fs.mkdirSync(WS, { recursive: true });
fs.symlinkSync(REAL_AI, path.join(WS, '_ai'), 'dir');
installVscodeStub({ workspaceFolders: [WS] });
after(() => fs.rmSync(BASE, { recursive: true, force: true }));

import { attentionFolderFromEnv, buildPomContext, pomContext, resetPomContext } from '../pomContext.js';
import { hostSlugOf } from '../hostSlug.js';
import { WsPaths } from '../workspacePaths.js';

describe('the PomContext', () => {
    test('POMC-1 built from the layout, the linked _ai resolved', () => {
        const ctx = buildPomContext();
        assert.ok(ctx, 'a workspace with an _ai folder has a context');
        assert.equal(ctx.aiFolder, REAL_AI, 'the link resolved, so the API sees each todo file once');
        assert.equal(ctx.host, hostSlugOf());
        assert.equal(ctx.tomRoot, path.resolve(WsPaths.tomRoot ?? path.dirname(WsPaths.aiRoot ?? '')));
    });

    test('POMC-2 the attention folder', () => {
        assert.equal(attentionFolderFromEnv({}), path.join(os.homedir(), '.tom', 'attention'));
        assert.equal(attentionFolderFromEnv({ TOM_ATTENTION_DIR: '  ' }), path.join(os.homedir(), '.tom', 'attention'), 'blank is unset');
        assert.equal(attentionFolderFromEnv({ TOM_ATTENTION_DIR: path.join(BASE, 'att') }), path.join(BASE, 'att'));
        assert.equal(attentionFolderFromEnv({ TOM_ATTENTION_DIR: 'rel/att' }), path.resolve('rel/att'), 'made absolute');
    });

    test('POMC-3 kept while the _ai folder stays', () => {
        resetPomContext();
        const a = pomContext();
        assert.equal(pomContext(), a, 'the same context on every call');
        resetPomContext();
        const b = pomContext();
        assert.notEqual(b, a, 'built again after a reset');
        assert.deepEqual(b, a);
    });
});
