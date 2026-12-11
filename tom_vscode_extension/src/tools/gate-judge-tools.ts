/**
 * tomAi_decideGate (collab_execution 03_cex6): the judge passes or fails an agent-decided gate. The rules and the
 * answer: services/gateJudge.ts decideGateImpl; the live parts: services/gateJudgeLive.ts.
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { chooseSubprocessImpl, decideGateImpl, type ChooseSubprocessInput, type DecideGateInput } from '../services/gateJudge';

export const DECIDE_GATE_TOOL_DEF: Omit<SharedToolDefinition<DecideGateInput>, 'execute'> = {
    name: 'tomAi_decideGate',
    displayName: 'Decide Gate',
    description:
        'A deputy\'s decision for the user: an agent-decided gate (`decidedBy: agent`, the default) of a Proceed run, or a ' +
        'queued process\'s gate, repeat-or-go-on after a repeatable level, or `user`-mode decision step, decided by the deputy ' +
        'it asked (the judge, the coordinator, the quest keeper). `choice`: one of the choices the question lists, exactly; ' +
        '`reason` why; `resultFile` the gate\'s result document (workspace-relative), where `## Decision (…)` is appended. It ' +
        'takes the choice as the user\'s click would, records the move with who made it, writes the reason to the Q and A ' +
        'journal and an info entry to USER NOTIFICATIONS. Refused, nothing moved: a decision marked for the user, a caller that ' +
        'is not the decision\'s deputy, `alreadyDecided` (you answered first, or the process moved on), a choice not offered, ' +
        'a subprocess choice (`wrongTool`: tomAi_chooseSubprocess). Answers `{ok, decided, …}`.',
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    // The judge runs unattended, as the deputy the definition names: an approval would hold the gate it decides.
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['choice', 'reason'],
        properties: {
            choice: { type: 'string', description: 'One of the choices of the decision after the gate, exactly as listed.' },
            reason: { type: 'string', description: 'Why, in a few sentences: what passed, what failed, what tipped it.' },
            resultFile: { type: 'string', description: 'The gate\'s result document, workspace-relative; the decision is appended to it.' },
        },
    },
};

export const DECIDE_GATE_TOOL: SharedToolDefinition<DecideGateInput> = {
    ...DECIDE_GATE_TOOL_DEF,
    execute: async (input) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- the live parts load the queue and the store only when called
        const { liveDecideGateDeps } = require('../services/gateJudgeLive') as typeof import('../services/gateJudgeLive');
        return decideGateImpl(liveDecideGateDeps(), input ?? {});
    },
};

export const CHOOSE_SUBPROCESS_TOOL: SharedToolDefinition<ChooseSubprocessInput> = {
    name: 'tomAi_chooseSubprocess',
    displayName: 'Choose Subprocess',
    description:
        'A deputy\'s choice among the subprocesses a queued process\'s step suggested (tomAi_suggestSubprocess), for the user: ' +
        '`process` one of the suggested processes, or `none` (the process goes on past the step); `followUp` (go-on, run-again, ' +
        'ask; default the suggestion\'s own) for the step when the subprocess ends; `reason` why. The subprocess starts as a ' +
        'nested level of the process item; the move is recorded with who made it, the reason goes to the Q and A journal. ' +
        'Refused: `notTheDeputy` (only the deputy the process asked), `wrongTool` (another kind of decision: tomAi_decideGate), ' +
        '`alreadyDecided`, `unknownProcess`, `invalidFollowUp`, `noReason`.',
    tags: ['process', 'quest', 'tom-ai-chat'],
    readOnly: false,
    // The deputy runs unattended: an approval would hold the decision it takes.
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['process', 'reason'],
        properties: {
            process: { type: 'string', description: 'A suggested process id, or `none`.' },
            followUp: { type: 'string', enum: ['go-on', 'run-again', 'ask'], description: 'What the step does when the subprocess ends; default the suggestion\'s own.' },
            reason: { type: 'string', description: 'Why, in a few sentences.' },
        },
    },
    execute: async (input) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- the live parts load the queue and the store only when called
        const { liveDecideGateDeps } = require('../services/gateJudgeLive') as typeof import('../services/gateJudgeLive');
        return chooseSubprocessImpl(liveDecideGateDeps(), input ?? {});
    },
};
