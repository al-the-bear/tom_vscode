/**
 * The webview side of the levels along the chain (07_cex5): media/shared/aspectPicker.js and
 * media/aspectSectionEditor/main.js.
 *
 *   ACP-1 the picker writes `+choice` by default at the release, group and todo levels, a plain choice elsewhere;
 *         a stored plain choice keeps Replace; the new levels' origins
 *   ACP-2 the editor's condition terms: only in chat panel prompts, only at a group's start / end, the process-type
 *         picker's terms
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { aspectCatalogueOf } from '../aspectChoices.js';
import type { AspectSection } from '../aspectGuidelines.js';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const CATALOGUE = aspectCatalogueOf([
    { id: 'commit', name: 'Commit', label: 'Commit', placement: 'system', defaultOption: 'per-todo', options: [{ name: 'per-todo', text: 'a' }, { name: 'per-group', text: 'b' }] },
] as AspectSection[]);

function win(t: { after(fn: () => void): void }, body = '<button id="anchor">a</button>'): Win {
    const dom = new JSDOM(`<body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    return w;
}

describe('the chain levels in the webviews', () => {
    test('ACP-1: +choice by default at release, group and todo', (t) => {
        const w = win(t);
        w.eval(read('media', 'shared', 'aspectPicker.js'));
        const P = w.TomAspectPicker;
        const pick = (levels: Record<string, unknown>, level: string): Array<[string, unknown]> => {
            const chosen: Array<[string, unknown]> = [];
            const popup = P.open(w.document.getElementById('anchor'), P.view(CATALOGUE, levels, level), { title: 't', onChoose: (s: string, v: unknown) => chosen.push([s, JSON.parse(JSON.stringify(v))]) });
            popup.querySelector('.tom-aspect-option[data-section="commit"][data-choice="per-group"]').click();
            P.close();
            return chosen;
        };
        for (const level of ['release', 'group', 'todo']) {
            assert.deepEqual(pick({}, level), [['commit', ['+per-group']]], `${level}: added`);
        }
        assert.deepEqual(pick({}, 'item'), [['commit', 'per-group']], 'an item replaces');
        assert.deepEqual(pick({}, 'window'), [['commit', 'per-group']]);
        assert.deepEqual(pick({ todo: { commit: 'per-todo' } }, 'todo'), [['commit', ['per-todo', 'per-group']]], 'a stored plain choice keeps Replace');
        const v = P.view(CATALOGUE, { group: { commit: 'per-group' } }, 'todo');
        assert.equal(v.sections[0].from, 'group');
    });

    test('ACP-2: the condition terms', (t) => {
        const w = win(t, read('media', 'aspectSectionEditor', 'index.html').split(/<body[^>]*>/)[1].split('<script')[0]);
        w.__INIT__ = {};
        w.acquireVsCodeApi = () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
        w.eval(read('media', 'aspectSectionEditor', 'main.js'));
        const T = w.TomConditionTerms;
        const term = (id: string): string => T.CONDITION_TERMS.find((x: { id: string }) => x.id === id).term;
        assert.equal(term('chat'), 'prompt.kind == "chat"');
        assert.equal(term('groupStart'), 'prompt.stage == "group-start"');
        assert.equal(term('groupEnd'), 'prompt.stage == "group-end"');
        assert.deepEqual([...T.PROCESS_TYPES], ['release', 'group', 'todo', 'prompt']);
        const one = T.withProcessTypes('prompt.kind == "todo"', ['group']);
        assert.equal(one, 'prompt.kind == "todo" && prompt.processType == "group"');
        const two = T.withProcessTypes(one, ['group', 'release']);
        assert.equal(two, 'prompt.kind == "todo" && (prompt.processType == "group" || prompt.processType == "release")');
        assert.deepEqual([...T.processTypesIn(two)], ['group', 'release']);
        assert.equal(T.withProcessTypes(two, []), 'prompt.kind == "todo"');
        assert.equal(T.withRoleTypes('prompt.processType == "todo"', ['coder']), 'prompt.processType == "todo" && prompt.roleType == "coder"', 'the role-type term beside it');
        assert.deepEqual([...T.roleTypesIn('prompt.processType == "todo" && prompt.roleType == "coder"')], ['coder']);
    });
});
