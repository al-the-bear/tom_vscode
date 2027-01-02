# Migration test baseline — branch vscode_api_migration

The extension's test stages on this branch (idea agentkit_and_om, quest ai_runtime), the reference every later todo of the branch compares its `npm test` against: a failure listed here is not a regression of the branch, every other one is. It is recorded again after every merge from `main` (the end of each phase), since `main`'s tests change.

## How the baseline was taken

- **Where:** mbp, worktree `tom_ai/vscode@api_migration/tom_vscode_extension`, branch `vscode_api_migration` cut from `main` at `1908f190`; last recorded after the phase-05 merge of `main` at `76021c7c` (05c_agkit3).
- **SOM packages:** `npm run som:pack -- --from-head` packs `vendor/tom_som/` from the committed head of the main checkout `tom_ai/ai_build` (`ea3d5201`, model 1.31.1), the model CS-2-B compares with; `TOM_SOM_AI_BUILD=../../ai_build@api_migration` packs from the tom_ai_build branch instead. `vendor/` is gitignored, so a fresh worktree needs this before `npm install`.
- **Steps:** `npm install`, `npm run compile`, `npm test` (`scripts/run-test-stages.cjs`). The packaging and install scripts (`create_*_vsix.sh`, `compile_and_install.sh`, `reinstall_for_testing.sh`) and `npm run codespecs:build` are not run on the branch.
- **At the branch's start** (01a_agkit2) the stages ran twice: on the unchanged code (identical to `main` at `1908f190`) and with the renamed copy and its activation guard; the change added no failure.
- **Skipped tests** (tools 22, utils 2, handlers 1) all have an environmental cause: no bundled tomspecs on the branch, no PowerShell, no `ANTHROPIC_API_KEY`, a path outside the worktree. The 22nd tools skip is `main`'s new RDT-10 (no tomspecs).
- **The stages:** `main` runs tools, services, utils and handlers four files at a time and moved the files that bound real time into the serial stages `test:tools-serial` and `test:handlers-serial` (`*.serial.test.ts`); a serial stage's tests are no longer counted in its parallel stage, so compare tools + tools-serial and handlers + handlers-serial with earlier records.

## Stage summary (after the phase-05 merge, 05c_agkit3)

| Stage | Result | Passed | Failed | Skipped | Time |
| --- | --- | --- | --- | --- | --- |
| compile | ok | — | — | — | 47.7 s |
| typecheck:media | ok | — | — | — | 1.2 s |
| lint:media | ok | — | — | — | 3.0 s |
| test:tools | failed | 2186 | 16 | 22 | 143.8 s |
| test:tools-serial | ok | 75 | 0 | 0 | 4.8 s |
| test:services | failed | 1064 | 3 | 0 | 23.1 s |
| test:utils | failed | 3399 | 3 | 2 | 172.0 s |
| test:managers | failed | 238 | 1 | 0 | 18.4 s |
| test:handlers | ok | 822 | 0 | 1 | 95.5 s |
| test:handlers-serial | ok | 30 | 0 | 0 | 30.7 s |
| audit:tools | ok | — | — | — | 1.0 s |

Counts are node:test's, suites included. The branch's characterization tests (02c_agkit1 … 02c_agkit8) and the tests of the replaced stores account for the higher pass counts of utils, managers and services.

## Failures that already fail on `main`

### No bundled tomspecs binary in the worktree

`bin/<platform>/tomspecs` and its vocabulary stamp are written by `npm run codespecs:build`, a packaging step not run on the branch. Every test that calls the binary fails with "tomspecs is not available on darwin-arm64" or "No tomspecs binary":

| Test file | Suite | Tests |
| --- | --- | --- |
| `codespecs-validate-tools.test.ts` | CodeSpecs validate | CV-1, CV-2, CV-3, CV-4, CV-5, CV-9, CV-10, CV-11, CV-12 |
| `codespecs-validate-tools.test.ts` | CodeSpecs step context | CV-7, CV-8 |
| `codespecs-trace-tools.test.ts` | CodeSpecs query and trace | CT-12 |
| `codespecs-workflow-tools.test.ts` | CodeSpecs workflow | CWT-6, CWT-9, CWT-10 |

### State of `main` and the shared `_ai`

| Test file | Suite | Test | Cause |
| --- | --- | --- | --- |
| `providerSdks.test.ts` | provider SDKs | PRSD-1 | `resources/providers/providers.json` is not what the committed `package-lock.json` gives (`npm run providers:manifest`) |
| `todoPrefixRename.test.ts` | renaming a todo group | TPR-6 | the test expects the id pattern of the shared `_ai/schemas/yaml/todo.schema.json` to start with a lookahead `^(?=`; the schema changed on 2027-01-01 20:37 (an `_ai` snapshot) to `^(?:[a-z]…\|[0-9]…)$` |
| `processCategories.test.ts` | process categories, optional gates and decidedBy | PRCA-5 | the shared `_ai/processes/` holds a process of the category `deployment` (tom_deploy's, added on `main` on 2027-01-02), which the branch's process schema does not know yet; the next merge of `main` takes it in |
| `spec-validate-tools.test.ts` | TomSpecs validate, render and convert | SV-6 | SOM 1.31.1 renders the linked-set notes (`[Held only here, not in CLA]` against `[Also in CLA …, held there]`) differently in the tool's render and the store's golden |
| `som-document-store.test.ts` | SomDocumentStore | SD-SET | SOM 1.31.1: a requirement the RSP lacks no longer stays plain text in the rendition |

## Characterization tests owned by later todos

`main` changed the formats these tests pin; their todos in group 06c_agkit follow the change on the branch:

| Test file | Test | Change on `main` | Todo |
| --- | --- | --- | --- |
| `queueFilesCharacterization.test.ts` | QFCH-4 | the queue files written atomically | `qfch4_baag-follow-atomic-queue-files-on-api-branch` |
| `sessionFilesCharacterization.test.ts` | SFCH-1 | a session file takes no profile or model from its base (profkind1) | `sfch1_baau-follow-session-profile-slots-on-api-branch` |
| `sessionFilesCharacterization.test.ts` | SFCH-5 | the quest history's lock token | `sfch5_baag-follow-history-lock-token-on-api-branch` |
| `qaTrailCharacterization.test.ts` | QTCH-5 | the Q&A trail's same-second order | `qtch5_baag-follow-qa-trail-same-second-order-on-api-branch` |

## Notes for later runs on the branch

- `audit:tools` writes its report to `_ai/quests/vscode_extension/tool_timings.md`, the shared `_ai` clone: a test run on the branch rewrites `main`'s report. Do not commit that file from a branch todo.
- `npm run lint` reports three `naming-convention` warnings in `src/extension.ts` (the `__tomAi*Instrumented` properties); they are `main`'s and stay until `main` changes them.
