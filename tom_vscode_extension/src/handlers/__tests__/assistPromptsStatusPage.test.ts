/**
 * The Assist prompts in the Configuration editor and in the Global Template Editor
 * (ccparity_i_assist-3; the Status Page's section moved to the editor, 13d_wslayout-4), against a workspace
 * config under the vscode stub.
 *
 *   SA-1 the Configuration editor's Assist prompts section: one key per use (`assistPrompts.selected.<use>`, listed
 *        unset too) choosing among every Assist template; Edit / Add per use and Delete for a use that chose one
 *   SA-2 the buttons carry the use and the use's chosen template (the Status Page's actions)
 *   SA-3 the host: a choice written into a layer (`assistPrompts.selected.<use>`; removed: the default again) is
 *        the template the use resolves; Edit opens the template editor on the use's template — the default when
 *        none is chosen; Delete deletes the chosen template and the uses that chose it run their default again
 *   SA-4 the Global Template Editor: the category Assist Prompts lists the templates; an item's fields name the
 *        uses that run it and every use's placeholders; Save writes the template
 *   SA-5 schema and config type say the same thing
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'assist-prompts-')));
const CONFIG = path.join(ws, '.tom', 'tom_vscode_extension.json');
fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
const stubbed = installVscodeStub({ workspaceFolders: [ws] });

// Safe to import after the stub is wired into the resolver.
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { TrailService } from '../../services/trailService.js';
import { setExtensionPath } from '../handler_shared.js';
import { handleStatusAction } from '../statusPage-handler.js';
import { configEditorExtras } from '../../utils/configEditorExtras.js';
import { ASSIST_PROMPT_INFO } from '../../utils/assistPrompts.js';
import { CATEGORY_LABELS, openGlobalTemplateEditor } from '../globalTemplateEditor-handler.js';
import { ASSIST_PROMPT_USES, ensureDefaultAssistPrompts, resolveAssistPrompt, type AssistPromptsSection } from '../../utils/assistPrompts.js';

const EXT = path.join(__dirname, '..', '..', '..');
setExtensionPath(EXT);
TomAiConfiguration.init({} as never);
TrailService.init({} as never);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const writeConfig = (assistPrompts: AssistPromptsSection): void => fs.writeFileSync(CONFIG, JSON.stringify({ assistPrompts }, null, 2));
const readSection = (): AssistPromptsSection => JSON.parse(fs.readFileSync(CONFIG, 'utf8')).assistPrompts;
const seeded = (extra: AssistPromptsSection = {}): AssistPromptsSection => {
    const c: { assistPrompts?: AssistPromptsSection } = { assistPrompts: JSON.parse(JSON.stringify(extra)) };
    ensureDefaultAssistPrompts(c);
    return c.assistPrompts!;
};
const commands = () => stubbed.spies.byMethod('commands.executeCommand').map((c) => c.args);

/** The Configuration editor's extras for the configuration as it is now. */
function editorExtras() {
    TomAiConfiguration.instance.reload();
    return configEditorExtras({
        config: TomAiConfiguration.instance.sharedView(),
        modelChoices: [],
        uses: { assist: ASSIST_PROMPT_USES.map((use) => ({ use, label: ASSIST_PROMPT_INFO[use].label, defaultName: ASSIST_PROMPT_INFO[use].defaultName })), todoButtons: [] },
        telegramPolling: false,
    });
}

describe('Assist prompts: Status Page and template editor', () => {
    after(() => { fs.rmSync(ws, { recursive: true, force: true }); });

    test('APSP-1: the Configuration editor section', () => {
        writeConfig(seeded({ selected: { explainDecision: 'mine' }, templates: [{ id: 'mine', name: 'My decision prompt', template: 'x' }] }));
        const extras = editorExtras();
        for (const use of ASSIST_PROMPT_USES) {
            assert.deepEqual(extras.choices[`assistPrompts.selected.${use}`].map((c) => c.value),
                ['mine', 'grill-me', 'explain-in-detail', 'explain-decision', 'grill-me-decision', 'finish-review-round', 'gate-decision', 'gate-decision-agent', 'gate-judge', 'decision-judge', 'subprocess-judge', 'ask-deputy', 'out-of-budget', 'background-work-reminder', 'promote-memory'], use);
            const buttons = extras.actions.assistPrompts.filter((a) => a.params?.use === use).map((a) => a.action);
            assert.deepEqual(buttons, use === 'explainDecision' ? ['editAssistPrompt', 'addAssistPrompt', 'deleteAssistPrompt'] : ['editAssistPrompt', 'addAssistPrompt'], use);
        }
        assert.match(extras.actions.assistPrompts[0].title ?? '', /default: /);
    });

    test('APSP-2: the buttons carry the use and its template', () => {
        writeConfig(seeded({ selected: { grillMe: 'mine' }, templates: [{ id: 'mine', name: 'Mine', template: 'x' }] }));
        const actions = editorExtras().actions.assistPrompts;
        const of = (action: string, use: string) => actions.find((a) => a.action === action && a.params?.use === use)?.params;
        assert.deepEqual(of('editAssistPrompt', 'grillMe'), { use: 'grillMe', itemId: 'mine' });
        assert.deepEqual(of('editAssistPrompt', 'outOfBudget'), { use: 'outOfBudget', itemId: '' });
        assert.deepEqual(of('deleteAssistPrompt', 'grillMe'), { use: 'grillMe', itemId: 'mine' });
        assert.equal(of('deleteAssistPrompt', 'outOfBudget'), undefined, 'nothing chosen: nothing to delete');
        assert.deepEqual(of('addAssistPrompt', 'finishReviewRound'), { use: 'finishReviewRound' });
    });

    test('APSP-3: the host writes and each use resolves its choice', async () => {
        writeConfig(seeded({ selected: { grillMe: 'old' }, templates: [{ id: 'a', name: 'A', template: 'A body' }, { id: 'b', name: 'B', template: 'B body' }] }));
        // The editor's writes into the root layer: a choice set per use, one removed (back to the default).
        const tc = TomAiConfiguration.instance;
        tc.reload();
        tc.writeLayer('root', { op: 'remove', path: ['assistPrompts', 'selected', 'grillMe'] });
        for (const [use, id] of [['explainInDetail', 'a'], ['explainDecision', 'b'], ['finishReviewRound', 'a'], ['outOfBudget', 'b']]) {
            tc.writeLayer('root', { op: 'set', path: ['assistPrompts', 'selected', use], value: id });
        }
        const section = readSection();
        assert.deepEqual(section.selected, { explainInDetail: 'a', explainDecision: 'b', finishReviewRound: 'a', outOfBudget: 'b' }, 'the removed choice is gone');
        assert.deepEqual(ASSIST_PROMPT_USES.map((u) => resolveAssistPrompt(section, u).template.slice(0, 6)),
            [resolveAssistPrompt(section, 'grillMe').template.slice(0, 6), 'A body', 'B body', resolveAssistPrompt(section, 'grillMeDecision').template.slice(0, 6), 'A body', resolveAssistPrompt(section, 'gateDecision').template.slice(0, 6), resolveAssistPrompt(section, 'gateDecisionAgent').template.slice(0, 6), resolveAssistPrompt(section, 'gateJudge').template.slice(0, 6), resolveAssistPrompt(section, 'decisionJudge').template.slice(0, 6), resolveAssistPrompt(section, 'subprocessJudge').template.slice(0, 6), resolveAssistPrompt(section, 'askDeputy').template.slice(0, 6), 'B body', resolveAssistPrompt(section, 'backgroundWork').template.slice(0, 6), resolveAssistPrompt(section, 'promoteMemory').template.slice(0, 6)]);
        assert.equal(resolveAssistPrompt(section, 'grillMe').source, 'default');

        stubbed.spies.clear();
        await handleStatusAction('editAssistPrompt', { use: 'grillMe', itemId: '' });
        await handleStatusAction('editAssistPrompt', { use: 'outOfBudget', itemId: 'b' });
        assert.deepEqual(commands(), [
            ['tomAi.editor.promptTemplates', { category: 'assistPrompts', itemId: 'grill-me' }],
            ['tomAi.editor.promptTemplates', { category: 'assistPrompts', itemId: 'b' }],
        ], 'the row\'s template — the default when none is chosen');

        await handleStatusAction('deleteAssistPrompt', { use: 'outOfBudget', itemId: 'b' });
        const after = readSection();
        assert.ok(!after.templates!.some((t) => t.id === 'b'));
        assert.deepEqual(after.selected, { explainInDetail: 'a', finishReviewRound: 'a' }, 'the uses that chose it run their default again');
        assert.equal(resolveAssistPrompt(after, 'outOfBudget').id, 'out-of-budget');
        await handleStatusAction('deleteAssistPrompt', { use: 'grillMe', itemId: '' });
        assert.equal(readSection().templates!.length, after.templates!.length, 'nothing chosen: nothing deleted');
    });

    test('APSP-4: the Global Template Editor category', async () => {
        assert.equal(CATEGORY_LABELS.assistPrompts, 'Assist Prompts');
        writeConfig(seeded({ selected: { explainDecision: 'grill-me' } }));
        openGlobalTemplateEditor({ extensionUri: (stubbed.stub.Uri as Json).file(EXT), subscriptions: [] } as never, { category: 'assistPrompts', itemId: 'grill-me' });
        const panels = (stubbed.stub.window as Json).__webviewPanels as Json[];
        const panel = panels[panels.length - 1];
        const ask = async (msg: Json) => { panel.webview.__receive(msg); await new Promise((r) => setTimeout(r, 20)); };
        await ask({ type: 'requestData', category: 'assistPrompts' });
        const all = panel.webview.__posted.filter((m: Json) => m.type === 'allData').pop();
        assert.deepEqual(all.categories.find((c: Json) => c.id === 'assistPrompts').items.map((i: Json) => i.id),
            ['grill-me', 'explain-in-detail', 'explain-decision', 'grill-me-decision', 'finish-review-round', 'gate-decision', 'gate-decision-agent', 'gate-judge', 'decision-judge', 'subprocess-judge', 'ask-deputy', 'out-of-budget', 'background-work-reminder', 'promote-memory']);
        await ask({ type: 'selectItem', category: 'assistPrompts', itemId: 'grill-me' });
        const fields = panel.webview.__posted.filter((m: Json) => m.type === 'itemFields').pop().fields;
        assert.deepEqual(fields.map((f: Json) => f.name), ['id', 'name', 'description', 'template']);
        const help = fields[3].help as string;
        assert.match(help, /Runs for:<\/strong> Grill me, Explain a decision/);
        for (const p of ['questionBlock', 'explanationFile', 'decision', 'resultsFile', 'stoppedProfile', 'liveTrail', 'originalPrompt']) {
            assert.ok(help.includes(`\${${p}}`), p);
        }
        await ask({ type: 'save', category: 'assistPrompts', itemId: 'grill-me', values: { name: 'Grill me hard', description: '', template: 'Grill ${questionId}' } });
        const saved = readSection().templates!.find((t) => t.id === 'grill-me')!;
        assert.deepEqual([saved.name, saved.template], ['Grill me hard', 'Grill ${questionId}']);
        // The editor asks before it deletes: answer Delete.
        const win = stubbed.stub.window as Json;
        const warn = win.showWarningMessage;
        win.showWarningMessage = async () => 'Delete';
        try { await ask({ type: 'delete', category: 'assistPrompts', itemId: 'grill-me' }); } finally { win.showWarningMessage = warn; }
        const section = readSection();
        assert.ok(!section.templates!.some((t) => t.id === 'grill-me'));
        assert.equal(section.selected?.explainDecision, undefined, 'the choice of a deleted template goes');
        panel.dispose();
    });

    test('APSP-5: schema and config type', () => {
        const schema = JSON.parse(fs.readFileSync(path.join(EXT, 'src', 'config', 'tom_vscode_extension.schema.json'), 'utf8'));
        const assist = schema.properties.assistPrompts;
        assert.deepEqual(Object.keys(assist.properties.selected.properties), [...ASSIST_PROMPT_USES]);
        assert.deepEqual(assist.properties.templates.items.required, ['id', 'name', 'template']);
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'utils', 'sendToChatConfig.ts'), 'utf8'), /\n {4}assistPrompts\?: AssistPromptsSection;/);
    });
});
