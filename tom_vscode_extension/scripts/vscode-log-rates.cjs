#!/usr/bin/env node
/**
 * How often each VS Code window's renderer dropped file-watcher events and reported long tasks: per window and in
 * total, per window-hour over the span its `renderer.log` covers (vscimpb201, the freeze investigation). Read-only.
 *
 *   node scripts/vscode-log-rates.cjs                 # the newest session under the VS Code logs folder
 *   node scripts/vscode-log-rates.cjs <session-dir>   # e.g. ~/Library/Application Support/Code/logs/20261202T102754
 *
 * Counted lines: `Events were dropped by the FSEvents client` (macOS file-watcher overflow) and `VERY LONG TASK`.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function logsRoot() {
    if (process.platform === 'darwin') { return path.join(os.homedir(), 'Library', 'Application Support', 'Code', 'logs'); }
    if (process.platform === 'win32') { return path.join(process.env.APPDATA || '', 'Code', 'logs'); }
    return path.join(os.homedir(), '.config', 'Code', 'logs');
}

let dir = process.argv[2];
if (!dir) {
    const root = logsRoot();
    const sessions = fs.existsSync(root) ? fs.readdirSync(root).filter((n) => /^\d{8}T\d{6}$/.test(n)).sort() : [];
    if (!sessions.length) { console.error(`no VS Code log sessions under ${root}`); process.exit(2); }
    dir = path.join(root, sessions[sessions.length - 1]);
}

const STAMP = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/;
let hours = 0;
let drops = 0;
let tasks = 0;
const windows = fs.readdirSync(dir).filter((n) => /^window\d+$/.test(n)).sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)));
for (const w of windows) {
    const file = path.join(dir, w, 'renderer.log');
    if (!fs.existsSync(file)) { continue; }
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const stamps = lines.map((l) => STAMP.exec(l)?.[1]).filter(Boolean);
    if (stamps.length < 2) { continue; }
    const h = Math.max((Date.parse(stamps[stamps.length - 1].replace(' ', 'T')) - Date.parse(stamps[0].replace(' ', 'T'))) / 3.6e6, 0.01);
    const d = lines.filter((l) => l.includes('Events were dropped by the FSEvents client')).length;
    const t = lines.filter((l) => l.includes('VERY LONG TASK')).length;
    hours += h; drops += d; tasks += t;
    console.log(`${w.padEnd(9)} ${h.toFixed(1).padStart(6)} h  FSEvents drops ${(d / h).toFixed(1).padStart(6)}/h  long tasks ${(t / h).toFixed(1).padStart(6)}/h`);
}
if (!hours) { console.log(`no renderer logs in ${dir}`); process.exit(0); }
console.log(`all       ${hours.toFixed(1).padStart(6)} h  FSEvents drops ${(drops / hours).toFixed(1).padStart(6)}/h  long tasks ${(tasks / hours).toFixed(1).padStart(6)}/h  (per window-hour; ${dir})`);
