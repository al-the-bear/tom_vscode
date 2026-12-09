/**
 * What is wrong with a todo's process entry against the definitions as they are now (release_cycles 02b_rcy1d).
 * Definitions and facets are versioned by git history: nothing migrates an entry when one changes; the entry is
 * reported and handled as below. Pure.
 */

import type { FlowFacet } from './processFlowFacet';
import type { ProcessDefinition, ProcessState } from './processDefinition';
import { entryStack } from './processItem';
import { invalidPosition } from './queuedProcessRunner';
import type { TodoProcessEntry } from './todoReleaseModel';

/**
 * What is wrong with a todo's process entry, against the definitions as they are now (02b_rcy1d; definitions are
 * versioned by git history, nothing migrates an entry):
 * - `flowDefinitionMissing`: its facet (a status entry) or its definition (a position) is gone — the entry is
 *   read-only, every write refused;
 * - `flowStatusUnknown`: its status is none of the facet's statuses now — kept until tomAi_setFlowStatus moves it on;
 * - `positionUnknown`: its step is none of the definition's now — moved only by tomAi_setProcessState or a reset.
 */
export interface EntryProblem {
    code: 'flowDefinitionMissing' | 'flowStatusUnknown' | 'positionUnknown';
    message: string;
}

/** The problem of entry `e`, if any. */
export function entryProblem(e: TodoProcessEntry, facet: FlowFacet | undefined, def: ProcessDefinition | undefined): EntryProblem | undefined {
    if (e.status !== undefined && (e.position === undefined || facet)) {
        if (!facet) { return { code: 'flowDefinitionMissing', message: `the flow facet ${e.process}.flow.yaml is gone: the entry is read-only` }; }
        if (!facet.statuses.some((s) => s.id === e.status)) {
            return { code: 'flowStatusUnknown', message: `"${e.status}" is no status of the flow ${e.process} now (its statuses: ${facet.statuses.map((s) => s.id).join(', ')}): kept until tomAi_setFlowStatus moves it on` };
        }
        return undefined;
    }
    if (e.position !== undefined) {
        if (!def) { return { code: 'flowDefinitionMissing', message: `the process ${e.process} is gone (no valid ${e.process}.process.yaml): the entry is read-only` }; }
        const top = entryStack(e)?.levels.at(-1);
        const bad = top && top.process === def.id ? invalidPosition(def, top) : undefined;
        if (bad) { return { code: 'positionUnknown', message: `${bad}: moved only by tomAi_setProcessState or a reset; Proceed and a process item refuse to run it` }; }
    }
    return undefined;
}

/** The problem of a stack's top level against its definition (the store's shown todo process). */
export function stackProblem(process: string, top: ProcessState, def: ProcessDefinition | undefined): EntryProblem | undefined {
    if (!def) { return { code: 'flowDefinitionMissing', message: `the process ${process} is gone (no valid ${process}.process.yaml): the entry is read-only` }; }
    const bad = invalidPosition(def, top);
    return bad ? { code: 'positionUnknown', message: `${bad}: moved only by tomAi_setProcessState or a reset; Proceed and a process item refuse to run it` } : undefined;
}
