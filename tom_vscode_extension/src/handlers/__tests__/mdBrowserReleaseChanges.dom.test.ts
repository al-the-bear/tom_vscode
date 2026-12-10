/**
 * The MD Browser shows a release's change marks, heading change ids and embedded YAML (release_cycles 05a_rcy1;
 * media/markdownBrowser/main.js, the test host src/handlers/mdBrowserTestHost.ts).
 *
 *   MDBREL-1 a release change mark: drawn as a change mark (`mdb-change-mark`) with its change items as a label and
 *            its attribution and time; no accept / reject; not a change of the Changes or Next-unresolved kinds
 *   MDBREL-2 Accept all leaves it: the page posts `reviewAllChanges`, the host's decision keeps the release change,
 *            which the page shows again
 *   MDBREL-3 a paragraph with a release change and a review proposal: the proposal keeps its buttons
 *   MDBREL-4 a heading with change ids: a quiet label, not a link, the heading's `data-changes`
 *   MDBREL-5 the change-item filter: the items the document names; one chosen steps through its marks and headings
 *   MDBREL-6 an embedded dependency change: a card (id, title, priority, due, status, provider, interface, the
 *            generated todos with their flow status), its description as Markdown with its change mark; Show YAML
 *   MDBREL-7 a block that does not read: the YAML raw under an `embeddedParse` line
 *   MDBREL-8 a change report's embedded section: the YAML under a header naming its media type and schema
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { SpecEmbeddedContent } from 'tom_som_typescript_runtime';

import { buildMdBrowserTestHostHtml } from '../mdBrowserTestHost.js';
import { transformMarkdown } from '../../utils/markdownHeadings.js';
import { decideAllChanges } from '../../services/review-marks.js';
import { embeddedSectionsOf, type MdbEmbeddedSection } from '../../services/mdbEmbeddedSections.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_05a_rcy1_dom-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
let files = 0;
async function open(html: string): Promise<{ w: Win; close(): void }> {
    const file = path.join(SANDBOX, `host-${++files}.html`);
    fs.writeFileSync(file, html);
    const dom = await JSDOM.fromFile(file, { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
    const w = dom.window as Win;
    await new Promise<void>((resolve) => { if (w.document.readyState === 'complete') { resolve(); } else { w.addEventListener('load', () => resolve()); } });
    return { w, close: () => w.close() };
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(done: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !done(); i++) { await sleep(50); }
}
/** The page showing `markdown` as the extension's host shows it (headings transformed), with its embedded sections. */
async function show(t: { after(fn: () => void): void }, markdown: string, embeddedSections?: MdbEmbeddedSection[]): Promise<Win> {
    const page = await open(buildMdBrowserTestHostHtml({
        extensionRoot: EXT, document: transformMarkdown(markdown), documentPath: 'release.prm.tomspecs.md',
        ...(embeddedSections ? { embeddedSections: embeddedSections as unknown as Record<string, unknown>[] } : {}),
    }));
    t.after(() => page.close());
    await until(() => !!page.w.document.querySelector('#contentArea .mdb-block'));
    return page.w;
}

const RELEASE = '{++ by token ++}{@alice 2026-12-10T10:00+01:00}{#CHI-ITEM-3,CHI-ITEM-7}';
const PROPOSAL = '{++ quickly ++}{@bob}';
const DEP_TYPE = 'application/vnd.tom.tomspecs.dependency-changes+yaml';

const DOC = [
    '# <!--[PRM]--> Release',
    '',
    `Users log in ${RELEASE} and ${PROPOSAL}.`,
    '',
    '## <!--[SEC-1] changes="CHI-ITEM-3"--> Login',
    '',
    'Text {--old--}{#CHI-ITEM-7} here.',
    '',
    '## <!--[SEC-2] changes="CHI-ITEM-7"--> Logout',
    '',
    'Done.',
    '',
].join('\n');

describe('the MD Browser and a release\'s changes', () => {
    test('MDBREL-1: a release change mark', async (t) => {
        const w = await show(t, DOC);
        const mark = w.document.querySelector('.mdb-change-mark');
        assert.ok(mark, 'drawn as a change mark');
        assert.equal(mark.getAttribute('data-kind'), 'release-change');
        assert.equal(mark.dataset.changes, 'CHI-ITEM-3,CHI-ITEM-7');
        assert.equal(mark.querySelector('.mdb-change-items').textContent, 'CHI-ITEM-3, CHI-ITEM-7');
        assert.ok(mark.querySelector('ins.mdb-cm-add'), 'the change itself');
        assert.equal(mark.dataset.authors, 'alice');
        assert.equal(mark.dataset.changedAt, '2026-12-10T10:00+01:00');
        assert.equal(mark.querySelector('.mdb-rm-accept, .mdb-rm-reject, .mdb-rm-actions'), null, 'no buttons');
        assert.equal(w.document.querySelectorAll('.mdb-change-mark').length, 2, 'a mark without an attribution too');
        assert.equal(w.document.querySelectorAll('.mdb-rm[data-kind="change"]').length, 1, 'only the proposal is a change to decide');
    });

    test('MDBREL-2: accept all leaves it', async (t) => {
        const w = await show(t, DOC);
        w.document.getElementById('acceptAllBtn').click();
        const posted = (w.__tomHostMessages as Win[]).find((m) => m.type === 'reviewAllChanges');
        assert.deepEqual({ type: posted.type, decision: posted.decision }, { type: 'reviewAllChanges', decision: 'accept' });
        // The host decides with the runtime: the proposal is taken, the release changes stay.
        const decided = decideAllChanges(DOC, 'accept');
        assert.equal(decided.decided, 1);
        const after = await show(t, decided.text);
        assert.equal(after.document.querySelectorAll('.mdb-change-mark').length, 2);
        assert.equal(after.document.querySelectorAll('.mdb-rm[data-kind="change"]').length, 0);
    });

    test('MDBREL-3: a review proposal beside a release change keeps its buttons', async (t) => {
        const w = await show(t, DOC);
        const block = w.document.querySelector('.mdb-change-mark').closest('.mdb-block');
        const proposal = block.querySelector('.mdb-rm[data-kind="change"]');
        assert.ok(proposal.querySelector('.mdb-rm-accept') && proposal.querySelector('.mdb-rm-reject'));
        assert.equal(proposal.dataset.authors, 'bob');
    });

    test('MDBREL-4: a heading with change ids', async (t) => {
        const w = await show(t, DOC);
        const heading = w.document.querySelector('.md-heading[data-fullid="PRM.SEC-1"]');
        assert.equal(heading.dataset.changes, 'CHI-ITEM-3');
        const label = heading.querySelector('.mdb-heading-changes');
        assert.equal(label.textContent, 'CHI-ITEM-3');
        assert.equal(label.closest('a'), null, 'not a link');
        assert.equal(w.document.querySelector('.md-heading[data-fullid="PRM"]').dataset.changes, undefined);
    });

    test('MDBREL-5: the change-item filter', async (t) => {
        const w = await show(t, DOC);
        w.document.getElementById('navKindBtn').click();
        const items = Array.from(w.document.querySelectorAll('#navChangeItems input') as ArrayLike<Win>, (r) => r.dataset.navChangeItem);
        assert.deepEqual(items, ['', 'CHI-ITEM-3', 'CHI-ITEM-7']);
        const seven = w.document.querySelector('#navChangeItems input[data-nav-change-item="CHI-ITEM-7"]');
        seven.checked = true;
        seven.dispatchEvent(new w.Event('change', { bubbles: true }));
        const kinds = Array.from(w.document.querySelectorAll('#navKindPop input[data-nav-kind]') as ArrayLike<Win>).filter((b) => b.checked).map((b) => b.dataset.navKind);
        assert.deepEqual(kinds, ['releaseChanges'], 'choosing an item steps through the release changes');
        const next = w.document.getElementById('navNextBtn');
        const visited: string[] = [];
        for (let i = 0; i < 3; i++) {
            next.click();
            const cur = w.document.querySelector('.mdb-nav-current');
            visited.push(cur.classList.contains('md-heading') ? `heading ${cur.dataset.fullid}` : `mark ${cur.dataset.changes}`);
        }
        assert.deepEqual(visited, ['mark CHI-ITEM-3,CHI-ITEM-7', 'mark CHI-ITEM-7', 'heading PRM.SEC-2'], 'its marks and headings only, in order');
    });
});

describe('the MD Browser and embedded YAML', () => {
    const PRM = [
        '# <!--[PRM]--> Release',
        '',
        '## <!--[DEPCH]--> Dependency Changes',
        '',
        '```yaml',
        '- id: DEP-1',
        '  item_types:',
        '    - dependency-change',
        '  title: Login by token',
        '  priority: high',
        '  due: 2026-12-24',
        '  status: in-progress',
        '  description: The provider offers {++ a token login ++}{#CHI-ITEM-3}.',
        '  spec:',
        '    provider: PRV-PROV-1',
        '    form: change',
        '    interface: POST /token',
        '    generated:',
        '      - todo: core/tok1_abcd-token',
        '        flow: dep_flow@core',
        '        flowStatus: implementing',
        '```',
        '',
    ].join('\n');
    const DEP = new SpecEmbeddedContent({ mediaType: DEP_TYPE, schema: 'dependency-change.schema.json', shape: 'list', itemKey: 'id' });

    test('MDBREL-6: an embedded dependency change as a card', async (t) => {
        const sections = embeddedSectionsOf(PRM, (id) => (id === 'DEPCH' ? DEP : null));
        const w = await show(t, PRM, sections);
        await until(() => !!w.document.querySelector('.mdb-todo-card'));
        const box = w.document.querySelector('.mdb-embedded');
        assert.equal(box.dataset.mediaType, DEP_TYPE);
        assert.equal(box.querySelector('.mdb-embedded-type').textContent, DEP_TYPE);
        const card = box.querySelector('.mdb-todo-card');
        assert.equal(card.querySelector('.mdb-todo-card-id').textContent, 'DEP-1');
        assert.equal(card.querySelector('.mdb-todo-card-title').textContent, 'Login by token');
        const facts = Array.from(card.querySelectorAll('.mdb-todo-card-fact') as ArrayLike<Win>, (f) => f.textContent);
        assert.deepEqual(facts, ['priority high', 'due 2026-12-24', 'status in-progress', 'provider PRV-PROV-1', 'interface POST /token']);
        const mark = card.querySelector('.mdb-todo-card-prose .mdb-change-mark');
        assert.ok(mark, 'the description as Markdown, its change mark drawn');
        assert.equal(mark.dataset.changes, 'CHI-ITEM-3');
        assert.match(card.querySelector('.mdb-todo-card-generated').textContent, /core\/tok1_abcd-token — dep_flow@core: implementing/);
        // Show YAML: the block itself, which edit mode edits as before.
        const pre = box.querySelector('pre.mdb-embedded-yaml');
        assert.ok(pre && /DEP-1/.test(pre.textContent));
        assert.equal(box.classList.contains('mdb-embedded-show-yaml'), false);
        const toggle = box.querySelector('.mdb-embedded-toggle');
        toggle.click();
        assert.equal(box.classList.contains('mdb-embedded-show-yaml'), true);
        assert.equal(toggle.textContent, 'Show cards');
        toggle.click();
        assert.equal(box.classList.contains('mdb-embedded-show-yaml'), false);
    });

    test('MDBREL-7: a block that does not read', async (t) => {
        const broken = PRM.replace('- id: DEP-1', '- id: [DEP-1');
        const sections = embeddedSectionsOf(broken, (id) => (id === 'DEPCH' ? DEP : null));
        assert.ok(sections[0].parseError);
        const w = await show(t, broken, sections);
        await until(() => !!w.document.querySelector('.mdb-embedded'));
        const box = w.document.querySelector('.mdb-embedded');
        assert.match(box.querySelector('.mdb-embedded-parse').textContent, /^embeddedParse: the YAML does not parse: /);
        assert.equal(box.querySelector('.mdb-todo-card'), null);
        assert.ok(/\[DEP-1/.test(box.querySelector('pre').textContent), 'the YAML raw');
        assert.equal(box.querySelector('.mdb-embedded-toggle'), null);
    });

    test('MDBREL-8: a change report\'s embedded section', async (t) => {
        const report = [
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
        const content = new SpecEmbeddedContent({ mediaType: 'application/vnd.tom.tomspecs.change-report+yaml', schema: 'change-report.schema.json', shape: 'map' });
        const sections = embeddedSectionsOf(report, (id) => (id === 'CHANGES' ? content : null));
        const w = await show(t, report, sections);
        await until(() => !!w.document.querySelector('.mdb-embedded'));
        const box = w.document.querySelector('.mdb-embedded');
        assert.equal(box.querySelector('.mdb-embedded-type').textContent, 'application/vnd.tom.tomspecs.change-report+yaml');
        assert.equal(box.querySelector('.mdb-embedded-schema').textContent, 'change-report.schema.json');
        assert.ok(/changes: \[\]/.test(box.querySelector('pre').textContent), 'the YAML block, shown');
        assert.equal(box.querySelector('.mdb-todo-card'), null);
        assert.equal(box.querySelector('pre').classList.contains('mdb-embedded-yaml'), false, 'not hidden: there are no cards');
    });
});
