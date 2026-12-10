# Placeholder Engine — Maintainer Reference

Single source of truth for **which placeholder syntax resolves where**. Companion to [file_and_prompt_placeholders.md](file_and_prompt_placeholders.md) — that doc is for template authors; this one is for contributors touching resolver code.

The extension has **four placeholder engines** with deliberately different token sets; this document captures their contract so it doesn't drift.

## 1. Engines

| Engine | Source | Entry point | Syntax accepted |
| --- | --- | --- | --- |
| **Canonical** | [utils/variableResolver.ts](../src/utils/variableResolver.ts) | `resolveVariables()`, `resolveVariablesAsync()` | `${name}`, `${ns.key}`, `${{expression}}` |
| **Template** | [handlers/promptTemplate.ts](../src/handlers/promptTemplate.ts) | `expandTemplate()` | `${name}`, `${{expression}}`, **plus** `{{name}}` (mustache alias) |
| **Exec config** | [utils/executableResolver.ts](../src/utils/executableResolver.ts) | `expandConfigPlaceholders()` | `${binaryPath}`, `${home}`, `${workspaceFolder}`, `${env:VAR}`, `~` |
| **Trail paths** | [services/trailPathResolver.ts](../src/services/trailPathResolver.ts) | `resolveTrailPath()` | delegates to canonical + `{quest, subsystem}` overrides |

**Rule of thumb:** if your call site sends text to a user-facing AI channel, reach for `expandTemplate`. If it's a path or filesystem string, reach for `resolveVariables` (with `includeEditor: false`, `enableExpressions: false`). Don't introduce a new engine.

> **Not to be confused with webview shell tokens.** The webview loader and the
> accordion/tab host shells substitute their own `{{cspSource}}`/`{{nonce}}`/
> `{{baseUri}}`/`{{sharedUri}}` (and the host-shell `{{css}}`/`{{script}}`)
> tokens — a separate literal-substitution path in
> [utils/webviewLoader.ts](../src/utils/webviewLoader.ts), unrelated to the AI
> placeholder engines above. That path additionally **strips HTML comments
> before substitution** (`stripHtmlComments`); the AI engines here do **not**.
> The contributor guide `_agent_guidelines/media_webview_migration.md` (§9.2)
> in the extension source covers that path.

### 1.1 Expressions: `${{ … }}`

Both the canonical and the template engine evaluate `${{ … }}` with one
expression language, [utils/templateExpression.ts](../src/utils/templateExpression.ts)
(vscode-free): variables read as `${name}` reads them (`lookupVariable` in
`variableResolver.ts`: the values, any case, then the dynamic namespaces), text
and number literals, `+` joining text, the comparisons, `&&` / `||` / `!`, the
conditional, and the helpers `empty`, `notEmpty`, `lower`, `upper`, `default`.
It parses and evaluates the expression itself; no JavaScript runs, and the
names of the former JavaScript objects (`vars`, `editor`, `vscode`, `os`,
`path`, `Number`, …) are refused, so a template still in JavaScript gives `""`
with a logged error. The syntax for template authors is in
[file_and_prompt_placeholders.md](file_and_prompt_placeholders.md) and
`PLACEHOLDER_HELP`; `convertJsExpression` / `convertTemplateText` convert the
JavaScript forms the saved templates used, for the `_ai` format migration
(format version 7, step `expressions`). Tests: `templateExpression.test.ts`
(TEEX-1..6), `templateExpressionResolver.test.ts` (TER-1..3),
`expressionMigration.test.ts` (EM-1, EM-2).

### 1.2 A literal placeholder: `$${name}`

`$${name}` (and `$${{expr}}`) is **left as written by every resolution pass** of
the canonical and the template engine, however often a text is resolved on its
way, and becomes `${name}` only where the text leaves for the model —
`unescapePlaceholders()` in `variableResolver.ts`, applied to the Anthropic
system prompt and user message (`anthropic-handler.ts` `buildSystemSegments` /
`buildUserMessage`) and `tomAi_getProcessState`'s `context`. Unescaping earlier would not survive: a
Proceed prompt is resolved when it is queued, again by the queue's repeat pass,
by `expandTemplate`, and once more by a profile's message template. Use it where
a text must show a placeholder to the agent — the todo prompt a process step
queues holds `$${repeatTodoId}`, so the agent reads `${repeatTodoId}` and writes
it into the item, whose own dispatch resolves it. Tests: PE-1 – PE-4
(`src/utils/__tests__/placeholderEscape.test.ts`).

## 2. Capability levels

Every placeholder context falls into one of three levels. Adding a new context means **picking a level**, not writing a new resolver.

### 2.1 `full-template` (broadest)

**Used by:** prompt bodies, user-message templates, system prompts, template wrappers, tool arguments (on every Anthropic configuration transport, Local LLM configurations included).

**Engine:** `expandTemplate()`.

**Accepts:** the entire canonical token catalog ([`PLACEHOLDER_HELP`](../src/utils/variableResolver.ts)) — workspace, editor, chat variables, namespaces (`env.*`, `config.*`, `git.*`, `chat.*`, `vscode.*`, `date.*`, `time.*`), `${{ … }}` expressions, file-injection placeholders (`${memory}`, `${role-description}`, `${quest-*}`, `${guidelines-*}`, `${file-*}`, `${claude.md}`), and the `{{…}}` mustache alias for ergonomics.

### 2.2 `path-limited`

**Used by:** commandline cwd fields, bridge profile cwd, queue affixes, trail root configuration.

**Engine:** `resolveVariables()` via `handler_shared.resolvePathVariables()`, or `resolveTrailPath()` for trail-specific patterns.

**Accepts:** canonical tokens minus editor context (`includeEditor: false`) and minus `${{ … }}` expressions (`enableExpressions: false`). `{{…}}` mustache is **not** accepted.

### 2.3 `trail-limited`

**Used by:** trail raw path patterns, summary file patterns, trail root discovery in the viewer.

**Engine:** `resolveTrailPath(pattern, { quest, subsystem }, { mode: 'fill' | 'strip' })`.

**Accepts:** everything `path-limited` accepts, **plus** `${quest}` and `${subsystem}` (filled with caller-provided values or stripped in walk-up-to-root mode). Also accepts the legacy `${ai}` token as an alias for `${aiPath}` so pre-existing user config files keep working.

## 3. Single source of truth per help surface

| Help surface | Comes from | Consumers |
| --- | --- | --- |
| Global placeholder list | `PLACEHOLDER_HELP` in [variableResolver.ts](../src/utils/variableResolver.ts) | Template editors, tooltips, doc/file_and_prompt_placeholders.md |
| Trail path tokens | inline in [trailPathResolver.ts](../src/services/trailPathResolver.ts) jsdoc | — |

**Rule:** if you need help text about a placeholder context, import from one of the sources above. Do not author a second copy.

## 4. Adding a new placeholder

1. If it belongs in the canonical catalog (available everywhere the global resolver runs): add it to `buildVariableMap()` in [variableResolver.ts](../src/utils/variableResolver.ts) and update `PLACEHOLDER_HELP` in the same commit.
2. If it's context-specific (only valid inside a trail pattern / …): thread it in as a caller-provided `values` override and document it in the engine table above.
3. Don't add a new engine. If you think you need one, ping the architecture doc first.

## 5. Future work (tracked by the refactoring plan)

- Programmatic help-text generation from a structured `PlaceholderDef[]` table so the prose help for the three levels is derived from the same data. Tracked as a Wave 2 follow-up; out of scope for the Wave 1 unification.

## 6. Related

- [file_and_prompt_placeholders.md](file_and_prompt_placeholders.md) — template-author reference for every placeholder, with examples.
