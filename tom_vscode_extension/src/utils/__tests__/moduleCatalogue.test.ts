/**
 * The module catalogue of `_agent_guidelines/architecture.md` names every module of `src/` (qrfix13;
 * scripts/check-module-catalogue.cjs, `npm run check:module-catalogue`).
 *
 *   MC-1 the catalogue as it is: every non-test module of src/ is named in its folder's row, every top-level file
 *        has a row, no row names a module deleted from src/, and no row claims a module of another folder
 *   MC-2 the check on a small tree: a module missing from its row, a folder without a row, a name of a deleted
 *        module, a module claimed by the wrong row are reported; a module named by its base name or `sub/name`, a
 *        schema without `.json`, and a cross-reference written with its folder (`services/x`) pass; tests and
 *        `.d.ts` files are not modules
 *   MC-3 the layering of architecture.md § Layering on src/ (vscimpb176): no module of services/ imports handlers/ or
 *        tools/, no module of tools/ imports handlers/
 *   MC-4 the layering check on a small tree: a static import, `import type`, `export … from`, a side-effect import,
 *        `require(…)`, `import(…)` and an inline `import('…').Type`, from a subfolder too, are each reported with
 *        file, line and the layer; imports of utils/, types/, managers/ and services/ (from tools/), a handler
 *        importing anything, a test and a comment naming handlers/ are not
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const catalogue = require(path.join(EXT, 'scripts', 'check-module-catalogue.cjs')) as {
    check(o?: { root?: string; text?: string; removed?: Set<string> }): {
        missing: Array<{ folder: string; module: string | null }>;
        removed: Array<{ folder: string; name: string }>;
        misplaced: Array<{ folder: string; name: string; in: string[] }>;
    };
    layering(o?: { root?: string }): Array<{ file: string; line: number; spec: string; layer: string; imports: string }>;
};

function tree(files: Record<string, string>): string {
    const base = path.join(EXT, '..', '..', '..', 'ztmp');
    fs.mkdirSync(base, { recursive: true });
    const root = fs.mkdtempSync(path.join(base, 'vscode_extension_261115_qrfix13_catalogue-'));
    for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}

const table = (rows: string[]): string => ['# Architecture', '', '## Module catalogue (`src/`)', '', '| Folder | Modules |', '| --- | --- |', ...rows, '', '## Next', ''].join('\n');

describe('the module catalogue', () => {
    test('MOCA-1: every module of src/ is named, nothing removed or misplaced', () => {
        const r = catalogue.check();
        assert.deepEqual(r.missing, [], `missing from the catalogue: ${r.missing.map((m) => `${m.folder}${m.module ?? '(row)'}`).join(', ')}`);
        assert.deepEqual(r.removed, [], 'names of removed modules');
        assert.deepEqual(r.misplaced, [], 'modules claimed by the wrong row (write a cross-reference with its folder: `services/x`)');
    });

    test('MOCA-2: the check on a small tree', () => {
        const root = tree({
            'src/extension.ts': '',
            'src/handlers/a-handler.ts': '', 'src/handlers/chat/b.ts': '', 'src/handlers/__tests__/a.test.ts': '',
            'src/services/x.ts': '', 'src/services/y.ts': '', 'src/services/types.d.ts': '',
            'src/config/c.schema.json': '',
            'src/utils/u.ts': '',
        });
        try {
            const text = table([
                '| `extension.ts` | Activation. |',
                '| `handlers/` | `a-handler` (uses `services/x`), `chat/b` |',
                '| `services/` | `x` and `gone` (deleted), also `u` |',
                '| `config/` | the `c.schema` file |',
            ]);
            const r = catalogue.check({ root, text, removed: new Set(['gone', 'x']) });
            assert.deepEqual(r.missing, [{ folder: 'services/', module: 'y' }, { folder: 'utils/', module: null }]);
            assert.deepEqual(r.removed, [{ folder: 'services/', name: 'gone' }], 'a name deleted once but a module now (x) is no removed one');
            assert.deepEqual(r.misplaced, [{ folder: 'services/', name: 'u', in: ['utils/'] }]);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('MOCA-3: services/ imports no handlers/ or tools/, tools/ no handlers/', () => {
        const found = catalogue.layering();
        assert.deepEqual(found, [], `imports across layers:\n${found.map((f) => `  ${f.file}:${f.line} ${f.spec} (${f.layer}/ → ${f.imports}/)`).join('\n')}`);
    });

    test('MOCA-4: the layering check on a small tree', () => {
        const root = tree({
            'src/services/a.ts': [
                "import { x } from '../handlers/x';",
                "import type { T } from '../tools/t';",
                "export { y } from '../handlers/y.js';",
                "import '../handlers/side';",
                "const z = require('../handlers/z.js');",
                "const w = await import('../tools/w.js');",
                "type V = import('../handlers/v').V;",
                "// a comment naming handlers/x and '../handlers/x' is no import",
                "import { u } from '../utils/u';",
                "import type { S } from '../types/s';",
                "import { m } from '../managers/m';",
                "import { b } from './b';",
            ].join('\n'),
            'src/services/sub/deep.ts': "import { h } from '../../handlers/h';\n",
            'src/services/__tests__/a.test.ts': "import { x } from '../../handlers/x';\n",
            'src/tools/t.ts': "import { s } from '../services/s';\nimport { p } from '../handlers/p';\nimport { q } from './q';\n",
            'src/handlers/h.ts': "import { t } from '../tools/t';\nimport { s } from '../services/s';\n",
            'src/utils/u.ts': '',
        });
        try {
            const found = catalogue.layering({ root }).map((f) => `${f.file}:${f.line} ${f.spec} ${f.layer}→${f.imports}`);
            assert.deepEqual(found.sort(), [
                'src/services/a.ts:1 ../handlers/x services→handlers',
                'src/services/a.ts:2 ../tools/t services→tools',
                'src/services/a.ts:3 ../handlers/y.js services→handlers',
                'src/services/a.ts:4 ../handlers/side services→handlers',
                'src/services/a.ts:5 ../handlers/z.js services→handlers',
                'src/services/a.ts:6 ../tools/w.js services→tools',
                'src/services/a.ts:7 ../handlers/v services→handlers',
                'src/services/sub/deep.ts:1 ../../handlers/h services→handlers',
                'src/tools/t.ts:2 ../handlers/p tools→handlers',
            ].sort());
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
