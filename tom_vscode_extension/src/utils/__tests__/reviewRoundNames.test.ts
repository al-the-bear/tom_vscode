/**
 * The file names of a review round (src/utils/reviewRound.ts).
 *
 *   RRN-1 documentExtension keeps the format suffix a document's name carries: `.tomspecs.yaml`,
 *         `.tomspecs.md` (a SOM document), `.docspecs.md` (a DocSpecs document); any other file its
 *         last extension
 *   RRN-2 the default review name follows it (`reading_view-<stamp>` for `reading_view.docspecs.md`), and a
 *         copy of the layout before (`alice.docspecs.md`) names its member
 *   RRN-3 the round folders: `round-<n>`, read back; anything else is no round
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { defaultReviewName, documentExtension, legacyMemberOfFile, roundFolderName, roundNumberOf } from '../reviewRound';

describe('review round names', () => {
    test('RRN-1: documentExtension', () => {
        assert.equal(documentExtension('a/tom_uam.sbp.tomspecs.yaml'), '.tomspecs.yaml');
        assert.equal(documentExtension('a/tom_uam.sbp.tomspecs.md'), '.tomspecs.md');
        assert.equal(documentExtension('a/reading_view.docspecs.md'), '.docspecs.md');
        assert.equal(documentExtension('a/Specification.Webwork.DocSpecs.md'), '.DocSpecs.md');
        assert.equal(documentExtension('a/notes.md'), '.md');
        assert.equal(documentExtension('a/data.yaml'), '.yaml');
    });

    test('RRN-2: the review name and a legacy copy of a DocSpecs document', () => {
        const ext = documentExtension('ideas/reading_view/reading_view.docspecs.md');
        assert.equal(legacyMemberOfFile('alice.docspecs.md', ext), 'alice');
        assert.equal(legacyMemberOfFile('base.docspecs.md', ext), null);
        assert.equal(defaultReviewName('ideas/reading_view/reading_view.docspecs.md', new Date(2026, 10, 19, 9, 5)), 'reading_view-20261119-0905');
    });

    test('RRN-3: round folders', () => {
        assert.equal(roundFolderName(3), 'round-3');
        assert.equal(roundNumberOf('round-3'), 3);
        assert.equal(roundNumberOf('round-0'), null);
        assert.equal(roundNumberOf('round-x'), null);
        assert.equal(roundNumberOf('consolidated'), null);
    });
});
