/**
 * tomAi_sectionHistory and the MD Browser's change-ids badge (release_cycles 10_rcy11; tools/section-history-tools.ts,
 * utils/markdownHeadings.ts, handlers/markdownBrowser-handler.ts `sectionHistory`, media/markdownBrowser/).
 *
 *   SHIST-1 the parsing of `changes`: one id, several, qualified `1.4.1:CI-2`, none; every heading's line and full id
 *   SHIST-2 the tool: the id chain found as a document path, every path an argument, the cache folder git-ignored;
 *           written again only after a newer round report; old files removed; the refusals (no round report yet,
 *           an initial development, an unknown chain, no history); its registration
 *   SHIST-3 the host's request: the release from a document's path, the section from the id chain; the no-badge cases
 *   SHIST-4 the badge: only in a release document and with the capability; a click posts `sectionHistory`; the
 *           short answer shown
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM, VirtualConsole } from 'jsdom';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { SpecDocumentMarkdown } from 'tom_som_typescript_runtime';
import { withTiming } from './_timing.js';
import { argOf, argsOf, releaseFixture } from './_releaseFixture.js';
import { SECTION_HISTORY_FOLDER, SECTION_HISTORY_TOOL, sectionHistoryFile, sectionHistoryImpl, sectionHistoryRequestOf, type SectionHistoryDeps } from '../section-history-tools.js';
import { headingFullIds, parseHeadingLine, transformMarkdown } from '../../utils/markdownHeadings.js';
import { buildMdBrowserTestHostHtml } from '../../handlers/mdBrowserTestHost.js';
import { MD_BROWSER_CAPABILITIES } from '../../utils/mdBrowserProtocol.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import { SomModelService } from '../../services/som-model-service.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const BLUEPRINT = path.join(EXT, 'src', 'utils', '__tests__', 'fixtures', 'release-lines', 'app', 'releases', '1.1.0', 'documents', 'app.sbp.tomspecs.yaml');
const fx = releaseFixture('10_rcy11');
after(() => fx.cleanup());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const report = (round: string): string => [
    '<!-- docspec: change-report/1.0 -->', `# <!--[CHANGE-REPORT]--> Change Report ${round}: app 1.1.0`, '', '## <!--[REPORT]--> Report', '',
    'Kind: round', 'Product: app', 'Version: 1.1.0', `Round: ${round}`, 'FromCommit: aaa', `ToCommit: c0ffee${round.slice(-1)}`, '',
].join('\n');

describe('the section history (10_rcy11)', () => {
    test('SHIST-1: the change ids of a heading', () => {
        assert.deepEqual(parseHeadingLine('## <!--[FR-3] changes="CI-3"--> Login')!.changes, ['CI-3']);
        assert.deepEqual(parseHeadingLine('## <!--[FR-3] units="a" changes="CI-3, CI-7"--> Login')!.changes, ['CI-3', 'CI-7']);
        assert.deepEqual(parseHeadingLine('## <!--[FR-3] changes="1.4.1:CI-2,CI-5"--> Login')!.changes, ['1.4.1:CI-2', 'CI-5'], 'a qualified id kept as written');
        assert.equal(parseHeadingLine('## <!--[FR-3]--> Login')!.changes, undefined);
        assert.equal(parseHeadingLine('## <!--[FR-3] changes=""--> Login')!.changes, undefined, 'an empty list is none');
        assert.deepEqual(headingFullIds(['# <!--[A]--> A', '```', '# not a heading', '```', '## <!--[B] changes="CI-1"--> B', '# <!--[C]--> C'].join('\n')), [
            { line: 1, fullId: 'A' }, { line: 5, fullId: 'A.B', changes: ['CI-1'] }, { line: 6, fullId: 'C' },
        ]);
    });

    test('SHIST-2: the tool', async () => {
        const folder = fx.folder('1.1.0');
        fs.copyFileSync(BLUEPRINT, path.join(folder, 'documents', 'app.sbp.tomspecs.yaml'));
        // The chain of the stage's heading, as the MD Browser shows it.
        const loaded = fx.deps().store.load(path.join(folder, 'documents', 'app.sbp.tomspecs.yaml'));
        const rendition = new SpecDocumentMarkdown(SomModelService.instance.model, loaded.document).exportRootWithMap(loaded.root);
        const chain = headingFullIds(rendition.markdown).find((h) => h.fullId.endsWith('.STAGE-STAG-1'))!.fullId;
        let written = '# History\n\nround-1';
        let runs: string[][] = [];
        const deps = (): SectionHistoryDeps => ({
            ...fx.deps(),
            runHistory: async (args) => {
                runs.push(args);
                const out = argOf(args, '--out')!;
                if (!written) { return { exitCode: 0, stdout: '{"written":null}\n', stderr: '' }; }
                fs.writeFileSync(out, written);
                return { exitCode: 0, stdout: `${JSON.stringify({ written: out })}\n`, stderr: '' };
            },
        });
        const call = async (input: Json, d = deps()): Promise<Json> => JSON.parse(await sectionHistoryImpl(d, input));
        // No round report yet: nothing runs.
        assert.equal((await call({ release: 'app@1.1.0', section: chain })).code, 'noRoundReport');
        assert.equal(runs.length, 0);
        const r1 = path.join(folder, 'phase1_change', '01_Initial Version', 'round-1.change-report.md');
        const r2 = path.join(folder, 'phase1_change', '02_Review', 'round-2.change-report.md');
        fs.writeFileSync(r1, report('round-1'));
        fs.writeFileSync(r2, report('round-2'));
        const past = new Date(Date.now() - 60_000);
        fs.utimesSync(r1, past, past); fs.utimesSync(r2, past, past);
        // An old file of the cache is removed on the run.
        const cache = path.join(folder, SECTION_HISTORY_FOLDER);
        fs.mkdirSync(cache, { recursive: true });
        const stale = path.join(cache, 'OLD.md');
        fs.writeFileSync(stale, 'old');
        const eightDays = new Date(Date.now() - 8 * 24 * 3_600_000);
        fs.utimesSync(stale, eightDays, eightDays);

        const first = await withTiming('tomAi_sectionHistory:typical', () => call({ release: 'app@1.1.0', section: chain }));
        assert.equal(first.ok, true, JSON.stringify(first));
        assert.deepEqual([first.regenerated, first.markdown, first.path], [true, written, 'SBP/deliveryTransitionAndRollout/systemStagePlan/STAGE-STAG-LST-1']);
        assert.equal(first.absolutePath, sectionHistoryFile(folder, chain));
        assert.equal(path.dirname(first.absolutePath), cache);
        const args = runs[0];
        assert.deepEqual([argOf(args, '--release'), argOf(args, '--section'), argOf(args, '--out')], [folder, first.path, first.absolutePath]);
        assert.deepEqual(argsOf(args, '--reports').sort(), [r1, r2].sort(), 'every round report given');
        assert.ok(args.includes('--json'));
        assert.equal(fs.readFileSync(path.join(cache, '.gitignore'), 'utf8').split('\n').includes('*'), true, 'the cache is git-ignored');
        assert.equal(fs.existsSync(stale), false, 'a file older than 7 days removed');

        // No newer round report: the file stands, nothing runs.
        written = '# History\n\nchanged';
        const second = await call({ release: 'app@1.1.0', section: chain });
        assert.deepEqual([second.regenerated, second.markdown, runs.length], [false, '# History\n\nround-1', 1]);
        // A newer round report: written again.
        const later = new Date(Date.now() + 60_000);
        fs.utimesSync(r2, later, later);
        const third = await call({ release: 'app@1.1.0', section: chain });
        assert.deepEqual([third.regenerated, third.markdown, runs.length], [true, '# History\n\nchanged', 2]);

        // The refusals.
        assert.equal((await call({ release: 'app@1.0.0', section: 'SBP' })).code, 'initialDevelopment');
        assert.equal((await call({ release: 'app@1.1.0', section: 'SBP.NOPE' })).code, 'unknownSection');
        assert.equal((await call({ release: 'app@1.1.0' })).code, 'usageError');
        written = '';
        fs.rmSync(first.absolutePath);
        assert.equal((await call({ release: 'app@1.1.0', section: chain })).code, 'noHistory');
        runs = [];
        // The registration.
        assert.equal(SECTION_HISTORY_TOOL.readOnly, true);
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_sectionHistory'));
        assert.ok(Object.values(CATEGORY_MAP).some((list) => list.includes('tomAi_sectionHistory')));
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_sectionHistory` \|/);
        assert.match(doc, /### `tomAi_sectionHistory`/);
    });

    test('SHIST-3: the host\'s request', () => {
        const releaseOf = (f: string): { product: string | null; version: string; kind: string | null } | null => {
            const m = /\/releases\/(\d+\.\d+\.\d+)\/documents\/[^/]+$/.exec(f);
            if (!m) { return null; }
            return { product: 'app', version: m[1], kind: m[1] === '1.0.0' ? 'initial' : 'minor' };
        };
        assert.deepEqual(sectionHistoryRequestOf('/r/products/app/releases/1.1.0/documents/app.sbp.tomspecs.md', 'SBP.DTRO.STAGE-STAG-1', releaseOf), { release: 'app@1.1.0', section: 'SBP.DTRO.STAGE-STAG-1' });
        assert.match((sectionHistoryRequestOf('/r/products/app/documents/app.sbp.tomspecs.md', 'SBP', releaseOf) as { text: string }).text, /no document of a release folder/);
        assert.match((sectionHistoryRequestOf('/r/products/app/releases/1.0.0/documents/app.sbp.tomspecs.md', 'SBP', releaseOf) as { text: string }).text, /initial development/);
        assert.match((sectionHistoryRequestOf('/r/products/app/releases/1.1.0/documents/app.sbp.tomspecs.md', '', releaseOf) as { text: string }).text, /no id chain/);
        const handler = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'markdownBrowser-handler.ts'), 'utf8');
        assert.match(handler, /case 'sectionHistory':\s+\/\/[^\n]*\n\s+await this\._openSectionHistory\(msg\);/);
        assert.match(handler, /if \(answer\.ok && answer\.absolutePath\) \{ openMarkdownBrowser\(this\._context, answer\.absolutePath\); return; \}/);
        assert.match(handler, /releaseDocument: !!releaseFolderOf\(absPath\)/);
    });

    test('SHIST-4: the badge', async (t) => {
        const doc = transformMarkdown(['# <!--[PRM]--> Release', '', '## <!--[SEC-1] changes="CI-3,1.4.1:CI-2"--> Login', '', 'Text.', '', '## <!--[SEC-2]--> Logout', '', 'Done.', ''].join('\n'));
        const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261221_10_rcy11_dom-')));
        t.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
        let n = 0;
        const show = async (o: { releaseDocument?: boolean; capabilities?: readonly string[] }): Promise<Json> => {
            const file = path.join(sandbox, `host-${++n}.html`);
            fs.writeFileSync(file, buildMdBrowserTestHostHtml({ extensionRoot: EXT, document: doc, documentPath: '/r/app/releases/1.1.0/documents/app.prm.tomspecs.md', ...o }));
            const dom = await JSDOM.fromFile(file, { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
            const w = dom.window as Json;
            t.after(() => w.close());
            for (let i = 0; i < 100 && !w.document.querySelector('#contentArea .md-heading'); i++) { await new Promise((r) => setTimeout(r, 50)); }
            return w;
        };
        const w = await show({ releaseDocument: true });
        const heading = w.document.querySelector('.md-heading[data-fullid="PRM.SEC-1"]');
        const badge = heading.querySelector('.mdb-change-ids');
        assert.equal(badge.textContent, 'CI-3 1.4.1:CI-2');
        assert.equal(heading.querySelector('.mdb-heading-changes'), null, 'the badge in place of the quiet label');
        assert.equal(w.document.querySelector('.md-heading[data-fullid="PRM.SEC-2"] .mdb-change-ids'), null, 'a heading without change ids has none');
        badge.click();
        assert.deepEqual(JSON.parse(JSON.stringify((w.__tomHostMessages as Json[]).filter((m) => m.type === 'sectionHistory'))),
            [{ type: 'sectionHistory', filePath: '/r/app/releases/1.1.0/documents/app.prm.tomspecs.md', idChain: 'PRM.SEC-1', changes: ['CI-3', '1.4.1:CI-2'] }]);
        w.postMessage({ type: 'sectionHistoryAnswer', text: 'app@1.1.0 has no round report yet.' }, '*');
        for (let i = 0; i < 40 && !w.document.getElementById('mdbSectionHistoryNotice'); i++) { await new Promise((r) => setTimeout(r, 25)); }
        assert.equal(w.document.getElementById('mdbSectionHistoryNotice').textContent, 'app@1.1.0 has no round report yet.');
        // No release folder, or no capability: no badge (the quiet label stays).
        const plain = await show({});
        assert.equal(plain.document.querySelector('.mdb-change-ids'), null);
        assert.ok(plain.document.querySelector('.mdb-heading-changes'));
        const without = await show({ releaseDocument: true, capabilities: MD_BROWSER_CAPABILITIES.filter((c) => c !== 'sectionHistory') });
        assert.equal(without.document.querySelector('.mdb-change-ids'), null);
        assert.ok(without.document.body.classList.contains('mdb-no-sectionHistory'));
    });
});
