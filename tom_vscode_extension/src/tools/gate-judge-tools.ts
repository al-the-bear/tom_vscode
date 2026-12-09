/**
 * tomAi_decideGate (collab_execution 03_cex6): the judge passes or fails an agent-decided gate. The rules and the
 * answer: services/gateJudge.ts decideGateImpl; the live parts: services/gateJudgeLive.ts.
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { decideGateImpl, type DecideGateInput } from '../services/gateJudge';

export const DECIDE_GATE_TOOL_DEF: Omit<SharedToolDefinition<DecideGateInput>, 'execute'> = {
    name: 'tomAi_decideGate',
    displayName: 'Decide Gate',
    description:
        'The judge\'s decision of an agent-decided gate (`decidedBy: agent`, the default): `choice` one of the choices of the ' +
        'decision after the gate (gate passed / failed, go on / repeat, as the judge\'s prompt lists them), `reason` why, ' +
        '`resultFile` the gate\'s result document (workspace-relative). It ends the gate\'s step and takes the choice as the ' +
        'user\'s click would, appends `## Decision (quality_assurance, <time>)` with the choice and the reason to the result ' +
        'document, writes a line to the Q and A journal and an info entry to USER NOTIFICATIONS. Refused, nothing moved: a gate ' +
        'marked for the user, no open decision at the gate, a choice not offered, a caller that is not the decision\'s deputy ' +
        '(the judge item queued for the gate). Answers `{ok, decided, gate, where, appendedTo?}`.',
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
