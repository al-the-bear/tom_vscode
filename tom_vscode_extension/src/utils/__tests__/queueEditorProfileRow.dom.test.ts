/**
 * The Prompt Queue editor's model row (profui1; media/queueEditor/index.html and main.js): the quest default profile
 * beside the compaction and memory-extraction models, and the align button.
 *
 *   QPR-1 the third button shows the quest default's name (its id in the tooltip, with where it is also set), else
 *         *none* with the workspace default it falls back to; a click posts pickQuestDefaultProfile; the align button
 *         posts alignProfileDefaults
 *   QPR-2 a run with its own default shows it as an override; a run without one names the quest default
 *   QPR-3 on the phone the row wraps (the context bar's flex-wrap), the buttons stay in it, and both messages are on
 *         the remote's allow-list
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const ROOT = join(__dirname, '..', '..', '..');
const media = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');

function editor(t: { after(fn: () => void): void }, extra: Record<string, unknown> = {}): { w: Win; posted: Win[] } {
    const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {
        state: { items: [], autoSend: false, processRuns: ['default'], currentRun: 'default', ...extra },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    w.eval([media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
    return { w, posted };
}

describe('the model row\'s quest default profile (profui1)', () => {
    test('QPR-1: the button, its tooltip, the align button', (t) => {
        const { w, posted } = editor(t, { questDefaultProfile: { id: 'direct', name: 'Opus (direct)', workspaceId: 'sdk', workspaceName: 'SDK' } });
        const link = w.document.getElementById('questDefaultProfileLink');
        assert.ok(link.closest('#compactionPickers'), 'on the row of the compaction and memory models');
        assert.equal(link.querySelector('.model-choice-text').textContent, 'Opus (direct)');
        assert.match(link.title, /^Quest default profile: Opus \(direct\) \(direct\) — the profile every run and session of this quest uses unless a run names its own; also in the Configuration editor/);
        w.renderQuestDefaultProfile({ workspaceId: 'sdk', workspaceName: 'SDK' });
        assert.equal(link.querySelector('.model-choice-text').textContent, 'none (SDK)');
        assert.match(link.title, /none — the workspace default, SDK/);
        link.click();
        const align = w.document.getElementById('alignProfilesBtn');
        assert.ok(align.querySelector('.codicon-sync'));
        assert.match(align.title, /^Align the profile defaults…/);
        align.click();
        assert.deepEqual(posted.filter((m) => m.type === 'pickQuestDefaultProfile' || m.type === 'alignProfileDefaults'), [{ type: 'pickQuestDefaultProfile' }, { type: 'alignProfileDefaults' }]);
    });

    test('QPR-2: a run\'s own default is an override', (t) => {
        const own = editor(t, { runQueueSettings: { default: { defaultAnthropicProfileId: 'sdk', profileChoice: { id: 'sdk', source: 'run' } } }, anthropicProfiles: [{ id: 'sdk', name: 'SDK' }] });
        const model = (w: Win): Win => w.document.querySelector('[data-field="profile"]');
        assert.match(model(own.w).textContent, /SDK \(override\)/);
        assert.match(model(own.w).querySelector('a, .ctx-link').title, /an override of the quest default/);
        const follows = editor(t, { runQueueSettings: { default: { profileChoice: { id: 'direct', source: 'quest default' } } }, anthropicProfiles: [{ id: 'direct', name: 'Opus (direct)' }] });
        assert.match(model(follows.w).textContent, /Opus \(direct\) \(quest default\)/);
    });

    test('QPR-3: the phone', () => {
        assert.match(media('queueEditor', 'phone.css'), /body\.qe-remote \.context-bar \{ flex-wrap: wrap; \}/, 'the row wraps on the phone');
        assert.doesNotMatch(media('queueEditor', 'phone.css'), /#compactionPickers[^{]*\{[^}]*display: none/, 'the row is shown');
        const handler = readFileSync(join(ROOT, 'src', 'handlers', 'queueEditor-handler.ts'), 'utf-8');
        const allowed = handler.slice(handler.indexOf('export const QUEUE_REMOTE_MESSAGES'), handler.indexOf('];', handler.indexOf('export const QUEUE_REMOTE_MESSAGES')));
        assert.match(allowed, /'pickQuestDefaultProfile', 'alignProfileDefaults'/);
    });
});
