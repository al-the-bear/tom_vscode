/**
 * The embedded YAML sections the MD Browser shows (release_cycles 05a_rcy1, src/services/mdbEmbeddedSections.ts).
 *
 *   MDBEMB-1 a TomSpecs rendition: the PRM's dependency changes (`DEPCH`, its class's section id) found through the
 *            model meta, with media type, schema, shape, item key and the value read; other sections are not
 *   MDBEMB-2 a DocSpecs change report: the section type with a `content:` block, its schema resolved as the DocSpecs
 *            tools resolve it; a document without a declared schema has none
 *   MDBEMB-3 a block that does not read: no value, the `embeddedParse` message with its line; a section without one
 *            yaml block is left out
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SpecEmbeddedContent } from 'tom_som_typescript_runtime';

import { embeddedSectionsOf, liveEmbeddedSections, tomSpecsEmbeddedResolver } from '../mdbEmbeddedSections.js';
import { SomModelService } from '../som-model-service.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_05a_rcy1_embedded-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
// The workspace's own change-report schema (its .tom at the Tom root).
const CHANGE_REPORT_SCHEMA = path.resolve(EXT, '..', '..', '..', '..', '..', '..', '..', '.tom', 'docspecs-schema', 'change-report', 'change-report.1.0.docspecs-schema.yaml');
const DEP_TYPE = 'application/vnd.tom.tomspecs.dependency-changes+yaml';

const PRM = [
    '<!-- docspec: product-and-release-management/1.23 -->',
    '# <!--[PRM]--> <a id="PRM"></a> Product and Release Management',
    '',
    '## <!--[DEPCH] changes="CHI-ITEM-3"--> <a id="DEPCH"></a> Dependency Changes',
    '',
    '```yaml',
    '- id: DEP-1',
    '  title: Login by token',
    '  spec:',
    '    provider: PRV-PROV-1',
    '```',
    '',
].join('\n');

describe('the embedded sections of a document', () => {
    test('MDBEMB-1: a TomSpecs rendition', () => {
        const file = path.join(SANDBOX, 'app.prm.tomspecs.md');
        const sections = liveEmbeddedSections(file, PRM, { service: SomModelService.instance, wsRoot: SANDBOX });
        assert.equal(sections.length, 1);
        const [s] = sections;
        assert.deepEqual({ sectionId: s.sectionId, fullId: s.fullId, mediaType: s.mediaType, shape: s.shape, itemKey: s.itemKey },
            { sectionId: 'DEPCH', fullId: 'PRM.DEPCH', mediaType: DEP_TYPE, shape: 'list', itemKey: 'id' });
        assert.match(String(s.schema), /dependency-change/);
        assert.deepEqual(s.value, [{ id: 'DEP-1', title: 'Login by token', spec: { provider: 'PRV-PROV-1' } }]);
        const resolve = tomSpecsEmbeddedResolver(SomModelService.instance, 'PRM')!;
        assert.equal(resolve('PRM'), null, 'the root holds no embedded value');
        const plain = PRM.replace(/^<!-- docspec.*\n/, '');
        assert.deepEqual(liveEmbeddedSections(path.join(SANDBOX, 'notes.md'), plain, { service: SomModelService.instance, wsRoot: SANDBOX }), [],
            'a Markdown file declaring no schema: none');
    });

    test('MDBEMB-2: a DocSpecs change report', () => {
        const dir = path.join(SANDBOX, '.tom', 'docspecs-schema', 'change-report');
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(CHANGE_REPORT_SCHEMA, path.join(dir, 'change-report.1.0.docspecs-schema.yaml'));
        const text = [
            '<!-- docspec: change-report/1.0 -->',
            '# <!--[CHANGE-REPORT]--> Change Report',
            '',
            '## <!--[CHANGES]--> Changes',
            '',
            '```yaml',
            'document: app.prm.tomspecs.yaml',
            'changes: []',
            '```',
            '',
        ].join('\n');
        const file = path.join(SANDBOX, 'docs', 'report.docspecs.md');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        const service = { schemaIds: [] as string[], schema: () => { throw new Error('not a SOM schema'); } } as never;
        const sections = liveEmbeddedSections(file, text, { service, wsRoot: SANDBOX, layers: { workspaceFolder: SANDBOX, configLayers: [path.join(SANDBOX, '.tom')] } });
        assert.equal(sections.length, 1);
        assert.equal(sections[0].fullId, 'CHANGE-REPORT.CHANGES');
        assert.equal(sections[0].mediaType, 'application/vnd.tom.tomspecs.change-report+yaml');
        assert.equal(sections[0].shape, 'map');
        assert.deepEqual(sections[0].value, { document: 'app.prm.tomspecs.yaml', changes: [] });
        assert.deepEqual(liveEmbeddedSections(file, text.replace(/^<!-- docspec.*\n/, ''), { service, wsRoot: SANDBOX }), [], 'no schema declared: none');
    });

    test('MDBEMB-3: a block that does not read, and a section without one', () => {
        const content = new SpecEmbeddedContent({ mediaType: DEP_TYPE, shape: 'list', itemKey: 'id' });
        const text = '# <!--[A]--> A\n\n## <!--[D]--> D\n\n```yaml\n- id: [unclosed\n```\n\n## <!--[E]--> E\n\nJust prose.\n';
        const sections = embeddedSectionsOf(text, (id) => (id === 'D' || id === 'E' ? content : null));
        assert.equal(sections.length, 1, 'E has no yaml block');
        assert.equal(sections[0].value, undefined);
        assert.match(sections[0].parseError!.message, /^the YAML does not parse: /);
    });
});
