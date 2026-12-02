# Bottom Panel Accordion

Reusable accordion component for webview section containers. Source: [accordionPanel.ts](../src/handlers/accordionPanel.ts).

## Used by

- [chatPanel-handler.ts](../src/handlers/chatPanel-handler.ts) — `@CHAT` webview with the ANTHROPIC/LLM subpanel and the Logs section.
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

- One-section-focus default: opening a section collapses unpinned siblings.
- **Pin** a section to keep it expanded when others open.
- **Rotate** collapsed sections as vertical tabs (see [tab_navigation.md](tab_navigation.md)).
- Section state persistence across webview reloads via `retainContextWhenHidden` + extension-host persistence.
- Codicon-based section headers.
- **Open sections share the width equally**: n open sections get 1/n of the row each (two 50 %, three 33 %, …), whatever their content — `.accordion-section.expanded { flex: 1 1 0; min-width: 120px; }` in `media/shared/accordion.css` (a zero basis: content claims no width; it scrolls or wraps inside its section). A drag on the handle between two open sections moves width between those two only, written inline as flex-grow ratios (the others keep their share, each stays at least 120 px). Whenever the set of open sections changes — open, close, pin or unpin that opens one, restore — every inline flex is cleared, so all open sections are back to equal shares; a re-render with the same open set keeps the drag.
- **One copy of the width logic**: `media/shared/accordionLayout.js` (`accordionResetShares`, `accordionUpdateResizeHandles`, `accordionStartResize`). The generic panel inlines it before `media/accordionPanel/main.js` (`getAccordionScript`); the @CHAT panel loads it with a `<script>` before its `main.js`. Tests: `accordionWidths.dom.test.ts` (AW-1..4).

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
