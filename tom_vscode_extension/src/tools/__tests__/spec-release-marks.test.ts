/**
 * The specification write tools write release change marks in a release in work (release_cycles 05a_rcy3,
 * src/tools/spec-release-marks.ts, spec-edit-core.ts `runEdit`, the document-set writes in spec-sync-tools.ts).
 *
 *   RELMARKW-1 each value tool in a release in work (`releases/<version>/documents/`, a `PRM` in work with a change set)
 *              writes a release change mark with the change-item token and the attribution, and the changed section's
 *              heading change ids: setContent, setFormField, setHeadline; the answer names the release and items
 *   RELMARKW-2 the structural tools record the change in the heading change ids: addNode (the new item's heading, its
 *              values plain), removeListItem (the list's heading), moveListItem, setItemSectionId, clearSection
 *              (values marked deleted), setCodeSpec and setUnits (the section's heading)
 *   RELMARKW-3 the change items: `changeItems` (a list or comma-separated) wins over the run's `active-change-items`;
 *              neither is refused with `noActiveChangeItem` naming both ways; `marked: false` is refused
 *              (`changeMarksRequired`); nothing is written then
 *   RELMARKW-4 `marked: true` stays a reviewer's proposal: a review mark without a change-item token, no change item
 *              needed; a comment needs none either
 *   RELMARKW-5 tomAi_specApplyEdits marks every edit of a batch with one `changeItems`
 *   RELMARKW-6 outside a release folder, in the initial development, and in a planned release the tools write
 *              plain, as before; a released release refuses the write (`releasedFolder`)
 *   RELMARKW-7 the document-set writes pass the bundled tomspecs `--prm` and `--change-items` in a release in work,
 *              and refuse without change items; outside a release they pass neither
 *   RELMARKW-8 normalize is no edit: in a release in work it passes neither `--prm` nor `--change-items` and needs no
 *              change item
 */

/* eslint-disable @typescript-eslint/naming-convention -- form segments and keys are section ids */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { prmText } from './_releaseFixture.js';
import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import {
    specAddNodeImpl, specApplyEditsImpl, specClearSectionImpl, specMoveListItemImpl, specRemoveListItemImpl, specSetCodeSpecImpl,
    specSetContentImpl, specSetFormFieldImpl, specSetHeadlineImpl, specSetItemSectionIdImpl, specSetUnitsImpl,
} from '../spec-edit-tools.js';
import { specInsertCommentImpl } from '../spec-annotation-tools.js';
import { specDeriveFieldsImpl, specNormalizeImpl, type SpecSyncDeps } from '../spec-sync-tools.js';
import { SpecReviewAnnotations } from 'tom_som_typescript_runtime';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SAMPLE = fs.readFileSync(path.resolve(EXT, '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.yaml'), 'utf8');
const ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_05a_rcy3_marks-')));
after(() => fs.rmSync(ws, { recursive: true, force: true }));

const FR = 'SBP/introductionAndScope/requirements/functionalRequirements';
const FR1 = `${FR}/FRE-REQU-LST-1`;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A `PRM` with a change set (an item), and its release part. */
function prm(r: { version: string; kind: string; status: string; base?: string }): string {
    return `${prmText(r)}    CHI-ITEM-LST changeSet:\n      CHI-ITEM-1:\n        headline: |2-\n          Tenant export\n        content:\n          category: |2-\n            cFeature\n`;
}

let n = 0;
/** A fresh copy of the sample in the release folder `version` (its PRM as given), or outside any release. */
function doc(release?: { version: string; kind: string; status: string; base?: string }): string {
    const dir = release ? path.join(ws, `p${++n}`, 'releases', release.version) : path.join(ws, `plain${++n}`);
    fs.mkdirSync(path.join(dir, 'documents'), { recursive: true });
    if (release) { fs.writeFileSync(path.join(dir, 'app.prm.tomspecs.yaml'), prm(release)); }
    const file = release ? path.join(dir, 'documents', 'meridian.tomspecs.yaml') : path.join(dir, 'meridian.tomspecs.yaml');
    fs.writeFileSync(file, SAMPLE);
    return file;
}
const IN_WORK = { version: '1.1.0', kind: 'minor', status: 'inWork', base: '1.0.0' };

let active: string | undefined = 'CHI-ITEM-1';
const deps: SpecSyncDeps = {
    wsRoot: ws,
    store: new SomDocumentStore(SomModelService.instance, nodeSomDocumentIo),
    service: SomModelService.instance,
    memberAuthor: () => 'alice',
    activeChangeItems: () => active,
};
const run = async <T>(impl: (d: SpecToolDeps, input: T) => Promise<string>, input: T): Promise<Json> => JSON.parse(await impl(deps, input));
const loaded = (file: string) => deps.store.load(file).document;
const TOKEN = /\{@alice [^}]+\}\{#CHI-ITEM-1\}/;

describe('release change marks in the write tools', () => {
    test('RELMARKW-1: the value tools', async () => {
        const file = doc(IN_WORK);
        const content = await run(specSetContentImpl, { file, path: 'SBP/content', text: 'A new summary.' });
        assert.equal(content.ok, true, JSON.stringify(content));
        assert.deepEqual(content.changeMarks, { release: '1.1.0', changeItems: ['CHI-ITEM-1'] });
        let d = loaded(file);
        assert.match(d.content('SBP/content') ?? '', TOKEN, 'a release change mark with its attribution and change items');
        assert.deepEqual(d.changes('SBP'), ['CHI-ITEM-1'], 'the root section\'s heading change ids');
        const marks = new SpecReviewAnnotations(d).listMarks();
        assert.ok(marks.length > 0 && marks.every((m) => m.releaseChange), 'release change marks, not review marks');

        assert.equal((await run(specSetFormFieldImpl, { file, path: `${FR1}/FREP`, field: 'priority', value: 'should' })).ok, true);
        d = loaded(file);
        assert.match(d.formField(`${FR1}/FREP`, 'priority') ?? '', TOKEN);
        assert.deepEqual(d.changes(`${FR1}/FREP`), ['CHI-ITEM-1'], 'a named form is a section of its own (SOM §11.2)');

        assert.equal((await run(specSetHeadlineImpl, { file, path: FR1, headline: 'FR-01 — Capture all orders' })).ok, true);
        assert.match(loaded(file).headline(FR1) ?? '', /\{#CHI-ITEM-1\}/);
    });

    test('RELMARKW-2: the structural tools', async () => {
        const file = doc(IN_WORK);
        const added = await run(specAddNodeImpl, { file, parentPath: FR, childSegment: 'FRE-REQU-LST', month: 10, day: 13, fields: { FRED: { description: 'Archive orders.' } } });
        assert.equal(added.ok, true, JSON.stringify(added));
        let d = loaded(file);
        assert.deepEqual(d.changes(added.path), ['CHI-ITEM-1'], 'the new item\'s heading');
        assert.equal(d.formField(`${added.path}/FRED`, 'description'), 'Archive orders.', 'its values plain');

        assert.equal((await run(specRemoveListItemImpl, { file, itemPath: `${FR}/FRE-REQU-LST-6` })).ok, true);
        assert.deepEqual(loaded(file).changes(`${FR}/FRE-REQU-LST`), ['CHI-ITEM-1'], 'the list\'s heading');

        const other = doc(IN_WORK);
        assert.equal((await run(specMoveListItemImpl, { file: other, itemPath: FR1, toIndex: 2 })).ok, true);
        d = loaded(other);
        const movedChanges = [1, 2, 3].map((i) => d.changes(`${FR}/FRE-REQU-LST-${i}`)).filter((c) => c && c.includes('CHI-ITEM-1'));
        assert.equal(movedChanges.length, 1, 'the moved item gets the items');

        const renamed = doc(IN_WORK);
        assert.equal((await run(specSetItemSectionIdImpl, { file: renamed, itemPath: FR1, sectionId: 'FRE-REQU-CAPTURE' })).ok, true);
        assert.deepEqual(loaded(renamed).changes(FR1), ['CHI-ITEM-1']);

        const cleared = doc(IN_WORK);
        assert.equal((await run(specClearSectionImpl, { file: cleared, path: `${FR1}/FRED` })).ok, true);
        assert.match(loaded(cleared).formField(`${FR1}/FRED`, 'description') ?? '', /\{--[\s\S]*--\}\{@alice [^}]+\}\{#CHI-ITEM-1\}/, 'marked deleted');

        const routed = doc(IN_WORK);
        assert.equal((await run(specSetCodeSpecImpl, { file: routed, path: FR1, codeSpec: 'CsOrder' })).ok, true);
        assert.deepEqual(loaded(routed).changes(FR1), ['CHI-ITEM-1']);
        const units = doc(IN_WORK);
        assert.equal((await run(specSetUnitsImpl, { file: units, path: FR1, units: ['server'] })).ok, true);
        assert.deepEqual(loaded(units).changes(FR1), ['CHI-ITEM-1']);
    });

    test('RELMARKW-3: the change items', async () => {
        const file = doc(IN_WORK);
        const given = await run(specSetContentImpl, { file, path: 'SBP/content', text: 'Given items.', changeItems: 'CHI-ITEM-1, CHI-ITEM-2' });
        assert.deepEqual(given.changeMarks.changeItems, ['CHI-ITEM-1', 'CHI-ITEM-2'], 'the argument wins over the chat variable');
        assert.match(loaded(file).content('SBP/content') ?? '', /\{#CHI-ITEM-1,CHI-ITEM-2\}/);
        active = undefined;
        try {
            const before = fs.readFileSync(file, 'utf8');
            const none = await run(specSetContentImpl, { file, path: 'SBP/content', text: 'No items.' });
            assert.equal(none.code, 'noActiveChangeItem');
            assert.match(none.error, /changeItems/);
            assert.match(none.error, /active-change-items/);
            assert.equal(fs.readFileSync(file, 'utf8'), before, 'nothing written');
            assert.equal((await run(specSetContentImpl, { file, path: 'SBP/content', text: 'Listed.', changeItems: ['CHI-ITEM-1'] })).ok, true);
        } finally { active = 'CHI-ITEM-1'; }
        const plain = await run(specSetContentImpl, { file, path: 'SBP/content', text: 'Plain please.', marked: false });
        assert.equal(plain.code, 'changeMarksRequired');
    });

    test('RELMARKW-4: a reviewer\'s proposal and a comment', async () => {
        const file = doc(IN_WORK);
        active = undefined;
        try {
            const proposal = await run(specSetContentImpl, { file, path: 'SBP/content', text: 'A proposal.', marked: true });
            assert.equal(proposal.ok, true, JSON.stringify(proposal));
            assert.equal(proposal.changeMarks, undefined);
            const marks = new SpecReviewAnnotations(loaded(file)).listMarks();
            assert.ok(marks.length > 0 && marks.every((m) => !m.releaseChange), 'review marks without a change-item token');
            assert.doesNotMatch(loaded(file).content('SBP/content') ?? '', /\{#/);
            const comment = await run(specInsertCommentImpl, { file, path: 'SBP/content', text: 'Why?', afterParagraph: 0 });
            assert.equal(comment.ok, true, JSON.stringify(comment));
        } finally { active = 'CHI-ITEM-1'; }
    });

    test('RELMARKW-5: a batch', async () => {
        const file = doc(IN_WORK);
        active = undefined;
        try {
            const batch = await run(specApplyEditsImpl, {
                file, changeItems: ['CHI-ITEM-1'], edits: [
                    { op: 'setContent', path: 'SBP/content', text: 'Batch summary.' },
                    { op: 'setFormField', path: `${FR1}/FREP`, field: 'priority', value: 'should' },
                    { op: 'setHeadline', path: FR1, headline: 'Batch headline' },
                ],
            });
            assert.equal(batch.ok, true, JSON.stringify(batch));
            const d = loaded(file);
            for (const text of [d.content('SBP/content'), d.formField(`${FR1}/FREP`, 'priority'), d.headline(FR1)]) {
                assert.match(text ?? '', /\{#CHI-ITEM-1\}/, 'every edit marked');
            }
            assert.equal((await run(specApplyEditsImpl, { file, edits: [{ op: 'setContent', path: 'SBP/content', text: 'x' }] })).code, 'noActiveChangeItem');
            assert.equal((await run(specApplyEditsImpl, { file, changeItems: 'CHI-ITEM-1', edits: [{ op: 'setContent', path: 'SBP/content', text: 'x', marked: false }] })).code, 'changeMarksRequired');
        } finally { active = 'CHI-ITEM-1'; }
    });

    test('RELMARKW-6: plain outside a release in work; a released release refused', async () => {
        for (const file of [doc(), doc({ version: '1.0.0', kind: 'initial', status: 'inWork' }), doc({ version: '1.2.0', kind: 'minor', status: 'planned', base: '1.1.0' })]) {
            const r = await run(specSetContentImpl, { file, path: 'SBP/content', text: 'Plain.' });
            assert.equal(r.ok, true, JSON.stringify(r));
            assert.equal(r.changeMarks, undefined);
            assert.equal(loaded(file).content('SBP/content'), 'Plain.');
            assert.equal((await run(specSetContentImpl, { file, path: 'SBP/content', text: 'Plain again.', marked: false })).ok, true);
        }
        const released = doc({ version: '1.0.1', kind: 'patch', status: 'released', base: '1.0.0' });
        assert.equal((await run(specSetContentImpl, { file: released, path: 'SBP/content', text: 'Late.' })).code, 'releasedFolder');
    });

    test('RELMARKW-7: the document-set writes', async () => {
        const calls: string[][] = [];
        const setDeps: SpecSyncDeps = { ...deps, runSync: async (_command, args) => { calls.push(args); return { exitCode: 0, stdout: '{"changes":[],"unresolved":[]}\n', stderr: '' }; } };
        const file = doc(IN_WORK);
        const r = JSON.parse(await specDeriveFieldsImpl(setDeps, { file, dryRun: true }));
        assert.equal(r.ok, true, JSON.stringify(r));
        const args = calls.at(-1)!;
        assert.equal(args[args.indexOf('--prm') + 1], path.join(path.dirname(path.dirname(file)), 'app.prm.tomspecs.yaml'));
        assert.equal(args[args.indexOf('--change-items') + 1], 'CHI-ITEM-1');
        assert.deepEqual(r.changeMarks, { release: '1.1.0', changeItems: ['CHI-ITEM-1'] });
        assert.equal(JSON.parse(await specDeriveFieldsImpl(setDeps, { file, marked: false })).code, 'changeMarksRequired');
        active = undefined;
        try {
            assert.equal(JSON.parse(await specDeriveFieldsImpl(setDeps, { file })).code, 'noActiveChangeItem');
        } finally { active = 'CHI-ITEM-1'; }
        await specDeriveFieldsImpl(setDeps, { file: doc(), dryRun: true });
        assert.equal(calls.at(-1)!.includes('--prm'), false, 'outside a release: plain');
    });

    test('RELMARKW-8: normalize writes no change marks', async () => {
        const calls: string[][] = [];
        const setDeps: SpecSyncDeps = { ...deps, runSync: async (_command, args) => { calls.push(args); return { exitCode: 0, stdout: '{"documents":[]}\n', stderr: '' }; } };
        active = undefined;
        try {
            const r = JSON.parse(await specNormalizeImpl(setDeps, { files: [doc(IN_WORK)], dryRun: true }));
            assert.equal(r.ok, true, JSON.stringify(r));
            assert.equal(r.changeMarks, undefined);
            const args = calls.at(-1)!;
            assert.equal(args.includes('--prm'), false);
            assert.equal(args.includes('--change-items'), false);
        } finally { active = 'CHI-ITEM-1'; }
    });
});
