/**
 * The release events in USER NOTIFICATIONS and the status bar count (release_cycles 10_rcy10;
 * services/releaseNotifications.ts, utils/userNotifications.ts, handlers/releaseStatusBar.ts).
 *
 *   RNOT-1 the seven types: listed and toggled; each written through the log, listed in USER NOTIFICATIONS with its
 *          release named and linked, and merged in NOTIFICATIONS
 *   RNOT-2 an ask or decision of a `rel-*` run carries its release (the log fills it in); another run's does not
 *   RNOT-3 the dependency question is open until an ask of its run is answered after it
 *   RNOT-4 where they are raised: a provider's change and a flow change of a todo write (the todo event runner), a
 *          request in INCOMING REQUESTS, the take-ins after a release is tagged; the wiring of the live places
 *   RNOT-5 the status bar item: the count, the tooltip, hidden at zero and with the setting off; the setting
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { configureNotificationLog, emitNotifications, readNotificationEvents, type NotificationDraft } from '../../services/notificationLog.js';
import {
    dependencyGateDraft, followEventDrafts, releaseDoneDraft, dependencySyncedDraft, releaseOfRunName, requestReceivedDraft, takeInOwedDrafts, withRunRelease,
} from '../../services/releaseNotifications.js';
import { raiseTodoEvents, setTodoEventPorts } from '../../services/todoEventRunner.js';
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_INFO, RELEASE_NOTIFICATION_TYPES, USER_NOTIFICATION_TYPES, groupLine, groupNotifications, type NotificationEvent } from '../../utils/notificationEvents.js';
import { userNotificationRows } from '../../utils/userNotifications.js';
import { releasesStatusBarSetting } from '../../utils/vscodeSettings.js';
import { ReleaseNeedsYouStatusBar, releaseNeedsYouView, RELEASES_STATUS_BAR_SETTING } from '../releaseStatusBar.js';
import { model, product, stubAnswer } from '../../utils/__tests__/_releaseViewStub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261221_10_rcy10_log-')));
after(() => { configureNotificationLog(undefined, undefined); fs.rmSync(scratch, { recursive: true, force: true }); });

/** A log in `scratch` with the window context; `run` is the calling turn's run. */
function log(run = 'default'): { file: string; events(): NotificationEvent[] } {
    const file = path.join(scratch, `log-${Math.random().toString(36).slice(2)}.yaml`);
    configureNotificationLog(file, { windowId: 'w1', quest: () => 'q', run: () => run, who: () => ({ kind: 'extension' }) });
    return { file, events: () => readNotificationEvents(file) };
}

const read = (rel: string): string => fs.readFileSync(path.join(EXT, rel), 'utf8');

describe('release events in USER NOTIFICATIONS (10_rcy10)', () => {
    test('RNOT-1: the seven types, listed, linked and merged', () => {
        assert.deepEqual([...RELEASE_NOTIFICATION_TYPES], ['releaseDependencyGate', 'releaseProviderChanged', 'releaseFlowChanged', 'releaseTakeInOwed', 'releaseRequestReceived', 'releaseDone', 'releaseDependencySynced']);
        for (const t of RELEASE_NOTIFICATION_TYPES) {
            assert.ok(NOTIFICATION_TYPES.includes(t) && USER_NOTIFICATION_TYPES.includes(t), `${t} listed (the views' toggles)`);
            assert.ok(NOTIFICATION_TYPE_INFO[t].label && NOTIFICATION_TYPE_INFO[t].icon, `${t} has a toggle label and icon`);
        }
        const l = log();
        emitNotifications([
            dependencyGateDraft('app@1.2.0', 'q', 'rel-app-1_2_0', 'DEP-1', '**Dependency deadline at risk** — app@1.2.0: DEP-1'),
            ...followEventDrafts('p', { id: 'd1', title: 'Export API' }, [{ kind: 'dependency-changed', trigger: 'status not-started → in-progress' }, { kind: 'flow-status', trigger: 'flow tracking: filed → accepted' }],
                [{ quest: 'q', release: 'app@1.2.0' }, { quest: 'q', release: 'app@1.2.0' }, { quest: 'p' }]),
            ...takeInOwedDrafts('app@1.1.1', [{ release: 'app@1.2.0', action: 'takeIn' }]),
            requestReceivedDraft({ product: 'app', quest: 'q', candidate: 'c1', flow: 'proposed' }, { title: 'Export', neededBy: { release: 'core@2.0.0' } }, 'core')!,
            releaseDoneDraft('app@1.0.0', 'q'),
            dependencySyncedDraft('app@1.2.0', 'q', 'rel-app-1_2_0', 'Dependency update of app@1.2.0 applied by the extension (DEP-3 status a → b): 1 entry, 0 todos created, 1 PRM write; nothing needs a decision'),
        ]);
        const events = l.events();
        assert.deepEqual(events.map((e) => [e.type, e.release]), [
            ['releaseDependencyGate', 'app@1.2.0'], ['releaseProviderChanged', 'app@1.2.0'], ['releaseFlowChanged', 'app@1.2.0'],
            ['releaseTakeInOwed', 'app@1.2.0'], ['releaseRequestReceived', 'core@2.0.0'], ['releaseDone', 'app@1.0.0'], ['releaseDependencySynced', 'app@1.2.0'],
        ], 'once per event and release; a target without a release none');
        const rows = userNotificationRows(events);
        assert.deepEqual(rows.map((r) => r.type).sort(), [...RELEASE_NOTIFICATION_TYPES].sort());
        for (const r of rows) {
            assert.ok(r.release, `${r.type} links its release`);
            assert.ok(r.title.includes(r.release!.release) || r.type === 'releaseRequestReceived', `${r.type} names its release: ${r.title}`);
            assert.ok(r.details.includes(`Release: ${r.release!.release}`));
        }
        const done = rows.find((r) => r.type === 'releaseDone')!;
        assert.deepEqual([done.title, done.release, done.state], ['app@1.0.0: the release run reached its end', { release: 'app@1.0.0', quest: 'q' }, 'notice']);
        const provider = rows.find((r) => r.type === 'releaseProviderChanged')!;
        assert.match(provider.title, /app@1\.2\.0: the provider changed p\/d1 \(status not-started → in-progress\)/);
        assert.deepEqual(provider.release, { release: 'app@1.2.0', quest: 'q' }, 'the owning quest, not the provider window\'s');
        assert.equal(rows.find((r) => r.type === 'releaseDependencyGate')!.run, 'rel-app-1_2_0');
        // relevt3: the dependency update the extension ran by itself, one line in the release's run.
        const synced = rows.find((r) => r.type === 'releaseDependencySynced')!;
        assert.match(synced.title, /^Dependency update of app@1\.2\.0 applied by the extension/);
        assert.equal(synced.run, 'rel-app-1_2_0');
        // NOTIFICATIONS merges a type's events of one source.
        const two = [...events.filter((e) => e.type === 'releaseDone'), { ...events.find((e) => e.type === 'releaseDone')!, id: 'x2', release: 'app@1.1.0' }];
        const groups = groupNotifications(two);
        assert.equal(groups.length, 1);
        assert.match(groupLine(groups[0]), /^2 releases done/);
        assert.equal(requestReceivedDraft({ product: 'app', quest: 'q', candidate: 'c2', flow: 'accepted' }, {}, 'q'), undefined, 'an accepted own todo is no request');
        assert.equal(requestReceivedDraft({ product: 'app', quest: 'q', candidate: 'c3', flow: 'proposed' }, { title: 'x' }, 'core')!.release, undefined, 'no requesting release: none named');
    });

    test('RNOT-2: an ask of a release run carries its release', () => {
        assert.equal(releaseOfRunName('rel-tom_uam-1_2_0'), 'tom_uam@1.2.0');
        assert.equal(releaseOfRunName('default'), undefined);
        assert.equal(withRunRelease<{ type: 'askOpened'; release?: string }>({ type: 'askOpened' }, 'rel-app-1_2_0').release, 'app@1.2.0');
        assert.equal(withRunRelease<{ type: 'userNotified'; release?: string }>({ type: 'userNotified' }, 'rel-app-1_2_0').release, undefined, 'only asks and decisions');
        const l = log('rel-app-1_2_0');
        emitNotifications([
            { type: 'askOpened', user: { kind: 'question', key: 'k1', title: 'Wait or move the items?' } },
            { type: 'decisionWaiting', user: { title: 'Gate 3' } },
            { type: 'askOpened', run: 'default', user: { kind: 'question', key: 'k2', title: 'Elsewhere' } },
        ]);
        const events = l.events();
        assert.deepEqual(events.map((e) => [e.type, e.run, e.release]), [['askOpened', 'rel-app-1_2_0', 'app@1.2.0'], ['decisionWaiting', 'rel-app-1_2_0', 'app@1.2.0'], ['askOpened', 'default', undefined]]);
        const rows = userNotificationRows(events);
        assert.deepEqual(rows.find((r) => r.title === 'Wait or move the items?')!.release, { release: 'app@1.2.0', quest: 'q' });
        assert.equal(rows.find((r) => r.title === 'Elsewhere')!.release, undefined);
    });

    test('RNOT-3: the dependency question is open until answered', () => {
        const at = (m: number): string => new Date(Date.UTC(2026, 11, 21, 10, m)).toISOString();
        const base = { windowId: 'w1', quest: 'q', who: { kind: 'extension' as const } };
        const gate: NotificationEvent = { ...base, id: 'g', type: 'releaseDependencyGate', at: at(0), run: 'rel-app-1_2_0', release: 'app@1.2.0', user: { title: 'app@1.2.0: DEP-1' } };
        const closeElsewhere: NotificationEvent = { ...base, id: 'c0', type: 'askClosed', at: at(5), run: 'default', user: { key: 'k', title: 'x', outcome: 'later' } };
        assert.equal(userNotificationRows([gate, closeElsewhere])[0].state, 'open');
        const close: NotificationEvent = { ...base, id: 'c1', type: 'askClosed', at: at(9), run: 'rel-app-1_2_0', user: { key: 'k', title: 'x', outcome: '(b) wait for core' } };
        const row = userNotificationRows([gate, close]).find((r) => r.id === 'g')!;
        assert.deepEqual([row.state, row.closedAt, row.outcome], ['answered', at(9), '(b) wait for core']);
    });

    test('RNOT-4: raised where they happen', () => {
        const drafts: NotificationDraft[] = [];
        setTodoEventPorts({
            currentRun: () => 'default', unblock: () => undefined, send: () => undefined, log: () => undefined, sendEvent: () => undefined,
            route: (_q, id) => (id === 'none' ? [{ quest: 'q', run: 'quest-master', role: 'quest_master', category: 'quest-master' }]
                : [{ quest: 'q', run: 'rel-app-1_2_0', role: 'release_master', category: 'release-master', release: 'app@1.2.0' }]),
            notify: (d) => { drafts.push(...d); },
        });
        try {
            const dep = { id: 'd1', title: 'Export API', status: 'not-started', source: 'tomspecs:app/releases/1.2.0/app.prm.tomspecs.yaml#DEP-2' };
            raiseTodoEvents('core', dep as never, { ...dep, status: 'in-progress' } as never);
            const flow = { id: 't1', status: 'in-progress', processes: [{ process: 'tracking', owner: 'q', status: 'filed' }] };
            raiseTodoEvents('q', flow as never, { ...flow, processes: [{ process: 'tracking', owner: 'q', status: 'accepted' }] } as never);
            raiseTodoEvents('q', { ...flow, id: 'none' } as never, { ...flow, id: 'none', processes: [{ process: 'tracking', owner: 'q', status: 'accepted' }] } as never);
        } finally { setTodoEventPorts(undefined); }
        assert.deepEqual(drafts.map((d) => [d.type, d.release, d.todo?.id]), [['releaseProviderChanged', 'app@1.2.0', 'd1'], ['releaseFlowChanged', 'app@1.2.0', 't1']], 'a todo of no release raises none');
        // The live places that raise the underlying events emit them.
        assert.match(read('src/tools/releaseWatchLive.ts'), /e\.kind === 'deadline-at-risk'\) \{ notify\(\[[\s\S]{0,160}dependencyGateDraft\(r\.release, r\.quest, r\.lane, e\.key, e\.text, e\.entries\)/);
        assert.match(read('src/tools/releaseWatchLive.ts'), /if \(r\.removed\.length\) \{ notify\(r\.removed\.map\(\(release\) => releaseDoneDraft\(release, windowQuest\(\)\)\)\); \}/);
        assert.match(read('src/tools/releaseEventsLive.ts'), /takeInOwedDrafts\(`\$\{now\.product\}@\$\{now\.version\}`, out\)/);
        assert.match(read('src/tools/release-planning-tools.ts'), /const draft = requestReceivedDraft\(result, input, caller\.quest\);\s+if \(draft\) \{ \(deps\.notify \?\? emitNotifications\)\(\[draft\]\); \}/);
        assert.match(read('src/services/notificationLog.ts'), /\.\.\.withRunRelease\(d, run\)/);
        assert.match(read('src/handlers/userNotifications-handler.ts'), /const release = r\.release \?\? releaseOfRow\(r, releaseOf\);/);
    });

    test('RNOT-5: the status bar count and its setting', () => {
        const needs = (version: string, quest = 'q'): ReturnType<typeof model> => model(version, { status: 'inWork', light: 'needsYou', quest, ref: `app@${version}`, reasons: [`gate of app@${version} waits`] });
        const view = { ...stubAnswer(), products: [product({ inWork: [needs('1.5.0'), needs('2.0.0'), model('1.6.0', { status: 'inWork', light: 'waiting' })] })] };
        const v = releaseNeedsYouView(view)!;
        assert.equal(v.text, '$(rocket) 2');
        assert.equal(v.tooltip, '2 releases need you:\napp@1.5.0 (q) — gate of app@1.5.0 waits\napp@2.0.0 (q) — gate of app@2.0.0 waits\nClick: the RELEASES view.');
        assert.equal(releaseNeedsYouView({ ...view, products: [product({ inWork: [model('1.6.0', { light: 'idle' })] })] }), undefined, 'hidden at zero');
        assert.equal(releaseNeedsYouView(undefined), undefined);
        let enabled = true;
        let current: typeof view | undefined = view;
        const bar = new ReleaseNeedsYouStatusBar({ view: () => current, enabled: () => enabled });
        const item = (bar as unknown as { item: { text: string; tooltip: string; command?: string; show(): void; hide(): void } }).item;
        let shown = 0; let hidden = 0;
        item.show = () => { shown++; }; item.hide = () => { hidden++; };
        bar.update();
        assert.deepEqual([item.text, item.command, shown, hidden], ['$(rocket) 2', 'tomAi.releases.focus', 1, 0]);
        current = { ...view, products: [] };
        bar.update();
        assert.equal(hidden, 1, 'no release needs you: hidden');
        current = view; enabled = false;
        bar.update();
        assert.equal(hidden, 2, 'the setting off: hidden');
        bar.dispose();
        // The setting: default on, contributed, read.
        assert.equal(RELEASES_STATUS_BAR_SETTING, 'tomAi.releases.statusBar');
        assert.equal(releasesStatusBarSetting(() => undefined), true);
        assert.equal(releasesStatusBarSetting(() => false), false);
        const setting = JSON.parse(read('package.json')).contributes.configuration.properties['tomAi.releases.statusBar'];
        assert.deepEqual([setting.type, setting.default], ['boolean', true]);
        assert.match(read('src/extension.ts'), /registerReleaseStatusBar\(context\)/);
    });
});
