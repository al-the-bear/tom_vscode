# Migration test baseline — branch vscode_api_migration

The extension's test stages on this branch at its start (idea agentkit_and_om, quest ai_runtime), the reference every later todo of the branch compares its `npm test` against: a failure listed here is not a regression of the branch, every other one is.

## How the baseline was taken

- **Where:** mbp, worktree `tom_ai/vscode@api_migration/tom_vscode_extension`, branch `vscode_api_migration` cut from `main` at `1908f190`.
- **SOM packages:** `TOM_SOM_AI_BUILD=../../ai_build@api_migration npm run som:pack -- --from-head` packs `vendor/tom_som/` from the tom_ai_build branch's committed head (`92eb7e52`, model 1.29.0), exported into `ztmp/som-pack-head`; `vendor/` is gitignored, so a fresh worktree needs this before `npm install`.
- **Steps:** `npm install`, `npm run compile`, `npm test` (`scripts/run-test-stages.cjs`). The packaging and install scripts (`create_*_vsix.sh`, `compile_and_install.sh`, `reinstall_for_testing.sh`) and `npm run codespecs:build` are not run on the branch.
- **Two runs:** once on the unchanged code (identical to `main` at `1908f190`), once with the renamed copy and its activation guard. The failures below occur in both; the run with the change added no failure.

## Stage summary (with the renamed copy and the guard)

| Stage | Result | Passed | Failed | Time |
| --- | --- | --- | --- | --- |
| compile | ok | — | — | 45.9 s |
| typecheck:media | ok | — | — | 2.3 s |
| lint:media | ok | — | — | 2.5 s |
| test:tools | failed | 2170 | 19 | 745.3 s |
| test:services | failed | 1003 | 3 | 64.0 s |
| test:utils | failed | 3255 | 1 | 668.1 s |
| test:managers | ok | 225 | 0 | 11.5 s |
| test:handlers | ok | 798 | 0 | 364.6 s |
| audit:tools | ok | — | — | 0.6 s |

The run on the unchanged code: test:tools 2169 / 20 (`CV-6` failed there and passed with the change), test:utils 3249 / 2 (without the guard's five tests and the catalogue entry); the other stages the same. Counts are node:test's, suites included.

## Failures that already fail on `main`

### No bundled tomspecs binary in the worktree

`bin/<platform>/tomspecs` and its vocabulary stamp are written by `npm run codespecs:build`, a packaging step not run on the branch. Every test that calls the binary fails with "tomspecs is not available on darwin-arm64" or "No tomspecs binary":

| Test file | Suite | Tests |
| --- | --- | --- |
| `codespecs-validate-tools.test.ts` | CodeSpecs validate | CV-1, CV-2, CV-3, CV-4, CV-5, CV-9, CV-10, CV-11, CV-12 (CV-6 in the first run) |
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

## Notes for later runs on the branch

- `audit:tools` writes its report to `_ai/quests/vscode_extension/tool_timings.md`, the shared `_ai` clone: a test run on the branch rewrites `main`'s report. Do not commit that file from a branch todo.
- `npm run lint` reports three `naming-convention` warnings in `src/extension.ts` (the `__tomAi*Instrumented` properties); they are `main`'s and stay until `main` changes them.
