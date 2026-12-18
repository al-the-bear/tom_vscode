/* eslint-disable @typescript-eslint/naming-convention -- issuekit command names and report references are keys */
/**
 * The memory world of the issue buttons' tests (collab_execution 11_cex2; services/issueActions.ts): the candidates
 * world (quest `uam` with the products tom_uam and tom_uam_web, _candidatesWorld.ts), a stubbed issuekit that keeps the
 * quest's issue items, the reports of GitHub repositories (comments, labels), recorded asks, the evaluation processes,
 * the queue, the release start, RELEASE PLANNING and the delivery records.
 */

import { world as candidatesWorld, type World } from './_candidatesWorld';
import { parseFlowYaml, type FlowFacet } from '../../utils/processFlowFacet';
import type { IssueRow } from '../../utils/issueItems';
import type { EvaluationProcess, IssueActionPorts } from '../issueActions';
import type { QueuedProcess } from '../../utils/processItem';

export const ISSUE_FLOW_YAML = `id: issue
statuses:
  - {id: new, label: New}
  - {id: analyzed, label: Analyzed}
  - {id: assigned, label: Assigned}
  - {id: testing, label: Testing}
  - {id: verifying, label: Verifying}
  - {id: resolved, label: Resolved}
  - {id: blocked, label: Blocked}
  - {id: closed, label: Closed, end: true}
  - {id: duplicate, label: Duplicate, end: true}
  - {id: wontfix, label: Won't fix, end: true}
start: new
transitions:
  - {from: new, to: analyzed, by: [agent, user]}
  - {from: new, to: assigned, by: [agent, user]}
  - {from: new, to: duplicate, by: [agent, user]}
  - {from: new, to: wontfix, by: [agent, user]}
  - {from: analyzed, to: assigned, by: [agent, user]}
  - {from: assigned, to: testing, by: [tool, agent, user]}
  - {from: assigned, to: blocked, by: [agent, user]}
  - {from: testing, to: verifying, by: [tool, agent, user]}
  - {from: verifying, to: testing, by: [tool, agent, user]}
  - {from: verifying, to: resolved, by: [user]}
  - {from: resolved, to: closed, by: [user, tool]}
  - {from: resolved, to: new, by: [tool]}
  - {from: closed, to: new, by: [tool, user], reopen: true}
  - {from: duplicate, to: new, by: [user], reopen: true}
  - {from: wontfix, to: new, by: [user], reopen: true}
endMapping:
  closed: completed
  duplicate: cancelled
  wontfix: cancelled
historyLimit: 1000
`;
export const ISSUE_FACET: FlowFacet = parseFlowYaml(ISSUE_FLOW_YAML).facet!;

/** The status each issuekit transition command moves to. */
const COMMAND_STATUS: Record<string, string> = {
    ':analyze': 'analyzed', ':testing': 'testing', ':verify': 'verifying', ':resolve': 'resolved', ':close': 'closed',
    ':reopen': 'new', ':block': 'blocked', ':duplicate': 'duplicate', ':wontfix': 'wontfix',
};

export interface IssueWorld {
    cw: World;
    ports: IssueActionPorts;
    /** The quest's issue items, as issuekit writes them. */
    issues: IssueRow[];
    /** Every issuekit call. */
    calls: string[][];
    /** The reports' texts (`<repo>#<n>` → title, body). */
    reports: Record<string, { title: string; body: string; author: string }>;
    /** The reports' comments and labels. */
    comments: Array<{ report: string; body: string }>;
    labels: Record<string, string[]>;
    /** The products whose projects a repository holds. */
    repoProducts: Record<string, string[]>;
    /** The answers the asks give, in order; a pick answers the value whose label starts with the answer. */
    picks: Array<string | undefined>;
    confirms: boolean[];
    asked: string[];
    processes: EvaluationProcess[];
    queued: Array<{ process: QueuedProcess; run: string }>;
    started: Array<Record<string, unknown>>;
    planning: Array<{ product: string; candidate?: string }>;
    delivered: Record<string, string[] | undefined>;
    today: string;
    /** issuekit's answer for `:verify` of an issue without tests. */
    unlinked: boolean;
    /** No release start registered. */
    noReleaseStart?: boolean;
}

/** The issue row `id`. */
export const issueRow = (w: IssueWorld, id: string): IssueRow => w.issues.find((r) => r.id === id)!;

export function issueWorld(): IssueWorld {
    const cw = candidatesWorld();
    const w = {
        cw, issues: [], calls: [], comments: [], labels: {}, asked: [], queued: [], started: [], planning: [],
        reports: {
            'o/uam#17': { title: 'Login fails on empty password', body: 'The login page crashes.', author: 'octo' },
            'o/uam#18': { title: 'Slow search', body: 'Search takes a minute.', author: 'ann' },
            'o/both#3': { title: 'Shared widget breaks', body: 'Both apps.', author: 'bob' },
        },
        repoProducts: { 'o/uam': ['tom_uam'], 'o/both': ['tom_uam', 'tom_uam_web'] },
        picks: [], confirms: [], processes: [{ id: 'issue_evaluation', name: 'Issue evaluation' }],
        delivered: {}, today: '2026-12-17', unlinked: false,
    } as unknown as IssueWorld;
    let n = 0;
    const nextId = (): string => `UAM-alqa${String.fromCharCode(97 + n++)}b`;
    const opt = (args: string[], name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
    w.ports = {
        issuekit: async (args) => {
            w.calls.push([...args]);
            const [cmd, first] = args;
            if (cmd === ':accept') {
                const at = w.issues.find((r) => r.report && `${r.report.repo}#${r.report.number}` === first);
                if (at) { return { ok: true, output: `${first} was accepted as ${at.id} already` }; }
                const [repo, num] = first.split('#');
                const rep = w.reports[first];
                const id = nextId();
                const product = opt(args, '--product');
                w.issues.push({
                    id, title: rep.title, description: `${rep.body}\n\nReported in https://github.com/${repo}/issues/${num}`, ...(product ? { product } : {}),
                    status: 'new', severity: opt(args, '--severity') ?? 'normal', archived: false, file: `issues.${product ?? ''}.uam.todo.yaml`,
                    changeItems: [], report: { repo, number: Number(num), url: `https://github.com/${repo}/issues/${num}` }, reporter: rep.author, tests: [],
                });
                (w.labels[first] ??= []).push(`tom-issue:${id}`);
                w.comments.push({ report: first, body: `Accepted as ${id}` });
                return { ok: true, output: `Accepted ${first} as ${id} (quest uam${product ? `, product ${product}` : ''})` };
            }
            if (cmd === ':new') {
                const id = nextId();
                const product = opt(args, '--product');
                w.issues.push({ id, title: first, ...(opt(args, '--symptom') ? { description: opt(args, '--symptom') } : {}), ...(product ? { product } : {}), status: 'new', severity: 'normal', archived: false, file: 'issues.uam.todo.yaml', changeItems: [], tests: [] });
                return { ok: true, output: `Created issue ${id}: ${first}` };
            }
            if (cmd === ':reject') { return { ok: true, output: `Rejected ${first}` }; }
            if (cmd === ':forward') {
                if (w.issues.some((r) => r.report && `${r.report.repo}#${r.report.number}` === first)) { return { ok: false, output: `${first} was accepted already` }; }
                const to = opt(args, '--quest')!;
                const labels = (w.labels[first] ??= []);
                if (labels.includes(`tom-quest:${to}`)) { return { ok: true, output: `${first} was forwarded to quest ${to} already` }; }
                w.labels[first] = [...labels.filter((l) => !l.startsWith('tom-quest:')), `tom-quest:${to}`];
                w.comments.push({ report: first, body: `Forwarded to quest ${to} for its evaluation.` });
                return { ok: true, output: `Forwarded ${first} to quest ${to}` };
            }
            const row = w.issues.find((r) => r.id === first);
            if (!row) { return { ok: false, output: `Unknown issue ${first}` }; }
            if (cmd === ':move-issue') {
                const product = opt(args, '--product')!;
                row.product = product;
                row.file = `issues.${product}.uam.todo.yaml`;
                return { ok: true, output: `Moved ${first} to ${row.file}` };
            }
            if (cmd === ':link') {
                const cand = opt(args, '--candidate');
                const ci = opt(args, '--change-item');
                if (cand) { row.candidate = cand; }
                if (ci) { row.changeItems = [...row.changeItems, ci]; }
                return { ok: true, output: `Linked ${first}` };
            }
            const to = cmd === ':status' ? args[2] : COMMAND_STATUS[cmd];
            if (cmd === ':verify' && w.unlinked) { return { ok: false, output: `${first} has no full test in UAMAPP (no project with the id UAMAPP): write its test as ${first}-<module part>` }; }
            const by = opt(args, '--by') ?? 'tool';
            const move = ISSUE_FACET.transitions.find((t) => t.from === row.status && t.to === to && t.by.includes(by as never));
            if (!move) { return { ok: false, output: `${first}: the flow issue has no transition from "${row.status}" to "${to}" by ${by}` }; }
            row.status = to;
            return { ok: true, output: `${first}: ${move.from} → ${to}` };
        },
        candidates: cw.ports,
        issues: () => w.issues,
        productsForRepo: async (_quest, repo) => w.repoProducts[repo] ?? [],
        reports: {
            comment: async (repo, number, body) => { w.comments.push({ report: `${repo}#${number}`, body }); },
            setLabel: async (repo, number, label, on) => {
                const key = `${repo}#${number}`;
                const now = (w.labels[key] ??= []).filter((l) => l !== label);
                w.labels[key] = on ? [...now, label] : now;
            },
        },
        ask: {
            pick: async (items, placeholder) => {
                w.asked.push(`pick: ${placeholder} [${items.map((i) => i.label).join(' | ')}]`);
                const answer = w.picks.shift();
                return answer === undefined ? undefined : items.find((i) => i.label.startsWith(answer))?.value;
            },
            confirm: async (message) => { w.asked.push(`confirm: ${message}`); return w.confirms.shift() ?? false; },
        },
        evaluationProcesses: () => w.processes,
        queueProcess: async (process, run) => { w.queued.push({ process, run }); return { id: `q-${w.queued.length}` }; },
        startRelease: async (input) => {
            if (w.noReleaseStart) { return { ok: false, code: 'noReleaseStart', error: 'none' }; }
            w.started.push({ ...input });
            return { ok: true, release: `${input.product}@1.0.1` };
        },
        openReleasePlanning: (product, candidate) => { w.planning.push({ product, ...(candidate ? { candidate } : {}) }); },
        deliveredChangeItems: (release) => w.delivered[release],
        today: () => w.today,
    };
    return w;
}
