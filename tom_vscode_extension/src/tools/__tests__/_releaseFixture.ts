/**
 * The fixture of the release tools' tests (spec-release-tools.ts): a sandbox in the workspace's `ztmp/` holding a
 * quest whose record names the product `app` with the folder `products/app`, and its releases:
 *
 *   - `1.0.0` — the initial development, released, tagged `app-1.0.0`
 *   - `1.1.0` — a minor release in work on the base 1.0.0, with two step folders in a phase folder
 *
 * `addRelease` adds more; `deps` builds the tools' deps with a recording runner and a store whose dirty files are
 * the set `dirty`.
 */

import * as fs from 'fs';
import * as path from 'path';
import assert from 'node:assert/strict';

import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import type { BinaryRun } from '../../services/dartBinariesStatus.js';
import type { SpecReleaseCommand } from '../../services/spec-checks.js';
import type { SpecReleaseDeps } from '../spec-release-tools.js';

const EXT = path.join(__dirname, '..', '..', '..');

/** A release document holding the release part only. */
export function prmText(r: { product?: string; version: string; kind: string; status: string; base?: string; tag?: string }): string {
    const field = (name: string, value: string | undefined): string => (value === undefined ? '' : `        ${name}: |2-\n          ${value}\n`);
    return 'version: 2\ndocument:\n  PRM D14ProductReleaseManagement:\n    REL release:\n      content:\n'
        + field('product', r.product ?? 'app') + field('version', r.version) + field('kind', r.kind) + field('status', r.status)
        + field('base', r.base) + field('tag', r.tag);
}

const SBP = 'version: 2\ndocument:\n  SBP D00SolutionBlueprint:\n    content: The Blueprint.\n';

export interface ReleaseFixture {
    /** The sandbox: the Tom root and the workspace. */
    ws: string;
    specRoot: string;
    folder(version: string): string;
    addRelease(version: string, r: { kind: string; status: string; base?: string; tag?: string }): string;
    /** The quest record's products (`products/<id>` each). */
    setProducts(ids: string[]): void;
    dirty: Set<string>;
    calls: Array<{ command: SpecReleaseCommand; args: string[]; cwd: string }>;
    /** The deps; `answer` is what the runner answers (default: `{"ok": true}` on stdout, exit 0). */
    deps(answer?: (command: SpecReleaseCommand, args: string[]) => BinaryRun, quest?: string | null): SpecReleaseDeps;
    cleanup(): void;
}

export function releaseFixture(name: string): ReleaseFixture {
    const ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', `vscode_extension_261210_05a_rcy2_${name}-`)));
    const put = (rel: string, text: string): string => { const p = path.join(ws, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
    const specRoot = path.join(ws, 'products', 'app');
    const folder = (version: string): string => path.join(specRoot, 'releases', version);
    const setProducts = (ids: string[]): void => {
        put('_ai/quests/q/quest.yaml', `products:\n${ids.map((id) => `  - id: ${id}\n    name: ${id}\n    folder: products/${id}\n`).join('')}`);
    };
    const addRelease = (version: string, r: { kind: string; status: string; base?: string; tag?: string }): string => {
        const rel = path.relative(ws, folder(version));
        put(`${rel}/app.prm.tomspecs.yaml`, prmText({ version, ...r }));
        put(`${rel}/documents/app.sbp.tomspecs.yaml`, SBP);
        return folder(version);
    };
    setProducts(['app']);
    addRelease('1.0.0', { kind: 'initial', status: 'released', tag: 'app-1.0.0' });
    addRelease('1.1.0', { kind: 'minor', status: 'inWork', base: '1.0.0' });
    fs.mkdirSync(path.join(folder('1.1.0'), 'phase1_change', '01_Initial Version'), { recursive: true });
    fs.mkdirSync(path.join(folder('1.1.0'), 'phase1_change', '02_Review'), { recursive: true });
    const dirty = new Set<string>();
    const calls: ReleaseFixture['calls'] = [];
    return {
        ws, specRoot, folder, addRelease, setProducts, dirty, calls,
        deps: (answer = () => ({ exitCode: 0, stdout: '{"ok":true}\n', stderr: '' }), quest: string | null = 'q') => ({
            wsRoot: ws,
            store: new SomDocumentStore(SomModelService.instance, { ...nodeSomDocumentIo, isDirty: (p) => dirty.has(path.resolve(p)) }),
            service: SomModelService.instance,
            release: { root: ws, questsRoot: path.join(ws, '_ai', 'quests'), windowQuest: quest ?? undefined },
            runRelease: async (command, args, cwd) => {
                assert.ok(args.includes('--json') || command === 'impact-walk', 'every release command runs with --json');
                calls.push({ command, args, cwd });
                return answer(command, args);
            },
        }),
        cleanup: () => fs.rmSync(ws, { recursive: true, force: true }),
    };
}

/** The value after `flag` in `args` (every value with `all`). */
export function argOf(args: string[], flag: string): string | undefined {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
}
export function argsOf(args: string[], flag: string): string[] {
    return args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
}
