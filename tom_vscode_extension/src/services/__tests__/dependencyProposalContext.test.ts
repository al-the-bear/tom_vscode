/**
 * What a dependency proposal's question says beyond the plan (depq1; services/dependencyProposalContext.ts), on the
 * real TomSpecs runtime: two interface extracts of an integration specification, its history stubbed.
 *
 *   DPC-1 a bodyRefresh: the provider's filed copy is the version before, our section now the one after; both rendered
 *         as Markdown (the section's text, no YAML); the differences one row per changed passage with old and new; the
 *         section's heading and id chain
 *   DPC-2 why it changed: the revision entry added since the extract's commit that names the section, the question
 *         answered in the section at a commit since (id, topic, answer), the commits; no commit in the filed version:
 *         the reason says the history cannot be read
 *   DPC-3 the provider's state: the filed todo's status, flow and release, completed; a todo not found says so
 *   DPC-4 a difference in review marks only is no difference; an interfaceChanged takes our section as the version
 *         before
 *   DPC-5 the question built from the context (services/dependencyProposals.ts): the short version, both versions,
 *         the difference table, the reason, the provider state, every answer with what it does not do, and YAML only
 *         inside the collapsed appendix
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { SpecDocument, SpecQuestionDraft, SpecReviewAnnotations, revisionListPath, yamlEncode } from 'tom_som_typescript_runtime';
import { SomModelService } from '../som-model-service.js';
import { buildProposalContext, fragmentHeader, type ContextTodo, type ProposalContextSources } from '../dependencyProposalContext.js';
import { proposalQuestion, type DependencyProposal } from '../dependencyProposals.js';

const service = SomModelService.instance;
const model = service.model;
const ROOT = model.roots.find((r) => r.sectionId === 'IIS')!.type;
const tree = service.metaTree(ROOT);
const LIST = 'IIS/externalInterfaces/EIE-INTE-LST';

/** An integration specification with the webhook interface holding `rules` as its validation rules. */
function iis(rules: string[]): { doc: SpecDocument; at: string } {
    const doc = new SpecDocument();
    doc.addListItem(LIST, 'EIE-INTE-OIDC-PROVIDER');
    const at = doc.addListItem(LIST, 'EIE-INTE-WEBHOOK');
    doc.setHeadline(at, 'The audit webhook');
    rules.forEach((text, i) => {
        const rule = doc.addListItem(`${at}/dataSpec/INDASP-VALI-LST`, `INDASP-VALI-WEBHOOK-${i + 1}`);
        doc.setContent(rule, text);
    });
    return { doc, at };
}

/** The extract of `doc` as a dependency change's body holds it: the document and its `fragment:` header. */
function extract(doc: SpecDocument, at: string, commit?: string): string {
    return `${yamlEncode(doc, tree, service.modelVersion, null)}fragment:\n  path: ${at}\n${commit ? `  commit: ${commit}\n` : ''}`;
}

const FILED = iis(['Retry three times.', 'Sign every call.']);
const NOW = iis(['Retry five times, then give up.', 'Sign every call.']);
const PATH = NOW.at;

/** The document at the extract's commit (without the new revision entry) and at a later commit (the question answered). */
function history(): { then: SpecDocument; later: SpecDocument; now: SpecDocument } {
    const then = iis(['Retry three times.', 'Sign every call.']).doc;
    const later = iis(['Retry five times, then give up.', 'Sign every call.']).doc;
    const rule = `${PATH}/dataSpec/INDASP-VALI-LST-1`;
    const notes = new SpecReviewAnnotations(later);
    notes.insertQuestion({
        path: rule, afterParagraph: 0,
        question: new SpecQuestionDraft({ id: 'DQ-9', topic: 'retries', text: 'How often does the webhook retry?', options: ['three times', 'five times'] }),
    });
    notes.setAnswer('DQ-9', '(b) five times, then give up');
    const now = iis(['Retry five times, then give up.', 'Sign every call.']).doc;
    for (const d of [then, now]) {
        const list = revisionListPath(model, d)!;
        const first = d.addListItem(list, 'RVENT-REVS-1');
        d.setFormField(`${first}/content`, 'summary', 'Initial version.');
    }
    const list = revisionListPath(model, now)!;
    const added = now.addListItem(list, 'RVENT-REVS-2');
    now.setFormField(`${added}/content`, 'version', '0.2');
    now.setFormField(`${added}/content`, 'summary', 'EIE-INTE-WEBHOOK: five retries (DQ-9).');
    const other = now.addListItem(list, 'RVENT-REVS-3');
    now.setFormField(`${other}/content`, 'summary', 'Something else entirely.');
    return { then, later, now };
}

function sources(o: { todo?: ContextTodo; noHistory?: boolean } = {}): ProposalContextSources {
    const h = history();
    const texts: Record<string, string> = { abc1234: yamlEncode(h.then, tree, service.modelVersion, null), def5678: yamlEncode(h.later, tree, service.modelVersion, null) };
    return {
        model,
        metaTree: (t) => service.metaTree(t),
        iis: { document: h.now, rootType: ROOT },
        summary: (p) => {
            if (p === PATH) { return { sectionId: 'EIE-INTE-WEBHOOK', headline: 'The audit webhook' }; }
            if (p === 'IIS') { return { sectionId: 'IIS' }; }
            if (p === 'IIS/externalInterfaces') { return { sectionId: 'EXIN' }; }
            return {};
        },
        ...(o.noHistory ? {} : {
            history: {
                commitsSince: () => [{ sha: 'def5678', subject: 'tom_app@1.0.0: DQ-9 answered, the retries changed' }],
                textAt: (sha) => texts[sha] ?? null,
            },
        }),
        todo: (ref) => (ref === 'core/dep4' ? (o.todo ?? { title: 'The audit webhook in tom_core', status: 'completed', release: 'tom_core@2.1.0', processes: [{ process: 'dependency-tracking', status: 'delivered' }] }) : undefined),
    };
}

const FACTS = { title: 'The audit webhook', provider: 'PRV-PROV-1', interface: PATH, features: ['FPE-ITEM-1'], changeItems: ['CHI-ITEM-2'] };
const REFRESH: DependencyProposal = {
    kind: 'bodyRefresh', entry: 'DEP-4', todo: 'core/dep4', concerns: 'text', side: 'ours',
    ours: extract(NOW.doc, PATH), theirs: extract(FILED.doc, PATH, 'abc1234'), options: ['send', 'keep'], detail: 'our section changed since it was filed',
};

describe('the context of a dependency proposal', () => {
    test('DPC-1: the versions rendered, the differences, the section', () => {
        assert.deepEqual(fragmentHeader(REFRESH.theirs), { path: PATH, commit: 'abc1234' }, 'the header of the filed version');
        const c = buildProposalContext(sources(), REFRESH, FACTS);
        assert.equal(c.before?.label, 'The provider\'s copy (as filed)');
        assert.equal(c.after?.label, 'Our section now');
        assert.match(c.before?.markdown ?? '', /Retry three times\./);
        assert.match(c.after?.markdown ?? '', /Retry five times, then give up\./);
        for (const v of [c.before, c.after]) {
            assert.doesNotMatch(v?.markdown ?? '', /version: 2|document:|^\s+[A-Z]+-[A-Z0-9-]+ \w+:$/m, 'Markdown, not YAML');
            assert.doesNotMatch(v?.markdown ?? '', /^#{1,2} |<a id=|<!--/m, 'no heading above level 3, anchor, id comment or directive inside the question');
            assert.match(v?.markdown ?? '', /^### The audit webhook\n/, 'the section\'s own heading first, at level 3; its ancestors left out');
        }
        assert.deepEqual(c.differences?.map((d) => [d.old, d.new]), [['Retry three times.', 'Retry five times, then give up.']]);
        assert.match(c.differences?.[0].field ?? '', /INDASP-VALI/);
        assert.deepEqual(c.section, { heading: 'The audit webhook', idChain: 'IIS.EXIN.EIE-INTE-WEBHOOK' });
    });

    test('DPC-2: why it changed', () => {
        const r = buildProposalContext(sources(), REFRESH, FACTS).reasons!;
        assert.equal(r.since, 'abc1234');
        assert.deepEqual(r.revisions.map((e) => [e.id, e.version, e.summary]), [['RVENT-REVS-2', '0.2', 'EIE-INTE-WEBHOOK: five retries (DQ-9).']], 'the entry added since, naming the section; not the one that names it not');
        assert.deepEqual(r.questions.map((q) => [q.id, q.topic]), [['DQ-9', 'retries']]);
        assert.match(r.questions[0].answer ?? '', /five times/);
        assert.deepEqual(r.commits, [{ sha: 'def5678', subject: 'tom_app@1.0.0: DQ-9 answered, the retries changed' }]);
        const noCommit = buildProposalContext(sources(), { ...REFRESH, theirs: extract(FILED.doc, PATH) }, FACTS).reasons!;
        assert.match(noCommit.note ?? '', /names no commit/);
        const noHistory = buildProposalContext(sources({ noHistory: true }), REFRESH, FACTS).reasons!;
        assert.match(noHistory.note ?? '', /history is not available/);
    });

    test('DPC-3: the provider\'s state', () => {
        assert.deepEqual(buildProposalContext(sources(), REFRESH, FACTS).provider, {
            todo: 'core/dep4', title: 'The audit webhook in tom_core', status: 'completed', flows: ['dependency-tracking: delivered'], release: 'tom_core@2.1.0', completed: true,
        });
        const gone = buildProposalContext(sources(), { ...REFRESH, todo: 'core/gone' }, FACTS).provider!;
        assert.equal(gone.completed, false);
        assert.match(gone.missing ?? '', /not in its quest/);
    });

    test('DPC-4: review marks only; interfaceChanged', () => {
        const marked = iis(['{~~ Retry three times. ~> Retry five times, then give up. ~~}{@alice}', 'Sign every call.']);
        const c = buildProposalContext(sources(), { ...REFRESH, theirs: extract(marked.doc, PATH, 'abc1234') }, FACTS);
        assert.deepEqual(c.differences, [], 'equal with the marks accepted');
        const changed = buildProposalContext(sources(), { ...REFRESH, kind: 'interfaceChanged', side: 'theirs', options: ['adopt', 'keep'] }, FACTS);
        assert.equal(changed.before?.label, 'Our section (as filed)');
        assert.match(changed.before?.markdown ?? '', /Retry five times/, 'ours is the version before');
    });

    test('DPC-5: the question from the context', () => {
        const q = proposalQuestion('tom_app@1.0.0', REFRESH, FACTS, buildProposalContext(sources(), REFRESH, FACTS));
        const doc = q.document!;
        const [body, appendix] = doc.split('<details>');
        assert.match(body, /^# tom_app@1\.0\.0 DEP-4: The audit webhook\n\n\*\*In short\.\*\* tom_app@1\.0\.0 DEP-4 \(The audit webhook\), provider PRV-PROV-1: /);
        assert.match(body, /\*The audit webhook\* \(`IIS\.EXIN\.EIE-INTE-WEBHOOK`\)/);
        assert.match(body, /Recommended: \*\*Send ours to the provider\*\* — the provider should build what our section says now; its todo is completed/);
        assert.match(body, /## The provider's copy \(as filed\)\n\n[\s\S]*Retry three times\.[\s\S]*## Our section now\n\n[\s\S]*Retry five times/);
        assert.match(body, /## The differences\n\n\| Field or passage \| The provider's copy \(as filed\) \| Our section now \|\n\| --- \| --- \| --- \|\n\| [^|]*INDASP-VALI[^|]* \| Retry three times\. \| Retry five times, then give up\. \|/);
        assert.match(body, /## Why it changed[\s\S]*\*\*RVENT-REVS-2\*\* 0\.2: EIE-INTE-WEBHOOK: five retries[\s\S]*\*\*DQ-9\*\* — retries[\s\S]*`def5678`/);
        assert.match(body, /## The provider's state\n\n- \*\*Todo:\*\* `core\/dep4` — The audit webhook in tom_core\n- \*\*Status:\*\* completed\n- \*\*Flow:\*\* dependency-tracking: delivered\n- \*\*The provider's release:\*\* tom_core@2\.1\.0\n- \*\*Its work is completed:/);
        assert.match(body, /- \*\*Send ours to the provider\*\* \(recommended: [^)]*\): the filed todo's body is replaced[^\n]*It does not reopen the provider's todo/);
        assert.match(body, /- \*\*Keep ours\*\*: nothing is written[^\n]*It does not tell the provider/);
        assert.doesNotMatch(body, /```yaml|^version: 2$|^document:$/m, 'no YAML outside the appendix');
        assert.match(appendix, /<summary>The raw fragments[\s\S]*```yaml\n[\s\S]*^version: 2$[\s\S]*<\/details>/m);
    });
});
