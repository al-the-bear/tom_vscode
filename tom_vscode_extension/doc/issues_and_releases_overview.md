# Issues and releases: an issue's way to a verified fix

This overview follows one issue from its report to a verified fix through a release of the product it belongs to. It is told twice: **by hand**, where you press the buttons and step the release's process yourself, and **with processes**, where processes run the work in the queue and ask you only where a decision is yours. An urgent issue takes a shorter way, the **emergency release**, told at the end.

Each mechanism named here is described in full in [Releases and collaboration](releases_and_collaboration.md); the release model behind it in [TomSpecs Release Cycles](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md).

## The example

The quest `tom_uam` holds the product `tom_uam` (Tom UAM, user and access management), whose projects live in the repository `al-the-bear/tom_uam`. Its last release is 1.1.0. A user reports on GitHub, as `al-the-bear/tom_uam#42`: *a session token expires one minute early when the server runs in another time zone*.

## The way at a glance

| Station | What happens | Where you see it |
| --- | --- | --- |
| 1. Reported | The report arrives in the quest that owns the repository | INCOMING ISSUES (@TOM PRODUCT) |
| 2. Accepted | The issue item is created and a **candidate** filed in the product's candidates group | ACCEPTED ISSUES, CANDIDATES |
| 3. Planned | Release planning takes the candidate into a release as a **change item** | RELEASE PLANNING |
| 4. Release started | The release folder, the release todo, the release lane, the release lease | RELEASES, RELEASE EXPLORER |
| 5. Specified | The violated requirement is **clarified**, with change marks naming the change item | the MD Browser, the section-history badge |
| 6. Tests derived | The regression test is derived from the clarification | RELEASE EXPLORER, change items |
| 7. Implemented and verified | The fix, and the **red-green evidence**: the test fails on 1.1.0 and passes on the release | RELEASE EXPLORER, defects |
| 8. Delivered | The delivery record says the change item is delivered; the release is tagged | RELEASE, CHANGE SET |
| 9. Closed | The fix verified, confirmed by you, the issue resolved and closed; the reporter asked to confirm | ISSUE VERIFICATION, ACCEPTED ISSUES |

## By hand

1. **Reported.** `tom_uam` takes in the issues of the repositories that hold its products' projects (`issue_intake` in its `quest.yaml` adds or excludes repositories; each repository belongs to one quest). The report shows in **INCOMING ISSUES** in @TOM PRODUCT, for the window's selected product.
2. **Accepted.** You read the report and press **Accept**: you give the category, here F (a defect), and a proposed root cause, here F3 (the specification was implicit: nobody wrote down which clock the expiry uses). The extension creates the issue item in the product's issue file, labels the report, and files a candidate in the product's candidates group, its source the report. A report with the same cause as an existing candidate is linked to it instead; *Reject* and *Forward to quest…* are the other answers.
3. **Planned.** In **RELEASE PLANNING** you see the candidate in the first column, marked as an issue. You create a planned patch release 1.1.1 (*New planned release*) and drag the candidate onto it; a patch takes defects. The candidate now belongs to the release's change set.
4. **Release started.** *Start release* on the planned column (or *Start release…* in RELEASES) creates the release folder `releases/1.1.1/` from 1.1.0's, the release todo, the lane `rel-tom_uam-1_1_1`, claims the release lease `named://release/tom_uam@1.x`, starts `tom_specs` on the release todo and hands it the change set: the candidate becomes the change item `CHI-ITEM-1` of the release's `PRM`, its todo carrying `change_item: tom_uam@1.1.1#CHI-ITEM-1`.
5. **Specified.** You step `tom_specs` in the **PROCESS view** with **Proceed**: Phase 0 confirms the change set and walks the impact; the change set is small, so the path is the short path. In its update step the requirement on token expiry is **clarified**: a criterion saying the expiry is computed in UTC, with examples on both sides of a time-zone boundary. Every change is a change mark naming `CHI-ITEM-1`; in the MD Browser the requirement's heading carries the section-history badge listing it.
6. **Tests derived.** The regression test is derived from the clarification, one test per criterion and example, and mapped to them, so the same test is reachable from the issue and from the requirement.
7. **Implemented and verified.** The fix is implemented in the release's lane. The work is queued by hand: in **RELEASE TODOS** the release phase todo holds the group of todos for the fix, and *Queue* with the work type *none (manual)* walks it, a review todo at the group's end when its review is on. **Run red-green** on the defect in the **RELEASE EXPLORER** runs the regression test against 1.1.0's tag (it must fail, reproducing the defect) and against the release (it must pass), three times each; the evidence goes to the release folder and the change item. The change item is complete with its root cause, clarification, test, evidence and **escape note**: why the derivation missed it, and every other place with the same gap, each closed by a change item of the same release.
8. **Delivered.** The release phase R runs the regression, writes the final documents and the release report, and the **delivery record**: per change item, delivered or not. You accept the release at its review; gate GR passes; R4 tags 1.1.1, merges the code into its line and hands it over.
9. **Closed.** In **ISSUE VERIFICATION** (@TOM RELEASE) the issue shows as delivered. Its closing steps run: `issuekit :verify` checks the issue's tests, you confirm the fix, the issue is resolved and closed. Because the report came from outside, it gets a comment, the label `awaiting-confirmation` and a confirmation todo due in 14 days. When the reporter answers you press **Confirmed** or **Not fixed** in ACCEPTED ISSUES; *Not fixed* reopens the issue and files a new candidate (its likely root cause F2: the test was wrong); silence closes it as fixed once the 14 days have passed.

## With processes

The stations are the same; processes do the work between your decisions.

1. **Reported.** The same view and the same report.
2. **Accepted.** *Analyse and decide* in INCOMING ISSUES files an evaluation todo and queues the process `issue_evaluation` in the `planning` run. Its analyst writes `issues/al-the-bear_tom_uam_42/analysis.md`: the owning product, the projects concerned, a proposed category and root cause, a candidate with the same cause if there is one, effort, severity, urgency and a recommendation, ending with your decision `EV-1`. The process stops for you there, always; no agent or deputy answers it. It then carries out exactly your answer: `tomAi_acceptIssue` files the issue item and the candidate.
3. **Planned.** The `planning` run's agents prepare the change set with the same service RELEASE PLANNING uses: they propose taking the candidate (`tomAi_planChangeSet`); an agent's add is only proposed, and you confirm it on the board.
4. **Release started.** You start the release, or an agent asks you to (`tomAi_startRelease`); the steps are the same.
5. **Specified.** `tom_specs` runs its short path in the release's lane: its update step writes the clarification into the specification, with change marks naming `CHI-ITEM-1`, and a review follows.
6. **Tests derived.** The short path's next step derives the tests the change makes false or new, with the CodeSpecs delta and the implementation. The release master (`release_master`, the release lane's coordinator) handles the release's messages and events between the steps; the judge decides the gates marked for an agent, or you do, as the deputy setting says.
7. **Implemented and verified.** The release phase todo is queued with a release-todo process (`release_todo_main` in mode `main`, or `release_todo_releasebranch` on the release branch): one process item loops over its groups phase by phase, each group through `group_main` and each todo through `todo_main`, claiming each member's leases, walking the review todo, holding at a phase hold until the earlier phases are done in every quest. The red-green evidence is recorded with `tomAi_defectRedGreen` (the tool behind *Run red-green*), and the gates check every category F item for its root cause, clarification, test, evidence and escape note: a gate does not pass while one is missing.
8. **Delivered.** The release phase R runs as part of `tom_specs`; the release watch tells the release master when the phase finishes; the release-tagged event offers the fix to the product's other open releases: a take-in up to the end of their Phase 3, an owed replay after it.
9. **Closed.** The closing steps do not start by themselves: once the delivery record says the change item is delivered, a prompt in the release's lane (or the release master, when you ask it) calls `tomAi_issueClosingSteps`, which runs the verification, your confirmation (always asked of you), the resolve and the close, and for the outside report the comment and the confirmation todo. The reporter's answer is recorded with `tomAi_issueConfirmation`.

What stays yours in both ways: accepting or rejecting the issue, confirming the change set, the decisions marked for you, the release's acceptance and the confirmation of the fix.

## The urgent variant: an emergency release

When the token bug locks users out in production, it cannot wait for the next patch. **Start emergency release** in INCOMING ISSUES or ACCEPTED ISSUES (yours only) starts an emergency from the production release, with no change set collected and no release lease, beside the line's other release:

1. **E1 Contain.** The items that cannot wait, the root cause and impact, a workaround if there is one. You may decide here that it can wait after all: the item returns to the candidates and the emergency ends without a release.
2. **E2 Fix.** The code fix and its regression test, red on the production tag and green on the fix, then the whole suite.
3. **The order.** You decide: specify first (E3, then E4) when the urgency allows, or release first (E4, then E3 within the product's deadline; no other release of the product starts while it is owed).
4. **E3 Specify.** The clarification, the escape note, the gap closed everywhere, the trace; the clarification maps the tests E2 wrote.
5. **Gate GE and E4 Release.** The release phase's steps with the rollback ready.
6. **E5 Propagate.** Into every open release of the product: a take-in for each up to the end of its Phase 3, a replay for each one past it, so no later release brings the defect back.

The issue is closed as in station 9. By hand you step the emergency path with Proceed; with processes it runs in its lane like any release, and the release-tagged event carries the fix into the other releases.

## Where to read more

- [Releases and collaboration](releases_and_collaboration.md): every mechanism of this overview, by hand and with a process.
- [User guide](user_guide.md): the views, among them [RELEASE PLANNING](user_guide.md#release-planning) and [RELEASE TODOS](user_guide.md#release-todos).
- [The tool reference](llm_tools.md): the tools named here, among them [release planning](llm_tools.md#423e-release-planning-candidates-and-change-sets) and [`tomAi_defectRedGreen`](llm_tools.md#tomai_defectredgreen).
