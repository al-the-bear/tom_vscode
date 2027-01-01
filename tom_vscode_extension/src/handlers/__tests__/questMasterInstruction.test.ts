/**
 * Every Send to quest master asks the user's instruction in a text area (qmtextarea1; handlers/entryActionRunner.ts
 * askQuestMasterInstruction, handlers/pageTextAsk.ts).
 *
 *   QMI-1 the page's own text area (the desk's Q&A editor) is asked first, a multi-line text empty at first; the
 *         instruction stands above the prompt; empty sends the entry alone; cancelled sends nothing and asks no target
 *   QMI-2 without the page's text area the picker's multi-line input asks (a remote page's text area); with neither,
 *         nothing is sent and the user is told why — no path skips the question
 *   QMI-3 the ports: a desk page host that asks texts itself gives its text area; a remote page host its pickers (the
 *         phone's text area); the desk without one VS Code's
 *   QMI-4 the page's asks: posted to the page, answered from its `pageTextAnswer` (a text, '' or cancelled), an
 *         unknown answer ignored, a page gone cancels what is open
 */

/* eslint-disable @typescript-eslint/naming-convention -- test doubles */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    entryActionPorts, NO_INSTRUCTION_ASK, performEntryAction, setEntryActionPorts, type EntryActionPorts,
} from '../entryActionRunner';
import { PageTextAsks } from '../pageTextAsk';
import { installVscodeStub } from '../../tools/__tests__/_vscode-stub';
import { withUserInstruction, type EntryAction } from '../../utils/entryActions';
import type { PageHost, PageTextRequest, PickerPort } from '../../utils/pageHost';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const action: EntryAction = { id: 'builtin-questMaster', label: 'Send to quest master…', kind: 'sendToQuestMaster', quest: 'q1', prompt: 'The user forwards an answer: take it up.' };

function ports(o: { askInstruction?: (r: PageTextRequest) => Promise<string | undefined>; picker?: PickerPort } = {}): { p: EntryActionPorts; calls: Json[] } {
    const calls: Json[] = [];
    const p: EntryActionPorts = {
        runInTerminal: () => undefined,
        copy: async () => undefined,
        where: async (quest, run) => { calls.push(['where', quest, run]); return { quest, run }; },
        queuePrompt: async (quest, choice, text) => { calls.push(['queue', quest, choice.run, text]); return { ok: true, where: `${quest}/${choice.run}` }; },
        queueTodo: async () => ({ ok: true, where: 'x' }),
        who: () => ({ window: 'w', host: 'h' }),
        windowQuest: () => 'q1',
        ...(o.askInstruction ? { askInstruction: o.askInstruction } : {}),
        ...(o.picker ? { picker: () => o.picker! } : {}),
    };
    return { p, calls };
}

const failingPicker: PickerPort = {
    pick: async () => assert.fail('no pick'),
    input: async () => assert.fail('the page\'s own text area is asked, not the picker'),
    confirm: async () => assert.fail('no confirm'),
};

describe('the quest master\'s instruction', () => {
    test('QMI-1: the page\'s own text area', async () => {
        const asked: PageTextRequest[] = [];
        let answer: string | undefined = 'Queue it after the current group.';
        const x = ports({ askInstruction: async (r) => { asked.push(r); return answer; }, picker: failingPicker });
        const r = await performEntryAction(action, {}, x.p);
        assert.equal(r.ok, true);
        assert.deepEqual([asked[0].multiline, asked[0].value, asked[0].title], [true, '', 'Send to the quest master of q1: your instruction']);
        assert.deepEqual(x.calls[1], ['queue', 'q1', 'quest-master', withUserInstruction(action.prompt!, 'Queue it after the current group.')]);
        assert.match(x.calls[1][3], /^\*\*The user's instruction:\*\*\n\nQueue it after the current group\.\n\n---\n\nThe user forwards/);
        answer = '';
        await performEntryAction(action, {}, x.p);
        assert.equal(x.calls[3][3], action.prompt, 'empty: the entry alone');
        answer = undefined;
        const before = x.calls.length;
        const cancelled = await performEntryAction(action, {}, x.p);
        assert.deepEqual([cancelled.ok, cancelled.message, x.calls.length], [false, 'Not sent.', before], 'cancelled: no target asked, nothing sent');
    });

    test('QMI-2: the picker\'s text area, else a refusal', async () => {
        const asked: PageTextRequest[] = [];
        const picker: PickerPort = { ...failingPicker, input: async (r) => { asked.push(r); return 'Look at it today.'; } };
        const x = ports({ picker });
        assert.equal((await performEntryAction(action, {}, x.p)).ok, true);
        assert.equal(asked[0].multiline, true, 'the remote page shows a text area for it');
        assert.match(x.calls[1][3], /^\*\*The user's instruction:\*\*\n\nLook at it today\./);
        const none = ports();
        const r = await performEntryAction(action, {}, none.p);
        assert.deepEqual([r.ok, r.message, none.calls.length], [false, NO_INSTRUCTION_ASK, 0], 'nothing can ask: nothing sent, never silently');
        // A plain Send prompt asks no instruction.
        const plain = await performEntryAction({ id: 'p', label: 'P', kind: 'sendPrompt', prompt: 'go' }, { quest: 'q1' }, none.p);
        assert.equal(plain.ok, true);
    });

    test('QMI-3: the ports of the desk and the phone', async (t) => {
        const stub = installVscodeStub({ workspaceFolders: [] });
        t.after(() => stub.restore());
        setEntryActionPorts(undefined);
        const texts: PageTextRequest[] = [];
        const desk: PageHost = {
            origin: { kind: 'vscode' }, post: () => true, notify: () => undefined, ...failingPicker,
            askText: async (r) => { texts.push(r); return 'from the page'; },
        };
        const deskPorts = entryActionPorts(() => 'w1', desk);
        assert.ok(deskPorts.askInstruction, 'the desk page\'s text area');
        assert.equal(await deskPorts.askInstruction!({ title: 't', multiline: true }), 'from the page');
        assert.equal(texts.length, 1);
        assert.equal(entryActionPorts(() => 'w1', { ...desk, askText: undefined }).askInstruction, undefined, 'a page without one: VS Code\'s picker');
        assert.equal(entryActionPorts(() => 'w1').askInstruction, undefined);
        const remote = { ...desk, origin: { kind: 'remote', deviceName: 'phone' } } as unknown as PageHost;
        const remotePorts = entryActionPorts(() => 'w1', remote);
        assert.equal(remotePorts.askInstruction, undefined, 'the phone asks through its pickers');
        assert.equal(remotePorts.picker?.(), remote, 'its page host: the remote page\'s text area');
    });

    test('QMI-4: the page\'s asks', async () => {
        const posted: Json[] = [];
        const asks = new PageTextAsks((m) => { posted.push(m); });
        const a = asks.ask({ title: 'Your instruction', prompt: 'optional', placeholder: 'e.g.', multiline: true });
        assert.deepEqual(posted[0], { type: 'pageTextAsk', id: 'pta-1', title: 'Your instruction', prompt: 'optional', placeholder: 'e.g.', value: '' });
        assert.equal(asks.answer({ type: 'pageTextAnswer', id: 'pta-9', value: 'x' }), false, 'an unknown answer');
        assert.equal(asks.answer({ type: 'other' }), false);
        assert.equal(asks.answer({ type: 'pageTextAnswer', id: 'pta-1', value: 'two\nlines' }), true);
        assert.equal(await a, 'two\nlines');
        const b = asks.ask({ title: 't' });
        asks.answer({ type: 'pageTextAnswer', id: 'pta-2', value: '' });
        assert.equal(await b, '', 'empty is an answer');
        const c = asks.ask({ title: 't' });
        asks.answer({ type: 'pageTextAnswer', id: 'pta-3', cancelled: true });
        assert.equal(await c, undefined);
        const d = asks.ask({ title: 't' });
        assert.equal(asks.openCount, 1);
        asks.cancelAll();
        assert.equal(await d, undefined, 'the page went away');
        assert.equal(asks.openCount, 0);
    });
});
