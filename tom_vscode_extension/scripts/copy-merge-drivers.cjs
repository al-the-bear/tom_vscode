#!/usr/bin/env node
/**
 * The `_ai` merge drivers into the build: `tom_binaries/merge_drivers/ai_merge_drivers.cjs` and its
 * `ai_merge_drivers.build.json` (built by al_the_bear's `.claude/skills/_lib/merge_drivers/ts/build.sh`) copied
 * into `out/merge_drivers/`, where src/utils/aiMergeDriversBundle.ts loads them and git runs them. A step of
 * `npm run compile`, so every from-source build (compile, compile_and_install, create_*_vsix) carries them.
 *
 * Where tom_binaries is, the first that holds `merge_drivers/`:
 *   - TOM_MERGE_DRIVERS_DIR: the folder holding the two files (tests, another checkout);
 *   - TOM_BINARIES_LAYER's tom_binaries (create_layerbinaries_vsix exports it as <tom_binaries>/tom);
 *   - the workspace's checkout beside tom_ai (../../../tom_binaries);
 *   - create_layerbinaries_vsix's clone here (.tom_binaries/).
 * Without the bundle the build fails and says where it comes from.
 */
const fs = require('fs');
const path = require('path');

const EXT_ROOT = path.resolve(__dirname, '..');
const FILES = ['ai_merge_drivers.cjs', 'ai_merge_drivers.build.json'];

/** The folders looked in, in order. */
function candidates(env = process.env) {
    const out = [];
    if (env.TOM_MERGE_DRIVERS_DIR) { out.push(path.resolve(env.TOM_MERGE_DRIVERS_DIR)); }
    if (env.TOM_BINARIES_LAYER) {
        const layer = path.resolve(env.TOM_BINARIES_LAYER);
        out.push(path.join(path.basename(layer) === 'tom' ? path.dirname(layer) : layer, 'merge_drivers'));
    }
    out.push(path.resolve(EXT_ROOT, '..', '..', '..', 'tom_binaries', 'merge_drivers'));
    out.push(path.join(EXT_ROOT, '.tom_binaries', 'merge_drivers'));
    return out;
}

/** Copy the bundle into `outDir`; answers the folder it came from. Throws when no candidate holds it. */
function copyMergeDrivers(outDir = path.join(EXT_ROOT, 'out', 'merge_drivers'), env = process.env) {
    const looked = candidates(env);
    const from = looked.find((dir) => fs.existsSync(path.join(dir, FILES[0])));
    if (!from) {
        throw new Error([
            'The _ai merge drivers are missing: no ai_merge_drivers.cjs in',
            ...looked.map((d) => `  ${d}`),
            'They come from tom_binaries/merge_drivers/ (built by al_the_bear .claude/skills/_lib/merge_drivers/ts/build.sh):',
            'check out tom_binaries beside tom_ai (https://github.com/al-the-bear/tom_binaries), or set TOM_MERGE_DRIVERS_DIR.',
        ].join('\n'));
    }
    fs.mkdirSync(outDir, { recursive: true });
    for (const f of FILES) {
        const src = path.join(from, f);
        if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(outDir, f)); }
    }
    return from;
}

module.exports = { candidates, copyMergeDrivers, FILES };

if (require.main === module) {
    try {
        const from = copyMergeDrivers();
        console.log(`Copied the _ai merge drivers from ${path.relative(EXT_ROOT, from) || from} to out/merge_drivers`);
    } catch (err) {
        console.error(`❌ ${err.message}`);
        process.exit(1);
    }
}
