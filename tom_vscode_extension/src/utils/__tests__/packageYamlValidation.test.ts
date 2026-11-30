/**
 * package.json `contributes.yamlValidation`: every schema url names a file the extension ships.
 *
 *   YV-1 each url is relative to the extension folder (`./…`), stays inside it, names an existing file that the VSIX
 *        packs (not under `src/` or `doc/`, which .vscodeignore leaves out), and that file is a JSON schema
 *   YV-2 the prompt panels' drafts (`*.prompt-panel.yaml`) are validated against the panel schema the extension
 *        writes into the root's `.tom` (`resources/schemas/panels/prompt.schema.json`)
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8')) as {
    contributes: { yamlValidation: Array<{ fileMatch: string; url: string }> };
};

describe('package.json yamlValidation', () => {
    test('YV-1: every url names a shipped schema file inside the extension', () => {
        assert.ok(pkg.contributes.yamlValidation.length > 0);
        for (const { fileMatch, url } of pkg.contributes.yamlValidation) {
            assert.match(url, /^\.\//, `${fileMatch}: ${url} is relative to the extension folder`);
            const file = path.resolve(EXT, url);
            assert.ok(file.startsWith(EXT + path.sep), `${fileMatch}: ${url} leaves the extension folder`);
            assert.doesNotMatch(path.relative(EXT, file), /^(src|doc)[\\/]/, `${fileMatch}: ${url} is not packed into the VSIX`);
            assert.ok(fs.existsSync(file), `${fileMatch}: ${url} does not exist`);
            const schema = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
            assert.match(String(schema.$schema ?? ''), /json-schema\.org/, `${fileMatch}: ${url} is a JSON schema`);
        }
    });

    test('YV-2: the prompt panels\' drafts use the shipped panel schema', () => {
        const entry = pkg.contributes.yamlValidation.find((v) => v.fileMatch === '*.prompt-panel.yaml');
        assert.equal(entry?.url, './resources/schemas/panels/prompt.schema.json');
    });
});
