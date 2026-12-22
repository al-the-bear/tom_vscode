# Working on TomSpecs documents with the extension's tools

A recipe for an agent — in a chat panel, a queued prompt or an external MCP
client — that has to read, fill or check a TomSpecs specification, and then take
it through Phase 4 (CodeSpecs). Every step names the tool to call. The full tool
reference is [llm_tools.md](llm_tools.md) §4.23–§4.25.

The tools work on `*.tomspecs.yaml` and on SOM-rendered `*.tomspecs.md` files, through
the TomSpecs runtime bundled with the extension. Paths are document paths: the
root section id, then field segments and list items `<LIST>-<n>`, for example
`SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`.
Take them from the outline; do not compose them.

## Edit a specification

1. **Find the document.** `tomAi_specListDocuments`, with `dir` set to the folder
   you expect it in or without it for the whole workspace. Each document comes
   with its root, its model-version stamp and whether it is editable; when the
   answer says `truncated`, `stoppedBy` tells why (raise `timeBudgetMs` or
   `maxResults`, or narrow `dir`).
2. **Look at it.** `tomAi_specOutline` on the file, from the root or from a
   path, `depth` 1–3. It shows every declared child, filled or not, so it also
   shows where content can go. Keep the `revision` it returns.
3. **Ask what the model allows.** `tomAi_specReflect` with `file` and `path`:
   the node's kind, its form fields with types and enum values, and the children
   that may be added there now (`addable`).
4. **Find things.** `tomAi_specSearch` (text, class, section id, path glob,
   empty / non-empty), then `tomAi_specSearchIterate` for further pages.
   `tomAi_specGetSection` reads one node with its values.
5. **Change it — in one batch.** `tomAi_specApplyEdits` with an ordered list of
   edits and the `expectedRevision` from step 2. Add an item with
   `addNode … as: "req"` and fill it through `$req/…` paths in the same batch:

   ```json
   {
     "file": "specs/meridian.tomspecs.yaml",
     "expectedRevision": "<from the outline>",
     "edits": [
       { "op": "addNode", "parentPath": "SBP/introductionAndScope/requirements/functionalRequirements", "childSegment": "FRE-REQU-LST", "headline": "FR-07 — Archive closed orders", "as": "req" },
       { "op": "setFormField", "path": "$req/FRED", "field": "description", "value": "The system must archive closed orders." },
       { "op": "setFormField", "path": "$req/FREP", "field": "priority", "value": "could" }
     ]
   }
   ```

   The batch is one approval, one write and one undo step; any failing edit
   writes nothing and names the edit. `dryRun: true` returns the diff first. The
   single-edit tools (`tomAi_specSetFormField`, `tomAi_specAddNode`, …) are for
   one change; `tomAi_specAddNode` alone can already add an item with its
   `headline` and form `fields`.
6. **Check it.** `tomAi_specValidate` on the file: the decode, schema and
   instance tiers, each finding with the `path` to fix. The edit answers already
   say which findings the change introduced or resolved.
7. **Read it as a person will.** `tomAi_specRender`, optionally for one
   subtree, gives the DocSpecs Markdown; its switches (`drop`, `unmark`,
   `appendix`, `appendixReferences`, `headingDivs`) give a stripped rendition
   without the secondary prose. `tomAi_specConvert` writes the other format.

## Work with review annotations

Questions, reviewer comments and inline change marks are text inside content
values (SOM §11.9). Read and change them with these tools, never by editing the
Markdown by hand: the runtime keeps every byte outside the annotation as it was.

1. **See what is open.** Across several documents first, if there are several:
   `tomAi_specAnnotations` with `dir` instead of `file` answers, for every SOM
   document under the folder, its counts (questions, open questions, comments,
   marks) and the totals — which documents a round still has to work through.
   Then `tomAi_specAnnotations` on the file (or with `path` for
   a subtree): the comments with the paragraph each one follows, the questions
   with their options, recommended option and answer (`openOnly: true` for the
   unanswered ones), the inline marks `M-1`, `M-2`, … and the `marksRevision`.
   After a team review also the members' individual answers of each question
   (`answers`), each mark's `authors` and `votes`, and the conflicts `X-1`, …
   (see [Run a team review round](#run-a-team-review-round)).
2. **Sign and mark.** What you write is signed `agent_<role>` (the role you
   work in, e.g. `agent_spec_author`): `tomAi_specInsertComment` and
   `tomAi_specCommentChange` (and their batch ops) sign so when you give no
   `author`; give the user's name only when writing down what the user said.
   Every comment you write or edit also records its change time (SOM
   §11.9.10): `> ⬆️ **C-12** (agent_spec_author, 2026-11-07T14:05+01:00): …`,
   `{>> … <<}{@agent_spec_author 2026-11-07T14:05+01:00}`; so do a question's
   header (`> **❓ BQ-81 (2026-11-07T14:05+01:00) — topic:**`), a team answer
   (`> **Answer (2026-11-07T14:05+01:00):**`) and a marked change. The listing
   answers it as `changedAt` (a question's answer time as `answerChangedAt`).
   The tools record the time of the call; give `at` only when the change was
   made earlier, e.g. when carrying a remark over from another copy. The MD
   Browser shows the times as small labels and its navigation can step through
   what changed since a chosen time — a reviewer's way to see what a round
   added.
   What especially needs the reviewer is flagged with the review comment mark
   `{>> check here: <why> <<}` (SOM §11.9.3), in the value or at the start of a
   comment; the MD Browser draws it with an eye badge and steps through those
   marks and through agent comments first.
3. **Answer and ask.** `tomAi_specSetAnswer` writes an answer (`(b) because …`).
   `tomAi_specInsertQuestion` asks a new question — directly after a comment
   (`afterComment: "C-12"`) to ask about it, or after a paragraph — with options
   `(a) …`, `(b) …` and the `recommended` letter, which is written bold.
   `tomAi_specInsertComment` adds a comment after a paragraph (paragraphs are the
   blank-line separated blocks of the value, from 0). Rather than count them,
   name the paragraph by its text: `afterTextStart` (it begins with the text) or
   `afterTextContains`; an anchor that matches no paragraph, or more than one, is
   refused with the paragraphs to choose from. `tomAi_specEditComment`
   changes one; `tomAi_specAssignCommentIds` numbers the comments a reviewer
   wrote without an id.
4. **Apply and close.** Once an answer or a comment has been worked into the
   document, `tomAi_specResolveAnnotation` removes it. Change marks are decided
   with `tomAi_specDecideMarks`: by id at the `marksRevision` from step 1, or
   `all: "accept"` under a path. To ask about a change rather than decide it,
   `tomAi_specCommentChange` writes a change comment that quotes it (SOM
   §11.9.3); it stays when the change is decided, its quote then recording
   `accepted` or `rejected`. `tomAi_specEditMarkComment` rewrites any inline
   comment by mark id.
5. **Read the result.** `tomAi_specRender` with `withoutAnnotations: true`
   shows the document as it reads once every mark is accepted and every comment
   and question removed; the file is not changed.

**Write changes as marks.** When the reviewer is to see what you changed, pass
`marked: true` to `tomAi_specSetContent` / `tomAi_specSetFormField` /
`tomAi_specSetHeadline` (or the batch's `setContent` / `setFormField` /
`setHeadline`): the new value is written with its differences as inline marks,
which the reviewer accepts or rejects. Editing a marked passage again updates
its mark rather than nesting one. A typed value (an enum name, a number, a
boolean) reads as its old value until the change is accepted; a value its type
cannot read is refused (`wrongValue`).

**Collect a round's answers.** `tomAi_specExtractAnswers` returns the
`answers.md` of a round — answered questions, comments and each inline
comment thread as one entry, per document, with their sections and lines
(`includeOpen`, `includeMarks` add the rest) — and
writes nothing; `tomAi_specWriteAnswers` writes it into the step folder
(`output`). The annotations stay in the document. At the end of a round,
`tomAi_specRemoveAllAnnotations` accepts every mark, applies every conflict's
decision and removes every comment, question and conflict block in one write —
collect the answers first. It is refused (`conflictUndecided`) while a conflict
has no decision. After a team review, the extract lists each document's
individual answers beside the team answer (`individualAnswers`, and an
*Individual answers* section in `answers.md`).

Several of these in one write: `tomAi_specApplyEdits` takes them as ops of the
same names, e.g.

```json
{
  "file": "specs/meridian.tomspecs.yaml",
  "edits": [
    { "op": "setAnswer", "questionId": "BQ-01", "answer": "(b)" },
    { "op": "resolveAnnotation", "id": "C-3" },
    { "op": "decideMarks", "all": "accept", "path": "SBP/introductionAndScope" }
  ]
}
```

Plain DocSpecs Markdown that is not a SOM document (a file with a
`<!-- docspec: … -->` header) has its own four tools: `tomAi_docspecsOutline`,
`tomAi_docspecsGetSection`, `tomAi_docspecsReplaceSection` and
`tomAi_docspecsValidate`.
Questions in the review syntax in any other Markdown document (a completions
or clarification document) are read and answered with `tomAi_mdQuestions`,
`tomAi_mdSetAnswer` and `tomAi_mdProposeAnswer`; `tomAi_mdInsertQuestion`
writes a new one — the agent's proposal question in a plain Markdown review
([llm_tools.md §4.24a](llm_tools.md#424a-questions-in-plain-markdown)).

## Run a team review round

A team review (SOM §11.9.8, §11.9.9) sends the documents to each member of
its review team and merges what comes back. Everything is files, in one layout
the round tools, the MD Browser and Webwork share
(`_agent_guidelines/team_review_layout.md` of the extension): no returned copy
is written into, and who reviewed it says its folder. It works the same for a
TomSpecs document and for plain annotated Markdown.

1. **Start it.** `tomAi_specReviewRoundCreate` with the document (`file`, or
   several as `files`) creates the review `reviews/<name>/` in a storage location
   beside the documents (default the document's folder; `storage`, `name`):
   `review.yaml` (documents, members, coordinator, author, guests, the rounds with
   their team, date and `sent` marks; later `nextRound`, the guests accepted for
   the next round only, which a merge keeps) and `round-1/outbound/base/<file>`,
   what goes out to everyone. A member who gets something different gets their
   own `outbound/<member>/`. With `review` it starts the review's next round
   (`round-2/`, the documents as they are now).
   The team is `members` if given, else the document's own review team, else
   the solution blueprint's team for its document type, else the blueprint's
   default team — the most specific one replaces the others. The blueprint is
   `sbp`, or the SBP document beside the reviewed one or in a folder above it.
   A plain Markdown file names no team, so it needs `members`.
2. **See who returned.** Each member's copies go into `returned/<member>/`
   (by hand, imported, or delivered by messaging). `tomAi_specReviewRoundStatus`
   reads the state from the folder, per member: `prepared`, `sent` (a mark in
   review.yaml), `returned` (`changed` when it differs from the base) and
   `valid` (it reads and its structure still fits the base — a copy that does
   not is reported with its `problem`), with its annotation counts; and whether
   the round is `consolidated`. A `returned/` folder of nobody on the team is a
   guest's (`guests`).
3. **Merge.** `tomAi_specMergeReviews` merges the returned copies into
   `consolidated/<file>` and writes the reports to `consolidated/merge-report.json`:
   changes become marks naming their authors, votes on the base's marks are
   kept on them, a base mark every copy decided alike is applied, answers
   become individual answers `**Answer (alice, bob):**` under the team's
   `**Answer:**`, new comments are numbered on, and where members changed one
   passage differently the merge writes a conflict block:

   ```markdown
   > ⚖️ **X-1 — RSP/content:** …
   > - (base) Orders are kept two years.
   > - (a) **alice:** Orders are kept three years.
   > - (b) **bob:** Orders are kept five years.
   >
   > **Decision:**
   ```

   A TomSpecs document also gets a draft revision entry. Each guest gets a
   question proposing them for the next round's team; ask a guest's name and
   role first and pass them as `guests` (refused as `guestUnnamed` until then;
   they are kept in `review.yaml`). A copy that does not fit the base refuses
   the merge (`structureMismatch`). `dryRun` answers the merged text.
4. **Decide the conflicts.** `tomAi_specDecideConflicts` writes each decision —
   a letter (`(a)`), `base` (`(base)`), or rewritten text; `open: …` hands it
   back — into the merged document. `tomAi_specAnnotations` lists the open
   ones — also for a merged plain Markdown file, read whole: its conflicts
   (base, alternatives with their members, decision), the members' individual
   answers and the marks with their authors, each with its file line.
   `tomAi_mdQuestions` lists a plain file's questions with their individual
   `answers` too. `tomAi_specRemoveAllAnnotations` applies the decisions at the
   end.
   The user consolidates the merged Markdown in the MD Browser instead: chips
   per member, a choice per alternative with **Decide**, *Keep open*, and a
   counter of what is left (user guide, *Consolidating a team review*). A
   YAML document's merge is shown there after `tomAi_specConvert` to `.md`.

The team answer goes in with `tomAi_specSetAnswer` and `author: ""`; with a
member id as `author` (or the user's own member id, the default when it is set
on the Status Page) it writes that member's individual answer instead.

## Show the user the current version

At the end of a step the user should look at the document as it now is, not at
an earlier copy left open from a previous step folder:

- `tomAi_closeEditor` closes the text editors of the document's rendition in
  every group; a tab with unsaved changes is kept and named in `keptDirty`
  (or saved first with `save: true`) — nothing the user typed is lost.
- `tomAi_closeMdBrowser` with `under` (the phase's spec folder) and
  `exceptFilePath` (the working rendition) closes the MD Browser panels showing
  earlier versions; a panel with an answer or edit still open is kept and
  reported unless `force: true`. `tomAi_listMdBrowserPanels` shows what is open.
- When the next step is the user's review (a user-action step), the working
  rendition is shown with `tomAi_askInMdBrowser` and `finishReviewRound: true`:
  the **Finish review round** button closes that panel, confirms the review,
  moves the process on and queues the next step's prompt (or opens the
  decision). The tom_specs closing items do this through
  `${finish-review-round}`, the Assist prompt of that name, which first tells
  the user through `tomAi_notifyUser` that the run waits (the run, the step and
  the document); a gate's `${gate-decision}` does the same. When no review
  follows, the call is refused; `tomAi_openInMdBrowser` (reuse, the default)
  then brings the working rendition to the front, or opens it once.

## Take it through Phase 4 (CodeSpecs)

**Where is it?** `tomAi_specCodeSpecsStatus` with the document (and `questId`,
`shared` once they exist) answers every stage below in one call — done, not
started, outdated, incomplete, failing, blocked or not checked — and `next`, the
first stage not done with the tool that moves it. Start there, and come back to
it after each step. How to do a stage is in its runbook:
`tomAi_specCodeSpecsGuide` with `runbook` (`codespecs-next-step`,
`codespecs-stage-a`, `-extraction`, `-stage-b`, `-stage-c`, `-authoring-step`,
`-validate`); the same tool reads the two guides the workflow is written in,
`codespecs_prompt.md` and `codespecs_mapping.md`, section by section.

1. **Stage A, the mechanical gate.** `tomAi_specCodeSpecsGate` on the
   document: checks A1–A5, each finding with the path to fix. A closed gate
   stops here; fix the findings with the edit tools above.
2. **Extract.** `tomAi_specCodeSpecsRouting` shows how every section is routed;
   `tomAi_specCodeSpecsWriteExtracts` writes one extract per area beside the
   document (`generated-doc/codespecs_extracts/`). `tomAi_specCodeSpecsExtract`
   and `tomAi_specCodeSpecsQueryExtracts` read them. Each entry carries its
   generation `units` (SOM §11.2): the units a section names with
   `tomAi_specSetUnits`, else every unit of the document's register that maps
   the area.
3. **Stage B, one verdict per area.** For each area, read its extract and
   record `sufficient`, `not applicable` or `insufficient` with
   `tomAi_specCodeSpecsSetVerdict`. `tomAi_specCodeSpecsVerdicts` lists what is
   still missing. A fact the extract states that no marker argument, marker or
   area can hold is not a verdict: it is a **coverage gap**
   (codespecs_derivation_contract.md §2.11), recorded in
   `generated-doc/codespecs_extracts/coverage_gaps.yaml` beside the extracts.
   A pass that recorded gaps is interrupted: one `csopen<n>` gap review
   (decision-needed) settles each gap to `added`, `fixed` or `leaveAsIs`, and
   then Phase 4 restarts from Stage A. `tomAi_specCodeSpecsStatus` reports open
   gaps as the `coverageGaps` stage (`interrupted`) and makes their review
   `next` wherever the run stands.
4. **Stage C, the todo tree.** `tomAi_specCodeSpecsPlanTodos` with `dryRun`
   first, then for real: `csopen<n>` questions (the queue pauses on them),
   `csproj<n>` one per generation unit of the document's register (pass
   `file`; without units `csproj1` for the trio), `csgen1`–`csgen31` for the
   authoring steps, each naming the IR documents it writes and its units.
5. **Author a step.** Each `csgen<n>` reads only what
   `tomAi_specCodeSpecsStepContext` returns for its step: its areas' extracts,
   the contract entries for their markers, its generation units (with kinds and
   mappers when given `file`) and its IR documents. It writes IR, not code: one
   `<spec-root>/irspecs/<CE-CODE>_<canonical id>.ir.yaml` per area, e.g.
   `CE-DB_data_access.ir.yaml` (irspecs_ir.md; the tools still find an older
   `<CE-CODE>.ir.yaml`, and report a folder holding both names). A fact
   among its entries with no place in the vocabulary goes nowhere in the IR: the
   step records it as a coverage gap and holds the walk at the gap review.
6. **Map, validate and trace.** `tomAi_specCodeSpecsMap` (`file`, `out`,
   optionally `unit`, `dryRun`) maps each unit's package from the IR with the
   bundled `tomspecs` — per unit and per mapper it names, `tomspecs :ir-map --mapper
   <m> --ir <spec-root>/irspecs --spec <document> --unit <unit id> --out <out>`
   (the runbook `codespecs-validate`). No mapper needs a Dart SDK: the Dart +
   Tom mapper (`dart-tom`) formats in-process, in `dart format`'s layout.
   `tomAi_specCodeSpecsValidate` runs the 47 checks over the IR folder (`ir`)
   — or over generated projects — (clean, violations or a usage error);
   `tomAi_specCodeSpecsStatus` validates the run's own IR folder by default; checks
   whose extra input was not given are listed as not run, never as passed.
   `recordGaps` records every token check 35 finds uncited as a coverage gap
   (`recordedGaps`); a token settled `leaveAsIs` is not held and comes back as
   `leftAsIsGaps`.
   tom_code_specs' vocabulary, which checks 40 and 41 need, ships with the
   extension and is passed by default.
   `tomAi_specCodeSpecsTrace` follows a token from the specification to the code
   that cites it, or back.

## Over MCP

The extension's MCP server serves the same tools. A client without the API key
gets the read-only floor: every tool above that only reads, and none that
writes — and only from this machine and the networks the configuration names
(`mcpServer.keylessNetworks`, none by default); from any other network it needs
the key. See [mcp_server.md](mcp_server.md) §4 and §4.1. An MCP client also
finds the CodeSpecs guides as resources (`codespecs-guide://prompt`,
`codespecs-guide://mapping`, one section at `codespecs-guide://<guide>/<number>`)
and the stage runbooks as prompts, with the key or, without it, from this machine
or the VPN.
