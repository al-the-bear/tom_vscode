# Bottom Panel Accordion

Reusable accordion component for webview section containers. Source: [accordion.js](../media/shared/accordion.js) (the behaviour and widths, every panel), [accordionPanel.ts](../src/handlers/accordionPanel.ts) (the generic panel's HTML and script).

## Used by

- [chatPanel-handler.ts](../src/handlers/chatPanel-handler.ts) — `@CHAT` webview with the ANTHROPIC/LLM subpanel.
- [logsPanel-handler.ts](../src/handlers/logsPanel-handler.ts) — `@LOGS` webview with the Logs section (`media/logsPanel/`).
- [wsPanel-handler.ts](../src/handlers/wsPanel-handler.ts) — `@WS` workspace webview.
- [questTodoPanel-handler.ts](../src/handlers/questTodoPanel-handler.ts) — quest todo panel.
- [minimalMode-handler.ts](../src/handlers/minimalMode-handler.ts) — minimal-mode variants.

## Component API

Use `getAccordionHtml(...)` with:

- section definitions (`id`, `title`, `icon`, `content`),
- initial expanded section,
- optional extra CSS / JS blocks,
- pin + rotation callbacks.

## Behavior

One implementation for every bottom panel: `media/shared/accordion.js` (`tomAccordion({container, sections, state, content, extraHtml, save, onRender})`). The generic panel inlines it before `media/accordionPanel/main.js` (`getAccordionScript`); the @CHAT panel loads it with a `<script>` before its `main.js`. A new bottom panel creates its accordion the same way and keeps no accordion code of its own (sections, header and pin clicks, widths).

- **A header click opens or closes a section** — a pinned section too.
- **Opening a section closes the open ones that are not pinned**; a pinned section stays open when another opens.
- **Pin** a section with its pin button (pinning a closed section opens it); unpinning closes nothing.
- **The last open section stays open** (a click on its header does nothing).
- **Rotate** collapsed sections as vertical tabs (see [tab_navigation.md](tab_navigation.md)).
- Section state (`expanded`, `pinned`) is the page's object, changed in place; the page's `save` callback persists it (merged into `vscode.getState()`, see below).
- Codicon-based section headers.
- **Open sections share the width equally**: n open sections get 1/n of the row each (two 50 %, three 33 %, …), whatever their content — `.accordion-section.expanded { flex: 1 1 0; min-width: 120px; }` in `media/shared/accordion.css` (a zero basis: content claims no width; it scrolls or wraps inside its section). A drag on the handle between two open sections moves width between those two only, written inline as flex-grow ratios (the others keep their share, each stays at least 120 px). Whenever the set of open sections changes — open, close, pin or unpin that opens one, restore — every inline flex is cleared, so all open sections are back to equal shares; a re-render with the same open set keeps the drag.
- Tests: `accordionBehaviour.dom.test.ts` (ACBE-1..3: the rules, the same clicks on both panels), `accordionWidths.dom.test.ts` (ACWI-1..4: the widths, one implementation).

## Guidance

- Keep section IDs stable across releases — they key persisted layout state.
- **`vscode.setState` is shared.** The accordion stores `expanded` / `pinned`
  there, and section fragments store their own keys alongside — and a fragment
  may own more than one (the Logs viewer persists both its selected sub-tab and
  the selected session). Every writer must merge into
  `vscode.getState()` rather than replacing the object — `saveState()` in
  `media/accordionPanel/main.js` and in `media/chatPanel/main.js` do, and a fragment that does not will have
  its key dropped the next time a section is toggled.
- Keep section content generation deterministic; side-effects belong in the handler, not in HTML builders.
- Route messages through the handler's top-level `onDidReceiveMessage` switch, not from inside accordion helpers.
