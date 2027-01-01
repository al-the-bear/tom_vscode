/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * tomAi_syncSpecTodos (tools/release-planning-tools.ts, release_cycles 09a_rcy2) on the release fixture, the bundled
 * tomspecs stubbed with fixture plans and the todos in the in-memory store of the dependency fakes; RELEASE PLANNING's
 * *Sync from specification* button.
 *
 *   RSY-1 the default folder: the newest in work or released (a planned one passed over); `:spec-candidates-sync` with
 *         its Blueprint (the document whose root is the Solution Blueprint), `--quests-root`, the product's quest and id,
 *         `--root`, every released PRM as `--prm` and then the PRM of the release in work (syncspecprm1: a feature in its
 *         scope is taken), `--plan-out`, `--json`, run in the product folder; the plan applied, the answer naming what
 *         was created and how many released and in-work PRMs went to the sync; a planned folder's PRM never goes
 *   RSY-2 `release` names the folder (a version or `<product>@<version>`); another product's release, an unknown one, a
 *         product without releases in work or released, a folder without a Blueprint refused
 *   RSY-3 a second sync with nothing to do answers so; `dryRun` answers the plan and writes nothing; a refusal of the
 *         command answered with its code
 *   RSY-4 the button: its summary line of the answer, the handler wired to the tool, the tool registered, categorised,
 *         available and documented
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { argOf, argsOf, releaseFixture } from './_releaseFixture.js';
import { withTiming } from './_timing.js';
import { depFakes } from '../../services/__tests__/_depApplyFakes.js';
import { RELEASE_PLANNING_TOOLS_LIST, syncSpecTodosImpl, type SyncSpecTodosDeps } from '../release-planning-tools.js';
import { syncSpecSummary } from '../../handlers/releasePlanning-handler.js';
import type { BinaryRun } from '../../services/dartBinariesStatus.js';
import type { SpecReleaseCommand } from '../../services/spec-checks.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';

type Json = Record<string, unknown>;
const EXT = path.join(__dirname, '..', '..', '..');
const fx = releaseFixture('09a_rcy2_sync');
after(() => fx.cleanup());
fx.addRelease('1.2.0', { kind: 'minor', status: 'planned', base: '1.1.0' });

const BP = 'products/app/releases/1.1.0/documents/app.sbp.tomspecs.yaml';
/** A plan of the command: a first sync (the groups and two candidates), or nothing. */
function planOf(first: boolean): Json {
    return {
        format: 'candidates-sync-plan', formatVersion: '1.0', quest: 'q', product: 'app', blueprint: BP, idStem: 'appcand', candidatesGroup: null, releases: ['app@1.0.0'],
        ensureGroups: first ? [
            { key: 'candidates', kind: 'candidates', quest: 'q', file: 'candidates.q.todo.yaml', stem: 'appcand', title: 'Candidates of app', product: 'app' },
            { key: 'stage/STAGE-STAG-2', kind: 'stage', quest: 'q', file: 'candidates.q.todo.yaml', stem: 'appcand', title: 'Stage 2', source: `tomspecs:${BP}#STAGE-STAG-2`, product: 'app', group: 'candidates' },
        ] : [],
        create: first ? [{ key: 'item/FPE-ITEM-1', kind: 'feature', item: 'FPE-ITEM-1', quest: 'q', file: 'candidates.q.todo.yaml', stem: 'appcand', title: 'Tenant export', source: `tomspecs:${BP}#FPE-ITEM-1`, product: 'app', category: 'C', group: 'stage/STAGE-STAG-2', status: 'not-started', processes: [{ process: 'candidate', owner: 'app', status: 'accepted' }] }] : [],
        update: [], move: [], cancel: [],
        findings: [{ code: 'unfiledDependency', item: 'FPE-ITEM-2', detail: 'DEP-3 has no generated todo yet' }],
    };
}
const answer = (first: boolean) => (command: SpecReleaseCommand, _args: string[]): BinaryRun => {
    assert.equal(command, 'candidates-sync');
    return { exitCode: 1, stdout: `${JSON.stringify({ blueprint: BP, quest: 'q', product: 'app', written: true, plan: planOf(first) })}\n`, stderr: '' };
};

function deps(run: (c: SpecReleaseCommand, a: string[]) => BinaryRun = answer(true)): SyncSpecTodosDeps & { fakes: ReturnType<typeof depFakes> } {
    const fakes = depFakes();
    fakes.products.set('q', ['app']);
    fakes.put('q', 'todos.q.todo.yaml', { id: 'seed', title: 's', description: 's', status: 'not-started' });
    const base = fx.deps(run);
    return {
        candidates: fakes.ports.todos, store: base.store, service: base.service, root: fx.ws, questsRoot: path.join(fx.ws, '_ai', 'quests'),
        productFolder: (quest, product) => (quest === 'q' && product === 'app' ? fx.specRoot : undefined), runRelease: base.runRelease, fakes,
    };
}

describe('tomAi_syncSpecTodos', () => {
    test('RSY-1: the default folder, the command, the plan applied', async () => {
        fx.calls.length = 0;
        const d = deps();
        const r = JSON.parse(await withTiming('tomAi_syncSpecTodos:typical', () => syncSpecTodosImpl(d, { product: 'app@q' }))) as Json;
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.release, 'app@1.1.0', 'the newest in work or released: 1.2.0 is only planned');
        assert.equal(r.blueprint, BP);
        const args = fx.calls[0].args;
        assert.equal(argOf(args, '--blueprint'), path.join(fx.folder('1.1.0'), 'documents', 'app.sbp.tomspecs.yaml'));
        assert.equal(argOf(args, '--quests-root'), path.join(fx.ws, '_ai', 'quests'));
        assert.deepEqual([argOf(args, '--quest'), argOf(args, '--product'), argOf(args, '--root')], ['q', 'app', fx.ws]);
        assert.deepEqual(argsOf(args, '--prm'), [path.join(fx.folder('1.0.0'), 'app.prm.tomspecs.yaml'), path.join(fx.folder('1.1.0'), 'app.prm.tomspecs.yaml')],
            'the released PRMs, then the release in work\'s; not the planned 1.2.0');
        assert.deepEqual([r.releasedPrms, r.inWorkPrms], [1, 1]);
        assert.ok(argOf(args, '--plan-out') && args.includes('--json'));
        assert.equal(fx.calls[0].cwd, fx.specRoot);
        assert.deepEqual((r.created as Json[]).map((c) => c.item), ['FPE-ITEM-1']);
        assert.deepEqual((r.groups as Json[]).map((g) => [g.key, g.created]), [['candidates', true], ['stage/STAGE-STAG-2', true]]);
        assert.deepEqual((r.findings as Json[]).map((x) => x.code), ['unfiledDependency'], 'findings answered (exit 1 is no failure)');
        assert.ok(d.fakes.get('q', 'appcand1_alpt-fpe-item-1'), 'written through the candidates write path');
        assert.ok(fs.readdirSync(fx.folder('1.1.0')).every((n) => !n.startsWith('.candidates-sync-plan-')), 'the plan file removed');
    });

    test('RSY-2: the folder named, and the refusals', async () => {
        fx.calls.length = 0;
        const r = JSON.parse(await syncSpecTodosImpl(deps(), { product: 'app', release: 'app@1.0.0' })) as Json;
        assert.equal(r.release, 'app@1.0.0');
        assert.equal(argOf(fx.calls[0].args, '--blueprint'), path.join(fx.folder('1.0.0'), 'documents', 'app.sbp.tomspecs.yaml'));
        assert.equal(JSON.parse(await syncSpecTodosImpl(deps(), { product: 'app', release: '1.2.0' })).release, 'app@1.2.0', 'a bare version, a planned folder when named');
        assert.equal(JSON.parse(await syncSpecTodosImpl(deps(), { product: 'app', release: 'other@1.0.0' })).code, 'productMismatch');
        assert.equal(JSON.parse(await syncSpecTodosImpl(deps(), { product: 'app', release: '9.9.9' })).code, 'unknownRelease');
        assert.equal(JSON.parse(await syncSpecTodosImpl(deps(), { product: 'nope' })).code, 'unknownProduct');
        // No folder in work or released; a folder without a Blueprint.
        const only = deps();
        only.productFolder = () => path.join(fx.ws, 'products', 'none');
        fs.mkdirSync(path.join(fx.ws, 'products', 'none', 'releases', '2.0.0', 'documents'), { recursive: true });
        fs.writeFileSync(path.join(fx.ws, 'products', 'none', 'releases', '2.0.0', 'app.prm.tomspecs.yaml'), fs.readFileSync(path.join(fx.folder('1.2.0'), 'app.prm.tomspecs.yaml')));
        assert.equal(JSON.parse(await syncSpecTodosImpl(only, { product: 'app' })).code, 'noRelease');
        assert.equal(JSON.parse(await syncSpecTodosImpl(only, { product: 'app', release: '2.0.0' })).code, 'noBlueprint');
    });

    test('RSY-3: nothing to do, dryRun, a refusal', async () => {
        const d = deps(answer(false));
        const r = JSON.parse(await syncSpecTodosImpl(d, { product: 'app' })) as Json;
        assert.equal(r.note, 'Nothing to do: the candidates group is level with the specification.');
        assert.deepEqual([r.created, r.updated, r.moved, r.cancelled], [[], [], [], []]);
        const dry = deps();
        const dr = JSON.parse(await syncSpecTodosImpl(dry, { product: 'app', dryRun: true })) as Json;
        assert.equal((dr.plan as Json).format, 'candidates-sync-plan');
        assert.equal(dry.fakes.get('q', 'appcand1_alpt-fpe-item-1'), undefined, 'nothing written');
        const refused = deps(() => ({ exitCode: 2, stdout: '{"refused":{"code":"notBlueprint","message":"no Solution Blueprint"}}\n', stderr: '' }));
        const rr = JSON.parse(await syncSpecTodosImpl(refused, { product: 'app' })) as Json;
        assert.deepEqual([rr.ok, rr.code], [false, 'notBlueprint']);
    });

    test('RSY-4: the button, the registration, the docs', () => {
        assert.deepEqual(syncSpecSummary(JSON.stringify({ ok: true, release: 'app@1.1.0', groups: [{ created: true }, { created: false }], created: [1, 2], updated: [], moved: [1], cancelled: [1], left: [1], errors: [], findings: [1] })),
            { ok: true, text: 'Sync from specification (app@1.1.0): 1 group(s) made, 2 created, 1 moved, 1 cancelled, 1 taken left alone, 1 finding(s).' });
        assert.deepEqual(syncSpecSummary(JSON.stringify({ ok: true, release: 'app@1.1.0', groups: [], created: [], updated: [], moved: [], cancelled: [], left: [], errors: [], findings: [] })),
            { ok: true, text: 'Sync from specification (app@1.1.0): nothing to do — the candidates are level with the specification.' });
        assert.deepEqual(syncSpecSummary(JSON.stringify({ ok: false, code: 'noBlueprint', error: 'no Blueprint' })), { ok: false, text: 'Sync from specification failed: no Blueprint' });
        const handler = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'releasePlanning-handler.ts'), 'utf8');
        assert.match(handler, /case 'syncSpec': \{[\s\S]{0,800}tool\.execute\(\{ product: `\$\{this\.product\}@\$\{this\.quest\(\)\}` \}\)[\s\S]{0,200}syncSpecSummary\(/, 'the button runs the tool and shows its summary');
        assert.ok(RELEASE_PLANNING_TOOLS_LIST.some((t) => t.name === 'tomAi_syncSpecTodos'));
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_syncSpecTodos'));
        assert.ok(Object.values(CATEGORY_MAP).some((l) => l.includes('tomAi_syncSpecTodos')));
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_syncSpecTodos` \|/);
        assert.match(doc, /### `tomAi_syncSpecTodos`/);
        assert.match(fs.readFileSync(path.join(EXT, 'doc', 'user_guide.md'), 'utf8'), /\*Sync from specification\* runs tomAi_syncSpecTodos/);
    });
});
