#!/usr/bin/env node
/**
 * Is every module of `src/` named in the module catalogue of
 * `_agent_guidelines/architecture.md` (qrfix13; `_copilot_guidelines/` in a checkout before the rename)?
 *
 * The catalogue is a table, one row per folder of `src/` (`handlers/`,
 * `utils/`, …) and per top-level file (`extension.ts`, …). A module counts as
 * named when its file name without `.ts` stands as a word in its folder's row
 * (`askUserRegistry` for `src/services/askUserRegistry.ts`; a module in a
 * subfolder by its name or `sub/name`). Reported:
 *   - missing: a module of `src/` (tests excluded) its row does not name, or a
 *     folder / top-level file without a row;
 *   - removed: a backticked name in a row that was a module of `src/` (git
 *     history: deleted `.ts` files) and is no module now;
 *   - misplaced: a backticked name in a row that is a module of another folder
 *     only (the row names a module it does not hold).
 *
 * And the layering of architecture.md § Layering (vscimpb176): no module of
 * `src/services/` imports `src/handlers/` or `src/tools/`, no module of
 * `src/tools/` imports `src/handlers/` — a static `import` / `export … from`,
 * `import type`, a side-effect `import`, `import(…)` (an inline type too) and
 * `require(…)` alike; tests are not modules. Reported as `layering`.
 *
 *   node scripts/check-module-catalogue.cjs          (exit 1 when anything is reported)
 *   node scripts/check-module-catalogue.cjs --json   (the report as JSON)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const EXT_ROOT = path.resolve(__dirname, '..');
const CATALOGUE = path.join('_agent_guidelines', 'architecture.md');

/** The catalogue of the extension at `root`: in `_agent_guidelines/`, else in the older `_copilot_guidelines/`. */
function cataloguePath(root) {
    const current = path.join(root, CATALOGUE);
    const older = path.join(root, '_copilot_guidelines', 'architecture.md');
    return fs.existsSync(current) || !fs.existsSync(older) ? current : older;
}

/** Every module of `src/`: folder (`handlers/`) or top-level file (`extension.ts`) → module names. */
function srcModules(root = EXT_ROOT) {
    const src = path.join(root, 'src');
    const out = new Map();
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        if (entry.isFile()) {
            if (/\.ts$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) { out.set(entry.name, []); }
            continue;
        }
        if (!entry.isDirectory() || entry.name === '__tests__') { continue; }
        const names = [];
        const walk = (dir, prefix) => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                if (e.isDirectory()) { if (e.name !== '__tests__') { walk(path.join(dir, e.name), `${prefix}${e.name}/`); } continue; }
                if (/\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) { names.push(`${prefix}${e.name.replace(/\.ts$/, '')}`); }
                else if (/\.json$/.test(e.name)) { names.push(`${prefix}${e.name}`); }
            }
        };
        walk(path.join(src, entry.name), '');
        out.set(`${entry.name}/`, names.sort());
    }
    return out;
}

/** The catalogue's rows: the first cell without its backticks → the row's text. */
function catalogueRows(text) {
    const start = text.indexOf('## Module catalogue');
    if (start < 0) { throw new Error(`${CATALOGUE} has no "## Module catalogue" section`); }
    const end = text.indexOf('\n## ', start + 1);
    const rows = new Map();
    for (const line of text.slice(start, end < 0 ? undefined : end).split('\n')) {
        const m = /^\|\s*`([^`]+)`\s*\|(.*)\|\s*$/.exec(line);
        if (m) { rows.set(m[1], m[2]); }
    }
    return rows;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `name` stands as a word in `row` (not part of a longer name). */
function names(row, name) {
    return new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(row);
}

/** Module names deleted from `src/` in git history (no tests), by base name. */
function removedModuleNames(root = EXT_ROOT) {
    try {
        const out = execFileSync('git', ['log', '--diff-filter=D', '--name-only', '--pretty=format:', '--', 'src'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        return new Set(out.split('\n').filter((f) => /\.ts$/.test(f) && !f.includes('__tests__')).map((f) => path.basename(f, '.ts')));
    } catch {
        return new Set();
    }
}

/** The report: `{missing: [{folder, module}], removed: [{folder, name}], misplaced: [{folder, name, in}]}`. */
function check({ root = EXT_ROOT, text = fs.readFileSync(cataloguePath(root), 'utf8'), modules = srcModules(root), removed = removedModuleNames(root) } = {}) {
    const rows = catalogueRows(text);
    const missing = [];
    for (const [folder, list] of modules) {
        const row = rows.get(folder);
        if (row === undefined) { missing.push({ folder, module: null }); continue; }
        for (const m of list) {
            const base = m.split('/').pop();
            if (!names(row, m) && !names(row, base) && !names(row, base.replace(/\.json$/, ''))) { missing.push({ folder, module: m }); }
        }
    }
    const allBases = new Map();
    for (const [folder, list] of modules) {
        for (const m of list) { const b = m.split('/').pop(); allBases.set(b, [...(allBases.get(b) ?? []), folder]); }
        if (!folder.endsWith('/')) { allBases.set(folder.replace(/\.ts$/, ''), [folder]); }
    }
    const removedNames = [];
    const misplaced = [];
    for (const [folder, row] of rows) {
        const own = new Set((modules.get(folder) ?? []).map((m) => m.split('/').pop()));
        for (const t of row.matchAll(/`([A-Za-z][\w.-]*?)(?:\.ts)?`/g)) {
            const name = t[1];
            if (own.has(name)) { continue; }
            const elsewhere = allBases.get(name);
            if (elsewhere) {
                if (folder.endsWith('/') && !elsewhere.includes(folder)) { misplaced.push({ folder, name, in: elsewhere }); }
                continue;
            }
            if (removed.has(name)) { removedNames.push({ folder, name }); }
        }
    }
    return { missing, removed: removedNames, misplaced };
}

/** Which layers each layer of src/ must not import (architecture.md § Layering). */
const FORBIDDEN_IMPORTS = { services: ['handlers', 'tools'], tools: ['handlers'] };

/** Every module specifier of a source text, with its line: `from '…'`, `import '…'`, `import(…)`, `require(…)`. */
function moduleSpecifiers(text) {
    const out = [];
    const patterns = [
        /\bfrom\s*(['"])([^'"\n]+)\1/g,
        /(?:^|[^.\w$])import\s*(['"])([^'"\n]+)\1/g,
        /(?:^|[^.\w$])import\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
        /(?:^|[^.\w$])require\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
    ];
    for (const re of patterns) {
        for (const m of text.matchAll(re)) {
            // The line of the specifier itself (a match may start at the character before `import`, a newline).
            out.push({ spec: m[2], line: text.slice(0, m.index + m[0].indexOf(m[2])).split('\n').length });
        }
    }
    return out;
}

/** The non-test `.ts` modules below a folder, relative to `root` with `/`. */
function modulesBelow(root, folder) {
    const out = [];
    const walk = (dir) => {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) { if (e.name !== '__tests__') { walk(abs); } continue; }
            if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) { out.push(path.relative(root, abs).split(path.sep).join('/')); }
        }
    };
    walk(path.join(root, 'src', folder));
    return out.sort();
}

/**
 * The imports across layers architecture.md forbids: `[{file, line, spec, layer, imports}]`, `file` relative
 * to `root`, `imports` the forbidden layer the specifier resolves into.
 */
function layering({ root = EXT_ROOT } = {}) {
    const found = [];
    for (const [layer, forbidden] of Object.entries(FORBIDDEN_IMPORTS)) {
        for (const file of modulesBelow(root, layer)) {
            const text = fs.readFileSync(path.join(root, file), 'utf8');
            for (const { spec, line } of moduleSpecifiers(text)) {
                if (!spec.startsWith('.')) { continue; }
                const target = path.relative(path.join(root, 'src'), path.resolve(path.join(root, path.dirname(file)), spec)).split(path.sep);
                if (forbidden.includes(target[0])) { found.push({ file, line, spec, layer, imports: target[0] }); }
            }
        }
    }
    return found;
}

module.exports = { check, layering, moduleSpecifiers, srcModules, catalogueRows, removedModuleNames, CATALOGUE, FORBIDDEN_IMPORTS };

if (require.main === module) {
    const report = { ...check(), layering: layering() };
    if (process.argv.includes('--json')) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
        for (const l of report.layering) { process.stdout.write(`layering   ${l.file}:${l.line} imports ${l.spec} (${l.layer}/ must not import ${l.imports}/)\n`); }
        for (const m of report.missing) { process.stdout.write(m.module ? `missing    ${m.folder}${m.module}\n` : `missing    row for ${m.folder}\n`); }
        for (const r of report.removed) { process.stdout.write(`removed    ${r.folder} names ${r.name}, no module of src/ now\n`); }
        for (const r of report.misplaced) { process.stdout.write(`misplaced  ${r.folder} names ${r.name}, a module of ${r.in.join(', ')}\n`); }
        const n = report.missing.length + report.removed.length + report.misplaced.length;
        process.stdout.write(n ? `✖ ${n} finding(s) in ${CATALOGUE}\n` : `✔ ${CATALOGUE} names every module of src/\n`);
        process.stdout.write(report.layering.length
            ? `✖ ${report.layering.length} import(s) across layers (architecture.md § Layering)\n`
            : '✔ services/ imports no handlers/ or tools/, tools/ no handlers/\n');
    }
    process.exitCode = report.missing.length + report.removed.length + report.misplaced.length + report.layering.length ? 1 : 0;
}
