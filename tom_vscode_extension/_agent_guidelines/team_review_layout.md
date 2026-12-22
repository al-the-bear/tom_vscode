# The team review folder layout

A team review (SOM §11.9.8, §11.9.9) is files only, in one layout: the extension's round tools (`tomAi_specReviewRoundCreate`, `tomAi_specReviewRoundStatus`, `tomAi_specMergeReviews`), the MD Browser's team review and Webwork all write and read it. The state of a review is what the folder holds; nothing else records it.

## 1. The layout

```text
reviews/<review-name>/
  review.yaml                  the set: documents, members, coordinator, rounds, sent marks
  round-<n>/
    outbound/base/<files>      the documents as sent to everyone (the merge base)
    outbound/<member>/<files>  optional: only when that member gets something different
    returned/<member>/<files>  what each member sent back
    consolidated/<files>       merged documents and merge-report.json
```

- **`reviews/`** sits in a storage location beside the documents; by default the folder of the (first) reviewed document (`tomAi_specReviewRoundCreate` `storage` names another, e.g. a shared GitHub location).
- **`<review-name>`** is chosen when the review starts (`name`; default `<document stem>-<YYYYMMDD-HHMM>`).
- **A round** is one pass over the documents. A second pass of the same review is `round-2/`, with the documents as they are when it starts (`tomAi_specReviewRoundCreate` with `review`).
- **`outbound/base/`** holds what goes out to everyone. A member folder in `outbound/` exists only when that member gets something different.
- **`returned/<member>/`** holds what a member sent back, each document under its own file name: put there by hand, imported, or delivered by messaging. A folder of somebody not on the round's team is a **guest**, named (display name and role) at the merge.
- **`consolidated/`** holds the merged documents under their file names, and `merge-report.json`: `{format, documents: [{file, document, report}]}`, the runtime's merge report per document.

## 2. `review.yaml`

| Key | Meaning |
| --- | --- |
| `format` | 2 |
| `name` | The review's name |
| `documents` | The set: each `{document, file, kind}` — the reviewed document (workspace-relative), its file name in the round folders, `som` (a TomSpecs document) or `markdown` (plain annotated Markdown) |
| `members` | The team now; the next round starts with it. Each `{memberId, displayName, role}`, `memberId` `[a-z0-9_]+` |
| `coordinator` | The member who coordinates the review (its owner), when the team names one |
| `author` | The revision entry's author (the coordinator's display name, else the user) |
| `guests` | Reviewers not on the team, as named at a merge |
| `nextRound` | Guests accepted for the next round only (the team review process's Hand Back); the next round's team question offers them |
| `rounds` | Each round: `number`, `created`, `date` (the revision entry's), `team` (the team it started with), `sent` (member id → when the copies went out to them), `merged` (`{at, files, report}`, review-folder relative) |

The `sent` marks are written by whoever sends: Webwork's channel, or the user by hand. The round tools read them and keep them.

## 3. The state, read from the folder

| State | Meaning |
| --- | --- |
| *prepared* | The base is there (`outbound/base/<files>`), or the member's own `outbound/<member>/` |
| *sent* | `review.yaml` records a `sent` mark for the member in that round |
| *returned* | Every document of the set is in `returned/<member>/`; *changed* when one differs from the base |
| *valid* | Each returned document reads and its structure fits the base (the runtime's check, CC-65) |
| *consolidated* | Every document is merged in `consolidated/` and every conflict block in it is decided |

`tomAi_specReviewRoundStatus` answers them per member and for the round; `tomAi_specMergeReviews` merges the returned documents that differ from the base (`includeUnchanged`: all) into `consolidated/`; `tomAi_specDecideConflicts` decides the conflicts there.

## 4. The layout before

The round tools wrote one round folder per review before: `round.yaml`, `base.<ext>`, one copy per member at the top (`alice.<ext>`), `merged/` with the merged document and `merge-report.json`. Such a folder is still read:

- **The round tools convert it on first use**, in place: the folder becomes the review folder with round 1 — the base into `round-1/outbound/base/<file>`, a member's copy that differs from the base into `round-1/returned/<member>/<file>` (a copy equal to the base was never returned and is dropped), `merged/` into `round-1/consolidated/` (its report wrapped as above), `round.yaml` into `review.yaml`. The tool's answer lists what moved (`converted`).
- **The MD Browser reads it where it is** (the team of a file in it) and converts nothing: a reader moves no files.

## 5. In code

The names and `review.yaml` are `src/utils/reviewRound.ts` (pure); the folder on disk — locating a review from any path inside it, the file paths, the conversion and the team of a file — is `src/services/reviewFolder.ts`; the tools are `src/tools/spec-review-round-tools.ts`; the MD Browser takes a file's team through `roundTeamFor` (`src/services/review-team.ts`). The conformance fixtures hold a review in this layout (`conformance/md_browser/documents/reviews/limits/`).
