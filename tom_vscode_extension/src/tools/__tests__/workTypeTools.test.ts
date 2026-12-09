/**
 * The work type tools (collab_execution 05_cex1, tools/work-type-tools.ts) through their implementations, the ports
 * stubbed (the checks themselves: services/__tests__/workTypeService.test.ts).
 *
 *   WTT-1 tomAi_getWorkType answers JSON with the effective values and both levels
 *   WTT-2 tomAi_setWorkType is an agent's call: a todo proposal over a chosen value asks the user; a refusal answers
 *         its code
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
import { withTiming } from './_timing.js';
import type { WorkTypePorts } from '../../services/workTypeService.js';
import type { WorkTypeSettings } from '../../utils/workType.js';

const vscodeStub = installVscodeStub({});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded after the stub
const tools = require('../work-type-tools.js') as typeof import('../work-type-tools');
after(() => vscodeStub.restore());

function ports(): { p: WorkTypePorts; asked: number[] } {
    const runs = new Map<string, WorkTypeSettings | undefined>([['chg1', { todo: 'todo_flow' }]]);
    const asked: number[] = [];
    const p: WorkTypePorts = {
        windowQuest: () => 'q1',
        windowRun: () => 'chg1',
        processes: () => [
            { id: 'todo_flow', categories: ['todo-execution'], input: { kind: 'todo' } },
            { id: 'group_flow', categories: ['todo-execution'], input: { kind: 'group' } },
        ] as never,
        questMode: () => undefined,
        laneProcesses: () => [],
        runs: () => [...runs].map(([run, workType]) => ({ run, ...(workType ? { workType } : {}) })),
        runWorkType: (run) => runs.get(run),
        setRunWorkType: (run, v) => { runs.set(run, v); },
        questWorkType: () => undefined,
        setQuestWorkType: () => undefined,
        callerRun: () => 'chg1',
        pick: async () => { asked.push(1); return 'group_flow'; },
        notify: () => undefined,
        confirm: async () => false,
    };
    return { p, asked };
}

describe('the work type tools', () => {
    test('WTT-1: tomAi_getWorkType', async () => {
        const { p } = ports();
        const r = JSON.parse(await withTiming('tomAi_getWorkType', () => tools.getWorkTypeImpl(p, {})));
        assert.deepEqual([r.ok, r.run, r.effective.todo, r.levels.run], [true, 'chg1', { value: 'todo_flow', source: 'run' }, { todo: 'todo_flow' }]);
        assert.equal(tools.GET_WORK_TYPE_TOOL.readOnly, true);
    });

    test('WTT-2: tomAi_setWorkType', async () => {
        const { p, asked } = ports();
        const r = JSON.parse(await withTiming('tomAi_setWorkType', () => tools.setWorkTypeImpl(p, { level: 'run', category: 'todo', value: 'group_flow' })));
        assert.deepEqual([r.ok, r.askedUser, r.value, asked.length], [true, true, 'group_flow', 1], 'an agent\'s proposal over a chosen value');
        const refused = JSON.parse(await tools.setWorkTypeImpl(p, { level: 'run', category: 'todo', value: 'gone' }));
        assert.deepEqual([refused.ok, refused.code], [false, 'invalidWorkType']);
        assert.deepEqual(tools.SET_WORK_TYPE_TOOL.inputSchema.required, ['level', 'category', 'value']);
    });
});
