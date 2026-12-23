/**
 * The JavaScript port of `buildkit :projects --all --json` (services/projectListingJs.ts, qrfix14). Checked against
 * tom_build_base's own listing on this workspace when it was written (247 projects, the same JSON byte for byte,
 * order included); these cases pin the rules on a fixture tree.
 *
 *   PJ-1 the walk: hidden folders and kAlwaysSkipDirectories are left out; a folder with buildkit_master.yaml,
 *        tom_skip.yaml or buildkit_skip.yaml is left out with its subtree (the root is not); a project folder is
 *        listed but not entered; nor a folder whose buildkit.yaml says `recursive: false`; links to folders are
 *        followed; `zom_*` projects are filtered out
 *   PJ-2 the natures, in NatureDetector's order, and the entry: primary nature (Flutter over TypeScript, TypeScript
 *        over JavaScript), the name from buildkit.yaml, else the project file, else the folder; the id from
 *        `project_id`; description; version; Dart kinds (flutter / dart_console / dart_package / dart); Go's module,
 *        Rust's and Python's identity, Java's pom, C / C++ by their sources
 *   PJ-3 the order: the Dart projects in build order (dependencies first, ties by package name), the others after
 *        them; a dependency cycle keeps the walk order
 *   PJ-4 dartSort is Dart's List.sort: the same order of equal keys as the Dart VM gives (recorded reference)
 *   PJ-5 an Electron archive (`*.asar`, any case) is never walked into nor listed, though Electron's fs shows it as a
 *        folder (vscimpb148: buildkit sees a file)
 *   PJ-6 tom_build_base 2.42-2.44 (vscimpb169): a folder with build.sbt is a Scala project (language and nature
 *        `scala`, name and version from `name :=` / `version :=`, also `ThisBuild /`, else the folder's name; after
 *        Rust and before C++ / C); C / C++ built with Meson (a meson.build declaring `project(`), Bazel (MODULE.bazel,
 *        WORKSPACE.bazel, WORKSPACE) or Ceedling (a project.yml with a top-level `:project:`) beside C / C++ sources
 *        is `cpp` / `c`; a subdir's meson.build without `project(`, a project.yml without `:project:` and a build file
 *        without sources are no project, and a folder that is none is walked into
 *   PJ-7 tom_build_base 2.73 (aog2rt1): the generator natures after `build_runner` — `d4rt` where buildkit.yaml has a
 *        `d4rtgen:` section, `reflection` where it has `tom_reflection_generator:` or `tom_reflector:` or build.yaml
 *        configures the `tom_reflection` builder; another build.yaml or none gives neither
 *   PJ-8 tom_build_base 2.75 (chainnat1): declared natures — a nature a chained tool declares in `nested_tools:` of
 *        buildkit_master.yaml (dependency in pubspec.yaml / pyproject.toml, key in TOML, file and pattern) and the
 *        workspace's own `natures:` are listed in a Dart, a Python and a Go project, each name once; a workspace
 *        declaration replaces the built-in `d4rt`; a declaration that does not read is left out
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    computeBuildOrder, dartSort, isAsarArchive, isCeedlingProjectFile, isMesonProjectFile, listProjectsJs, nativeBuildFile, nativeSourceLanguages,
    sbtIdentity, scanFolders,
} from '../projectListingJs.js';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pjlisting-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function put(rel: string, text = ''): void {
    const abs = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
const pubspec = (name: string, deps: string[] = [], extra = ''): string =>
    `name: ${name}\nversion: 1.0.0\n${deps.length ? `dependencies:\n${deps.map((d) => `  ${d}: any`).join('\n')}\n` : ''}${extra}`;

describe('the JavaScript project listing', () => {
    test('PJ-1: the walk', () => {
        const root = path.join(tmp, 'walk');
        put('walk/buildkit_master.yaml', 'navigation:\n  exclude: [x/**]\n');
        put('walk/a/pubspec.yaml', pubspec('a'));
        put('walk/a/test/fixture/pubspec.yaml', pubspec('nested_fixture')); // inside a project: not entered
        put('walk/.hidden/h/pubspec.yaml', pubspec('hidden'));
        put('walk/node_modules/n/pubspec.yaml', pubspec('in_node_modules'));
        put('walk/ztmp/z/pubspec.yaml', pubspec('in_ztmp'));
        put('walk/sub/buildkit_master.yaml', '');
        put('walk/sub/s/pubspec.yaml', pubspec('in_subworkspace'));
        put('walk/skipped/tom_skip.yaml', '');
        put('walk/skipped/k/pubspec.yaml', pubspec('in_tom_skip'));
        put('walk/bkskip/buildkit_skip.yaml', '');
        put('walk/bkskip/k/pubspec.yaml', pubspec('in_buildkit_skip'));
        put('walk/flat/buildkit.yaml', 'recursive: false\n');
        put('walk/flat/f/pubspec.yaml', pubspec('under_recursive_false'));
        put('walk/group/zom_fixture/pubspec.yaml', pubspec('zom_fixture'));
        put('walk/group/b/pubspec.yaml', pubspec('b'));
        put('walk/elsewhere/linked/pubspec.yaml', pubspec('linked_target'));
        fs.mkdirSync(path.join(root, 'links'));
        fs.symlinkSync(path.join(root, 'elsewhere', 'linked'), path.join(root, 'links', 'via_link'));
        const names = listProjectsJs(root).projects.map((p) => p.name).sort();
        assert.deepEqual(names, ['a', 'b', 'linked_target', 'linked_target']);
        assert.ok(scanFolders(root).includes(path.join(root, 'group', 'zom_fixture')), 'zom_ is walked, then filtered');
        assert.ok(listProjectsJs(root).projects.some((p) => p.path === 'links/via_link'), 'a link to a folder is followed');
    });

    test('PJ-2: natures and entries', () => {
        const root = path.join(tmp, 'natures');
        put('natures/buildkit_master.yaml', '');
        put('natures/app/pubspec.yaml', pubspec('my_app', [], 'dependencies:\n  flutter:\n    sdk: flutter\n'));
        put('natures/app/tsconfig.json', '{}');
        put('natures/app/package.json', '{"name": "app-js", "version": "9.9.9"}');
        put('natures/app/build.yaml', '');
        fs.mkdirSync(path.join(root, 'app', '.git'), { recursive: true });
        put('natures/cli/pubspec.yaml', pubspec('my_cli'));
        put('natures/cli/bin/main.dart');
        put('natures/cli/buildkit.yaml', 'project_id: CLI\nname: The CLI\ndescription: " A tool "\n');
        put('natures/lib/pubspec.yaml', pubspec('my_lib'));
        put('natures/lib/lib/src/x.dart');
        put('natures/plain/pubspec.yaml', 'name: 7\n'); // a name that is not a string: the folder's
        put('natures/ext/package.json', '{"name": "my-ext", "version": "0.1.0", "engines": {"vscode": "^1.90.0"}}');
        put('natures/ext/tsconfig.json', '{}');
        put('natures/js/package.json', '{"name": "plain-js"}');
        put('natures/py/pyproject.toml', '[project]\nname = "py-tool"\nversion = "2.0"\n');
        put('natures/java/pom.xml', '<project><parent><artifactId>parent</artifactId></parent><artifactId>jar-it</artifactId><version>3.1</version></project>');
        put('natures/go/go.mod', 'module example.com/org/go-svc\n');
        put('natures/rs/Cargo.toml', '[package]\nname = "rusty"\nversion = "0.3.0"\n');
        put('natures/cpp/CMakeLists.txt', '');
        put('natures/cpp/src/a.cpp');
        put('natures/c/Makefile', '');
        put('natures/c/main.c');
        put('natures/make_only/Makefile', ''); // no sources: not a project
        const byPath = new Map(listProjectsJs(root).projects.map((p) => [p.path, p]));
        assert.deepEqual(byPath.get('app'), {
            id: 'my_app', name: 'my_app', path: 'app', absolutePath: path.join(root, 'app'), language: 'dart', type: 'flutter',
            natures: ['git', 'flutter', 'typescript', 'build_runner'], version: '1.0.0',
        });
        assert.deepEqual(byPath.get('cli'), {
            id: 'CLI', name: 'The CLI', path: 'cli', absolutePath: path.join(root, 'cli'), language: 'dart', type: 'dart_console',
            natures: ['dart_console', 'buildkit'], version: '1.0.0', description: 'A tool',
        });
        assert.equal(byPath.get('lib')?.type, 'dart_package');
        assert.deepEqual([byPath.get('plain')?.name, byPath.get('plain')?.type, 'version' in (byPath.get('plain') ?? {})], ['plain', 'dart', false]);
        assert.deepEqual([byPath.get('ext')?.type, byPath.get('ext')?.natures, byPath.get('ext')?.name], ['typescript', ['vscode_extension', 'typescript'], 'my-ext']);
        assert.deepEqual([byPath.get('js')?.type, byPath.get('js')?.name, 'version' in (byPath.get('js') ?? {})], ['javascript', 'plain-js', false]);
        assert.deepEqual([byPath.get('py')?.name, byPath.get('py')?.version], ['py-tool', '2.0']);
        assert.deepEqual([byPath.get('java')?.name, byPath.get('java')?.version], ['jar-it', '3.1'], 'the pom\'s own artifactId, not the parent\'s');
        assert.deepEqual([byPath.get('go')?.name, byPath.get('go')?.language], ['go-svc', 'go']);
        assert.deepEqual([byPath.get('rs')?.name, byPath.get('rs')?.version], ['rusty', '0.3.0']);
        assert.deepEqual([byPath.get('cpp')?.type, byPath.get('cpp')?.name], ['cpp', 'cpp']);
        assert.equal(byPath.get('c')?.type, 'c');
        assert.equal(byPath.has('make_only'), false);
        assert.equal(byPath.has('.'), false, 'the root has no project nature here');
    });

    test('PJ-7: the generator natures d4rt and reflection', () => {
        const root = path.join(tmp, 'generators');
        put('generators/buildkit_master.yaml', '');
        put('generators/bridged/pubspec.yaml', pubspec('bridged'));
        put('generators/bridged/buildkit.yaml', 'project_id: BRG\nd4rtgen:\n  modules: []\n');
        put('generators/reflected/pubspec.yaml', pubspec('reflected'));
        put('generators/reflected/buildkit.yaml', 'project_id: RFL\ntom_reflection_generator:\n  entry_points: []\n');
        put('generators/reflector/pubspec.yaml', pubspec('reflector'));
        put('generators/reflector/buildkit.yaml', 'tom_reflector:\n  x: 1\n');
        put('generators/builder/pubspec.yaml', pubspec('builder'));
        put('generators/builder/build.yaml', 'targets:\n  $default:\n    builders:\n      tom_reflection_generator:\n        enabled: true\n');
        put('generators/other/pubspec.yaml', pubspec('other'));
        put('generators/other/build.yaml', 'targets:\n  $default:\n    builders:\n      json_serializable:\n        enabled: true\n');
        put('generators/other/buildkit.yaml', 'natures: [tom-framework]\n');
        const natures = new Map(listProjectsJs(root).projects.map((p) => [p.path, p.natures]));
        assert.deepEqual(natures.get('bridged'), ['dart', 'buildkit', 'd4rt']);
        assert.deepEqual(natures.get('reflected'), ['dart', 'buildkit', 'reflection']);
        assert.deepEqual(natures.get('reflector'), ['dart', 'buildkit', 'reflection']);
        assert.deepEqual(natures.get('builder'), ['dart', 'build_runner', 'reflection']);
        assert.deepEqual(natures.get('other'), ['dart', 'buildkit', 'build_runner', 'tom-framework']);
    });

    test('PJ-8: declared natures', () => {
        const root = path.join(tmp, 'declared');
        put('declared/buildkit_master.yaml', [
            'nested_tools:',
            '  ormgen:',
            '    binary: ormgen',
            '    natures:',
            '      orm:',
            '        when:',
            '          - dependency: drift',
            '          - dependency: sqlalchemy',
            '          - key: tool.orm',
            '            in: pyproject.toml',
            '      bad:',
            '        when:',
            '          - key: x',
            'natures:',
            '  d4rt:',
            '    when: [{file: bridges.txt}]',
            '  schema:',
            '    when:',
            '      - file: "schema/*.yaml"',
            '        pattern: "^entities:"',
            '',
        ].join('\n'));
        put('declared/dartapp/pubspec.yaml', pubspec('dartapp', ['drift']));
        put('declared/dartapp/buildkit.yaml', 'natures: [orm]\nd4rtgen:\n  modules: []\n');
        put('declared/pyapp/pyproject.toml', '[project]\nname = "pyapp"\ndependencies = ["SQLAlchemy[asyncio]>=2"]\n');
        put('declared/goapp/go.mod', 'module example.com/goapp\n');
        put('declared/goapp/schema/a.yaml', 'entities:\n  - User\n');
        put('declared/goapp/bridges.txt', '');
        put('declared/tomlapp/pyproject.toml', '[project]\nname = "tomlapp"\n\n[tool.orm.settings]\nx = 1\n');
        const natures = new Map(listProjectsJs(root).projects.map((p) => [p.path, p.natures]));
        assert.deepEqual(natures.get('dartapp'), ['dart', 'buildkit', 'orm'], 'orm once; d4rt redefined by the workspace');
        assert.deepEqual(natures.get('pyapp'), ['python', 'orm']);
        assert.deepEqual(natures.get('goapp'), ['go', 'd4rt', 'schema']);
        assert.deepEqual(natures.get('tomlapp'), ['python', 'orm']);
    });

    test('PJ-5: an Electron archive (*.asar) is never a project folder', () => {
        // In the extension host Electron's fs shows `app.asar` as a folder; here it is one, as Electron presents it.
        const root = path.join(tmp, 'asar');
        put('asar/buildkit_master.yaml', '');
        put('asar/MarkText.app/Contents/Resources/app.asar/package.json', '{"name": "marktext"}');
        put('asar/MarkText.app/Contents/Resources/APP.ASAR/package.json', '{"name": "upper"}');
        put('asar/real/package.json', '{"name": "real"}');
        put('asar/native/main.c', '');
        put('asar/native/CMakeLists.txt', 'project(native C)');
        put('asar/native/lib.asar/x.cpp', '');
        assert.equal(isAsarArchive('app.asar'), true);
        assert.equal(isAsarArchive('APP.ASAR'), true);
        assert.equal(isAsarArchive('asar'), false);
        assert.equal(scanFolders(root).some((d) => /\.asar$/i.test(d)), false, 'the walk never enters one');
        assert.deepEqual(listProjectsJs(root).projects.map((p) => p.name).filter((n) => n !== 'native'), ['real']);
        assert.deepEqual([...nativeSourceLanguages(path.join(root, 'native'))], ['c'], 'nor does the source scan');
    });

    test('PJ-6: Scala (sbt), and C / C++ built with Meson, Bazel or Ceedling', () => {
        const root = path.join(tmp, 'jvm_native');
        put('jvm_native/sbt/build.sbt', 'ThisBuild / version := "1.4.0"\nname := "scala-svc"\nlibraryDependencies += "x" %% "y" % "2.0"\n');
        put('jvm_native/sbt_plain/build.sbt', 'scalaVersion := "3.3.1"\n');
        put('jvm_native/sbt_rust/build.sbt', 'name := "loses"\n');
        put('jvm_native/sbt_rust/Cargo.toml', '[package]\nname = "wins"\nversion = "1.0.0"\n');
        put('jvm_native/sbt_cpp/build.sbt', 'name := "scala-first"\n');
        put('jvm_native/sbt_cpp/CMakeLists.txt', '');
        put('jvm_native/sbt_cpp/src/a.cpp');
        put('jvm_native/meson/meson.build', "project('demo', 'c')\nsubdir('src')\n");
        put('jvm_native/meson/src/meson.build', "executable('demo', 'main.c')\n");
        put('jvm_native/meson/src/main.c');
        put('jvm_native/meson_sub/meson.build', "executable('x', 'x.c')\n"); // a subdir's: no project, walked into
        put('jvm_native/meson_sub/x.c');
        put('jvm_native/meson_sub/inner/CMakeLists.txt', '');
        put('jvm_native/meson_sub/inner/i.cc');
        put('jvm_native/bazel_module/MODULE.bazel', 'module(name = "b")\n');
        put('jvm_native/bazel_module/lib/b.cc');
        put('jvm_native/bazel_ws/WORKSPACE', '');
        put('jvm_native/bazel_ws/main.c');
        put('jvm_native/bazel_wsb/WORKSPACE.bazel', '');
        put('jvm_native/bazel_wsb/x.hpp');
        put('jvm_native/ceedling/project.yml', '---\n:project:\n  :build_root: build\n:paths:\n  :source:\n    - src/**\n');
        put('jvm_native/ceedling/src/unit.c');
        put('jvm_native/not_ceedling/project.yml', 'project:\n  name: x\n'); // no `:project:`: no project
        put('jvm_native/not_ceedling/n.c');
        put('jvm_native/bazel_nosrc/MODULE.bazel', ''); // no sources: no project
        const byPath = new Map(listProjectsJs(root).projects.map((p) => [p.path, p]));
        assert.deepEqual(byPath.get('sbt'), {
            id: 'scala-svc', name: 'scala-svc', path: 'sbt', absolutePath: path.join(root, 'sbt'), language: 'scala', type: 'scala',
            natures: ['scala'], version: '1.4.0',
        }, 'name and version from build.sbt, `ThisBuild / version` too');
        assert.deepEqual([byPath.get('sbt_plain')?.name, byPath.get('sbt_plain')?.language, 'version' in (byPath.get('sbt_plain') ?? {})], ['sbt_plain', 'scala', false]);
        assert.deepEqual([byPath.get('sbt_rust')?.type, byPath.get('sbt_rust')?.name, byPath.get('sbt_rust')?.natures], ['rust', 'wins', ['rust', 'scala']], 'Rust before Scala');
        assert.deepEqual([byPath.get('sbt_cpp')?.type, byPath.get('sbt_cpp')?.natures], ['scala', ['scala', 'cpp']], 'Scala before C++');
        assert.deepEqual([byPath.get('meson')?.type, byPath.get('meson')?.language], ['c', 'c'], 'a Meson project, its sources in a subdir');
        assert.equal(byPath.has('meson/src'), false, 'a project folder is not entered');
        assert.equal(byPath.has('meson_sub'), false, 'a subdir\'s meson.build makes no project');
        assert.equal(byPath.get('meson_sub/inner')?.type, 'cpp', 'and the folder is walked into');
        assert.equal(byPath.get('bazel_module')?.type, 'cpp');
        assert.equal(byPath.get('bazel_ws')?.type, 'c');
        assert.equal(byPath.get('bazel_wsb')?.type, 'cpp');
        assert.equal(byPath.get('ceedling')?.type, 'c');
        assert.equal(byPath.has('not_ceedling'), false, 'a project.yml without :project: is no Ceedling project');
        assert.equal(byPath.has('bazel_nosrc'), false, 'a build file without sources is no project');
        // The order of the build files, as tom_build_base's _nativeNature: make, CMake, Meson, Bazel, Ceedling.
        put('jvm_native/order/Makefile', '');
        put('jvm_native/order/meson.build', 'project(\'o\')\n');
        put('jvm_native/order/WORKSPACE', '');
        assert.equal(nativeBuildFile(path.join(root, 'order')), 'Makefile');
        fs.rmSync(path.join(root, 'order', 'Makefile'));
        assert.equal(nativeBuildFile(path.join(root, 'order')), 'meson.build');
        fs.rmSync(path.join(root, 'order', 'meson.build'));
        assert.equal(nativeBuildFile(path.join(root, 'order')), 'WORKSPACE');
        assert.equal(nativeBuildFile(path.join(root, 'meson_sub')), undefined);
        assert.equal(isMesonProjectFile(path.join(root, 'nowhere', 'meson.build')), false);
        assert.equal(isCeedlingProjectFile(path.join(root, 'ceedling', 'project.yml')), true);
        assert.deepEqual(sbtIdentity('  name := "a"\nversion   :=   "0.1"\n'), { name: 'a', version: '0.1' });
        assert.deepEqual(sbtIdentity('// name := "commented"\nlazy val x = 1\n'), { name: undefined, version: undefined });
    });

    test('PJ-3: build order', () => {
        const root = path.join(tmp, 'order');
        put('order/buildkit_master.yaml', '');
        put('order/zeta/pubspec.yaml', pubspec('zeta'));
        put('order/app/pubspec.yaml', pubspec('app', ['core', 'util']));
        put('order/core/pubspec.yaml', pubspec('core', ['zeta']));
        put('order/util/pubspec.yaml', pubspec('util'));
        put('order/web/package.json', '{"name": "web"}');
        put('order/alpha/pubspec.yaml', pubspec('alpha'));
        const r = listProjectsJs(root);
        assert.equal(r.cycle, false);
        assert.deepEqual(r.projects.map((p) => p.name), ['alpha', 'util', 'zeta', 'core', 'app', 'web']);
        put('order/zeta/pubspec.yaml', pubspec('zeta', ['app']));
        const cyclic = path.join(root);
        assert.equal(computeBuildOrder(['core', 'app', 'zeta'].map((n) => path.join(cyclic, n))), undefined);
        assert.equal(listProjectsJs(root).cycle, true);
    });

    test('PJ-4: dartSort is Dart\'s List.sort', () => {
        // Recorded with the Dart VM (Dart 3, dart:_internal Sort): 50 items keyed i*13 % 7, sorted by key only.
        const items = Array.from({ length: 50 }, (_, i) => `k${(i * 13) % 7}-${i}`);
        dartSort(items, (a, b) => { const x = a.split('-')[0]; const y = b.split('-')[0]; return x < y ? -1 : x > y ? 1 : 0; });
        assert.equal(items.join(','), 'k0-42,k0-7,k0-14,k0-0,k0-21,k0-28,k0-49,k0-35,k1-48,k1-6,k1-41,k1-13,k1-20,k1-27,k1-34,k2-5,k2-12,k2-47,k2-19,k2-26,k2-33,k2-40,k3-32,k3-25,k3-18,k3-11,k3-39,k3-4,k3-46,k4-24,k4-10,k4-45,k4-31,k4-17,k4-3,k4-38,k5-23,k5-2,k5-9,k5-30,k5-44,k5-37,k5-16,k6-43,k6-36,k6-29,k6-22,k6-15,k6-1,k6-8');
        const small = [3, 1, 2, 1];
        dartSort(small, (a, b) => a - b);
        assert.deepEqual(small, [1, 1, 2, 3]);
    });
});
