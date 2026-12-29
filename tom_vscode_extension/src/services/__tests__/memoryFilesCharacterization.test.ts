/**
 * Characterization of the memory files as they behave today (idea agentkit_and_om, DP-part-extension-migration-3):
 * services/questMemoryFiles.ts (the folder, the file kinds, the candidates file) and the file access that uses it
 * (services/memory-service.ts behind the memory tools), on a temporary workspace, so their replacement by the
 * TypeScript API's memory module has something to pass. questMemoryFiles.test.ts (MF) covers the pure rules and
 * questMemoryService.test.ts (QM) the extraction, the injection and remember / forget; these tests pin down the
 * files the tools write.
 *
 *   MCH-1 the places: `_ai/quests/<quest>/memory/<file>` (`facts.md` by default), nested files allowed, a leading
 *         slash dropped, `\` read as `/`, `..` refused; the candidates file `candidates.<host slug>.md`; the kinds
 *   MCH-2 save without a heading (tomAi_saveMemory): the content appended, its trailing white space trimmed, a
 *         newline added after a last line without one; written in place (the same inode); empty content refused
 *   MCH-3 save with a heading (tomAi_saveMemory / tomAi_updateMemory): a new file `## <heading>\n\n<content>\n`; an
 *         existing heading (any level, any case, `#` in the given heading ignored) replaced with everything up to the
 *         next heading of its level or higher; a missing one appended after a blank line
 *   MCH-4 forget (tomAi_forgetMemory): with a heading the body is emptied and the heading kept (three blank lines
 *         left before the next heading); without one the file deleted (a missing file is no error); a wildcard
 *         refused
 *   MCH-5 listing (tomAi_listMemory): every file under the folder with nested ones as `a/b.md`, `history/` left out,
 *         curated first then candidates with their host; the panel's rows; reading everything skips empty files
 *   MCH-6 the candidates file: written by this host only, each entry `- <iso> [<hostname>] {session=… file=…} <fact>`
 *         newest first, deduplicated; the curated files untouched; merging entries into a file (prepend) rewrites it
 *         as entries only, dropping its headings and plain lines
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const WS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'memory-files-ch-')));
installVscodeStub({ workspaceFolders: [WS] });
after(() => fs.rmSync(WS, { recursive: true, force: true }));

import { TwoTierMemoryService } from '../memory-service.js';
import { DEFAULT_MEMORY_FILE, candidatesFileName, memoryFileKind, memoryPanelRows, questMemoryFolder } from '../questMemoryFiles.js';
import { forgetMemoryImpl, listMemoryImpl, saveMemoryImpl, updateMemoryImpl } from '../../tools/memory-tools.js';
import { hostSlugOf } from '../../utils/hostSlug.js';

const svc = TwoTierMemoryService.instance;
/** The tools' quest: the window's, `default` in this workspace. */
const Q = 'default';
const MEM = path.join(WS, '_ai', 'quests', Q, 'memory');
const file = (f: string): string => path.join(MEM, f);
const read = (f: string): string => fs.readFileSync(file(f), 'utf8');
const ENTRY = /^- \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[[^\]]+\] /;

describe('memory files (characterization)', () => {
    test('MCH-1 the places', () => {
        assert.equal(svc.scopeFolder('quest', Q), MEM);
        assert.equal(questMemoryFolder(path.join(WS, '_ai', 'quests'), Q), MEM);
        assert.equal(DEFAULT_MEMORY_FILE, 'facts.md');
        assert.equal(svc.filePath('quest', 'topics/a.md', Q), file('topics/a.md'));
        assert.equal(svc.filePath('quest', '/lead.md', Q), file('lead.md'), 'a leading slash dropped');
        assert.equal(svc.filePath('quest', 'x\\y.md', Q), file('x/y.md'), 'a backslash read as /');
        assert.throws(() => svc.filePath('quest', '../escape.md', Q), /Invalid memory file path: \.\.\/escape\.md/);
        assert.equal(svc.candidatesFile(), candidatesFileName(hostSlugOf()));
        assert.equal(candidatesFileName('My Host:1'), 'candidates.My_Host_1.md');
        assert.equal(memoryFileKind('candidates.h.md'), 'candidates');
        assert.equal(memoryFileKind('sub/candidates.h.md'), 'curated', 'only directly in the folder');
        assert.equal(memoryFileKind('facts-gemma.md'), 'curated');
    });

    test('MCH-2 save without a heading', async () => {
        assert.equal(fs.existsSync(MEM), false);
        const r = JSON.parse(await saveMemoryImpl(svc, { content: 'First fact.  \n\n' })) as Record<string, unknown>;
        assert.deepEqual(r, { ok: true, action: 'appended', scope: 'quest', file: 'facts.md', bytes: 'First fact.  \n\n'.length });
        assert.equal(read('facts.md'), 'First fact.\n', 'the folder created, the content trimmed at its end');
        fs.writeFileSync(file('facts.md'), 'no newline at the end');
        const inode = fs.statSync(file('facts.md')).ino;
        await saveMemoryImpl(svc, { content: 'Second fact.' });
        assert.equal(read('facts.md'), 'no newline at the end\nSecond fact.\n');
        assert.equal(fs.statSync(file('facts.md')).ino, inode, 'written in place');
        assert.deepEqual(JSON.parse(await saveMemoryImpl(svc, { content: '  ' })), { error: '`content` is empty.' });
        await saveMemoryImpl(svc, { file: 'topics/build.md', content: 'Nested.' });
        assert.equal(read('topics/build.md'), 'Nested.\n');
    });

    test('MCH-3 save with a heading', async () => {
        await saveMemoryImpl(svc, { file: 'h.md', heading: 'Tools', content: '- uses buildkit\n' });
        assert.equal(read('h.md'), '## Tools\n\n- uses buildkit\n', 'a new file');
        await saveMemoryImpl(svc, { file: 'h.md', content: 'appended under Tools' });
        await updateMemoryImpl(svc, { file: 'h.md', heading: 'Other', content: 'x' });
        assert.equal(read('h.md'), '## Tools\n\n- uses buildkit\nappended under Tools\n\n## Other\n\nx\n', 'a missing heading appended after a blank line');
        fs.writeFileSync(file('h.md'), '# Top\n\n## Tools\nold\n### Deeper\nold too\n## Other\nkept\n');
        await saveMemoryImpl(svc, { file: 'h.md', heading: '## tools', content: '- replaced' });
        assert.equal(read('h.md'), '# Top\n\n## Tools\n\n- replaced\n\n## Other\nkept\n',
            'case-insensitive, `#` in the given heading ignored; replaced up to the next heading of its level or higher');
    });

    test('MCH-4 forget', async () => {
        fs.writeFileSync(file('f.md'), '## Tools\n\n- a\n- b\n\n## Other\n\nx\n');
        const cleared = JSON.parse(await forgetMemoryImpl(svc, { file: 'f.md', heading: 'Tools' })) as Record<string, unknown>;
        assert.equal(cleared.action, 'cleared-section');
        assert.equal(read('f.md'), '## Tools\n\n\n\n## Other\n\nx\n', 'the heading kept, the body emptied');
        const deleted = JSON.parse(await forgetMemoryImpl(svc, { file: 'f.md' })) as Record<string, unknown>;
        assert.equal(deleted.action, 'deleted-file');
        assert.equal(fs.existsSync(file('f.md')), false);
        assert.equal((JSON.parse(await forgetMemoryImpl(svc, { file: 'f.md' })) as Record<string, unknown>).action, 'deleted-file', 'a missing file is no error');
        assert.match(String((JSON.parse(await forgetMemoryImpl(svc, { file: '*.md' })) as Record<string, unknown>).error), /Wildcard delete is not supported/);
    });

    test('MCH-5 listing', async () => {
        fs.mkdirSync(file('history'), { recursive: true });
        fs.writeFileSync(file('history/old.md'), 'not memory');
        fs.writeFileSync(file('candidates.otherhost.md'), '- 2026-01-01T00:00:00.000Z [o] {session= file=facts.md} theirs\n');
        fs.writeFileSync(file('empty.md'), '  \n');
        assert.deepEqual(svc.list('quest', Q).sort(), ['candidates.otherhost.md', 'empty.md', 'facts.md', 'h.md', 'topics/build.md']);
        const kinds = Object.fromEntries(svc.listWithMeta('quest', Q).map((e) => [e.file, e.kind]));
        assert.equal(kinds['candidates.otherhost.md'], 'candidates');
        assert.equal(kinds['topics/build.md'], 'curated');
        assert.deepEqual((await listMemoryImpl(svc, {})).split('\n'), [
            'quest/empty.md [curated]',
            'quest/facts.md [curated]',
            'quest/h.md [curated]',
            'quest/topics/build.md [curated]',
            'quest/candidates.otherhost.md [candidates of host otherhost]',
        ]);
        const rows = memoryPanelRows(svc.listWithMeta('quest', Q).map((e) => ({ file: e.file, bytes: e.bytes })), 'thishost');
        assert.deepEqual(rows.at(-1), { file: 'candidates.otherhost.md', bytes: fs.statSync(file('candidates.otherhost.md')).size, kind: 'candidates', host: 'otherhost', ownHost: false });
        const all = svc.readAll('quest', Q);
        assert.ok(!all.includes('### quest/empty.md'), 'an empty file is skipped');
        assert.ok(all.includes('### quest/facts.md\nno newline at the end\nSecond fact.\n'));
    });

    test('MCH-6 the candidates file', () => {
        const before = read('facts.md');
        const written = svc.addCandidates('- cand one\n- cand two', { session: 'default@r1', targetFile: 'topics/build.md' }, Q);
        assert.equal(written, candidatesFileName(hostSlugOf()));
        svc.addCandidates('- cand three', { session: 'default@r2', targetFile: '' }, Q);
        const lines = read(written).trimEnd().split('\n');
        assert.equal(lines.length, 3);
        assert.ok(lines.every((l) => ENTRY.test(l)), lines.join('\n'));
        assert.match(lines[0], new RegExp(`^- \\S+ \\[${os.hostname().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\] \\{session=default@r2 file=facts\\.md\\} cand three$`),
            'newest first; the raw hostname in the entry, the slug in the file name');
        assert.ok(lines.some((l) => l.endsWith('{session=default@r1 file=topics/build.md} cand one')));
        assert.equal(read('facts.md'), before, 'the curated file untouched');
        assert.ok(read('candidates.otherhost.md').includes('theirs'), 'another host\'s file untouched');

        fs.writeFileSync(file('merge.md'), '# Heading\nplain line\n- 2026-01-01T00:00:00.000Z [h] old entry\n');
        svc.prepend('quest', 'merge.md', '- new entry', Q);
        const merged = read('merge.md').trimEnd().split('\n');
        assert.equal(merged.length, 2, 'the heading and the plain line dropped');
        assert.match(merged[0], /new entry$/);
        assert.equal(merged[1], '- 2026-01-01T00:00:00.000Z [h] old entry');
    });
});
