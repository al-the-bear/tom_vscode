# Test Ids

A test name starts with its id: `test('MBAB-2: the bar and its groups wrap', ...)`, `test('ASC-1: the lookup', ...)`. The workspace rule is `dart/test_tracking.md` § ID Conventions; issuekit reads TypeScript tests (`describe`, `it`, `test`, `suite`) by the same grammar: upper-case segments joined by `-`, each with an optional number.

## A prefix per test file

- **Each test file has a prefix of its own**, unique in the project: usually the initials of the file name (`mdBrowserActionBar.dom.test.ts` → `MBAB`, `agentSdkCli.test.ts` → `ASC`), longer when the initials are taken (`aspectGuidelines.test.ts` → `ASGU`). A file may hold several prefixes, but none of them is used by another file.
- **A new test file** picks a prefix no other file uses: check with `grep -rhoE "'MBAB-[0-9]+" src | head -1` (nothing found: free).
- **Numbers run on in the file**; a group that carries an id takes `<PREFIX>-G<n>`, never the id of a test inside it.
- **A word before the colon** that is no id (`it('typical: ...')`) is fine: issuekit does not read it as one.

## Unique in the project

Every id is unique in the extension: `issuekit :validate` (run from `tom_ai/vscode/tom_vscode_extension`) reports a second use as `Duplicate <id>`, and an issue linked to the id would match every test that carries it.
