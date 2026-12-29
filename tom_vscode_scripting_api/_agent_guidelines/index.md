# Tom VS Code Scripting API - Copilot Guidelines

**Project:** `tom_vscode_scripting_api`  
**Type:** Dart Package

## Applicable Guidelines

### Global Guidelines

| Document | Purpose |
| --- | --- |
| [Documentation Guidelines](../../../../../../../../_agent_guidelines/documentation_guidelines.md) | Where to place user docs vs development docs |
| [Specification Workflow](../../../../../../../../_agent_guidelines/spec_workflow.md) | How to implement from specifications |

### Dart Guidelines

| Document | Purpose |
| --- | --- |
| [Coding Guidelines](../../../../_agent_guidelines/dart/coding_guidelines.md) | Naming conventions, error handling, patterns |
| [Unit Tests](../../../../_agent_guidelines/dart/unit_tests.md) | Test structure, matchers, mocking patterns |
| [Examples](../../../../_agent_guidelines/dart/examples.md) | Example file creation guidelines |

## Publishing

This package is published to pub.dev. See [Project Republishing](../../../../_agent_guidelines/dart/project_republishing.md) for the complete publishing workflow.

After every publish, move the consumers' locks onto it — `buildkit :publish` does it
after the upload; by hand, from the Tom root,
`buildkit :locks --consumers-of tom_vscode_scripting_api --test`. A lock is
machine-local and `dart pub get` keeps it, so without this step Webwork, d4rt,
tom_brain and the other consumers go on resolving the previous release, and
frozen-lock guards such as tom_webwork_core's FROZENLOCKS-2 go red. Held or
failing consumers are filed in their quests. The same holds for `tom_todo_model`
when this quest publishes it.

## Project-Specific Guidelines

None - this project follows standard guidelines.

## Quick Reference

See project README.md for usage documentation.

## Test Ids

A test name starts with its id, `<PREFIX>-<n>: <description>`. Each test file has a prefix of its own: `TODOAPI` for `tom_todo_api_test.dart`, `DOCAPI` for `tom_document_api_test.dart`, `SQ` for `agent_sdk_query_test.dart`, and so on.

Every id is unique in the package (the workspace rule: `dart/test_tracking.md` § ID Conventions): `issuekit :validate` reports a second use as `Duplicate <id>`. A new test continues after the highest number of its prefix (`grep -rhoE "TODOAPI-[0-9]+" test | sort -t- -k2 -n | tail -1`); a new file gets a prefix of its own; a group that carries an id takes `<PREFIX>-G<n>`.
