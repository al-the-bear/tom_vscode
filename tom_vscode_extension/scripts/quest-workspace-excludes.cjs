#!/usr/bin/env node
/**
 * Add the file-watcher, search and Explorer exclusions of a new quest's `.code-workspace`
 * (src/utils/questWorkspaceSettings.ts) to every existing quest's `.code-workspace` under `_ai/quests/`. Patterns
 * a file already has keep their value; every other setting stays. Runs from the compiled extension
 * (`npm run compile` first).
 *
 *   node scripts/quest-workspace-excludes.cjs                # dry run: list what each file would get
 *   node scripts/quest-workspace-excludes.cjs --apply        # write it
 *   --ai DIR   the `_ai` folder (default: found upward from here)
 *
 * A window takes the new settings when it is reloaded. Exit 0, or 2 on a usage error.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const { questWorkspaceTextWithExcludes } = require(path.join(__dirname, '..', 'out', 'utils', 'questWorkspaceSettings.js'));

function findAi(start) {
    for (let dir = start; ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, '_ai', 'quests'))) { return path.join(dir, '_ai'); }
        if (path.dirname(dir) === dir) { return undefined; }
    }
}

const argv = process.argv.slice(2);
let apply = false;
let ai;
for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') { apply = true; }
    else if (argv[i] === '--ai') { ai = argv[++i]; }
    else { console.error(`unknown argument: ${argv[i]}`); process.exit(2); }
}
ai = ai ? path.resolve(ai) : findAi(process.cwd());
if (!ai || !fs.existsSync(path.join(ai, 'quests'))) { console.error('no _ai/quests found (--ai DIR)'); process.exit(2); }

let changed = 0;
let skipped = 0;
for (const quest of fs.readdirSync(path.join(ai, 'quests')).sort()) {
    const file = path.join(ai, 'quests', quest, `${quest}.code-workspace`);
    if (!fs.existsSync(file)) { continue; }
    const text = fs.readFileSync(file, 'utf8');
    const result = questWorkspaceTextWithExcludes(text);
    if (!result) {
        try { JSON.parse(text); } catch { console.log(`skip     ${quest}: not plain JSON (comments?) — add the exclusions by hand`); skipped++; }
        continue;
    }
    const counts = Object.entries(result.added).map(([k, v]) => `${k} +${v.length}`).join(', ');
    console.log(`${apply ? 'written ' : 'would   '} ${quest}: ${counts}`);
    if (apply) { fs.writeFileSync(file, result.text); }
    changed++;
}
console.log(`${changed} file(s) ${apply ? 'written' : 'to change (dry run; --apply writes)'}${skipped ? `, ${skipped} skipped` : ''}`);
