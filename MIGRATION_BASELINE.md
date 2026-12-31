# Migration test baseline — branch vscode_api_migration

The extension's test stages on this branch (idea agentkit_and_om, quest ai_runtime), the reference every later todo of the branch compares its `npm test` against: a failure listed here is not a regression of the branch, every other one is. It is recorded again after every merge from `main` (the end of each phase), since `main`'s tests change.

## How the baseline was taken

- **Where:** mbp, worktree `tom_ai/vscode@api_migration/tom_vscode_extension`, branch `vscode_api_migration` cut from `main` at `1908f190`; last recorded after the phase-02 merge of `main` at `beaffaea` (02c_agkit9).
- **SOM packages:** `TOM_SOM_AI_BUILD=../../ai_build@api_migration npm run som:pack -- --from-head` packs `vendor/tom_som/` from the tom_ai_build branch's committed head (`92eb7e52`, model 1.29.0), exported into `ztmp/som-pack-head`; `vendor/` is gitignored, so a fresh worktree needs this before `npm install`.
- **Steps:** `npm install`, `npm run compile`, `npm test` (`scripts/run-test-stages.cjs`). The packaging and install scripts (`create_*_vsix.sh`, `compile_and_install.sh`, `reinstall_for_testing.sh`) and `npm run codespecs:build` are not run on the branch.
- **At the branch's start** (01a_agkit2) the stages ran twice: on the unchanged code (identical to `main` at `1908f190`) and with the renamed copy and its activation guard; the change added no failure.
- **Skipped tests** (tools 21, utils 2, handlers 1) all have an environmental cause: no bundled tomspecs on the branch, no PowerShell, no `ANTHROPIC_API_KEY`, a path outside the worktree.

## Stage summary (after the phase-02 merge)

| Stage | Result | Passed | Failed | Time |
| --- | --- | --- | --- | --- |
| compile | ok | — | — | 28.7 s |
| typecheck:media | ok | — | — | 1.1 s |
| lint:media | ok | — | — | 2.0 s |
| test:tools | failed | 2172 | 20 | 431.5 s |
| test:services | failed | 1014 | 4 | 76.2 s |
| test:utils | failed | 3287 | 2 | 357.8 s |
| test:managers | ok | 234 | 0 | 13.2 s |
| test:handlers | ok | 798 | 0 | 213.7 s |
| audit:tools | ok | — | — | 0.4 s |

Counts are node:test's, suites included. test:services counts `ideaToTodosProcess.test.js` once more as a file: `main`'s test scripts run with `--test-force-exit`, which reports a failing file as a failure of its own. The branch's characterization tests (02c_agkit1 … 02c_agkit8) account for the higher pass counts of utils, managers and services.

## Failures that already fail on `main`

### No bundled tomspecs binary in the worktree

`bin/<platform>/tomspecs` and its vocabulary stamp are written by `npm run codespecs:build`, a packaging step not run on the branch. Every test that calls the binary fails with "tomspecs is not available on darwin-arm64" or "No tomspecs binary":

| Test file | Suite | Tests |
| --- | --- | --- |
| `codespecs-validate-tools.test.ts` | CodeSpecs validate | CV-1, CV-2, CV-3, CV-4, CV-5, CV-9, CV-10, CV-11, CV-12 |
| `codespecs-validate-tools.test.ts` | CodeSpecs step context | CV-7, CV-8 |
| `codespecs-trace-tools.test.ts` | CodeSpecs query and trace | CT-12 |
| `codespecs-workflow-tools.test.ts` | CodeSpecs workflow | CWT-6, CWT-9, CWT-10 |

### The worktree's path

The timed calls compare the fixture's workspace path with `tom_ai/vscode/…`; in the worktree it is `tom_ai/vscode@api_migration/…`:

| Test file | Suite | Test |
| --- | --- | --- |
| `spec-lint-tools.test.ts` | tomAi_specLint (mdblint1) | SLINT-6 |
| `spec-text-references-tools.test.ts` | tomAi_specTextReferences (spchk2) | STXR-6 |

### State of `main` and the shared `_ai`

| Test file | Suite | Test | Cause |
| --- | --- | --- | --- |
| `codespecs-trace-tools.test.ts` | CodeSpecs query and trace | CT-10 | the fixture `fixtures/phase4/codespecs_extracts` is older than the sample's run (`CE-API.extract.yaml is stale`) |
| `spec-edit-tools.test.ts` | TomSpecs edit tools | SE-21 | the fixture's Markdown is not in the canonical rendition of SOM 1.29.0 (`readOnly`: re-rendering does not reproduce it) |
| `ideaToTodosProcess.test.ts` | the idea_to_todos process | IT-1, IT-2, IT-4 | the tests expect the id form `<NN><g>_<stem><n>`; the process definition in the shared `_ai/processes/idea_to_todos/` now writes `<NN><g>_<idea-id><n>` |
| `providerSdks.test.ts` | provider SDKs | PRSD-1 | `resources/providers/providers.json` is not what the committed `package-lock.json` gives (`npm run providers:manifest`) |
| `describe-tool.test.ts` | tomAi_describeTool | DETO-3 | the descriptions of tomAi_specConvert, tomAi_specBackfill, tomAi_specPrefill, tomAi_specDeriveFields and tomAi_specNormalize are past the length limit since `main`'s `3f5cb5ac` ("TomSpecs tools keep the rendition guard") |
| `codespecs-tools.test.ts` | CodeSpecs tools | CS-2-B | the test compares the packed SOM model with the main checkout `tom_ai/ai_build`, at model 1.30.0 since `main`'s `81f6c5cd`; the branch packs from the tom_ai_build worktree (1.29.0) until 04a_agkit8 merges `main` into it (recorded by 04c_agkit1, 2026-12-31) |
| `moduleCatalogue.test.ts` | the module catalogue | MOCA-1 | `main`'s `3f5cb5ac` added `src/services/rendition-guard.ts` without naming it in `_agent_guidelines/architecture.md` |

## Notes for later runs on the branch

- `audit:tools` writes its report to `_ai/quests/vscode_extension/tool_timings.md`, the shared `_ai` clone: a test run on the branch rewrites `main`'s report. Do not commit that file from a branch todo.
- `npm run lint` reports three `naming-convention` warnings in `src/extension.ts` (the `__tomAi*Instrumented` properties); they are `main`'s and stay until `main` changes them.
