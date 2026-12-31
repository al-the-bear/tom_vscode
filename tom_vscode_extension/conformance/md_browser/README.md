# MD Browser page: host conformance fixtures

The fixture set every host of the MD Browser page runs to show it answers the page as the protocol says (`doc/md_browser_page_protocol.md` § 8). The VS Code extension runs it in its test suite (`src/handlers/__tests__/mdBrowserConformance.serial.test.ts`); Webwork's `tom_md_browser` host runs the same files.

## Layout

| Path | What it holds |
| --- | --- |
| `cases.json` | `{protocolVersion, cases}`: one case per page → host message and situation |
| `documents/small.md`, `documents/other.md` | A small Markdown document with marks, an anchor link and a link to the other document |
| `documents/som/large.tomspecs.md` | A large SOM document (a solution blueprint, about 2,900 lines): the SOM answers (`somComments`, `embeddedSections`) |
| `documents/som/edited.readable.md` | The readable file the import dialog picks |
| `documents/reviews/limits/` | A team review with two members in the review layout (`_agent_guidelines/team_review_layout.md` of the extension): `review.yaml`, `round-1/outbound/base/limits.md`, `round-1/returned/alice/` and `bob/`, `round-1/consolidated/limits.md` |
| `expected/` | The files a writing case must leave, byte for byte |

A host copies `documents/` afresh into a sandbox before every case, so each case starts from the fixtures and may write.

## A case

| Key | Meaning |
| --- | --- |
| `id` | Stable id, `<capability>.<message>[.<situation>]` |
| `message` | The page message under test; the `type` of `send` |
| `capability` | The capability the message belongs to (§ 3 of the protocol; `core` for none) |
| `title` | What the case checks, in a sentence |
| `document` | The fixture document the host shows, relative to this folder |
| `steps` | Messages sent before `send`; default `[{type: webviewReady, protocolVersion: 1}]`. Their answers are not checked, but `${step:…}` reads them |
| `setup` | Host state a case needs beyond messages (below) |
| `send` | The page message under test |
| `waitMs` | How long the runner keeps collecting answers until the expected ones are all there; default 20,000 |
| `expect.answers` | Host messages that must follow `send` (a subset: other messages may come between) |
| `expect.ordered` | The `answers` must come in this order |
| `expect.noAnswer` | The host posts nothing after `send` |
| `expect.notAnswers` | Message types that must not follow |
| `expect.file` | The document afterwards: `equals` (a file of `expected/`), `unchanged`, `exists`; `path` names another fixture file than the case's document |

### Setup hooks

| Hook | What the host does before the case |
| --- | --- |
| `openAsk: {buttons}` | Opens the document through its ask, with these buttons (the ask bar, `askAnswer`, `askKeepFile`) |
| `dialog` | Answers its next file dialog with this fixture file (`${file:<path>}`), or cancels it (`null`) |
| `assistRun: {label, questionId}` | Has an assist (Grill me, Explain in detail) running on the document (`assistOverlay`, `assistCancel`) |
| `reveal: {line?, id?, kind?, markup?, occurrence?}` | Opens the document at that item: it reveals it once the page shows the document (`revealItem`) |

### Placeholders

In `send`, `steps`, `setup` and `expect`:

- `${doc}`: the host's name of the case's document (the VS Code host uses the absolute path in the sandbox);
- `${file:<path>}`: the host's name of a fixture file;
- `${step:<type>.<dot path>}`: a value of the last `<type>` message the steps were answered with, e.g. `${step:askBar.bar.requestId}`.

In `expect.answers`, besides plain values (objects match partially, arrays element by element, scalars exactly):

- `"$any"`: the key is present with any value;
- `{"$type": "array" | "object" | "string" | "number" | "boolean" | "null"}`;
- `{"$contains": "text"}`: a string containing the text;
- `{"$nonEmpty": true}`: a non-empty string or array.

## Running a host

The runner is `src/utils/mdBrowserConformance.ts` (no VS Code dependency): `loadConformanceSuite(folder)`, then `runConformanceCase(host, suite, case, sandbox)` for each case, or `runConformance`. A host implements `ConformanceHost`:

| Method | Does |
| --- | --- |
| `open(file, setup)` | Shows the document (with the setup hooks) in a fresh page connection |
| `send(message)` | Delivers a page message to the host |
| `takeAnswers()` | Returns what the host posted since the last call, once it has gone quiet |
| `nameOf(file)` | The host's name of a sandbox file (`${doc}`, `${file:…}`) |
| `close()` | Ends the connection and the setup (the ask, the assist) |

`uncoveredMessages(suite, pageMessages, hostMessages)` reports the page messages no case sends and the host messages no case expects; a host's suite asserts it is empty, so a message added to the protocol needs a case here.

A host in another language (Webwork's, in Dart) reads `cases.json` and the documents directly and implements the same steps: sandbox copy, open, send the steps, take their answers, send the substituted `send`, collect until the expected answers are there or `waitMs` ends, then check `noAnswer`, `answers`, `notAnswers` and `file`.
