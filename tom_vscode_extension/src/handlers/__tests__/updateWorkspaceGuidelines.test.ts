/**
 * Updating a workspace's guidelines from the template (vscimpb204; utils/guidelineUpdate.ts,
 * handlers/updateWorkspaceGuidelines-handler.ts), on sandbox folders with a scripted UI.
 *
 *   GU-1 the plan: new (written), same (nothing), update (the record says the template wrote it: written), changed
 *        locally (kept unless overwrite all), unknown (kept unless overwrite all and delete; `retired` when the
 *        template wrote it once and it is unchanged); only the guidelines folders count
 *   GU-2 the record: written files get the template's hash, deleted ones go, sorted; a bad record reads as none
 *   GU-3 the levels: a root with a workspace folder gets root/ for the root and workspace/ (the root token written)
 *        for the folder; `only: 'root'` the root alone; standalone (or the root's own window) both parts as one
 *   GU-4 the flow: the analysis is shown before anything is written (per level, the counts, the no-record warning,
 *        the files by state); keepMine writes new and unchanged ones, keeps the user's, records them; overwriteAll
 *        overwrites the user's; overwriteAllDeleteUnknown also deletes the unknown ones; cancelled writes nothing
 *   GU-5 up to date: nothing to do, said, no choice asked
 *   GU-6 the command is declared (`@T: Update Workspace Guidelines`), registered, and in Extension Tools
 *   GU-7 the root's skills (vscimpb212): the root level (also the root's own window) covers `.claude/skills/` beside its
 *        guidelines, with the same analysis, modes and record; a workspace folder's level (and a standalone folder,
 *        which is no root and gets no skills) only its guidelines, so its
 *        own skills are never in the plan (a reset leaves them); caches and installed packages are never the user's
 *        files; a script is written executable, by the update and by the setup
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { guidelineUpdateReport, manifestAfter, parseManifest, planGuidelineUpdate, sha256, type GuidelineUpdateMode } from '../../utils/guidelineUpdate.js';
import { readLocalGuidelines, runGuidelineUpdate, templateLevels, type GuidelineLevel, type GuidelineUpdateUi, type ModeCounts } from '../updateWorkspaceGuidelines-handler.js';
import { standaloneEntries, unpackTemplate } from '../../utils/workspaceSetup.js';
import { EXTENSION_TOOLS } from '../../utils/extensionToolsCatalog.js';
import type { ZipEntry } from '../../utils/zipArchive.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb204_gu-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const B = (s: string): Buffer => Buffer.from(s);
let counter = 0;
const dir = (): string => { const d = path.join(SANDBOX, `w${++counter}`); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (d: string, rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); };
const read = (d: string, rel: string): string => fs.readFileSync(path.join(d, rel), 'utf8');

function ui(mode: GuidelineUpdateMode | undefined): GuidelineUpdateUi & { log: string[]; reports: string[]; counts: ModeCounts[] } {
    const u = {
        log: [] as string[], reports: [] as string[], counts: [] as ModeCounts[],
        async showReport(md: string) { u.log.push('report'); u.reports.push(md); },
        async pickMode(c: ModeCounts) { u.log.push('pick'); u.counts.push(c); return mode; },
        async showDone(m: string) { u.log.push(`done ${m}`); },
        async showError(m: string) { u.log.push(`error ${m}`); },
    };
    return u;
}

describe('updating the workspace guidelines', () => {
    test('GU-1: the plan', () => {
        const template = new Map([
            ['_agent_guidelines/new.md', B('new')],
            ['_agent_guidelines/same.md', B('same')],
            ['_agent_guidelines/upd.md', B('upd v2')],
            ['_agent_guidelines/mine.md', B('mine v2')],
        ]);
        const local = new Map([
            ['_agent_guidelines/same.md', B('same')],
            ['_agent_guidelines/upd.md', B('upd v1')],
            ['_agent_guidelines/mine.md', B('my own edit')],
            ['_agent_guidelines/own.md', B('my file')],
            ['_agent_guidelines/old.md', B('old template file')],
        ]);
        const manifest = { version: 1 as const, files: { '_agent_guidelines/upd.md': sha256('upd v1'), '_agent_guidelines/mine.md': sha256('mine v1'), '_agent_guidelines/old.md': sha256('old template file') } };
        const keep = planGuidelineUpdate(template, local, manifest, 'keepMine');
        assert.deepEqual(keep.map((p) => [p.path.split('/')[1], p.state, p.action]), [
            ['mine.md', 'changedLocally', 'skip'], ['new.md', 'new', 'write'], ['old.md', 'unknown', 'none'], ['own.md', 'unknown', 'none'], ['same.md', 'same', 'none'], ['upd.md', 'update', 'write'],
        ]);
        assert.equal(keep.find((p) => p.path.endsWith('old.md'))!.retired, true, 'the template once wrote it, unchanged since');
        assert.equal(keep.find((p) => p.path.endsWith('own.md'))!.retired, undefined);
        assert.deepEqual(planGuidelineUpdate(template, local, manifest, 'overwriteAll').filter((p) => p.action !== 'none').map((p) => [p.path.split('/')[1], p.action]),
            [['mine.md', 'write'], ['new.md', 'write'], ['upd.md', 'write']]);
        assert.deepEqual(planGuidelineUpdate(template, local, manifest, 'overwriteAllDeleteUnknown').filter((p) => p.action === 'delete').map((p) => p.path.split('/')[1]), ['old.md', 'own.md']);
        // Without a record every differing file counts as the user's.
        assert.equal(planGuidelineUpdate(template, local, undefined, 'keepMine').find((p) => p.path.endsWith('upd.md'))!.state, 'changedLocally');
    });

    test('GU-2: the record', () => {
        const before = { version: 1 as const, templateVersion: 1, files: { 'b.md': 'x', 'gone.md': 'y' } };
        assert.deepEqual(manifestAfter(before, new Map([['a.md', B('A')]]), ['gone.md'], 2), { version: 1, templateVersion: 2, files: { 'a.md': sha256('A'), 'b.md': 'x' } });
        assert.deepEqual(manifestAfter(undefined, new Map(), []), { version: 1, files: {} });
        assert.equal(parseManifest('{"version":2,"files":{}}'), undefined);
        assert.equal(parseManifest('not json'), undefined);
        assert.deepEqual(parseManifest('{"version":1,"files":{"a.md":"h"}}'), { version: 1, files: { 'a.md': 'h' } });
    });

    test('GU-3: the levels', () => {
        const zip: ZipEntry[] = [
            { path: 'root/_agent_guidelines/shared.md', data: B('shared') },
            { path: 'root/CLAUDE.md', data: B('root claude') },
            { path: 'workspace/_agent_guidelines/own.md', data: B('see {{root}}/x') },
            { path: 'workspace/AGENTS.md', data: B('agents') },
        ] as ZipEntry[];
        const two = templateLevels(zip, { root: '/r', workspaceFolder: '/r/a/ws', standalone: false });
        assert.deepEqual(two.map((l) => [l.label, l.dir, [...l.template.keys()]]), [
            ['The root', '/r', ['_agent_guidelines/shared.md']],
            ['This workspace folder', '/r/a/ws', ['_agent_guidelines/own.md']],
        ]);
        assert.equal(two[1].template.get('_agent_guidelines/own.md')!.toString(), 'see ../../x', 'the root token written');
        assert.deepEqual(templateLevels(zip, { root: '/r', workspaceFolder: '/r/ws', standalone: false }, 'root').map((l) => l.dir), ['/r']);
        const alone = templateLevels(zip, { root: '/s', workspaceFolder: '/s', standalone: true });
        assert.deepEqual(alone.map((l) => [l.label, [...l.template.keys()].sort()]), [['This standalone folder', ['_agent_guidelines/own.md', '_agent_guidelines/shared.md']]]);
    });

    test('GU-4: the flow', async () => {
        const root = dir();
        const ws = path.join(root, 'ws');
        put(root, '_agent_guidelines/shared.md', 'shared v1');
        put(root, '_agent_guidelines/mine.md', 'edited by me');
        put(root, '_agent_guidelines/extra.md', 'my own guideline');
        put(root, '.tom/workspace_template_files.json', JSON.stringify({ version: 1, files: { '_agent_guidelines/shared.md': sha256('shared v1'), '_agent_guidelines/mine.md': sha256('mine v1') } }));
        put(ws, '_agent_guidelines/own.md', 'own v1');
        const levels = (): GuidelineLevel[] => [
            { label: 'The root', dir: root, template: new Map([['_agent_guidelines/shared.md', B('shared v2')], ['_agent_guidelines/mine.md', B('mine v2')], ['_agent_guidelines/new.md', B('new')]]) },
            { label: 'This workspace folder', dir: ws, template: new Map([['_agent_guidelines/own.md', B('own v2')]]) },
        ];
        // Cancelled: the analysis shown first, nothing written.
        const c = ui(undefined);
        assert.deepEqual(await runGuidelineUpdate(levels(), c), { status: 'cancelled' });
        assert.deepEqual(c.log, ['report', 'pick']);
        assert.equal(read(root, '_agent_guidelines/shared.md'), 'shared v1');
        const report = c.reports[0];
        assert.match(report, /## The root[\s\S]*2 to write, 1 of yours kept, 0 to delete, 0 up to date, 1 not in the template\./);
        assert.match(report, /## This workspace folder[\s\S]*no record of what the template wrote/, 'the folder without a record is warned about');
        assert.match(report, /### Changed by you[\s\S]*`_agent_guidelines\/mine\.md` \| \*\*kept — yours\*\*/);
        assert.deepEqual(c.counts[0], { keepMine: { write: 2, skip: 2 }, overwriteAll: { write: 4, overwritesYours: 2 }, overwriteAllDeleteUnknown: { write: 4, overwritesYours: 2, delete: 1 } });
        // keepMine.
        const k = await runGuidelineUpdate(levels(), ui('keepMine'), 3);
        assert.equal(k.status, 'done');
        assert.deepEqual([read(root, '_agent_guidelines/shared.md'), read(root, '_agent_guidelines/new.md'), read(root, '_agent_guidelines/mine.md'), read(ws, '_agent_guidelines/own.md')],
            ['shared v2', 'new', 'edited by me', 'own v1'], 'unchanged and new written; the user\'s and the unrecorded kept');
        const rec = JSON.parse(read(root, '.tom/workspace_template_files.json'));
        assert.equal(rec.templateVersion, 3);
        assert.equal(rec.files['_agent_guidelines/shared.md'], sha256('shared v2'));
        assert.equal(rec.files['_agent_guidelines/mine.md'], sha256('mine v1'), 'a kept file keeps its record');
        // overwriteAll: the user's overwritten, the unknown kept.
        await runGuidelineUpdate(levels(), ui('overwriteAll'));
        assert.deepEqual([read(root, '_agent_guidelines/mine.md'), read(ws, '_agent_guidelines/own.md'), read(root, '_agent_guidelines/extra.md')], ['mine v2', 'own v2', 'my own guideline']);
        // overwriteAllDeleteUnknown: the reset.
        const r = await runGuidelineUpdate(levels(), ui('overwriteAllDeleteUnknown'));
        assert.equal(r.status, 'done');
        assert.equal(fs.existsSync(path.join(root, '_agent_guidelines/extra.md')), false);
        assert.deepEqual([...readLocalGuidelines(root).keys()].sort(), ['_agent_guidelines/mine.md', '_agent_guidelines/new.md', '_agent_guidelines/shared.md']);
    });

    test('GU-5: up to date', async () => {
        const d = dir();
        put(d, '_agent_guidelines/a.md', 'A');
        const u = ui('keepMine');
        assert.deepEqual(await runGuidelineUpdate([{ label: 'The root', dir: d, template: new Map([['_agent_guidelines/a.md', B('A')]]) }], u), { status: 'upToDate' });
        assert.deepEqual(u.log, ['done The workspace guidelines and skills are up to date with this extension\'s template.']);
        assert.equal(guidelineUpdateReport([], 'keepMine').startsWith('# Update the workspace guidelines and skills'), true);
    });

    test('GU-7: the root\'s skills', async () => {
        const zip: ZipEntry[] = [
            { path: 'root/_agent_guidelines/shared.md', data: B('shared') },
            { path: 'root/.claude/skills/tom_x/SKILL.md', data: B('# tom_x v2') },
            { path: 'root/.claude/skills/tom_x/tom_x.sh', data: B('#!/bin/sh\necho v2\n'), executable: true },
            { path: 'root/.claude/settings.json', data: B('{}') },
            { path: 'workspace/_agent_guidelines/own.md', data: B('own') },
        ];
        const root = dir();
        const ws = path.join(root, 'ws');
        const levels = templateLevels(zip, { root, workspaceFolder: ws, standalone: false });
        assert.deepEqual(levels.map((l) => [l.label, [...l.template.keys()].sort()]), [
            ['The root', ['.claude/skills/tom_x/SKILL.md', '.claude/skills/tom_x/tom_x.sh', '_agent_guidelines/shared.md']],
            ['This workspace folder', ['_agent_guidelines/own.md']],
        ], 'the skills at the root, nothing else of .claude');
        assert.deepEqual([...levels[0].executable!], ['.claude/skills/tom_x/tom_x.sh']);
        assert.deepEqual([...templateLevels(zip, { root: '/s', workspaceFolder: '/s', standalone: true })[0].template.keys()].sort(),
            ['_agent_guidelines/own.md', '_agent_guidelines/shared.md'], 'a standalone folder is no root: its guidelines, no skills');
        assert.deepEqual([...templateLevels(zip, { root: '/r', workspaceFolder: '/r', standalone: false })[0].template.keys()].sort(),
            ['.claude/skills/tom_x/SKILL.md', '.claude/skills/tom_x/tom_x.sh', '_agent_guidelines/own.md', '_agent_guidelines/shared.md'], 'the root\'s own window: both, with the skills');
        put(root, '.claude/skills/tom_x/SKILL.md', '# tom_x v1');
        put(root, '.claude/skills/tom_old/SKILL.md', '# retired');
        put(root, '.claude/skills/my_skill/SKILL.md', '# mine');
        put(root, '.claude/skills/_lib/__pycache__/x.cpython-313.pyc', 'cache');
        put(root, '.claude/skills/_lib/node_modules/dep/index.js', 'dep');
        put(root, '.claude/skills/_lib/y.pyc', 'cache');
        put(root, '.tom/workspace_template_files.json', JSON.stringify({ version: 1, files: { '.claude/skills/tom_x/SKILL.md': sha256('# tom_x v1'), '.claude/skills/tom_old/SKILL.md': sha256('# retired') } }));
        put(ws, '.claude/skills/ws_skill/SKILL.md', '# the workspace folder\'s own');
        assert.deepEqual([...readLocalGuidelines(root, levels[0].folders).keys()].sort(), [
            '.claude/skills/my_skill/SKILL.md', '.claude/skills/tom_old/SKILL.md', '.claude/skills/tom_x/SKILL.md',
        ], 'no cache, no installed package');
        const u = ui('keepMine');
        await runGuidelineUpdate(levels, u);
        assert.match(u.reports[0], /`\.claude\/skills\/tom_old\/SKILL\.md`/, 'the retired skill named in the analysis');
        assert.doesNotMatch(u.reports[0], /ws_skill/, 'the workspace folder\'s skills are not the template\'s');
        assert.equal(read(root, '.claude/skills/tom_x/SKILL.md'), '# tom_x v2', 'updated: the template wrote it');
        assert.equal(read(root, '.claude/skills/tom_x/tom_x.sh'), '#!/bin/sh\necho v2\n');
        if (process.platform !== 'win32') { assert.ok((fs.statSync(path.join(root, '.claude/skills/tom_x/tom_x.sh')).mode & 0o111) !== 0, 'written executable'); }
        const rec = JSON.parse(read(root, '.tom/workspace_template_files.json'));
        assert.equal(rec.files['.claude/skills/tom_x/tom_x.sh'], sha256('#!/bin/sh\necho v2\n'), 'recorded like a guideline');
        await runGuidelineUpdate(levels, ui('overwriteAllDeleteUnknown'));
        assert.equal(fs.existsSync(path.join(root, '.claude/skills/tom_old/SKILL.md')), false, 'the reset deletes the root\'s unknown skills');
        assert.equal(fs.existsSync(path.join(root, '.claude/skills/my_skill/SKILL.md')), false);
        assert.ok(fs.existsSync(path.join(root, '.claude/skills/_lib/__pycache__/x.cpython-313.pyc')), 'caches are not touched');
        assert.ok(fs.existsSync(path.join(root, '.claude/skills/_lib/node_modules/dep/index.js')));
        assert.equal(read(ws, '.claude/skills/ws_skill/SKILL.md'), '# the workspace folder\'s own', 'the workspace folder\'s skills left');
        // The setup unpacks a script executable too.
        const fresh = dir();
        await unpackTemplate(standaloneEntries(zip, true), fresh, async () => 'overwrite');
        assert.ok(!standaloneEntries(zip).some((e) => e.path.startsWith('.claude/skills/')), 'a standalone setup carries no skills');
        if (process.platform !== 'win32') {
            assert.ok((fs.statSync(path.join(fresh, '.claude/skills/tom_x/tom_x.sh')).mode & 0o111) !== 0, 'the setup writes it executable');
            assert.equal(fs.statSync(path.join(fresh, '.claude/skills/tom_x/SKILL.md')).mode & 0o111, 0, 'the rest as it is');
        }
    });

    test('GU-6: declared, registered, listed', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.ok(pkg.contributes.commands.some((c: { command: string; title: string }) => c.command === 'tomAi.updateWorkspaceGuidelines' && c.title === '@T: Update Workspace Guidelines'));
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerUpdateWorkspaceGuidelinesCommand\(context\)/);
        assert.ok(EXTENSION_TOOLS.some((t) => t.command === 'tomAi.updateWorkspaceGuidelines'));
    });
});
