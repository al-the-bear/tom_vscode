// @ts-nocheck
/* global marked, mermaid, Highlight, mdbRejectedOpens, mdbRejectedChoices, mdbResolveRejected, mdbSplitForLexing, mdbCriticMark, mdbEditInlineComment, mdbChangeWithComment, mdbQuestionAt, mdbOptionAnswer, mdbCountLabel, mdbIsCommentLine, mdbCommentAt, mdbNextCommentId, mdbInRanges, mdbWriteComment, MDB_ANSWER_MARKER, mdbFindAnswerMarker, mdbSectionRefs, mdbResolveSectionRef, mdbSectionAnchorIndex, mdbMdPaths, mdbIsMdLink, mdbBlocks, mdbAnswerMarkers, mdbAnswerAt, mdbWriteAnswer, mdbProposedAnswerAt, mdbProposalEdit, mdbFoldHidden, mdbFoldAncestors, mdbFoldLevelGroups, mdbIndentDepths, mdbGroups, mdbNavPick, mdbRevealDelta, mdbAttribution, mdbChangeItems, mdbIsAgentAuthor, mdbCommentAuthor, mdbCommentBody, MDB_CHECK_HERE, MDB_LONG_COMMENT, tomMdOverlayShow, MDB_CHANGE_TIME, mdbIndividualAnswers, mdbMostChosen, mdbOpenSummary, mdbConflictAt, mdbConflictEdit, mdbConflictChosenText, mdbMemberColor, MDB_CONFLICT_HEAD, MDB_CHANGE_TIMES, mdbChangeTimeLabel, mdbLatestChangeTime, mdbCommentHeader, mdbReviewTime, mdbChangedQuestions, MDB_READING_KINDS, mdbReadingDivToken, mdbReadingBlockStart, mdbReadingSpan, mdbCitation, mdbReadingKey, mdbReadingMode, mdbOwnToken, mdbLocateSelection, mdbSelectionMark, mdbTrackedEdit, mdbRowAnchorId, mdbSectionCopies, mdbCopyAt, mdbSectionEnd, mdbHeadingWithAnchor, MDB_CHECK_HERE_COMMENT */
// Markdown Browser client — extracted verbatim from the inline <script> of
// buildHtml() in src/handlers/markdownBrowser-handler.ts (Phase B.21 webview
// restructuring). Predates strict checkJs (large verbatim extraction).
//
// The shared document-picker script (getDocumentPickerScript()) used to be
// concatenated into the middle of this script; it is now a separate inline
// <script> after this file. marked + mermaid are loaded as external <script>s
// before this file and used as globals.
//
// THE HOST. The page talks to whatever shows it through one object, the host:
// `window.__tomVscodeApi`, with `postMessage(msg)` (the page's messages to the
// host), and `getState()` / `setState(state)` (a small state the host keeps for
// the page; both optional). The host answers by posting `message` events to the
// window. In VS Code no host object is published beforehand, so the page takes
// VS Code's (`acquireVsCodeApi()`), here and nowhere else; a page that embeds
// this renderer (the QUEST NOTES side panel) or another host (a test page, an
// application's webview) publishes its own before this file loads. Either way
// this file publishes the host as `window.__tomVscodeApi`, and the page's other
// scripts (askBar.js, assistOverlay.js, the document picker) read it there.
//
// THE PROTOCOL (doc/md_browser_page_protocol.md; src/utils/mdBrowserProtocol.ts
// holds the same version, capabilities and table for a host). The host gives
// first-paint data in `window.__INIT__`: `protocolVersion` (the page refuses
// one that is not its own, with a visible message), `capabilities` (what the
// host answers: the page hides the controls of a capability not declared and
// posts none of its messages) and optionally `content`, an `mdContent` message
// rendered before the first round trip. A page given no `protocolVersion` is
// embedded by its own build (the QUEST NOTES side panel): every capability.
(function () {
    /** The protocol version this page speaks. */
    var MDB_PROTOCOL_VERSION = 1;
    /** What a host may declare it answers. */
    var MDB_CAPABILITIES = ['editing', 'reviewMarks', 'teamReview', 'assists', 'askBar', 'navigation', 'readableExchange', 'sectionHistory', 'reviewNavigation', 'desk'];
    /** The capability each page → host message belongs to (one not listed goes to every host). */
    var MDB_MESSAGE_CAPABILITY = {
        applyEdit: 'editing', editState: 'editing', editHolder: 'editing',
        reviewMark: 'reviewMarks', reviewAllChanges: 'reviewMarks',
        reviewAuthorChanges: 'teamReview',
        assistQuestion: 'assists', assistCancel: 'assists',
        askAnswer: 'askBar', askKeepFile: 'askBar',
        navigateLink: 'navigation', goBack: 'navigation', goForward: 'navigation', readingPosition: 'navigation', revealTodo: 'navigation',
        mdBrowserGetGroups: 'navigation', mdBrowserGetFiles: 'navigation', mdBrowserLoadFile: 'navigation',
        // What opens in VS Code or one of its dialogs: a remote host does not declare `desk`.
        openInEditor: 'desk', openExternal: 'desk', openMarkdownPreview: 'desk', mdBrowserBrowseFile: 'desk',
        readableExport: 'readableExchange', readableImport: 'readableExchange', readableImportApply: 'readableExchange',
        sectionHistory: 'sectionHistory',
        headingInView: 'reviewNavigation', documentChanged: 'reviewNavigation',
    };
    /** The page → host messages that change the document's text: the cause a `documentChanged` names. */
    var MDB_CHANGE_REQUESTS = ['applyEdit', 'editHolder', 'reviewMark', 'reviewAllChanges', 'reviewAuthorChanges', 'readableImportApply'];
    /** The last of them posted, until the changed text arrives. */
    var mdbChangeRequest = null;
    var mdbInit = window.__INIT__ || {};
    var mdbDeclared = mdbInit.protocolVersion === undefined ? MDB_CAPABILITIES
        : (Array.isArray(mdbInit.capabilities) ? mdbInit.capabilities : []);
    /** Whether the host answers capability `cap`. */
    function mdbCan(cap) { return mdbDeclared.indexOf(cap) >= 0; }

    var vscode = window.__tomVscodeApi || acquireVsCodeApi();
    // The host as the page uses it: a message of a capability the host did not declare is not posted.
    vscode = (function (host) {
        return {
            postMessage: function (msg) {
                var cap = msg && MDB_MESSAGE_CAPABILITY[msg.type];
                if (cap && !mdbCan(cap)) { return; }
                if (msg && MDB_CHANGE_REQUESTS.indexOf(msg.type) >= 0) { mdbChangeRequest = msg.type; }
                host.postMessage(msg);
            },
            getState: function () { return host.getState ? host.getState() : undefined; },
            setState: function (state) { return host.setState ? host.setState(state) : undefined; },
        };
    })(vscode);
    window.__tomVscodeApi = vscode; // the page's other scripts take the host from here
    window.__mdbProtocol = { version: MDB_PROTOCOL_VERSION, capabilities: mdbDeclared.slice(), can: mdbCan };
    var __mdBrowserBooted = false;

    // A host of another protocol version: refused, visibly, before anything is wired.
    if (mdbInit.protocolVersion !== undefined && mdbInit.protocolVersion !== MDB_PROTOCOL_VERSION) {
        var refusal = 'The MD Browser page speaks protocol version ' + MDB_PROTOCOL_VERSION + ', its host version ' + String(mdbInit.protocolVersion)
            + '. The page and its host come from different builds: install one build of both.';
        document.body.innerHTML = '';
        var refusalBox = document.createElement('div');
        refusalBox.id = 'mdbProtocolMismatch';
        refusalBox.setAttribute('style', 'padding:20px;color:var(--vscode-errorForeground, #f14c4c);');
        refusalBox.textContent = refusal;
        document.body.appendChild(refusalBox);
        vscode.postMessage({ type: 'webviewReady', protocolVersion: MDB_PROTOCOL_VERSION });
        return;
    }
    // The controls of a capability the host did not declare are hidden (style.css reads the classes).
    MDB_CAPABILITIES.forEach(function (cap) {
        if (!mdbCan(cap)) { document.body.classList.add('mdb-no-' + cap); }
    });
    var MDB_CAPABILITY_CONTROLS = {
        editing: ['#editModeBtn', '#trackBtn'],
        reviewMarks: ['#acceptAllBtn', '#rejectAllBtn'],
        teamReview: ['#teamReview'],
        askBar: ['#askBar'],
        navigation: ['.picker-area', '#backBtn', '#forwardBtn'],
        readableExchange: ['#readableExchange'],
        desk: ['#openInEditorBtn', '#openExternalBtn'],
    };
    Object.keys(MDB_CAPABILITY_CONTROLS).forEach(function (cap) {
        if (mdbCan(cap)) { return; }
        MDB_CAPABILITY_CONTROLS[cap].forEach(function (sel) {
            Array.prototype.forEach.call(document.querySelectorAll(sel), function (el) { el.hidden = true; });
        });
    });

    try {
        var backBtn = document.getElementById('backBtn');
        var forwardBtn = document.getElementById('forwardBtn');
        var openInEditorBtn = document.getElementById('openInEditorBtn');
        var openExternalBtn = document.getElementById('openExternalBtn');
        var reloadBtn = document.getElementById('reloadBtn');
        var reconnectBtn = document.getElementById('reconnectBtn');
        var fullIdBtn = document.getElementById('fullIdBtn');
        var crlfBtn = document.getElementById('crlfBtn');
        var editModeBtn = document.getElementById('editModeBtn');
        var foldAllBtn = document.getElementById('foldAllBtn');
        var foldLevelSelect = document.getElementById('foldLevelSelect');
        var foldLevelBtn = document.getElementById('foldLevelBtn');
        var indentBtn = document.getElementById('indentBtn');
        var indentSizeSelect = document.getElementById('indentSizeSelect');
        var readAllBtn = document.getElementById('readAllBtn');
        var readKindBtn = document.getElementById('readKindBtn');
        var readKindPop = document.getElementById('readKindPop');
        var contentArea = document.getElementById('contentArea');
        var docBackBtn = document.getElementById('docBackBtn');
        var docForwardBtn = document.getElementById('docForwardBtn');
        var searchInput = document.getElementById('searchInput');
        var searchCount = document.getElementById('searchCount');
        var searchPrevBtn = document.getElementById('searchPrevBtn');
        var searchNextBtn = document.getElementById('searchNextBtn');
        var searchClearBtn = document.getElementById('searchClearBtn');
        var linePosEl = document.getElementById('linePos');
        // The rendered document lives in one element inside the scroll area.
        // A full render swaps that element for a new one in a single step:
        // removing a large rendered tree node by node can stall Chrome for
        // minutes once anything in it has had focus (measured on a 6 MB file).
        var docRoot = document.createElement('div');
        docRoot.className = 'mdb-doc';
        var filePathEl = document.getElementById('filePath');

        // Toggle state for the two heading extensions:
        //   fullIdMode: show the dotted full-id sub-line under every heading
        //     (pure CSS via body.show-fullid — no re-render needed).
        //   crlfMode: convert escaped/literal line breaks to real newlines.
        //     The conversion happens server-side, so toggling asks the backend
        //     to re-send the current file (see the 'setCrlf' message).
        var fullIdMode = false;
        var crlfMode = false;
        /**
         * With CR/LF on: the file line of every shown line (-1 for a line the
         * conversion made), sent by the host; null when the shown lines are the
         * file's lines. A block is editable when its lines map to consecutive
         * file lines, and its edits are posted with those file lines.
         */
        var lineMap = null;

        /** The file lines `[start, end)` of shown lines `[start, end)`, or null when they are not file lines. */
        function mapRange(start, end) {
            if (!crlfMode || !lineMap) { return { start: start, end: end }; }
            var first = lineMap[start];
            if (first === undefined || first < 0) { return null; }
            for (var k = start; k < end; k++) {
                if (lineMap[k] !== first + (k - start)) { return null; }
            }
            return { start: first, end: first + (end - start) };
        }

        function blockEditable(block) {
            return !!block && !!mapRange(block.startLine, block.endLine) && !copyAt(block.startLine);
        }

        // ---- Section copies (@SameAs): read-only where they stand, edited with their holder ----
        var copiesOf = { text: null, copies: [] };
        /** The section copies of the shown text (blocks.js mdbSectionCopies), computed once per text. */
        function shownCopies() {
            if (copiesOf.text !== shownText) { copiesOf = { text: shownText, copies: shownText ? mdbSectionCopies(shownLines()) : [] }; }
            return copiesOf.copies;
        }
        /** The copy shown line `line` lies in, or null: nothing in it is edited here. */
        function copyAt(line) {
            return mdbCopyAt(shownCopies(), line);
        }

        /** The file line of shown line `line`, or -1. */
        function fileLine(line) {
            var r = mapRange(line, line + 1);
            return r ? r.start : -1;
        }

        /** `edit` with file line numbers, or null when its lines are not file lines. */
        function toFileEdit(edit) {
            var r = mapRange(edit.startLine, edit.endLine);
            if (!r) { return null; }
            return Object.assign({}, edit, { startLine: r.start, endLine: r.end });
        }

        // In-place editing (answers, edit mode). The text the browser rendered
        // (`shownText`) keeps every line of the file in place unless CR/LF is
        // on, so its line numbers are the file's: blocks.js maps blocks and
        // `**Answer:**` markers to lines, and a save sends the line range, the
        // text that was there and the replacement (backend 'applyEdit').
        var editMode = false;
        var trackingOn = false;         // Track changes: paragraph edits are written as marks
        var shownText = '';
        var shownCrlf = false;          // the CR/LF mode shownText was rendered with
        var openEditors = 0;
        var pendingContent = null;      // a same-file refresh held back while an editor is open
        var liveEditors = [];           // the open in-place editors: {area, initial, close} (vscimpb66b)
        var changedOnRender = null;     // the questions a refresh changed, shown once it rendered
        var restoreScrollTop = null;    // where to stay after our own save re-renders

        // ---- The document's local images (mdbimg1) ----
        // The page's base is the extension's own folder, so a relative image source cannot load as written: the
        // host maps each one (as the document writes it) to a webview URI, or says why it is not shown
        // (`images` of mdContent). Every <img> that reaches the page — a render, a live tail, a block patched
        // after an edit, Markdown or raw HTML — gets its source swapped, or a placeholder naming the path.
        var docImages = null;
        /** The todo ids this document names that exist (vscimpb207): the text as written → the quest to open it in. */
        var docTodoIds = null;
        /** An id-shaped word with an underscore, optionally `<quest>/` (the host's todoIdIndex.ts CANDIDATE). */
        var TODO_ID_CANDIDATE = /(?<![A-Za-z0-9_äñößüÄÑÖ\-.\/])(?:[A-Za-z0-9_]+\/)?[A-Za-z0-9_äñößüÄÑÖ\-.]*_[A-Za-z0-9_äñößüÄÑÖ\-.]*[A-Za-z0-9äñößü](?![A-Za-z0-9_äñößüÄÑÖ\-]|\.[A-Za-z0-9äñößü])/g;
        var IMAGE_NOT_RELATIVE = /^[a-zA-Z][a-zA-Z0-9+.-]*:|^\/\/|^[\/\\#]/;
        function imageTarget(src) {
            if (!docImages) { return null; }
            if (Object.prototype.hasOwnProperty.call(docImages, src)) { return docImages[src]; }
            var decoded = src;
            try { decoded = decodeURI(src); } catch (e) { /* a stray % */ }
            return Object.prototype.hasOwnProperty.call(docImages, decoded) ? docImages[decoded] : null;
        }
        function resolveImage(img) {
            var src = img.getAttribute('data-mdb-src') || img.getAttribute('src') || '';
            if (!src || IMAGE_NOT_RELATIVE.test(src.trim())) { return; }
            var target = imageTarget(src);
            if (!target) { return; }
            if (target.uri) {
                img.setAttribute('data-mdb-src', src);
                if (img.getAttribute('src') !== target.uri) { img.setAttribute('src', target.uri); }
                return;
            }
            if (!img.parentNode) { return; }
            var hold = document.createElement('span');
            hold.className = 'mdb-image-missing';
            hold.setAttribute('data-mdb-src', src);
            hold.title = target.path || src;
            hold.textContent = '\uD83D\uDDBC ' + (img.getAttribute('alt') || src) + ' \u2014 '
                + (target.missing === 'outsideRoots' ? 'outside the folders this panel may load from: ' : 'not found: ')
                + (target.path || src);
            img.parentNode.replaceChild(hold, img);
        }
        function resolveImagesIn(node) {
            if (!node || node.nodeType !== 1) { return; }
            if (node.tagName === 'IMG') { resolveImage(node); return; }
            Array.prototype.forEach.call(node.querySelectorAll('img'), resolveImage);
        }
        if (contentArea && typeof MutationObserver !== 'undefined') {
            new MutationObserver(function(mutations) {
                mutations.forEach(function(m) { Array.prototype.forEach.call(m.addedNodes, resolveImagesIn); });
            }).observe(contentArea, { childList: true, subtree: true });
        }
        var afterNextRender = null;     // Save and next, when its save needs a full render first
        var forceRender = false;        // Reload: render the next content in any case
        var busyTimer = null;           // the safety end of a busy state the host never answered
        var nextEditId = 1;
        var pendingSaves = {};          // editId -> editor element awaiting the backend's answer

        // Folding. Each heading has its own folded flag, kept by a key (level,
        // text, occurrence) so it survives re-renders of the same file; what
        // is hidden follows from the flags (blocks.js mdbFoldHidden), so
        // folding a section never changes the state of the headings inside it.
        var foldState = {};
        var foldFile = '';

        // The reading notation (DocSpecs § Reading Notation; blocks.js scans it).
        // Each marked block or span is one element, `.mdb-rd` / `.mdb-rs` with
        // `data-kind`; a kind's mode is a class on the content area
        // (`mdb-read-<kind>-<mode>`), so changing it writes one attribute and CSS
        // does the rest. Opening one element is the reader's choice for it, kept
        // by its key (kind, text, occurrence) like a fold flag.
        var readingModes = {};          // kind -> {block, span}: the reader's choice; absent = the default
        var readingOpen = {};           // element key -> true (opened) / false (closed again)
        var readingAll = false;         // Show all marked text (the panel's, not stored)
        var readingSeen = {};           // occurrence counts of the keys while a render runs
        var readingCounts = {};         // kind -> elements of the shown document (the kinds popup)

        // Indentation by heading level: a heading at (level - 1) steps, its
        // section's content one step deeper; a step is `indentSize` spaces (ch).
        var indentOn = false;

        var currentFilePath = '';
        // liveMode + follow-tail state.
        //   liveMode: true when the panel was opened via
        //     tomAi.openInMdBrowserLive — enables the auto-scroll-to-
        //     bottom behavior below.
        //   followTail: sticky flag. Starts true (initial render has
        //     no prior scroll state); the user's scroll listener
        //     flips it off when they scroll away from the bottom and
        //     back on when they scroll back. Only when followTail
        //     is on do we auto-scroll after a content update.
        var liveMode = false;
        var followTail = true;
        var BOTTOM_THRESHOLD_PX = 48;

        function isNearBottom() {
            if (!contentArea) return true;
            var distanceFromBottom = contentArea.scrollHeight - contentArea.clientHeight - contentArea.scrollTop;
            return distanceFromBottom <= BOTTOM_THRESHOLD_PX;
        }

        function scrollToBottom() {
            if (!contentArea) return;
            contentArea.scrollTop = contentArea.scrollHeight;
        }

        // ---- Notify backend that webview is ready ----
        // (Backend will send groups and initial file content)
        setTimeout(function() {
            vscode.postMessage({ type: 'webviewReady', protocolVersion: MDB_PROTOCOL_VERSION });
            vscode.postMessage({ type: 'editState', openEditors: 0 });
        }, 10);

        // ---- Navigation Buttons ----
        if (backBtn) backBtn.addEventListener('click', function() {
            vscode.postMessage({ type: 'goBack', filePath: currentFilePath, position: readingPosition() });
        });
        if (forwardBtn) forwardBtn.addEventListener('click', function() {
            vscode.postMessage({ type: 'goForward', filePath: currentFilePath, position: readingPosition() });
        });
        if (openInEditorBtn) openInEditorBtn.addEventListener('click', function() {
            vscode.postMessage({ type: 'openInEditor' });
        });
        if (openExternalBtn) openExternalBtn.addEventListener('click', function() {
            vscode.postMessage({ type: 'openExternal' });
        });
        if (reloadBtn) reloadBtn.addEventListener('click', function() {
            // The next content is rendered whatever it holds: an explicit reload
            // is not skipped for unchanged text, nor held for an open editor.
            forceRender = true;
            vscode.postMessage({ type: 'reload' });
        });
        if (reconnectBtn) {
            reconnectBtn.addEventListener('click', function() {
                // Re-attach the file watch on the backend and re-stick to the
                // tail, so a detached live-trail starts auto-updating again.
                followTail = true;
                vscode.postMessage({ type: 'reconnect' });
            });
        }

        // ---- Heading Toggles ----
        if (fullIdBtn) {
            fullIdBtn.addEventListener('click', function() {
                fullIdMode = !fullIdMode;
                document.body.classList.toggle('show-fullid', fullIdMode);
                fullIdBtn.classList.toggle('active', fullIdMode);
            });
        }
        if (editModeBtn) {
            editModeBtn.addEventListener('click', function() {
                editMode = !editMode;
                editModeBtn.classList.toggle('active', editMode);
                document.body.classList.toggle('mdb-edit-mode', editMode);
                hideSelectionMenu();
            });
        }
        // Track changes (this panel, until it is closed): a paragraph edit is
        // written as marks instead of being made (mdbTrackedEdit).
        var trackBtn = document.getElementById('trackBtn');
        if (trackBtn) {
            trackBtn.addEventListener('click', function() {
                trackingOn = !trackingOn;
                trackBtn.classList.toggle('active', trackingOn);
                trackBtn.setAttribute('aria-pressed', trackingOn ? 'true' : 'false');
                trackBtn.title = trackingOn
                    ? 'Track changes: on — an edit of a paragraph is written as marks (added, removed, replaced) to accept or reject'
                    : 'Track changes: off — an edit of a paragraph changes the text. On: the edit is written as marks (added, removed, replaced) to accept or reject';
            });
        }
        if (indentBtn) {
            indentBtn.addEventListener('click', function() {
                indentOn = !indentOn;
                indentBtn.classList.toggle('active', indentOn);
                applyIndent();
                postPanelSettings(false);
            });
        }
        if (indentSizeSelect) {
            indentSizeSelect.addEventListener('change', function() { applyIndent(); postPanelSettings(false); });
        }
        // Reading: Show all marked text, and the kinds popup.
        if (readAllBtn) {
            readAllBtn.addEventListener('click', function() {
                readingAll = !readingAll;
                applyReadingModes();
            });
        }
        if (readKindBtn && readKindPop) {
            readKindBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                if (readKindPop.hidden) { renderReadingKinds(); }
                readKindPop.hidden = !readKindPop.hidden;
            });
            readKindPop.addEventListener('click', function(e) {
                e.stopPropagation();
                if (e.target && e.target.closest && e.target.closest('[data-read-reset]')) {
                    readingModes = {};
                    readingOpen = {};
                    Array.prototype.forEach.call(contentArea ? contentArea.querySelectorAll('.mdb-rd.mdb-open, .mdb-rs.mdb-open') : [], function(el) { el.classList.remove('mdb-open'); });
                    applyReadingModes();
                    renderReadingKinds();
                    postPanelSettings(false);
                }
            });
            readKindPop.addEventListener('change', function(e) {
                var sel = e.target;
                if (!sel || !sel.dataset || !sel.dataset.readKind) { return; }
                setReadingMode(sel.dataset.readKind, sel.dataset.readPart === 'span', sel.value);
            });
            document.addEventListener('click', function() { readKindPop.hidden = true; });
        }

        // ---- The panel's settings (reading_view, DP-part-md-browser-1) ----
        // Indent on/off and size, the search category and the reading modes: they come with every
        // `mdContent` (the panel's own, kept across a reload, or the reader's defaults for a new panel)
        // and go back to the host with `panelSettings` on every change; Save as default makes them the
        // defaults of new panels.
        /** The settings as they are now. */
        function panelSettingsNow() {
            var modes = {};
            Object.keys(readingModes).forEach(function(k) {
                var m = readingModes[k] || {};
                var entry = {};
                if (m.block) { entry.block = m.block; }
                if (m.span) { entry.span = m.span; }
                if (entry.block || entry.span) { modes[k] = entry; }
            });
            return {
                indentOn: indentOn,
                indentSize: Number(indentSizeSelect ? indentSizeSelect.value : 2) || 2,
                searchScope: searchScope && searchScope.value === 'errors' ? 'errors' : 'all',
                readingModes: modes,
            };
        }
        /** Tell the host the settings (it keeps them with the panel); `asDefault`: also as the defaults of new panels. */
        function postPanelSettings(asDefault) {
            var message = { type: 'panelSettings', settings: panelSettingsNow() };
            if (asDefault) { message.saveAsDefault = true; }
            vscode.postMessage(message);
        }
        /** Take settings from the host (null: the notation's defaults); nothing is posted back. */
        function applyPanelSettings(s) {
            var v = s && typeof s === 'object' ? s : {};
            indentOn = v.indentOn === true;
            if (indentBtn) { indentBtn.classList.toggle('active', indentOn); }
            if (indentSizeSelect) {
                var size = String(v.indentSize || 2);
                var known = Array.prototype.some.call(indentSizeSelect.options, function(o) { return o.value === size; });
                indentSizeSelect.value = known ? size : '2';
            }
            var scope = v.searchScope === 'errors' ? 'errors' : 'all';
            if (searchScope && searchScope.value !== scope) {
                searchScope.value = scope;
                search.texts = null;
                if (search.query) { runSearch(false); }
            }
            var modes = {};
            var given = v.readingModes && typeof v.readingModes === 'object' ? v.readingModes : {};
            Object.keys(given).forEach(function(k) {
                if (!readingKnown(k) || !given[k]) { return; }
                modes[k] = { block: given[k].block, span: given[k].span };
            });
            readingModes = modes;
            applyReadingModes();
            if (readKindPop && !readKindPop.hidden) { renderReadingKinds(); }
            applyIndent();
        }
        var saveDefaultsBtn = document.getElementById('saveDefaultsBtn');
        if (saveDefaultsBtn) {
            saveDefaultsBtn.addEventListener('click', function() { postPanelSettings(true); });
        }
        // A marker is reached with the keyboard too (Enter or Space opens and closes it).
        if (contentArea) {
            contentArea.addEventListener('keydown', function(e) {
                if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest && e.target.closest('.mdb-rs-marker')) {
                    e.preventDefault();
                    onReadingToggle(e.target);
                }
            });
        }
        if (foldAllBtn) {
            foldAllBtn.addEventListener('click', function() {
                var headings = foldEntries().filter(function(e) { return e.level !== null; });
                var fold = headings.some(function(e) { return !e.folded; });
                headings.forEach(function(e) { foldState[e.key] = fold; });
                applyFolding();
            });
        }
        if (foldLevelBtn && foldLevelSelect) {
            foldLevelBtn.addEventListener('click', function() {
                var level = Number(foldLevelSelect.value);
                var headings = foldEntries().filter(function(e) { return e.level === level; });
                var fold = headings.some(function(e) { return !e.folded; });
                headings.forEach(function(e) { foldState[e.key] = fold; });
                applyFolding();
            });
            foldLevelSelect.addEventListener('change', refreshFoldControls);
        }
        if (crlfBtn) {
            crlfBtn.addEventListener('click', function() {
                crlfMode = !crlfMode;
                crlfBtn.classList.toggle('active', crlfMode);
                // The backend owns the conversion; ask it to re-render the file.
                vscode.postMessage({ type: 'setCrlf', value: crlfMode });
            });
        }

        // ---- The change-ids badge of a release document's heading (release_cycles 10_rcy11) ----
        // `changes="CI-3,CI-7"` of a heading in a document of a release folder: `CI-3 CI-7` beside the id badge; a
        // click asks the host for the section's history (`sectionHistory`: the document, the id chain, the ids).
        var releaseDocument = false;
        function changeIdsBadge(changes, fullId) {
            var ids = changes.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
            var badge = document.createElement('button');
            badge.type = 'button';
            badge.className = 'mdb-change-ids';
            badge.title = 'Changed by ' + ids.join(', ') + ' — click: the history of this section through the release';
            badge.textContent = ids.join(' ');
            badge.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                vscode.postMessage({ type: 'sectionHistory', filePath: currentFilePath, idChain: fullId, changes: ids });
            });
            return badge;
        }

        /** A short notice of the section history (10_rcy11), shown for a few seconds at the top of the panel. */
        function showSectionHistoryNotice(text) {
            var box = document.getElementById('mdbSectionHistoryNotice');
            if (!box) {
                box = document.createElement('div');
                box.id = 'mdbSectionHistoryNotice';
                box.className = 'mdb-section-history-notice';
                document.body.appendChild(box);
            }
            box.textContent = text;
            box.hidden = false;
            clearTimeout(showSectionHistoryNotice.timer);
            showSectionHistoryNotice.timer = setTimeout(function () { box.hidden = true; }, 6000);
        }

        // ---- Heading Enhancement ----
        // The backend rewrote each heading into a capped (<=h6) markdown heading
        // carrying an invisible `.md-heading-meta` marker (data-level, data-fullid)
        // and a `.md-heading-id` badge. Promote the true level to a per-level
        // class (md-h1..md-h10; a deeper heading takes md-h10 and md-hdeep) and build
        // the toggle-able full-id sub-line.
        function enhanceHeadings(root, headingsOut) {
            root = root || docRoot;
            if (!root) return;
            var metas = root.querySelectorAll('.md-heading-meta');
            for (var i = 0; i < metas.length; i++) {
                var meta = metas[i];
                var heading = meta.closest('h1, h2, h3, h4, h5, h6');
                var level = parseInt(meta.getAttribute('data-level') || '0', 10);
                var fullId = meta.getAttribute('data-fullid') || '';
                if (heading) {
                    heading.classList.add('md-heading');
                    if (level >= 1) {
                        heading.classList.add('md-h' + Math.min(level, 10));
                        if (level > 10) { heading.classList.add('md-hdeep'); }
                    }
                    heading.setAttribute('data-level', String(level));
                    if (fullId) {
                        heading.dataset.fullid = fullId;
                        if (headingsOut) { headingsOut.push(heading); }
                        var sub = document.createElement('div');
                        sub.className = 'md-heading-fullid';
                        sub.textContent = fullId;
                        heading.insertAdjacentElement('afterend', sub);
                    }
                    // A TomSpecs rendition's heading names the change items of a release that changed its section
                    // (`changes="…"` in its id comment): a quiet label, not a link.
                    var changes = meta.getAttribute('data-changes') || '';
                    if (changes) {
                        heading.dataset.changes = changes;
                        if (releaseDocument && fullId && mdbCan('sectionHistory')) {
                            // A document of a release folder (10_rcy11): the change ids as a badge opening the
                            // section's history through the release (the host's `sectionHistory`).
                            heading.appendChild(changeIdsBadge(changes, fullId));
                        } else {
                            var label = document.createElement('span');
                            label.className = 'mdb-heading-changes';
                            label.title = 'Changed by the change items ' + changes.split(',').join(', ');
                            label.textContent = changes.split(',').join(', ');
                            heading.appendChild(label);
                        }
                    }
                }
                if (meta.parentNode) meta.parentNode.removeChild(meta);
            }
        }

        // ---- Form, section and record tables (reading_view, 05b_rdv1) ----
        // A table headed `TomSpecField | Value` (a form) or `Section | TomSpecField |
        // Value` (a section table) is shown compact (mdb-form-table): never collapsed,
        // an ordinary editable table block, without a comment button. A section
        // table shows each section cell once per group; the group's first row is
        // the section's anchor. A table whose first column is `Id` (the records of
        // a `records` div) anchors each row at its id. An anchored row carries its
        // dotted full id (the heading above it, then its own) and is learnt by
        // headingsById, so section references and `#ID` links reach it.
        var FORM_TABLE_HEADER = 'TomSpecField|Value';
        var SECTION_TABLE_HEADER = 'Section|TomSpecField|Value';

        /** A table cell's text, trimmed. */
        function mdbCellText(cell) {
            return String(cell.textContent || '').trim();
        }

        function enhanceTables(root, ctx, headingsBefore) {
            var tables = root.querySelectorAll('table');
            if (tables.length === 0) { return; }
            // This batch's own headings, in document order, and the last heading before the batch.
            var own = ctx.headings.slice(headingsBefore);
            var before = headingsBefore > 0 ? ctx.headings[headingsBefore - 1] : null;
            Array.prototype.forEach.call(tables, function(table) {
                var head = table.tHead && table.tHead.rows[0];
                if (!head) { return; }
                var names = Array.prototype.map.call(head.cells, mdbCellText);
                var key = names.join('|');
                var rows = table.tBodies.length ? Array.prototype.slice.call(table.tBodies[0].rows) : [];
                if (key === FORM_TABLE_HEADER || key === SECTION_TABLE_HEADER) {
                    table.classList.add('mdb-form-table');
                    var wrapper = table.closest('.mdb-block');
                    if (wrapper) { wrapper.__mdbFormTable = true; }
                    if (key !== SECTION_TABLE_HEADER) { return; }
                    table.classList.add('mdb-section-table');
                    var group = '';
                    rows.forEach(function(row) {
                        var cell = row.cells[0];
                        var text = cell ? mdbCellText(cell) : '';
                        if (!text) { return; }
                        if (text === group) { cell.classList.add('mdb-form-repeat'); return; }
                        group = text;
                        anchorRow(row, text, ctx, own, before);
                    });
                    return;
                }
                if (names[0] !== 'Id') { return; }
                rows.forEach(function(row) {
                    if (row.cells[0]) { anchorRow(row, mdbCellText(row.cells[0]), ctx, own, before); }
                });
            });
        }

        /** Give `row` the id its first cell names (unless an element inside carries it) and its full id. */
        function anchorRow(row, text, ctx, own, before) {
            var id = mdbRowAnchorId(text);
            if (!id) { return; }
            var inner = row.querySelector('[id]');
            if (!inner || inner.id !== id) { row.id = id; }
            var heading = before;
            for (var i = own.length - 1; i >= 0; i--) {
                if (own[i].compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) { heading = own[i]; break; }
            }
            var parent = heading && heading.dataset.fullid ? heading.dataset.fullid : '';
            row.dataset.fullid = parent ? parent + '.' + id : id;
            row.classList.add('mdb-id-row');
            ctx.idRows.push(row);
        }

        // ---- Render Markdown ----
        // Each top-level block is wrapped in a `.mdb-block` element; the block
        // (its line range) and its wrapper are kept side by side in
        // shownBlocks / shownWrappers, so the editing controls can find the
        // source lines of what is on screen and a save can patch one region.
        var shownBlocks = [];
        var shownWrappers = [];
        var shownLinks = {};
        var shownLinesCache = null;
        // The fold / heading / link state of the last full render, so a live
        // panel can append to it (appendRender) without rendering everything again.
        var shownCtx = null;
        var renderGen = 0;
        // Every document longer than LEX_PART_CHARS is lexed in parts (blocks.js
        // mdbSplitForLexing: before a heading or at a safe blank line): marked's
        // anchored block rules cost time in proportion to the text left in
        // WebKit (JavaScriptCore), so a large part lexes in O(n²) there — a
        // 27,963-line document took 16 s with 150,000-character parts, about 2 s
        // with 8,000 (Chrome 0.3 s either way; webwork mdprobe3). Whether the
        // work is also sliced into short tasks, each yielding after
        // TASK_BUDGET_MS so the window never waits, is decided by LARGE_DOC_CHARS.
        var LARGE_DOC_CHARS = 200000;
        var LEX_PART_CHARS = 6000;
        var RENDER_BATCH = 600;
        var TASK_BUDGET_MS = 40;
        // Blocks are grouped into sections of SECTION_BLOCKS. In a large
        // document only sections near the view are laid out (content-visibility),
        // which keeps the first frame and every scroll step short.
        var SECTION_BLOCKS = 150;

        // ---- Inline review marks (CriticMarkup, tom_specs annot1 §5) ----
        // A marked inline extension: `{++ ++}`, `{-- --}`, `{~~ ~> ~~}`,
        // `{== ==}{>> <<}` and `{>> <<}` render as marks with an icon each, so
        // added, removed and changed text, highlights and comments stand out.
        // Inline tokens never span blocks, so the block/line mapping is untouched;
        // code spans are lexed before the extension sees their text.
        /**
         * The two buttons of a long comment: show it as markdown in an overlay
         * over the browser (media/shared/mdOverlay.js, HTML from the host's safe
         * renderer), or in the markdown preview editor. The text travels in
         * the buttons' `data-md`; a click is handled once for the whole page.
         */
        function mdViewButtonsHtml(text, title) {
            var attr = function(v) { return String(v).replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
            var data = ' data-md="' + attr(text) + '" data-md-title="' + attr(title || 'Comment') + '"';
            return '<span class="mdb-md-view">'
                + '<button class="mdb-md-btn" type="button" data-md-mode="overlay"' + data + ' title="Show the whole comment in an overlay"><span class="codicon codicon-eye"></span></button>'
                + '<button class="mdb-md-btn" type="button" data-md-mode="editor"' + data + ' title="Open the whole comment in the markdown preview editor"><span class="codicon codicon-open-preview"></span></button>'
                + '</span>';
        }
        document.addEventListener('click', function(e) {
            var btn = e.target && e.target.closest ? e.target.closest('.mdb-md-btn') : null;
            if (!btn) { return; }
            e.preventDefault();
            e.stopPropagation();
            vscode.postMessage({
                type: btn.dataset.mdMode === 'editor' ? 'openMarkdownPreview' : 'renderMarkdown',
                title: btn.dataset.mdTitle || 'Comment',
                markdown: btn.dataset.md || '',
            });
        });

        // ---- Change times (SOM §11.9.10) ----
        // A time written beside an author — a comment header's, an attribution
        // token's, a question header's, an answer marker's — is shown as a small
        // label (relative while recent, mdbChangeTimeLabel) with the full time as
        // its tooltip, never as the notation. The element keeps the time written
        // in `data-changed-at`, so labels can be refreshed and filters compare it.
        /** The label of `changedAt` as HTML; '' when it is not a change time. */
        function changeTimeHtml(changedAt) {
            var shown = mdbChangeTimeLabel(changedAt);
            if (!shown) { return ''; }
            var attr = function(v) { return String(v).replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
            return '<span class="mdb-time" data-changed-at="' + attr(changedAt) + '" title="' + attr(shown.title) + '">' + attr(shown.label) + '</span>';
        }
        /** The label of `changedAt` as an element. */
        function changeTimeElement(changedAt) {
            var holder = document.createElement('span');
            holder.innerHTML = changeTimeHtml(changedAt);
            return holder.firstChild;
        }
        /** Each label again, relative to now, when the reader comes back to the page: it keeps saying how long ago. */
        function refreshChangeTimes() {
            if (!docRoot) { return; }
            docRoot.querySelectorAll('.mdb-time[data-changed-at]').forEach(function(el) {
                var shown = mdbChangeTimeLabel(el.dataset.changedAt);
                if (shown && el.textContent !== shown.label) { el.textContent = shown.label; el.title = shown.title; }
            });
        }
        window.addEventListener('focus', refreshChangeTimes);
        document.addEventListener('visibilitychange', function() { if (!document.hidden) { refreshChangeTimes(); } });
        /**
         * An element's text with each time label read as the time it stands for,
         * so `**Answer (<time>):**` is recognised after its time was replaced.
         */
        function textWithTimes(el) {
            if (!el.querySelector || !el.querySelector('.mdb-time')) { return el.textContent || ''; }
            var copy = el.cloneNode(true);
            copy.querySelectorAll('.mdb-time').forEach(function(t) { t.textContent = t.dataset.changedAt || ''; });
            return copy.textContent || '';
        }
        /**
         * Replace each change time written in the review blocks under `root`
         * (comment headers, question headers, answer markers: inside a quote)
         * with its label. Code and labels already drawn are left alone.
         */
        function labelChangeTimes(root) {
            if (!root || typeof document.createTreeWalker !== 'function') { return; }
            var walker = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
            var found = [];
            for (var node = walker.nextNode(); node; node = walker.nextNode()) {
                MDB_CHANGE_TIMES.lastIndex = 0;
                if (!MDB_CHANGE_TIMES.test(node.nodeValue || '')) { continue; }
                var parent = node.parentNode;
                if (!parent || !parent.closest || !parent.closest('blockquote') || parent.closest('code, pre, textarea, .mdb-time, .mdb-editor')) { continue; }
                found.push(node);
            }
            found.forEach(function(text) {
                var value = text.nodeValue || '';
                var frag = document.createDocumentFragment();
                var last = 0;
                MDB_CHANGE_TIMES.lastIndex = 0;
                for (var m = MDB_CHANGE_TIMES.exec(value); m; m = MDB_CHANGE_TIMES.exec(value)) {
                    var label = changeTimeElement(m[0]);
                    if (!label) { continue; }
                    frag.appendChild(document.createTextNode(value.slice(last, m.index)));
                    frag.appendChild(label);
                    last = m.index + m[0].length;
                }
                if (last === 0) { return; }
                frag.appendChild(document.createTextNode(value.slice(last)));
                text.parentNode.replaceChild(frag, text);
            });
        }

        var reviewMarksRegistered = false;
        function registerReviewMarks() {
            if (reviewMarksRegistered || typeof marked === 'undefined' || typeof marked.use !== 'function') { return; }
            reviewMarksRegistered = true;
            function esc(text) {
                return String(text).replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
            }
            function icon(name, title) { return '<span class="codicon codicon-' + name + ' mdb-cm-icon" title="' + title + '"></span>'; }
            /** An attribution token: its authors and votes as written, its change time as a label. */
            function tokenHtml(raw) {
                if (!raw) { return ''; }
                var a = mdbAttribution(raw);
                if (!a || !a.changedAt) { return '<span class="mdb-rm-token">' + esc(raw) + '</span>'; }
                var rest = raw.split(a.changedAt).join('').replace(/\{@\s+/, '{@').replace(/\s+\}$/, '}');
                return (rest === '{@}' ? '' : '<span class="mdb-rm-token">' + esc(rest) + '</span>') + changeTimeHtml(a.changedAt);
            }
            /** `data-changed-at` for the time an attribution token records. */
            function timeAttr(raw) {
                var a = raw ? mdbAttribution(raw) : null;
                return a && a.changedAt ? ' data-changed-at="' + esc(a.changedAt) + '"' : '';
            }
            /**
             * A release change mark: the change in the change-mark colour, its change items as a small label, its
             * authors and time as any mark's; no accept / reject (the release records it, nobody decides it).
             */
            function releaseMarkHtml(token) {
                var items = token.changeItems || [];
                return '<span class="mdb-rm mdb-change-mark" data-kind="release-change" data-raw="' + esc(token.raw) + '" data-changes="' + esc(items.join(','))
                    + '"' + authorAttrs(token.authors) + voteAttrs(token.votes) + timeAttr(token.token) + ' title="Release change: ' + esc(items.join(', ')) + '">'
                    + renderMark.call(this, token)
                    + '<span class="mdb-change-items" title="The change items this change belongs to">' + esc(items.join(', ')) + '</span>'
                    + tokenHtml(token.token) + '</span>';
            }
            marked.use({ extensions: [{
                name: 'reviewMark',
                level: 'inline',
                start: function(src) { var i = src.search(/\{(\+\+|--|~~|==|>>)/); return i < 0 ? undefined : i; },
                tokenizer: function(src) {
                    // A release change mark (SOM §11.9.3): a change, its attribution token, then the change-item
                    // token `{#…}`. It records what a release changed: drawn as a change mark, never decided.
                    var plain = mdbCriticMark(src);
                    if (plain && (plain.kind === 'addition' || plain.kind === 'deletion' || plain.kind === 'substitution')) {
                        var attribution = mdbAttribution(src.slice(plain.raw.length));
                        var itemsAt = plain.raw.length + (attribution ? attribution.raw.length : 0);
                        var items = mdbChangeItems(src.slice(itemsAt));
                        if (items) {
                            var release = {
                                type: 'reviewMark', raw: src.slice(0, itemsAt) + items.raw, markRaw: plain.raw, kind: plain.kind, comment: '',
                                release: true, changeItems: items.items, token: attribution ? attribution.raw : '',
                                authors: attribution ? attribution.authors : [], votes: attribution ? attribution.votes : [],
                            };
                            release.textTokens = this.lexer.inlineTokens(plain.text);
                            if (plain.kind === 'substitution') { release.oldTokens = this.lexer.inlineTokens(plain.oldText); }
                            return release;
                        }
                    }
                    // A change takes its attribution token and its own comment (SOM
                    // §11.9.3) with it: they are drawn as one, each keeping its buttons.
                    var withComment = mdbChangeWithComment(src);
                    var m = withComment ? withComment.mark : mdbCriticMark(src);
                    if (!m) { return undefined; }
                    var raw = withComment ? withComment.raw : m.raw;
                    // The attribution token after it (§11.9.8): the mark's authors, or
                    // the attached comment's when the change carries one.
                    var after = mdbAttribution(src.slice(raw.length));
                    var token = { type: 'reviewMark', raw: raw + (after ? after.raw : ''), markRaw: m.raw, kind: m.kind, comment: m.comment || '', authors: [], votes: [] };
                    // The check-here comment mark (`{>> check here: <why> <<}`): its why, drawn after the badge.
                    var checkHere = m.kind === 'comment' && !m.quote ? MDB_CHECK_HERE_COMMENT.exec(m.text) : null;
                    if (checkHere) { token.checkHere = true; }
                    token.textTokens = this.lexer.inlineTokens(checkHere ? m.text.slice(checkHere[0].length) : m.text);
                    if (m.kind === 'substitution') { token.oldTokens = this.lexer.inlineTokens(m.oldText); }
                    if (m.quote) { token.quote = m.quote; }
                    if (withComment && withComment.comment) {
                        token.token = withComment.token;
                        var before = mdbAttribution(withComment.token);
                        token.authors = before ? before.authors : [];
                        token.votes = before ? before.votes : [];
                        token.attached = { raw: withComment.comment.raw, text: withComment.comment.text, authors: after ? after.authors : [], tokenAfter: after ? after.raw : '' };
                    } else if (after) {
                        token.token = after.raw;
                        token.authors = after.authors;
                        token.votes = after.votes;
                    }
                    if (m.kind === 'comment') { token.noteText = m.text; } else if (m.kind === 'highlight') { token.noteText = m.comment || ''; }
                    return token;
                },
                renderer: function(token) {
                    if (token.release) { return releaseMarkHtml.call(this, token); }
                    // Every mark is wrapped with its markup and the buttons that decide it
                    // (shown in edit mode): accept / reject (and comment) for a change,
                    // edit / remove for a comment. A change's own comment is a mark of
                    // its own inside the change's wrapper, with its own buttons.
                    var change = token.kind === 'addition' || token.kind === 'deletion' || token.kind === 'substitution';
                    var noteButtons = function(addComment) {
                        return '<button class="mdb-rm-btn mdb-rm-edit codicon codicon-edit" title="' + (addComment ? 'Add a comment' : 'Edit this comment') + '"></button>'
                            + '<button class="mdb-rm-btn mdb-rm-remove codicon codicon-trash" title="Remove this comment (the text stays)"></button>';
                    };
                    var buttons = change
                        ? '<button class="mdb-rm-btn mdb-rm-accept codicon codicon-check" title="Accept this change"></button>'
                            + '<button class="mdb-rm-btn mdb-rm-reject codicon codicon-close" title="Reject this change"></button>'
                            + (token.attached ? '' : '<button class="mdb-rm-btn mdb-rm-comment codicon codicon-comment" title="Comment on this change"></button>')
                        : noteButtons(token.kind === 'highlight' && !token.comment);
                    var attached = token.attached
                        ? tokenHtml(token.token)
                            + '<span class="mdb-rm" data-kind="note" data-raw="' + esc(token.attached.raw) + '"' + authorAttrs(token.attached.authors) + timeAttr(token.attached.tokenAfter) + '>'
                            + '<span class="mdb-cm mdb-cm-comment mdb-cm-change-comment" title="Comment on this change">' + icon('comment', 'Comment on this change')
                            + esc(token.attached.text) + '</span>' + viewButtons(token.attached.text, 'Comment on a change')
                            + '<span class="mdb-rm-actions">' + noteButtons(false) + '</span></span>'
                            + tokenHtml(token.attached.tokenAfter)
                        : '';
                    var ownToken = !token.attached ? tokenHtml(token.token) : '';
                    return '<span class="mdb-rm" data-kind="' + (change ? 'change' : 'note') + '" data-raw="' + esc(token.markRaw || token.raw) + '"' + authorAttrs(token.authors) + voteAttrs(token.votes) + timeAttr(token.token) + '>'
                        + renderMark.call(this, token) + (change ? '' : viewButtons(token.noteText || '', 'Comment'))
                        + '<span class="mdb-rm-actions">' + buttons + '</span>' + attached + ownToken + '</span>';
                },
            }, {
                // The older flag `___check here___`: drawn as the check-here comment mark's badge
                // (marked would make it bold italic text); the arrows step through both.
                name: 'checkHere',
                level: 'inline',
                start: function(src) { var i = src.search(/___\s*check here\s*___/i); return i < 0 ? undefined : i; },
                tokenizer: function(src) {
                    var m = MDB_CHECK_HERE.exec(src);
                    return m ? { type: 'checkHere', raw: m[0] } : undefined;
                },
                renderer: function() {
                    return '<span class="mdb-check-here" title="Marked: check here">' + icon('eye', 'Check here') + 'check here</span>';
                },
            }, {
                // The reading notation's fenced div (blocks.js mdbReadingDivToken): one token from the
                // opening fence to its closing fence; a stray closing fence is a token of its own.
                name: 'readingDiv',
                level: 'block',
                // Bounded to the current paragraph (blocks.js): an unbounded search makes the render quadratic.
                start: function(src) { return mdbReadingBlockStart(src); },
                tokenizer: function(src) { return mdbReadingDivToken(src, this.lexer); },
                renderer: function(token) {
                    if (token.stray) {
                        return '<p class="mdb-rd-stray" title="closing fence without an opening fence">:::</p>\n';
                    }
                    return readingDivHtml(token, this.parser.parse(token.tokens));
                },
            }, {
                // A bracketed span `[text]{.kind}`: before marked's link tokenizer (extensions run first).
                name: 'readingSpan',
                level: 'inline',
                start: function(src) {
                    var i = src.indexOf('[');
                    return i < 0 || src.indexOf(']{', i) < 0 ? undefined : i;
                },
                tokenizer: function(src) {
                    var m = mdbReadingSpan(src);
                    if (!m) { return undefined; }
                    return { type: 'readingSpan', raw: m.raw, text: m.text, kind: m.kind, classes: m.classes, id: m.id, attrs: m.attrs, tokens: this.lexer.inlineTokens(m.text) };
                },
                renderer: function(token) {
                    return readingSpanHtml(token.kind, token.attrs, this.parser.parseInline(token.tokens), token.text, '');
                },
            }, {
                // The citation shapes: `(-> ids)` backed by (trace), `(<- source)` / `(<~ source)` taken /
                // extrapolated from (provenance); a source with a path is linked.
                name: 'citation',
                level: 'inline',
                start: function(src) { var i = src.search(/\((->|<-|<~) /); return i < 0 ? undefined : i; },
                tokenizer: function(src) {
                    var m = mdbCitation(src);
                    if (!m) { return undefined; }
                    return { type: 'citation', raw: m.raw, arrow: m.arrow, content: m.content, kind: m.kind, tokens: this.lexer.inlineTokens(m.content) };
                },
                renderer: function(token) {
                    var inner = this.parser.parseInline(token.tokens);
                    // A source path (`file.md`, `file.md#ID`, a path with a slash) is linked through the link resolution.
                    if (token.arrow !== '->' && /^[^\s<>()]+$/.test(token.content) && /[./#]/.test(token.content)) {
                        inner = '<a href="' + esc(token.content) + '">' + esc(token.content) + '</a>';
                    }
                    var what = token.arrow === '->' ? 'backed by' : token.arrow === '<-' ? 'taken from' : 'extrapolated from';
                    return readingSpanHtml(token.kind, { label: what + ' ' + token.content }, '(' + esc(token.arrow) + ' ' + inner + ')', token.raw, what);
                },
            }] });
            /** `data-authors` (`|`-separated) and `data-agent` for the authors a mark names. */
            function authorAttrs(authors) {
                if (!authors || authors.length === 0) { return ''; }
                return ' data-authors="' + esc(authors.join('|')) + '"' + (authors.some(mdbIsAgentAuthor) ? ' data-agent="1"' : '');
            }
            /** `data-votes` for a base mark's votes (SOM §11.9.8): `+bob|-carol`. */
            function voteAttrs(votes) {
                if (!votes || votes.length === 0) { return ''; }
                return ' data-votes="' + esc(votes.map(function(v) { return (v.vote === 'reject' ? '-' : '+') + v.member; }).join('|')) + '"';
            }
            /** Overlay and preview-editor buttons for a comment longer than MDB_LONG_COMMENT. */
            function viewButtons(text, title) {
                return String(text || '').length > MDB_LONG_COMMENT ? mdViewButtonsHtml(text, title) : '';
            }
            /** The change a change comment quotes, and its outcome: `30 → 15 (accepted)`. */
            function quoteLabel(quote) {
                var change = quote.kind === 'substitution'
                    ? '<del>' + esc(quote.oldText) + '</del> → <ins>' + esc(quote.newText) + '</ins>'
                    : quote.kind === 'addition' ? '+ <ins>' + esc(quote.newText) + '</ins>' : '− <del>' + esc(quote.oldText) + '</del>';
                return change + (quote.outcome ? ' <span class="mdb-cm-outcome">(' + esc(quote.outcome) + ')</span>' : '') + ': ';
            }
            /** The mark itself: an icon and its text, styled by kind. */
            function renderMark(token) {
                var inner = this.parser.parseInline(token.textTokens);
                var note = token.comment
                    ? '<span class="mdb-cm mdb-cm-comment" title="Comment">' + icon('comment', 'Comment') + esc(token.comment) + '</span>' : '';
                switch (token.kind) {
                    case 'addition':
                        return '<ins class="mdb-cm mdb-cm-add" title="Added">' + icon('diff-added', 'Added') + inner + '</ins>';
                    case 'deletion':
                        return '<del class="mdb-cm mdb-cm-del" title="Removed">' + icon('diff-removed', 'Removed') + inner + '</del>';
                    case 'substitution':
                        return '<span class="mdb-cm mdb-cm-sub" title="Changed">' + icon('diff-modified', 'Changed')
                            + '<del>' + this.parser.parseInline(token.oldTokens) + '</del><ins>' + inner + '</ins></span>';
                    case 'highlight':
                        return '<mark class="mdb-cm mdb-cm-mark"' + (token.comment ? ' title="' + esc(token.comment) + '"' : '') + '>'
                            + icon('note', 'Annotated text') + inner + '</mark>' + note;
                    case 'comment':
                        if (token.quote) {
                            // A change comment standing alone (its change decided): the
                            // change it was about as a label, then the comment.
                            return '<span class="mdb-cm mdb-cm-comment mdb-cm-change-comment" title="Comment on a change">' + icon('comment', 'Comment on a change')
                                + '<span class="mdb-cm-quote">' + quoteLabel(token.quote) + '</span>' + inner + '</span>';
                        }
                        if (token.checkHere) {
                            // What especially needs the reviewer's eye: the badge the arrows step through, then the why.
                            return '<span class="mdb-cm mdb-cm-comment mdb-cm-check-here" title="Comment: check here">'
                                + '<span class="mdb-check-here" title="Marked: check here">' + icon('eye', 'Check here') + 'check here</span> ' + inner + '</span>';
                        }
                        return '<span class="mdb-cm mdb-cm-comment" title="Comment">' + icon('comment', 'Comment') + inner + '</span>';
                    default:
                        return '<span class="mdb-cm mdb-cm-comment" title="Comment">' + icon('comment', 'Comment') + inner + '</span>';
                }
            }
        }

        // ---- The reading notation: elements, modes, opening ----
        function readingEsc(text) {
            return String(text).replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
        }
        /** Plain text of written Markdown, for a key, a preview or a title. */
        function readingPlain(md) {
            // Emphasis markers go (at a word's edge only: `sbpa21_notes` keeps its underscore), and so do list,
            // quote and heading markers and link targets.
            return String(md || '').replace(/`+/g, '').replace(/\*{1,3}|~~/g, '').replace(/(^|[\s(])_{1,3}(?=\S)|(\S)_{1,3}(?=[\s.,;:!?)]|$)/gm, '$1$2')
                .replace(/^[ \t]*(?:[>#]+|[-+]|\d+\.)[ \t]+/gm, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
        }
        function readingKnown(kind) { return Object.prototype.hasOwnProperty.call(MDB_READING_KINDS, kind); }
        /** Count an element of `kind` and give it its key and open state. */
        function readingRegister(kind, text) {
            var name = kind || '(no kind)';
            readingCounts[name] = (readingCounts[name] || 0) + 1;
            var key = mdbReadingKey(kind, text, readingSeen);
            return { key: key, open: readingOpen[key] === true };
        }
        /** The HTML of a fenced div: the collapsed line, the tag that closes it again, the body. */
        function readingDivHtml(token, inner) {
            var kind = token.kind || '';
            var known = readingKnown(kind);
            var plain = readingPlain(token.text);
            var reg = readingRegister(kind, plain);
            var attrs = token.attrs || {};
            var label = attrs.label || '';
            var collapsible = known && MDB_READING_KINDS[kind].block.length > 1;
            var cls = 'mdb-rd' + (known ? '' : ' mdb-rd-unknown') + (token.unclosed ? ' mdb-rd-unclosed' : '') + (reg.open ? ' mdb-open' : '');
            var title = token.unclosed ? 'no closing fence' : (kind ? kind + (known ? ' — ' + MDB_READING_KINDS[kind].title : '') : 'a marked block without a kind');
            var preview = plain.length > 60 ? plain.slice(0, 60) + '…' : plain;
            var head = collapsible
                ? '<button class="mdb-rd-toggle" aria-expanded="' + (reg.open ? 'true' : 'false') + '"' + (label ? ' title="' + readingEsc(label) + '"' : '') + '>'
                    + '▸ <span class="mdb-rd-kind">' + readingEsc(label || kind) + '</span>' + (preview ? ' — <span class="mdb-rd-preview">' + readingEsc(preview) + '</span>' : '') + '</button>'
                    + '<button class="mdb-rd-tag" aria-expanded="true" title="Collapse this ' + readingEsc(kind) + (label ? ': ' + readingEsc(label) : '') + '">▾ ' + readingEsc(kind) + '</button>'
                : '';
            var source = kind === 'provenance' && attrs.source
                ? '<div class="mdb-rd-source">source: <a href="' + readingEsc(attrs.source) + '">' + readingEsc(attrs.source) + '</a></div>' : '';
            // A rejected block (RN-11): a small error marker with its reason on hover, its resolution buttons in the body.
            var error = '';
            var actions = '';
            if (kind === 'rejected') {
                var why = (attrs.reason || 'rejected') + (label ? ': ' + label : '') + (attrs.line ? ' (source line ' + attrs.line + ')' : '');
                error = '<span class="mdb-rd-error codicon codicon-error" title="' + readingEsc(why) + '"></span>';
                actions = '<div class="mdb-rejected-actions"></div>';
                title = why;
            }
            return '<div class="' + cls + '" data-kind="' + readingEsc(kind) + '" data-rkey="' + readingEsc(reg.key) + '" title="' + readingEsc(title) + '">'
                + error + head + '<div class="mdb-rd-body">' + source + inner + actions + '</div></div>\n';
        }
        /** The HTML of a span (or a citation): the marker, then the body. `what`: a citation's relation. */
        function readingSpanHtml(kind, attrs, innerHtml, text, what) {
            // The `linked` marker (SOM §11): where else the section stands, its entries' links followed like any link.
            if (kind === 'linked') { return '<span class="mdb-linked" title="Where else this section stands">' + innerHtml + '</span>'; }
            var known = readingKnown(kind);
            var reg = readingRegister(kind, readingPlain(text));
            var label = (attrs && attrs.label) || '';
            var collapsible = known && MDB_READING_KINDS[kind].span.length > 1;
            var hover = label || readingPlain(text);
            var marker = collapsible
                ? '<sup class="mdb-rs-marker" role="button" tabindex="0" aria-expanded="' + (reg.open ? 'true' : 'false') + '" title="' + readingEsc(hover) + '">†</sup>' : '';
            return '<span class="mdb-rs' + (known ? '' : ' mdb-rs-unknown') + (what ? ' mdb-citation' : '') + (reg.open ? ' mdb-open' : '')
                + '" data-kind="' + readingEsc(kind) + '" data-rkey="' + readingEsc(reg.key) + '" title="' + readingEsc(kind + (label ? ': ' + label : '')) + '">'
                + marker + '<span class="mdb-rs-body">' + innerHtml + '</span></span>';
        }
        /**
         * The reading classes of the content area: one per kind in a mode that
         * hides or styles something (`mdb-read-provenance-collapsed`,
         * `mdb-read-trace-marker`, `mdb-read-aside-dimmed`, `mdb-read-refs-compact`);
         * none for a shown kind or while Show all is on. Written as one attribute.
         */
        function readingClasses() {
            var out = [];
            Object.keys(MDB_READING_KINDS).forEach(function(kind) {
                var block = mdbReadingMode(readingModes, kind, false);
                var span = mdbReadingMode(readingModes, kind, true);
                if (block === 'compact') { out.push('mdb-read-' + kind + '-compact'); return; }
                if (readingAll) { return; }
                if (block === 'collapsed') { out.push('mdb-read-' + kind + '-collapsed'); }
                if (span !== 'shown') { out.push('mdb-read-' + kind + '-' + span); }
            });
            return out;
        }
        function applyReadingModes() {
            if (!contentArea) { return; }
            var keep = String(contentArea.className || '').split(/\s+/).filter(function(c) { return c && c.indexOf('mdb-read-') !== 0; });
            var next = keep.concat(readingClasses()).join(' ');
            if (next !== contentArea.className) { contentArea.className = next; }
            // The switch's own look, written only where it changes (a mode change writes one attribute).
            if (readAllBtn && readAllBtn.classList.contains('active') !== readingAll) {
                readAllBtn.classList.toggle('active', readingAll);
                readAllBtn.title = readingAll ? 'Back to the reading modes chosen for each kind' : 'Show all marked text (every kind in its fullest mode)';
                var icon = readAllBtn.querySelector('.codicon');
                if (icon) { icon.className = 'codicon ' + (readingAll ? 'codicon-eye-closed' : 'codicon-eye'); }
            }
        }
        /**
         * The reader chose `mode` for the blocks (`span` false) or spans of `kind`: one class on
         * the content area changes; the per-element choices of that kind are cleared.
         */
        function setReadingMode(kind, span, mode) {
            if (!readingKnown(kind)) { return; }
            var cur = readingModes[kind] || {};
            readingModes[kind] = span ? { block: cur.block, span: mode } : { block: mode, span: cur.span };
            postPanelSettings(false);
            var prefix = kind + '|';
            Object.keys(readingOpen).forEach(function(k) { if (k.indexOf(prefix) === 0) { delete readingOpen[k]; } });
            if (contentArea) {
                Array.prototype.forEach.call(contentArea.querySelectorAll((span ? '.mdb-rs' : '.mdb-rd') + '.mdb-open[data-kind="' + kind + '"]'), function(el) {
                    el.classList.remove('mdb-open');
                });
            }
            applyReadingModes();
        }
        /** The kinds popup: a row per kind the document holds (with its count), then the other kinds, then Reset. */
        function renderReadingKinds() {
            if (!readKindPop) { return; }
            var names = { shown: 'shown', collapsed: 'collapsed', marker: 'marker', dimmed: 'dimmed', compact: 'compact' };
            var select = function(kind, span) {
                var list = span ? MDB_READING_KINDS[kind].span : MDB_READING_KINDS[kind].block;
                var cur = mdbReadingMode(readingModes, kind, span);
                if (list.length < 2) { return '<span class="read-kind-fixed">' + names[list[0]] + '</span>'; }
                return '<select data-read-kind="' + kind + '" data-read-part="' + (span ? 'span' : 'block') + '" title="' + (span ? 'Inline (spans, citations)' : 'Blocks') + '">'
                    + list.map(function(m) { return '<option value="' + m + '"' + (m === cur ? ' selected' : '') + '>' + (span ? 'inline: ' : 'block: ') + names[m] + '</option>'; }).join('')
                    + '</select>';
            };
            var row = function(kind) {
                var count = readingCounts[kind] || 0;
                return '<div class="read-kind-row"><span class="read-kind-name" title="' + readingEsc(MDB_READING_KINDS[kind].title) + '">' + kind
                    + (count ? ' <span class="read-kind-count">' + count.toLocaleString('en-US') + '</span>' : '') + '</span>'
                    + select(kind, false) + (MDB_READING_KINDS[kind].block.length > 1 ? select(kind, true) : '') + '</div>';
            };
            var kinds = Object.keys(MDB_READING_KINDS);
            var present = kinds.filter(function(k) { return readingCounts[k]; });
            var other = kinds.filter(function(k) { return !readingCounts[k]; });
            var unknown = Object.keys(readingCounts).filter(function(k) { return !readingKnown(k) && readingCounts[k] > 0; });
            readKindPop.innerHTML = (present.length ? present.map(row).join('') : '<div class="nav-kind-head">No marked text in this document</div>')
                + (unknown.length ? '<div class="nav-kind-head" title="Kinds the browser does not know: always shown">Shown as they are</div>'
                    + unknown.map(function(k) { return '<div class="read-kind-row"><span class="read-kind-name">' + readingEsc(k) + ' <span class="read-kind-count">' + readingCounts[k].toLocaleString('en-US') + '</span></span><span class="read-kind-fixed">shown</span></div>'; }).join('') : '')
                + (other.length ? '<div class="nav-kind-head">Other kinds</div>' + other.map(row).join('') : '')
                + '<div class="read-kind-actions"><button class="read-kind-reset" data-read-reset="1" title="Every kind back to the notation\'s defaults">Reset to defaults</button></div>';
        }
        /** Whether a reading element hides something now: a collapsed block or a marker span of its kind, not opened. */
        function readingHides(el) {
            if (readingAll || el.classList.contains('mdb-open') || el.classList.contains('mdb-rd-unclosed')) { return false; }
            var kind = el.getAttribute('data-kind') || '';
            if (!readingKnown(kind)) { return false; }
            var mode = mdbReadingMode(readingModes, kind, el.classList.contains('mdb-rs'));
            return mode === 'collapsed' || mode === 'marker';
        }
        /** Open (`open` true) or close one reading element, keeping the choice by its key. */
        function setReadingOpen(el, open) {
            el.classList.toggle('mdb-open', open);
            var key = el.getAttribute('data-rkey');
            if (key) { readingOpen[key] = open; }
            Array.prototype.forEach.call(el.querySelectorAll(':scope > .mdb-rd-toggle, :scope > .mdb-rs-marker'), function(b) {
                b.setAttribute('aria-expanded', open ? 'true' : 'false');
            });
        }
        /** Open the reading elements around `target` that hide it; answers whether any was opened. O(depth). */
        function revealReading(target) {
            var opened = false;
            var el = target && target.closest ? target.closest('.mdb-rd, .mdb-rs') : null;
            while (el) {
                if (readingHides(el)) { setReadingOpen(el, true); opened = true; }
                el = el.parentElement ? el.parentElement.closest('.mdb-rd, .mdb-rs') : null;
            }
            return opened;
        }
        // ---- Rejected blocks (RN-11): their resolution buttons, the errors hint ----
        /** The opening line of rejected div `el` in the shown text, or -1: the k-th rejected fence of its block. */
        function rejectedOpenLine(el) {
            var wrapper = el.closest('.mdb-block');
            var block = wrapper && wrapper.__mdbBlock;
            if (!block) { return -1; }
            var k = Array.prototype.indexOf.call(wrapper.querySelectorAll('.mdb-rd[data-kind="rejected"]'), el);
            var opens = mdbRejectedOpens(shownLines(), block.startLine, block.endLine);
            return k >= 0 && k < opens.length ? opens[k] : -1;
        }
        /**
         * The blocks of a section copy (@SameAs) are marked read-only (`mdb-copy`: no edit, answer, proposed-answer
         * or mark controls); after the copy's `linked` marker stands its banner, "Copy of <holder> — edit it there",
         * with Go to the holder and Edit with the holder.
         */
        function decorateCopies(wrappers, blocks) {
            if (!shownCopies().length) { return; }
            wrappers.forEach(function(wrapper, i) {
                var block = blocks[i];
                var copy = block && copyAt(block.startLine);
                if (!copy) { return; }
                wrapper.classList.add('mdb-copy');
                if (copy.marker < block.startLine || copy.marker >= block.endLine) { return; }
                var banner = document.createElement('div');
                banner.className = 'mdb-copy-banner';
                banner.dataset.holderHref = copy.holderHref;
                banner.dataset.holderId = copy.holderId;
                banner.innerHTML = '<span class="codicon codicon-lock"></span> <span class="mdb-copy-text">Copy of <strong>' + escapeHtml(copy.holderId) + '</strong> — edit it there</span>'
                    + '<button class="mdb-copy-btn" data-copy-action="goto" title="Go to the section this one copies">'
                    + '<span class="codicon codicon-arrow-right"></span> Go to the holder</button>'
                    + '<button class="mdb-copy-btn" data-copy-action="edit" title="Edit the holder; saving writes it and refreshes this copy in one write">'
                    + '<span class="codicon codicon-edit"></span> Edit with the holder</button>';
                wrapper.insertAdjacentElement('afterend', banner);
            });
        }

        /** A holder to open for editing once its document is shown (Edit with the holder across files): its anchor. */
        var pendingHolderEdit = null;

        /** A banner button: go to the holder, or open the holder's section for editing (here, or in its document). */
        function onCopyAction(btn) {
            var banner = btn.closest('.mdb-copy-banner');
            var href = banner ? banner.dataset.holderHref || '' : '';
            if (!href) { return; }
            var hash = href.indexOf('#');
            var anchor = hash >= 0 ? decodeURIComponent(href.slice(hash + 1)) : '';
            var here = hash === 0;
            if (btn.dataset.copyAction === 'edit') {
                if (here) { openHolderEditor(anchor, btn); return; }
                pendingHolderEdit = anchor || null;
            }
            if (here || !mdbCan('navigation')) {
                if (anchor) { scrollToAnchor(anchor, true); }
                return;
            }
            vscode.postMessage({ type: 'navigateLink', href: href, filePath: currentFilePath, position: readingPosition() });
        }

        /** The document reached `anchor`: a holder waiting to be edited there opens now. */
        function anchorReached(anchor) {
            if (!pendingHolderEdit || pendingHolderEdit !== anchor) { return; }
            pendingHolderEdit = null;
            openHolderEditor(anchor, null);
        }

        /**
         * Open the section under the heading anchored `anchor` for editing, its heading kept: Save posts
         * `editHolder`, and the host writes the holder and refreshes its copies in one staged write
         * (tomspecs :spec-derive-fields); nothing in between is shown.
         */
        function openHolderEditor(anchor, trigger) {
            var lines = shownLines();
            var heading = mdbHeadingWithAnchor(lines, anchor);
            if (heading < 0) { return false; }
            var end = mdbSectionEnd(lines, heading);
            var start = heading + 1;
            var range = mapRange(start, end);
            var wrapper = null;
            for (var i = 0; i < shownBlocks.length; i++) {
                if (shownBlocks[i].startLine === heading) { wrapper = shownWrappers[i]; break; }
            }
            var place = wrapper || headingElementWithAnchor(anchor);
            if (!place) { return false; }
            scrollToAnchor(anchor, true);
            var expected = lines.slice(start, end).join('\n');
            openEditor(trigger || document.createElement('span'), place, expected, function(value) {
                if (!range) { return { hold: 'These lines hold converted line breaks: turn CR/LF off to edit the holder.' }; }
                if (value === expected) { return null; }
                return { run: function() {
                    restoreScrollTop = contentArea.scrollTop;
                    beginBusy('Saving the holder and its copies…');
                    vscode.postMessage({
                        type: 'editHolder', filePath: currentFilePath, anchor: anchor,
                        startLine: range.start, endLine: range.end, expected: expected, replacement: value,
                    });
                } };
            });
            return true;
        }

        /** The heading element holding `<a id="anchor">`, when no block wraps it. */
        function headingElementWithAnchor(anchor) {
            var el = document.getElementById(anchor);
            return el ? el.closest('h1, h2, h3, h4, h5, h6, .heading7, .heading8, .heading9, [class^="heading"]') || el : null;
        }

        /** Each rejected div of the new blocks gets the buttons of the choices its text allows (DI-8). */
        function decorateRejected(wrappers, blocks) {
            var lines = null;
            wrappers.forEach(function(wrapper, i) {
                var divs = wrapper.querySelectorAll('.mdb-rd[data-kind="rejected"]');
                if (divs.length === 0 || !blocks[i]) { return; }
                lines = lines || shownLines();
                var opens = mdbRejectedOpens(lines, blocks[i].startLine, blocks[i].endLine);
                var editable = blockEditable(blocks[i]);
                Array.prototype.forEach.call(divs, function(div, k) {
                    var bar = div.querySelector(':scope > .mdb-rd-body > .mdb-rejected-actions');
                    if (!bar) { return; }
                    var choices = k < opens.length ? mdbRejectedChoices(lines, opens[k]) : [];
                    bar.innerHTML = choices.map(function(c) {
                        return '<button class="mdb-rejected-btn" data-choice="' + readingEsc(c.id) + '"' + (editable ? '' : ' disabled title="' + (copyAt(blocks[i].startLine) ? 'A copy of another section: edit it with its holder' : 'This block cannot be edited here (CR/LF view)') + '"') + '>'
                            + readingEsc(c.label) + '</button>';
                    }).join('');
                });
            });
        }
        /** A resolution button: its choice written as an ordinary edit of the source. */
        function resolveRejected(btn) {
            var div = btn.closest('.mdb-rd[data-kind="rejected"]');
            var open = div ? rejectedOpenLine(div) : -1;
            if (open < 0) { return; }
            var edit = mdbResolveRejected(shownLines(), open, btn.dataset.choice);
            if (edit) { postEdit(edit); }
        }
        var errorHint = document.getElementById('errorHint');
        var errorHintShownAt = 0;
        var errorHintDismissed = '';    // the file whose hint the reader scrolled away
        /** The hint "the document has n errors" at the top, while the document holds any and the reader has not scrolled. */
        function updateErrorHint() {
            if (!errorHint || !contentArea) { return; }
            var n = contentArea.querySelectorAll('.mdb-rd[data-kind="rejected"]').length;
            var show = n > 0 && errorHintDismissed !== currentFilePath;
            if (show && errorHint.hidden) { errorHintShownAt = Date.now(); }
            errorHint.hidden = !show;
            if (show) { errorHint.textContent = 'The document has ' + n + (n === 1 ? ' error' : ' errors') + ' — click to go to the first'; }
        }
        function dismissErrorHint() {
            if (!errorHint || errorHint.hidden) { return; }
            errorHint.hidden = true;
            errorHintDismissed = currentFilePath;
        }
        if (errorHint) {
            errorHint.addEventListener('click', function() {
                var first = contentArea.querySelector('.mdb-rd[data-kind="rejected"]');
                dismissErrorHint();
                if (!first) { return; }
                setReadingOpen(first, true);
                jumpWithinDocument(first, first.closest('.mdb-block') || first, first);
            });
        }
        if (contentArea) {
            // Scrolling the document puts the hint away; the scroll a render makes itself does not.
            contentArea.addEventListener('scroll', function() {
                if (errorHint && !errorHint.hidden && Date.now() - errorHintShownAt > 400) { dismissErrorHint(); }
            });
        }

        /** A click or a key on a toggle, a tag or a marker opens or closes its element; answers whether it was one. */
        function onReadingToggle(t) {
            var btn = t.closest('.mdb-rd-toggle, .mdb-rd-tag, .mdb-rs-marker');
            if (!btn) { return false; }
            var el = btn.parentElement;
            if (!el || !el.classList) { return false; }
            setReadingOpen(el, !el.classList.contains('mdb-open'));
            return true;
        }

        /** marked's options: its defaults (GFM: tables, strikethrough, ...) plus `breaks` for CR/LF. */
        function markedOptions() {
            registerReviewMarks();
            var base = (typeof marked !== 'undefined' && marked.defaults) ? marked.defaults : {};
            return Object.assign({}, base, { breaks: crlfMode });
        }

        function shownLines() {
            if (!shownLinesCache) { shownLinesCache = shownText.replace(/\r\n|\r/g, '\n').split('\n'); }
            return shownLinesCache;
        }

        /**
         * The render pieces of `text`: one per group of tokens (an html run that
         * opens an element is one group), each with its HTML and its block
         * (null for pieces with no source lines, e.g. whitespace). Line numbers
         * are shifted by `lineOffset` (a region rendered on its own).
         */
        /**
         * Lexing is marked's `lex()` in two phases, so a document lexed in parts reads
         * as one: the block phase of every part first (it collects the link
         * definitions), then each part's inline content with the definitions of all
         * parts — a reference link may use a definition of another part.
         */
        /** The block phase of `text`: a lexer holding its block tokens, its inline content queued, its definitions. */
        function lexBlocks(text) {
            var lexer = new marked.Lexer(markedOptions());
            lexer.blockTokens(String(text || '').replace(/\r\n|\r/g, '\n'), lexer.tokens);
            return lexer;
        }

        /** Add the definitions of `from` that `into` lacks: the first definition of a label wins, as in marked. */
        function mergeLinks(into, from) {
            Object.keys(from || {}).forEach(function(key) { if (!Object.prototype.hasOwnProperty.call(into, key)) { into[key] = from[key]; } });
            return into;
        }

        /**
         * The inline phase of a part lexed by lexBlocks, with `links` (every part's definitions), and its blocks
         * mapped to file lines (`text` from line `lineOffset` on).
         */
        function finishLex(lexer, links, text, lineOffset) {
            lexer.tokens.links = links;
            for (var q = 0; q < lexer.inlineQueue.length; q++) {
                lexer.inlineTokens(lexer.inlineQueue[q].src, lexer.inlineQueue[q].tokens);
            }
            lexer.inlineQueue = [];
            var tokens = lexer.tokens;
            var byIndex = {};
            mdbBlocks(text || '', tokens).forEach(function(b) {
                b.startLine += lineOffset;
                b.endLine += lineOffset;
                byIndex[b.index] = b;
            });
            return { tokens: tokens, byIndex: byIndex };
        }

        /** The render pieces of a lexed part (see buildPieces). */
        function parsePart(lexed, links) {
            var options = markedOptions();
            var tokens = lexed.tokens;
            var byIndex = lexed.byIndex;
            var pieces = [];
            mdbGroups(tokens).forEach(function(range) {
                var group = tokens.slice(range[0], range[1] + 1);
                group.links = links;
                var html = marked.parser(group, options);
                var first = null;
                var last = null;
                for (var i = range[0]; i <= range[1]; i++) {
                    if (byIndex[i]) { first = first || byIndex[i]; last = byIndex[i]; }
                }
                var block = !first ? null : (range[0] === range[1] ? first : {
                    index: first.index, type: 'group', startLine: first.startLine, endLine: last.endLine, editable: false,
                });
                // A reviewer comment block (`> ⬆️ ...`): edited as a comment, not as raw source.
                if (block && range[0] === range[1] && tokens[range[0]].type === 'blockquote'
                    && mdbIsCommentLine(String(tokens[range[0]].raw || '').replace(/^\n+/, '').split('\n')[0])) {
                    block.comment = true;
                }
                pieces.push({ html: html, block: block, hasHtml: group.some(function(tk) { return tk.type === 'html'; }) });
            });
            return pieces;
        }

        /**
         * The render pieces of `text`: one per group of tokens (an html run that
         * opens an element is one group), each with its HTML and its block
         * (null for pieces with no source lines, e.g. whitespace). Line numbers
         * are shifted by `lineOffset` (a region rendered on its own).
         */
        function buildPieces(text, lineOffset) {
            // In parts too (a live trail's tail can grow large): every part's block phase first, then the inline
            // phase with the region's definitions and the document's (a link may use one outside the region).
            var parts = lexParts(text || '');
            var lexers = parts.map(function(part) { return lexBlocks(part.text); });
            var own = {};
            lexers.forEach(function(lexer) { mergeLinks(own, lexer.tokens.links); });
            var links = mergeLinks(Object.assign({}, own), shownLinks);
            var pieces = [];
            lexers.forEach(function(lexer, i) {
                Array.prototype.push.apply(pieces, parsePart(finishLex(lexer, links, parts[i].text, lineOffset + parts[i].startLine), links));
            });
            return { pieces: pieces, links: own };
        }

        /** The size from which a document is rendered in short tasks: LARGE_DOC_CHARS, or a test's own (`window.__mdbLargeDocChars`). */
        function largeDocChars() {
            return typeof window.__mdbLargeDocChars === 'number' ? window.__mdbLargeDocChars : LARGE_DOC_CHARS;
        }

        /** The part size: LEX_PART_CHARS, or a test's own (`window.__mdbLexPartChars`). */
        function lexPartChars() {
            return typeof window.__mdbLexPartChars === 'number' ? window.__mdbLexPartChars : LEX_PART_CHARS;
        }

        /**
         * `text` in the parts it is lexed in: one part up to the part size, else split (mdbSplitForLexing). Every
         * part but the last is lexed with the newline that joins it to the next (`text` of a part is its lines
         * only), so each block keeps the raw text it has in the whole document — an HTML block, a list, a
         * paragraph takes the blank line after it.
         */
        function lexParts(text) {
            var chars = lexPartChars();
            var parts = text.length > chars ? mdbSplitForLexing(text, chars) : [{ startLine: 0, text: text }];
            return parts.map(function(part, i) {
                return { startLine: part.startLine, text: i < parts.length - 1 ? part.text + '\n' : part.text };
            });
        }

        /** Turn pieces into DOM nodes in a detached holder; returns the holder and the wrappers made. */
        // The edit / insert controls are part of every editable block's markup
        // and shown by the body's `mdb-edit-mode` class, so switching edit mode
        // touches no block; their clicks are handled by one delegated listener.
        var BLOCK_ACTIONS_HTML = '<div class="mdb-block-actions">'
            + '<button class="mdb-inline-btn mdb-edit-btn codicon codicon-edit" title="Edit this paragraph (source, with the blank line before it)"></button>'
            + '<button class="mdb-inline-btn mdb-insert-btn codicon codicon-add" title="Insert text at the end of this paragraph"></button>'
            + '<button class="mdb-inline-btn mdb-comment-btn codicon codicon-comment-discussion" title="Add a review comment after this paragraph"></button>'
            + '</div>';
        /** A comment block is reopened with its own button; another comment may follow it. */
        var COMMENT_ACTIONS_HTML = '<div class="mdb-block-actions">'
            + '<button class="mdb-inline-btn mdb-comment-btn codicon codicon-comment-discussion" title="Add another review comment after this one"></button>'
            + '<button class="mdb-inline-btn mdb-comment-remove-btn codicon codicon-trash" title="Remove this comment"></button>'
            + '</div>';
        /** Rendered HTML that may hold a section reference or a plain-text .md path. */
        var LINKABLE_HTML = /[A-Z0-9][ \t]*&gt;[ \t]*[A-Z]|\.md(?![\w/-])/i;
        /** Rendered HTML that may hold a single section id (an upper-case run of five or more; mdbSectionRefs decides). */
        var SINGLE_ID_HTML = /[A-Z][A-Z0-9-]{4,}/;
        /** Rendered HTML that may hold a todo id (vscimpb207; checked only when the document names any). */
        var TODO_ID_HTML = /[A-Za-z0-9]_[A-Za-z0-9]/;

        function piecesToNodes(pieces) {
            var holder = document.createElement('div');
            holder.innerHTML = pieces.map(function(p) {
                if (!p.block) { return p.html; }
                // With CR/LF on, a block holding converted line breaks is not the file's text.
                var editable = blockEditable(p.block);
                var buttons = !editable ? '' : p.block.comment ? COMMENT_ACTIONS_HTML : p.block.editable ? BLOCK_ACTIONS_HTML : '';
                return '<div class="mdb-block">' + p.html + buttons + '</div>';
            }).join('');
            var wrappers = [];
            var blocks = [];
            var linkables = [];
            var k = 0;
            Array.prototype.forEach.call(holder.children, function(el) {
                if (el.classList && el.classList.contains('mdb-block')) {
                    while (k < pieces.length && !pieces[k].block) { k++; }
                    el.__mdbBlock = pieces[k].block;
                    wrappers.push(el);
                    blocks.push(pieces[k].block);
                    if (LINKABLE_HTML.test(pieces[k].html) || SINGLE_ID_HTML.test(pieces[k].html) || (docTodoIds && TODO_ID_HTML.test(pieces[k].html))) { linkables.push(el); }
                    k++;
                }
            });
            return { holder: holder, wrappers: wrappers, blocks: blocks, linkables: linkables };
        }

        /** Everything a freshly built set of nodes needs before it is shown. */
        function processNodes(nodes, ctx) {
            var headingsBefore = ctx.headings.length;
            enhanceHeadings(nodes.holder, ctx.headings);
            enhanceTables(nodes.holder, ctx, headingsBefore);
            assignFoldKeys(nodes.holder, ctx.foldSeen);
            decorateWrappers(nodes.wrappers, nodes.blocks);
            decorateRejected(nodes.wrappers, nodes.blocks);
            decorateCopies(nodes.wrappers, nodes.blocks);
            Array.prototype.push.apply(ctx.linkables, nodes.linkables);
            // A patch (patchAfterSave) builds into its own context: its anchored rows join the shown ones.
            if (shownCtx && ctx !== shownCtx && shownCtx.idRows) { Array.prototype.push.apply(shownCtx.idRows, ctx.idRows); }
        }

        function newDocRoot() {
            var el = document.createElement('div');
            el.className = 'mdb-doc';
            return el;
        }

        /** Put `fresh` in place of the shown document (or of an error / empty state). */
        function showDocRoot(fresh) {
            if (docRoot.parentNode === contentArea) {
                contentArea.replaceChild(fresh, docRoot);
            } else {
                contentArea.textContent = '';
                contentArea.appendChild(fresh);
            }
            docRoot = fresh;
        }

        /**
         * Run `tasks` in order. Sliced: in tasks of their own, yielding to the
         * event loop whenever TASK_BUDGET_MS has passed; a newer render (another
         * generation) stops them. Not sliced: all at once (small documents).
         */
        function runTasks(tasks, gen, sliced, onError) {
            var i = 0;
            function run() {
                if (gen !== renderGen) { return; }
                var started = Date.now();
                try {
                    while (i < tasks.length) {
                        tasks[i++]();
                        if (sliced && i < tasks.length && Date.now() - started > TASK_BUDGET_MS) {
                            setTimeout(run, 0);
                            return;
                        }
                    }
                } catch (err) {
                    onError(err);
                }
            }
            if (sliced) { setTimeout(run, 0); } else { run(); }
        }

        /**
         * Render `text`: lex it in parts, parse the parts, build the blocks
         * off-DOM in batches and group them into sections, then show the result
         * by swapping one element. A large document does all of it in short
         * tasks (runTasks), so the window stays responsive; `done` runs after
         * the swap (folding, indentation, scroll position).
         */
        function renderDocument(text, done) {
            var gen = ++renderGen;
            // The reading elements are counted and keyed again as the render registers them.
            readingSeen = {};
            readingCounts = {};
            shownLinks = {};
            shownCtx = null;
            if (typeof marked === 'undefined' || !marked.lexer || !marked.parser) {
                var plain = newDocRoot();
                plain.innerHTML = '<pre>' + escapeHtml(text || '') + '</pre>';
                showDocRoot(plain);
                shownBlocks = [];
                shownWrappers = [];
                done();
                return;
            }
            var big = (text || '').length > largeDocChars();
            var parts = lexParts(text || '');
            var lexed = [];
            var links = {};
            var pieces = [];
            var frag = document.createDocumentFragment();
            var blocks = [];
            var wrappers = [];
            var sections = [];
            var section = null;
            var ctx = { foldSeen: {}, headings: [], linkables: [], idRows: [] };
            var tasks = [];
            var progress = function(label, at, of) {
                if (filePathEl && big) { filePathEl.setAttribute('data-progress', label + ' ' + Math.round(100 * at / of) + '%'); }
            };
            // The block phase of every part (it collects the definitions), then each part's inline phase and its
            // parse with the definitions of all parts.
            parts.forEach(function(part, i) {
                tasks.push(function() {
                    var lexer = lexBlocks(part.text);
                    lexed.push(lexer);
                    mergeLinks(links, lexer.tokens.links);
                    progress('Reading', i + 1, parts.length);
                });
            });
            parts.forEach(function(part, i) {
                tasks.push(function() {
                    Array.prototype.push.apply(pieces, parsePart(finishLex(lexed[i], links, part.text, part.startLine), links));
                    lexed[i] = null;
                });
            });
            tasks.push(function() {
                shownLinks = links;
                for (var at = 0; at < pieces.length; at += RENDER_BATCH) {
                    tasks.push(buildBatch.bind(null, at));
                }
                tasks.push(finish);
            });
            function buildBatch(at) {
                var nodes = piecesToNodes(pieces.slice(at, at + RENDER_BATCH));
                processNodes(nodes, ctx);
                Array.prototype.push.apply(wrappers, nodes.wrappers);
                Array.prototype.push.apply(blocks, nodes.blocks);
                while (nodes.holder.firstChild) {
                    if (!section || section.childNodes.length >= SECTION_BLOCKS) {
                        section = document.createElement('div');
                        section.className = 'mdb-section';
                        section.__mdbEstimate = 0;
                        sections.push(section);
                        frag.appendChild(section);
                    }
                    var el = nodes.holder.firstChild;
                    var b = el.__mdbBlock;
                    // A rough height until the section is first laid out (`auto` then keeps the real one).
                    section.__mdbEstimate += b ? 22 * (b.endLine - b.startLine) + 16 : 0;
                    section.appendChild(el);
                }
                progress('Rendering', at + RENDER_BATCH, pieces.length);
            }
            function finish() {
                if (filePathEl) { filePathEl.removeAttribute('data-progress'); }
                sections.forEach(function(s) { s.style.containIntrinsicSize = 'auto ' + Math.max(40, s.__mdbEstimate) + 'px'; });
                shownBlocks = blocks;
                shownWrappers = wrappers;
                shownCtx = ctx;
                indexHeadings(ctx.headings, ctx.idRows);
                linkify(ctx.linkables);
                var fresh = newDocRoot();
                fresh.classList.toggle('mdb-large', big);
                fresh.appendChild(frag);
                showDocRoot(fresh);
                contentArea.removeAttribute('aria-busy');
                hideLinkPopup();
                search.texts = null;
                observeSections(fresh);
                done();
                scheduleLinePos();
            }
            contentArea.setAttribute('aria-busy', 'true');
            runTasks(tasks, gen, big, function(err) {
                contentArea.removeAttribute('aria-busy');
                contentArea.innerHTML = '<div class="empty-state error-state"><div>' + escapeHtml(String(err)) + '</div></div>';
            });
        }

        // ---- Sections near the view stay rendered ----
        // content-visibility:auto drops a section's rendering when it leaves the
        // view, so scrolling back to it waited again. The sections within two
        // screens of the view are kept rendered (`mdb-near`), and so are the last
        // NEAR_KEEP sections that left that range, so the pages around the
        // reader — ahead and behind — are ready before they are scrolled to.
        var NEAR_KEEP = 12;
        var sectionObserver = null;
        var nearLeft = [];

        /**
         * Live mode, the file grew at its end (a live trail being written): render
         * only the tail instead of the whole document, so the window is not busy
         * with a full render every second. The region starts at the last block
         * (it may have grown) — after it when it is a heading — and must stand on
         * its own: everything before it unchanged, a blank line or a heading
         * before it. An HTML group (`<details>` of a tool result) is a block like
         * any other: it starts outside open HTML, or the block before it would
         * have taken it in. Anything else (text cut at the start, a change
         * further up, a replaced block holding a heading, a render still running,
         * CR/LF on) answers false and the caller renders the whole document.
         */
        function appendRender(text) {
            if (crlfMode || typeof marked === 'undefined' || !shownCtx || !shownBlocks.length) { return false; }
            if (contentArea.hasAttribute('aria-busy') || docRoot.parentNode !== contentArea) { return false; }
            if (text.length <= shownText.length) { return false; }
            var lastIndex = shownBlocks.length - 1;
            var last = shownBlocks[lastIndex];
            var from = last.type === 'heading' ? shownBlocks.length : lastIndex;
            // A replaced block must hold no heading: its fold key and heading entry would be counted twice.
            var replaced = from < shownBlocks.length ? shownWrappers[from] : null;
            if (replaced && (headingIn(replaced) || replaced.querySelector('.md-heading-meta'))) { return false; }
            var startLine = from < shownBlocks.length ? last.startLine : last.endLine;
            var oldLines = shownLines();
            var newLines = text.replace(/\r\n|\r/g, '\n').split('\n');
            if (newLines.length < startLine) { return false; }
            for (var i = 0; i < startLine; i++) { if (newLines[i] !== oldLines[i]) { return false; } }
            var before = newLines[startLine - 1];
            if (startLine > 0 && !(before.trim() === '' || /^ {0,3}#{1,6}(\s|$)/.test(before))) { return false; }
            var built = buildPieces(newLines.slice(startLine).join('\n'), startLine);
            var nodes = piecesToNodes(built.pieces);
            processNodes(nodes, shownCtx);
            // The replaced last block (not a heading, so no fold key to give back) and anything after it go.
            var lastSection = null;
            if (replaced) {
                var old = replaced;
                lastSection = old.parentNode;
                for (var n = old; n;) { var next = n.nextSibling; lastSection.removeChild(n); n = next; }
                shownBlocks.length = from;
                shownWrappers.length = from;
            } else {
                lastSection = docRoot.lastElementChild;
            }
            var hidden = !!anyFolded();
            while (nodes.holder.firstChild) {
                if (!lastSection || lastSection.childNodes.length >= SECTION_BLOCKS) {
                    lastSection = document.createElement('div');
                    lastSection.className = 'mdb-section';
                    docRoot.appendChild(lastSection);
                    if (sectionObserver) { sectionObserver.observe(lastSection); }
                }
                lastSection.appendChild(nodes.holder.firstChild);
            }
            Array.prototype.push.apply(shownBlocks, nodes.blocks);
            Array.prototype.push.apply(shownWrappers, nodes.wrappers);
            Object.assign(shownLinks, built.links || {});
            shownText = text;
            shownLinesCache = null;
            indexHeadings(shownCtx.headings, shownCtx.idRows);
            linkify(nodes.linkables);
            search.texts = null;
            if (hidden) { applyFolding(); } else { refreshFoldControls(); }
            if (indentOn) { applyIndent(); }
            scheduleLinePos();
            return true;
        }

        function observeSections(root) {
            if (sectionObserver) { sectionObserver.disconnect(); sectionObserver = null; }
            nearLeft = [];
            if (!root.classList.contains('mdb-large') || typeof IntersectionObserver === 'undefined') { return; }
            sectionObserver = new IntersectionObserver(function(entries) {
                entries.forEach(function(e) {
                    var s = e.target;
                    s.__mdbInRange = e.isIntersecting;
                    if (e.isIntersecting) {
                        s.classList.add('mdb-near');
                        var i = nearLeft.indexOf(s);
                        if (i >= 0) { nearLeft.splice(i, 1); }
                    } else if (s.classList.contains('mdb-near') && nearLeft.indexOf(s) < 0) {
                        nearLeft.push(s);
                    }
                });
                while (nearLeft.length > NEAR_KEEP) {
                    var old = nearLeft.shift();
                    if (!old.__mdbInRange) { old.classList.remove('mdb-near'); }
                }
                // A section just laid out turns an estimated line into an exact one.
                scheduleLinePos();
            }, { root: contentArea, rootMargin: '200% 0px 200% 0px' });
            Array.prototype.forEach.call(root.children, function(s) { sectionObserver.observe(s); });
        }

        // ---- Where the reader is: line X / N ----
        var linePosQueued = false;

        function scheduleLinePos() {
            if (linePosQueued || !linePosEl) { return; }
            linePosQueued = true;
            requestAnimationFrame(function() {
                linePosQueued = false;
                updateLinePos();
            });
        }

        function updateLinePos() {
            if (!linePosEl) { return; }
            linePosEl.textContent = '';
            if (!shownText || !document.elementFromPoint || contentArea.getAttribute('aria-busy') === 'true') { return; }
            var total = shownLines().length;
            var r = contentArea.getBoundingClientRect();
            var top = topVisibleElement();
            if (top && top.__mdbBlock) {
                linePosEl.textContent = 'Line ' + (top.__mdbBlock.startLine + 1) + ' / ' + total;
                return;
            }
            // A section not laid out yet: interpolate between its first and last line.
            var hit = document.elementFromPoint(r.left + r.width / 2, r.top + 8);
            var section = hit && hit.closest ? hit.closest('.mdb-section') : null;
            var first = section && section.firstElementChild && section.firstElementChild.__mdbBlock;
            var last = section && section.lastElementChild && section.lastElementChild.__mdbBlock;
            if (first && last) {
                var sr = section.getBoundingClientRect();
                var frac = sr.height ? Math.min(1, Math.max(0, (r.top - sr.top) / sr.height)) : 0;
                linePosEl.textContent = '≈ Line ' + (Math.round(first.startLine + frac * (last.endLine - first.startLine)) + 1) + ' / ' + total;
            }
        }

        if (contentArea) { contentArea.addEventListener('scroll', scheduleLinePos, { passive: true }); }

        /** Whether `el` is one of the document's top-level elements (a block, in its section). */
        function isTopElement(el) {
            return !!(el && el.parentNode && el.parentNode.classList && el.parentNode.classList.contains('mdb-section'));
        }

        /** The top-level element `node` is in, or null. */
        function topElementOf(node) {
            while (node && !isTopElement(node)) { node = node.parentNode; }
            return node || null;
        }

        /** The document's top-level elements, in order, across its sections. */
        function topElements() {
            return Array.prototype.slice.call(docRoot.querySelectorAll(':scope > .mdb-section > *'));
        }

        /**
         * After our own save: apply the edit to the shown text and re-render only
         * the region it touched (the edited block and the one before it, which
         * an edit may merge into), instead of the whole document. Returns false
         * when the edit cannot be patched in place (it adds a heading, a fence
         * or html, or CR/LF is on) — the full render that follows then applies.
         */
        function patchAfterSave(edit) {
            if (crlfMode || typeof marked === 'undefined') { return false; }
            // A heading, a code fence, a reading fence (one changes where every later div ends) or html: render in full.
            if (/^ {0,3}(#|`{3}|~{3}|:{3})|<[a-zA-Z/!]/m.test(edit.replacement)) { return false; }
            var lines = shownLines().slice();
            var eol = shownText.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
            var newPart = edit.replacement.replace(/\r\n|\r/g, '\n').split('\n');
            var delta = newPart.length - (edit.endLine - edit.startLine);
            // The blocks the edit touches, and the one before them.
            var first = -1;
            var last = -1;
            for (var i = 0; i < shownBlocks.length; i++) {
                var b = shownBlocks[i];
                if (b.endLine > edit.startLine && b.startLine < Math.max(edit.endLine, edit.startLine + 1)) {
                    if (first < 0) { first = i; }
                    last = i;
                }
            }
            if (first < 0) { return false; }
            if (shownBlocks.slice(first, last + 1).some(function(bl) { return bl.type === 'group' || bl.type === 'heading'; })) { return false; }
            var from = first > 0 && shownBlocks[first - 1].type !== 'group' && shownBlocks[first - 1].type !== 'heading' ? first - 1 : first;
            var regionStart = Math.min(shownBlocks[from].startLine, edit.startLine);
            var regionEnd = Math.max(shownBlocks[last].endLine, edit.endLine) + delta;
            Array.prototype.splice.apply(lines, [edit.startLine, edit.endLine - edit.startLine].concat(newPart));
            // The region must stand on its own: blank lines (or the document's
            // ends) on both sides, so lexing it alone reads it as in context.
            // An ATX heading is one line and ends whatever is before it, so it
            // bounds a region as well as a blank line does.
            var bounds = function(l) { return l === undefined || l.trim() === '' || /^ {0,3}#{1,6}(\s|$)/.test(l); };
            if (!bounds(lines[regionStart - 1]) || !bounds(lines[regionEnd])) { return false; }
            var region = lines.slice(regionStart, regionEnd).join('\n');
            // The region's reading elements are counted again (the old ones taken off below) and keyed from it.
            var seenBefore = readingSeen;
            readingSeen = {};
            var built = buildPieces(region, regionStart);
            readingSeen = seenBefore;
            if (built.pieces.some(function(p) { return p.hasHtml || (p.block && (p.block.type === 'heading' || p.block.type === 'group')); })) { return false; }
            // Swap the old wrappers (and anything between them) for the new nodes.
            var oldFirst = shownWrappers[from];
            var oldLast = shownWrappers[last];
            // A region across two sections is rendered again in full.
            if (oldFirst.parentNode !== oldLast.parentNode) { return false; }
            var nodes = piecesToNodes(built.pieces);
            // The new blocks are decorated from the new text: an answer just
            // written must read as answered.
            shownText = lines.join(eol);
            shownLinesCache = null;
            var ctx = { foldSeen: {}, headings: [], linkables: [], idRows: [] };
            processNodes(nodes, ctx);
            linkify(ctx.linkables);
            var anchor = oldLast.nextSibling;
            var parent = oldFirst.parentNode;
            for (var n = oldFirst; n && n !== anchor;) {
                var next = n.nextSibling;
                if (n.nodeType === 1) {
                    Array.prototype.forEach.call(n.querySelectorAll('.mdb-rd, .mdb-rs'), function(r) {
                        var name = r.getAttribute('data-kind') || '(no kind)';
                        if (readingCounts[name]) { readingCounts[name]--; }
                    });
                }
                parent.removeChild(n);
                n = next;
            }
            var marginLeft = oldFirst.style.marginLeft;
            var hidden = oldFirst.classList.contains('mdb-folded-away');
            while (nodes.holder.firstChild) {
                var node = nodes.holder.firstChild;
                if (node.nodeType === 1) {
                    if (marginLeft) { node.style.marginLeft = marginLeft; }
                    if (hidden) { node.classList.add('mdb-folded-away'); }
                }
                parent.insertBefore(node, anchor);
            }
            // The blocks after the region move by `delta` lines.
            for (var j = last + 1; j < shownBlocks.length; j++) {
                shownBlocks[j].startLine += delta;
                shownBlocks[j].endLine += delta;
            }
            Array.prototype.splice.apply(shownBlocks, [from, last - from + 1].concat(nodes.blocks));
            Array.prototype.splice.apply(shownWrappers, [from, last - from + 1].concat(nodes.wrappers));
            search.texts = null;
            if (search.query) { runSearch(false); }
            // The patched region's chips, and what is left to decide.
            decorateTeamReview();
            markOwnLines();
            // A patched heading gets its +/- (and its group may have changed).
            refreshFoldControls();
            // An open kinds popup shows the new counts; a closed one is filled when it opens.
            if (readKindPop && !readKindPop.hidden) { renderReadingKinds(); }
            return true;
        }

        // ---- Folding ----
        /** The heading a top-level element of the content is, or null. */
        function headingIn(child) {
            if (!child || !child.children) { return null; }
            if (/^H[1-6]$/.test(child.tagName)) { return child; }
            for (var i = 0; i < child.children.length; i++) {
                if (/^H[1-6]$/.test(child.children[i].tagName)) { return child.children[i]; }
            }
            return null;
        }

        function headingLevel(h) {
            return parseInt(h.getAttribute('data-level') || '', 10) || parseInt(h.tagName.slice(1), 10);
        }

        /** The content as fold entries: every top-level element, headings with their level and flag. */
        function foldEntries() {
            if (!contentArea) { return []; }
            return topElements().map(function(el) {
                var h = headingIn(el);
                if (!h || !h.dataset.foldKey) { return { level: null, folded: false, el: el }; }
                return { level: headingLevel(h), folded: foldState[h.dataset.foldKey] === true, el: el, heading: h, key: h.dataset.foldKey };
            });
        }

        function applyFolding() {
            var entries = foldEntries();
            var hidden = mdbFoldHidden(entries);
            // Only elements whose state changes are touched: on a fresh render
            // with nothing folded, that is none of them.
            entries.forEach(function(e, i) {
                if (e.el.classList.contains('mdb-folded-away') !== hidden[i]) {
                    e.el.classList.toggle('mdb-folded-away', hidden[i]);
                }
                if (e.heading && e.heading.classList.contains('mdb-heading-folded') !== e.folded) {
                    var icon = e.heading.querySelector('.mdb-fold-btn .codicon');
                    if (icon) { icon.className = 'codicon codicon-' + (e.folded ? 'chevron-right' : 'chevron-down'); }
                    e.heading.classList.toggle('mdb-heading-folded', e.folded);
                }
            });
            refreshFoldControls();
        }

        /** The level dropdown lists the levels the document has; the buttons say what a click does. */
        function refreshFoldControls() {
            var entries = foldEntries();
            refreshLevelButtons(entries);
            var headings = entries.filter(function(e) { return e.level !== null; });
            if (foldAllBtn) {
                var foldAll = headings.some(function(e) { return !e.folded; });
                foldAllBtn.innerHTML = '<span class="codicon codicon-' + (foldAll ? 'collapse-all' : 'expand-all') + '"></span>';
                foldAllBtn.title = foldAll ? 'Fold all sections' : 'Unfold all sections';
                foldAllBtn.disabled = headings.length === 0;
            }
            if (!foldLevelSelect || !foldLevelBtn) { return; }
            var levels = [];
            headings.forEach(function(e) { if (levels.indexOf(e.level) < 0) { levels.push(e.level); } });
            levels.sort(function(a, b) { return a - b; });
            var current = Number(foldLevelSelect.value);
            if (foldLevelSelect.options.length !== levels.length
                || levels.some(function(l, i) { return Number(foldLevelSelect.options[i].value) !== l; })) {
                foldLevelSelect.innerHTML = levels.map(function(l) { return '<option value="' + l + '">H' + l + '</option>'; }).join('');
                var keep = levels.indexOf(current) >= 0 ? current : (levels.indexOf(2) >= 0 ? 2 : levels[0]);
                if (keep !== undefined) { foldLevelSelect.value = String(keep); }
            }
            var level = Number(foldLevelSelect.value);
            var atLevel = headings.filter(function(e) { return e.level === level; });
            var foldLevel = atLevel.some(function(e) { return !e.folded; });
            foldLevelBtn.innerHTML = '<span class="codicon codicon-' + (foldLevel ? 'fold' : 'unfold') + '"></span>';
            foldLevelBtn.title = (foldLevel ? 'Fold' : 'Unfold') + ' all level ' + (level || '?') + ' headings';
            foldLevelBtn.disabled = atLevel.length === 0;
            foldLevelSelect.disabled = levels.length === 0;
        }

        /**
         * A heading's +/- open / collapse every section of its level inside
         * its parent section (its siblings and itself); shown when that group
         * has more than one section. Other levels keep their flags.
         */
        function refreshLevelButtons(entries) {
            var groups = mdbFoldLevelGroups(entries);
            entries.forEach(function(e, i) {
                if (!e.heading) { return; }
                var box = e.heading.querySelector(':scope > .mdb-fold-level');
                if (!box) { return; }
                var group = groups[i];
                var show = !!group && group.members.length > 1;
                if (box.hidden === show) { box.hidden = !show; }
                if (!show) { return; }
                var where = group.parent < 0 ? 'the document' : '"' + headingTitle(entries[group.parent].heading) + '"';
                var titles = {
                    open: 'Open all level ' + e.level + ' sections in ' + where,
                    close: 'Collapse all level ' + e.level + ' sections in ' + where,
                };
                Array.prototype.forEach.call(box.children, function(b) {
                    var t = titles[b.dataset.op];
                    if (b.title !== t) { b.title = t; b.setAttribute('aria-label', t); }
                });
            });
        }

        function headingTitle(h) {
            var t = (h.textContent || '').trim();
            return t.length > 60 ? t.slice(0, 57) + '…' : t;
        }

        var foldButtonTemplate = document.createElement('button');
        foldButtonTemplate.className = 'mdb-fold-btn';
        foldButtonTemplate.title = 'Fold / unfold this section';
        foldButtonTemplate.innerHTML = '<span class="codicon codicon-chevron-down"></span>';
        var levelButtonsTemplate = document.createElement('span');
        levelButtonsTemplate.className = 'mdb-fold-level';
        levelButtonsTemplate.hidden = true;
        levelButtonsTemplate.innerHTML = '<button class="mdb-fold-level-btn" data-op="open"><span class="codicon codicon-add"></span></button>'
            + '<button class="mdb-fold-level-btn" data-op="close"><span class="codicon codicon-remove"></span></button>';
        if (contentArea) {
            contentArea.addEventListener('click', function(e) {
                var levelBtn = e.target && e.target.closest ? e.target.closest('.mdb-fold-level-btn') : null;
                if (levelBtn) {
                    var h = levelBtn.closest('[data-fold-key]');
                    if (!h) { return; }
                    e.stopPropagation();
                    e.preventDefault();
                    var entries = foldEntries();
                    var index = entries.findIndex(function(x) { return x.heading === h; });
                    var group = index < 0 ? null : mdbFoldLevelGroups(entries)[index];
                    if (!group) { return; }
                    var fold = levelBtn.dataset.op === 'close';
                    group.members.forEach(function(m) { foldState[entries[m].key] = fold; });
                    applyFolding();
                    return;
                }
                var btn = e.target && e.target.closest ? e.target.closest('.mdb-fold-btn') : null;
                if (!btn || !btn.parentElement) { return; }
                var key = btn.parentElement.dataset.foldKey;
                if (!key) { return; }
                e.stopPropagation();
                e.preventDefault();
                foldState[key] = !(foldState[key] === true);
                applyFolding();
            });
        }

        /** Give every heading among `root`'s top-level elements its key and triangle; `seen` counts repeats across batches. */
        function assignFoldKeys(root, seen) {
            Array.prototype.slice.call(root.children).forEach(function(el) {
                var h = headingIn(el);
                if (!h || h.dataset.foldKey) { return; }
                var base = headingLevel(h) + '|' + (h.textContent || '').trim();
                seen[base] = (seen[base] || 0) + 1;
                h.dataset.foldKey = base + '#' + seen[base];
                // One template cloned per heading; clicks are handled by one
                // delegated listener on the content area.
                h.insertBefore(foldButtonTemplate.cloneNode(true), h.firstChild);
                h.insertBefore(levelButtonsTemplate.cloneNode(true), h.firstChild.nextSibling);
            });
        }

        function anyFolded() {
            for (var k in foldState) {
                if (foldState[k] === true) { return true; }
            }
            return false;
        }

        /** After a full render: keep the flags of a re-rendered same file, apply them only if any are set. */
        function finishFolding(sameFile) {
            if (!sameFile || foldFile !== currentFilePath) {
                foldState = {};
                foldFile = currentFilePath;
            }
            if (anyFolded()) { applyFolding(); } else { refreshFoldControls(); }
        }

        var indentApplied = false;      // whether the current render carries indent styles
        function applyIndent() {
            if (!indentOn && !indentApplied) { return; }
            indentApplied = indentOn;
            var entries = foldEntries();
            var depths = mdbIndentDepths(entries);
            var size = Number(indentSizeSelect ? indentSizeSelect.value : 2) || 2;
            entries.forEach(function(e, i) {
                e.el.style.marginLeft = indentOn ? (depths[i] * size) + 'ch' : '';
            });
        }

        /** Unfold the sections an element sits in, so it can be seen. */
        function revealElement(target) {
            if (!contentArea || !target) { return; }
            // The reading elements around it that hide it are opened (O(depth), no walk over the elements).
            revealReading(target);
            // Nothing folded, nothing to unfold: skip walking every element.
            if (!anyFolded()) { return; }
            var top = topElementOf(target);
            var entries = foldEntries();
            var index = entries.findIndex(function(e) { return e.el === top; });
            if (index < 0) { return; }
            var opened = mdbFoldAncestors(entries, index);
            if (opened.length === 0) { return; }
            opened.forEach(function(i) { foldState[entries[i].key] = false; });
            applyFolding();
        }

        // ---- Busy while a change is saved; locks while a text area is open ----
        var busyOverlay = document.getElementById('busyOverlay');
        var busyText = document.getElementById('busyText');
        /** A change to the document is on its way to the host: show it, and take no input until the answer. */
        function beginBusy(label) {
            document.body.classList.add('mdb-busy');
            if (contentArea) { contentArea.setAttribute('inert', ''); }
            if (busyText) { busyText.textContent = label || 'Saving…'; }
            if (busyOverlay) { busyOverlay.hidden = false; }
            if (busyTimer) { clearTimeout(busyTimer); }
            // Never stuck: an answer that does not come frees the document after a while.
            busyTimer = setTimeout(endBusy, 20000);
        }
        function endBusy() {
            if (busyTimer) { clearTimeout(busyTimer); busyTimer = null; }
            document.body.classList.remove('mdb-busy');
            if (contentArea) { contentArea.removeAttribute('inert'); }
            if (busyOverlay) { busyOverlay.hidden = true; }
        }
        /**
         * While a text area is open, the text search and the review navigation
         * are off: they scroll and re-render under it.
         */
        function updateEditorLocks() {
            var locked = openEditors > 0;
            // Tell the host whether in-place editors are open (unsaved text):
            // the panel registry reports it to agents before they close a tab.
            vscode.postMessage({ type: 'editState', openEditors: openEditors });
            [searchInput, searchClearBtn, navPrevBtnEl(), navNextBtnEl(), document.getElementById('navKindBtn')].forEach(function(el) {
                if (el) { el.disabled = locked; }
            });
            if (searchPrevBtn) { searchPrevBtn.disabled = locked || search.mEl.length === 0; }
            if (searchNextBtn) { searchNextBtn.disabled = locked || search.mEl.length === 0; }
            var pop = document.getElementById('navKindPop');
            if (locked && pop) { pop.hidden = true; }
        }
        function navPrevBtnEl() { return document.getElementById('navPrevBtn'); }
        function navNextBtnEl() { return document.getElementById('navNextBtn'); }

        // ---- In-place editing ----
        // An editor: a 5-line textarea (resizable) with Save / Discard. The
        // button that opened it is hidden while it is open. With `next` (an
        // answer) a third button saves and goes on: `next(saved)` runs once the
        // save landed, or at once when there was nothing to save.
        function openEditor(trigger, placeAfter, initial, buildEdit, next) {
            // A collapsed div being edited is opened (edit mode changes no mode).
            var editedDiv = placeAfter && placeAfter.querySelector ? placeAfter.querySelector(':scope > .mdb-rd') : null;
            if (editedDiv && readingHides(editedDiv)) { setReadingOpen(editedDiv, true); }
            var box = document.createElement('div');
            box.className = 'mdb-editor';
            var area = document.createElement('textarea');
            area.rows = 5;
            area.value = initial;
            var bar = document.createElement('div');
            bar.className = 'mdb-editor-bar';
            var save = document.createElement('button');
            save.className = 'mdb-editor-btn';
            save.title = 'Save into the document';
            save.innerHTML = '<span class="codicon codicon-check"></span> Save';
            var discard = document.createElement('button');
            discard.className = 'mdb-editor-btn';
            discard.title = 'Discard';
            discard.innerHTML = '<span class="codicon codicon-close"></span> Discard';
            var status = document.createElement('span');
            status.className = 'mdb-editor-status';
            bar.appendChild(save);
            bar.appendChild(discard);
            if (next) {
                var saveNext = document.createElement('button');
                saveNext.className = 'mdb-editor-btn';
                saveNext.title = 'Save, then go to the next unanswered question';
                saveNext.innerHTML = '<span class="codicon codicon-arrow-down"></span> Save and next';
                saveNext.addEventListener('click', function(e) { e.stopPropagation(); submit(next); });
                bar.appendChild(saveNext);
            }
            bar.appendChild(status);
            box.appendChild(area);
            box.appendChild(bar);
            placeAfter.insertAdjacentElement('afterend', box);
            // Line up with the block it edits when the document is indented.
            if (isTopElement(placeAfter)) { box.style.marginLeft = placeAfter.style.marginLeft; }
            trigger.style.display = 'none';
            openEditors++;
            var live = { area: area, initial: initial, close: close };
            liveEditors.push(live);
            updateEditorLocks();
            area.focus();

            function close() {
                if (!box.parentNode) { return; }
                area.blur();
                box.parentNode.removeChild(box);
                trigger.style.display = '';
                openEditors = Math.max(0, openEditors - 1);
                liveEditors = liveEditors.filter(function(e) { return e !== live; });
                updateEditorLocks();
                if (openEditors === 0) { hideChangeBar(); }
                if (openEditors === 0 && pendingContent) {
                    var held = pendingContent;
                    pendingContent = null;
                    handleContent(held);
                }
            }
            discard.addEventListener('click', function(e) { e.stopPropagation(); close(); });
            save.addEventListener('click', function(e) { e.stopPropagation(); submit(null); });
            function submit(after) {
                var edit = buildEdit(area.value);
                if (!edit) {
                    close();
                    if (after) { after(false); }
                    return;
                }
                // Written by the host through the runtime (a review mark), not as a line edit.
                if (edit.run) {
                    close();
                    edit.run();
                    return;
                }
                // The edit asks to be confirmed first: say why, and wait for the next Save.
                if (edit.hold) {
                    status.textContent = edit.hold;
                    status.classList.remove('error');
                    return;
                }
                var fileEdit = toFileEdit(edit);
                if (!fileEdit) {
                    status.textContent = 'These lines hold converted line breaks: turn CR/LF off to edit them.';
                    status.classList.add('error');
                    return;
                }
                var id = nextEditId++;
                pendingSaves[id] = { close: close, status: status, edit: edit, after: after };
                status.textContent = 'Saving…';
                beginBusy('Saving…');
                restoreScrollTop = contentArea.scrollTop;
                vscode.postMessage({
                    type: 'applyEdit', editId: id, filePath: currentFilePath,
                    startLine: fileEdit.startLine, endLine: fileEdit.endLine, expected: fileEdit.expected, replacement: fileEdit.replacement,
                });
            }
            return box;
        }

        function iconButton(cls, icon, title) {
            var b = document.createElement('button');
            b.className = 'mdb-inline-btn ' + cls;
            b.title = title;
            b.innerHTML = '<span class="codicon codicon-' + icon + '"></span>';
            return b;
        }

        // Answer buttons after every `**Answer:**` marker, and in edit mode an
        // edit + insert button at the end of every editable block. None with
        // CR/LF on: its conversion moves lines, so they no longer match the file.
        // The source a button works on is read when it is clicked, so a block
        // keeps working after an edit elsewhere moved its lines.
        function decorateWrappers(wrappers, blocks) {
            if (editModeBtn) {
                editModeBtn.title = 'Edit mode: edit or extend paragraphs in place';
            }
            if (!shownText) { return; }
            for (var w = 0; w < wrappers.length; w++) {
                labelChangeTimes(wrappers[w]);
                decorateWrapper(wrappers[w], blocks[w]);
            }
        }

        function decorateWrapper(wrapper, block) {
            if (!block || !blockEditable(block)) { return; }
            markFormField(wrapper, block);
            // A conflict block of a team review (SOM §11.9.8): the choices and Decide.
            if (MDB_CONFLICT_HEAD.test(shownLines()[block.startLine] || '')) { decorateConflict(wrapper, block); }
            if (block.comment) {
                wrapper.classList.add('mdb-comment-block');
                addCommentEditButton(wrapper, block);
                decorateCommentAuthorship(wrapper, block);
            }
            // Answers: the k-th marker of a block is its k-th <strong>Answer:</strong>
            // (or <strong>Answer (<time>):</strong>, SOM §11.9.10).
            var strongs = null;
            var markerIndex = 0;
            var lines = null;
            for (var line = block.startLine; line < block.endLine; line++) {
                lines = lines || shownLines();
                if (lines[line] === undefined || !mdbFindAnswerMarker(lines[line], 0)) { continue; }
                var markers = mdbAnswerMarkers(lines[line]);
                for (var k = 0; k < markers.length; k++) {
                    strongs = strongs || Array.prototype.filter.call(wrapper.querySelectorAll('strong'), function(s) {
                        return /^Answer(?: \(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})\))?:$/.test(textWithTimes(s).trim());
                    });
                    var strong = strongs[markerIndex++];
                    if (strong) { addAnswerButton(strong, block, line - block.startLine, markers[k].column); }
                }
            }
            // Proposed answers (Grill me, Explain in detail): Accept / Edit / Discard.
            var proposalStrongs = null;
            var proposalIndex = 0;
            for (var pl = block.startLine; pl < block.endLine; pl++) {
                lines = lines || shownLines();
                if (lines[pl] === undefined || lines[pl].indexOf('**Proposed answer**') < 0 || !mdbProposedAnswerAt(lines, pl)) { continue; }
                proposalStrongs = proposalStrongs || Array.prototype.filter.call(wrapper.querySelectorAll('strong'), function(s) {
                    return (s.textContent || '').trim() === 'Proposed answer';
                });
                var pStrong = proposalStrongs[proposalIndex++];
                if (pStrong) { addProposalButtons(pStrong, block, pl - block.startLine); }
            }
        }

        /**
         * Accept (into the Answer line), Edit (then accept) and Discard after a
         * `**Proposed answer**`; `offset` is its line within the block, read on click.
         */
        function addProposalButtons(strong, block, offset) {
            var accept = iconButton('mdb-proposal-btn mdb-proposal-accept', 'check', 'Accept — write the proposed answer into the Answer line');
            var edit = iconButton('mdb-proposal-btn mdb-proposal-edit', 'edit', 'Edit the proposed answer, then write it into the Answer line');
            var discard = iconButton('mdb-proposal-btn mdb-proposal-discard', 'trash', 'Discard the proposed answer');
            strong.insertAdjacentElement('afterend', discard);
            strong.insertAdjacentElement('afterend', edit);
            strong.insertAdjacentElement('afterend', accept);
            function settle(action, text) {
                var lines = shownLines();
                return mdbProposalEdit(lines, block.startLine + offset, action, text, action === 'accept' ? mdbReviewTime() : undefined);
            }
            accept.addEventListener('click', function(e) {
                e.stopPropagation();
                var change = settle('accept');
                if (change) { postEdit(change); }
            });
            discard.addEventListener('click', function(e) {
                e.stopPropagation();
                var change = settle('discard');
                if (change) { postEdit(change); }
            });
            edit.addEventListener('click', function(e) {
                e.stopPropagation();
                var prop = mdbProposedAnswerAt(shownLines(), block.startLine + offset);
                if (!prop) { return; }
                openEditor(edit, edit, prop.text, function(value) {
                    if (!value.trim()) { return null; }
                    return settle('accept', value);
                });
            });
        }

        /**
         * Grill me and Explain in detail after an open question's answer button:
         * each runs its Assist prompt in the ANTHROPIC panel (the host builds it).
         */
        function addAssistButtons(after, where) {
            // A host that does not answer assists gets no assist buttons.
            if (!mdbCan('assists')) { return; }
            var defs = [
                ['grillMe', 'flame', 'Grill me — the agent asks you narrowing questions until this can be answered, then proposes the answer'],
                ['explainInDetail', 'book', 'Explain in detail — the agent explains the question and each option in a note beside this document'],
            ];
            for (var d = defs.length - 1; d >= 0; d--) {
                (function(def) {
                    var b = iconButton('mdb-assist-btn mdb-assist-' + def[0], def[1], def[2]);
                    b.dataset.assist = def[0];
                    b.addEventListener('click', function(e) {
                        e.stopPropagation();
                        var w = where();
                        if (!w.question) { return; }
                        b.classList.add('mdb-assist-started');
                        vscode.postMessage({ type: 'assistQuestion', use: def[0], filePath: currentFilePath, questionId: w.question.id, answerLine: w.line });
                    });
                    after.insertAdjacentElement('afterend', b);
                })(defs[d]);
            }
        }

        /**
         * A comment block's author (`data-authors`, `data-agent` for an agent's)
         * for the navigation's filters, and the overlay / preview buttons when
         * it is long.
         */
        function decorateCommentAuthorship(wrapper, block) {
            var lines = shownLines();
            var header = mdbCommentHeader(lines[block.startLine]);
            var author = header.author;
            // When it was written (SOM §11.9.10), for the navigation's "changed since".
            if (header.changedAt) { wrapper.dataset.changedAt = header.changedAt; } else { delete wrapper.dataset.changedAt; }
            // The user's own comment (their review member id) is marked, also when decorated after the render.
            wrapper.classList.toggle('mdb-own', !!author && author === reviewMemberId);
            if (author) {
                wrapper.dataset.authors = author;
                if (mdbIsAgentAuthor(author)) { wrapper.dataset.agent = '1'; } else { delete wrapper.dataset.agent; }
            } else {
                delete wrapper.dataset.authors;
                delete wrapper.dataset.agent;
            }
            var old = wrapper.querySelector(':scope > .mdb-md-view');
            if (old) { old.remove(); }
            var comment = mdbCommentAt(lines, block.startLine);
            var body = comment ? mdbCommentBody(comment.text) : '';
            if (body.length > MDB_LONG_COMMENT) {
                var holder = document.createElement('span');
                holder.innerHTML = mdViewButtonsHtml(body, 'Comment' + (author ? ' — ' + author : ''));
                wrapper.appendChild(holder.firstChild);
            }
        }

        // ---- Review comments ----
        /** The OS user, written as the author of a comment that names none (sent by the host). */
        var commentAuthor = '';
        /** The user's review member id (Configuration editor, Team review): their own lines are marked. '' when unset. */
        var reviewMemberId = '';

        /**
         * Mark the user's own lines (class `mdb-own`): comment blocks and marks whose authors name the
         * member id, and individual answer lines `**Answer (<ids>):**` that list it (SOM §11.9.8).
         */
        function markOwnLines() {
            if (!docRoot) { return; }
            docRoot.querySelectorAll('.mdb-own').forEach(function(el) { el.classList.remove('mdb-own'); });
            if (!reviewMemberId) { return; }
            docRoot.querySelectorAll('[data-authors]').forEach(function(el) {
                if (el.dataset.authors.split('|').indexOf(reviewMemberId) >= 0) { el.classList.add('mdb-own'); }
            });
            docRoot.querySelectorAll('strong').forEach(function(el) {
                // Once decorated, the label shows display names; its ids are kept in data-members.
                var m = el.dataset.members ? [null, el.dataset.members.split('|').join(',')] : /^Answer \(([^)]*)\):?$/.exec(textWithTimes(el).trim());
                if (!m) { return; }
                var ids = m[1].split(',').map(function(x) { return x.trim(); });
                if (ids.indexOf(reviewMemberId) >= 0) { (el.closest('p, li') || el).classList.add('mdb-own'); }
            });
        }
        /**
         * For a SOM document, what the host read with the TomSpecs runtime
         * (som-review-comments.ts): the number of the next free comment id, the
         * lines of the forms' fields, where no comment may go (it belongs in the
         * form's preamble), and every question's options and recommended letter. Null for any other document, and until the host
         * has answered for the text shown.
         */
        var somComments = null;

        /** The questions as the runtime read them (id → options, recommended), or null: the browser reads them itself. */
        function runtimeQuestions() {
            return somComments ? somComments.questions : null;
        }

        /** The next comment id: the document's highest + 1, or the runtime's when higher. */
        function nextCommentId() {
            return mdbNextCommentId(shownText, somComments ? somComments.nextCommentNumber : undefined);
        }

        /** A block inside a form's fields offers no comment. */
        function markFormField(wrapper, block) {
            var inFields = !block.comment && (wrapper.__mdbFormTable === true
                || (!!somComments && mdbInRanges(somComments.formFieldRanges, fileLine(block.startLine))));
            wrapper.classList.toggle('mdb-no-comment', inFields);
        }

        // ---- Embedded YAML sections (release_cycles 05a_rcy1) ----
        // The host names the sections whose fenced `yaml` block is embedded content (the `embeddedSections`
        // message: a TomSpecs rendition's embedded members, a DocSpecs document's section types with a
        // `content:` block) with the value it read. The page shows a list of todos as cards, any other value
        // under a header naming its media type and schema, each with Show YAML; a block that does not read
        // stays raw under an `embeddedParse` line. Editing stays the raw edit mode of the block.
        var embeddedShown = null;
        var DEPENDENCY_CHANGES_TYPE = 'application/vnd.tom.tomspecs.dependency-changes+yaml';

        /** Whether `v` is a plain object (a YAML mapping). */
        function isMapping(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
        /** A value as one line of text: a string as it is, anything else as JSON. */
        function factText(v) { return typeof v === 'string' ? v : JSON.stringify(v); }

        /** The todo of a list entry: its `todo:` map, else the entry itself (a dependency change is a todo). */
        function entryTodo(entry) { return isMapping(entry.todo) ? entry.todo : entry; }

        /** Whether a section's value is shown as todo cards. */
        function embeddedAsCards(section) {
            if (!Array.isArray(section.value) || section.value.length === 0) { return false; }
            if (section.mediaType === DEPENDENCY_CHANGES_TYPE) { return section.value.every(isMapping); }
            return section.value.every(function(e) { return isMapping(e) && isMapping(e.todo); });
        }

        /** Markdown prose (a description, notes) as HTML: change marks and review marks render as anywhere. */
        function proseHtml(text) {
            if (typeof marked === 'undefined' || typeof marked.parse !== 'function') { return '<p>' + escapeHtml(text) + '</p>'; }
            return marked.parse(String(text), markedOptions());
        }

        /** One todo card: id, title, priority, due, status, the dependency's provider and interface, the prose, the generated todos. */
        function todoCardHtml(entry) {
            var todo = entryTodo(entry);
            var dep = isMapping(entry.dependency) ? entry.dependency : isMapping(todo.dependency) ? todo.dependency
                : isMapping(todo.spec) ? todo.spec : isMapping(entry.spec) ? entry.spec : {};
            var fact = function(label, v) {
                return v === undefined || v === null || v === '' ? '' : '<span class="mdb-todo-card-fact">' + escapeHtml(label) + ' <b>' + escapeHtml(factText(v)) + '</b></span>';
            };
            var facts = fact('priority', todo.priority) + fact('due', todo.due) + fact('status', todo.status)
                + fact('provider', dep.provider) + fact('interface', dep.interface);
            var prose = ['description', 'notes'].map(function(k) {
                return typeof todo[k] === 'string' && todo[k].trim() ? '<div class="mdb-todo-card-prose" data-field="' + k + '">' + proseHtml(todo[k]) + '</div>' : '';
            }).join('');
            var generated = Array.isArray(dep.generated) ? dep.generated : Array.isArray(todo.generated) ? todo.generated : [];
            var gen = generated.filter(isMapping).map(function(g) {
                var flow = g.flow ? ' \u2014 ' + escapeHtml(factText(g.flow)) : '';
                var status = g.flowStatus || g.status ? ': <b>' + escapeHtml(factText(g.flowStatus || g.status)) + '</b>' : '';
                return '<li><code>' + escapeHtml(factText(g.todo)) + '</code>' + flow + status + '</li>';
            }).join('');
            return '<div class="mdb-todo-card" data-todo-id="' + escapeHtml(factText(todo.id === undefined ? '' : todo.id)) + '">'
                + '<div class="mdb-todo-card-head"><span class="mdb-todo-card-id">' + escapeHtml(factText(todo.id === undefined ? '' : todo.id)) + '</span>'
                + '<span class="mdb-todo-card-title">' + escapeHtml(factText(todo.title === undefined ? '' : todo.title)) + '</span></div>'
                + (facts ? '<div class="mdb-todo-card-facts">' + facts + '</div>' : '')
                + prose
                + (gen ? '<div class="mdb-todo-card-gen-head">Generated todos</div><ul class="mdb-todo-card-generated">' + gen + '</ul>' : '')
                + '</div>';
        }

        /** Put the embedded view around the `pre` of `section`'s yaml block. */
        function decorateEmbedded(pre, section) {
            pre.setAttribute('data-embedded', '1');
            var box = document.createElement('div');
            box.className = 'mdb-embedded';
            box.dataset.section = section.fullId;
            if (section.mediaType) { box.dataset.mediaType = section.mediaType; }
            var head = '<div class="mdb-embedded-head">'
                + '<span class="codicon codicon-symbol-structure"></span>'
                + '<span class="mdb-embedded-type" title="Media type">' + escapeHtml(section.mediaType || 'embedded YAML') + '</span>'
                + (section.schema ? '<span class="mdb-embedded-schema" title="Schema">' + escapeHtml(section.schema) + '</span>' : '')
                + '</div>';
            if (section.parseError) {
                box.classList.add('mdb-embedded-unparsed');
                box.innerHTML = head + '<div class="mdb-embedded-parse" title="embeddedParse">embeddedParse: ' + escapeHtml(section.parseError.message)
                    + (section.parseError.line ? ' (line ' + section.parseError.line + ')' : '') + '</div>';
                pre.parentNode.insertBefore(box, pre);
                box.appendChild(pre);
                return;
            }
            var cards = embeddedAsCards(section);
            box.innerHTML = head;
            if (cards) {
                box.classList.add('mdb-embedded-has-cards');
                var toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.className = 'mdb-embedded-toggle';
                toggle.textContent = 'Show YAML';
                toggle.title = 'Show the YAML of this section; editing stays the edit mode of the block';
                box.firstChild.appendChild(toggle);
                var list = document.createElement('div');
                list.className = 'mdb-embedded-cards';
                list.innerHTML = section.value.map(todoCardHtml).join('');
                box.appendChild(list);
                pre.classList.add('mdb-embedded-yaml');
            }
            pre.parentNode.insertBefore(box, pre);
            box.appendChild(pre);
        }

        /** Decorate the embedded sections of the document shown (idempotent: a decorated block is left). */
        function applyEmbedded() {
            if (!docRoot || !embeddedShown || embeddedShown.filePath !== currentFilePath || embeddedShown.contentLength !== (shownText || '').length) { return; }
            var byFullId = {};
            embeddedShown.sections.forEach(function(sec) { byFullId[sec.fullId] = sec; });
            var current = null;
            var used = {};
            Array.prototype.forEach.call(docRoot.querySelectorAll('.md-heading[data-fullid], pre > code'), function(el) {
                if (el.classList.contains('md-heading')) { current = el.dataset.fullid; return; }
                var section = current && byFullId[current];
                if (!section || used[current]) { return; }
                if (!/\blanguage-yaml\b/.test(el.className || '')) { return; }
                used[current] = true;
                var pre = el.parentNode;
                if (pre.getAttribute('data-embedded') === '1') { return; }
                decorateEmbedded(pre, section);
            });
        }
        if (contentArea) {
            contentArea.addEventListener('click', function(e) {
                var btn = e.target && e.target.closest ? e.target.closest('.mdb-embedded-toggle') : null;
                if (!btn) { return; }
                e.preventDefault();
                e.stopPropagation();
                var box = btn.closest('.mdb-embedded');
                var show = box.classList.toggle('mdb-embedded-show-yaml');
                btn.textContent = show ? 'Show cards' : 'Show YAML';
            });
        }

        function applySomComments() {
            Array.prototype.forEach.call(docRoot.querySelectorAll('.mdb-block'), function(w) {
                if (w.__mdbBlock) { markFormField(w, w.__mdbBlock); }
            });
        }
        // A comment block (`> ⬆️ **C-12** (author): text`, tom_specs annot1) is
        // written after a paragraph and reopened with its own button. The editor
        // shows the text without the `> ` prefixes, starting with the arrow and
        // the id; a missing id is the document's highest `C-<n>` + 1.

        /** Add a comment after `block`: the editor opens with the arrow and the next id. */
        function addComment(trigger, wrapper, block) {
            var head = '\u2B06\uFE0F **' + nextCommentId() + '** ' + (commentAuthor ? '(' + commentAuthor + '): ' : '');
            openEditor(trigger, wrapper, head, function(value) {
                var lines = shownLines();
                var written = mdbWriteComment(value, nextCommentId(), commentAuthor, mdbReviewTime());
                if (!written) { return null; }
                var source = lines.slice(block.startLine, block.endLine).join('\n');
                // A blank line before the comment, and one after it when the next
                // block starts right away — else that block would continue the quote.
                var next = lines[block.endLine];
                var after = next !== undefined && next.trim() !== '' ? '\n' : '';
                return { startLine: block.startLine, endLine: block.endLine, expected: source, replacement: source + '\n\n' + written + after };
            });
        }

        /** The comment block's own button: reopen it; saving it empty removes it, after a second Save. */
        function addCommentEditButton(wrapper, block) {
            var btn = iconButton('mdb-comment-edit-btn', 'comment', 'Edit this comment');
            var quote = wrapper.querySelector('blockquote');
            var firstPara = quote && quote.firstElementChild;
            var id = firstPara && firstPara.querySelector('strong');
            if (id && /^C-\d+$/.test((id.textContent || '').trim())) {
                id.insertAdjacentElement('afterend', btn);
            } else if (firstPara) {
                firstPara.insertBefore(btn, firstPara.firstChild);
            } else {
                wrapper.insertBefore(btn, wrapper.firstChild);
            }
            btn.addEventListener('click', function(e) {
                e.stopPropagation();
                var lines = shownLines();
                var comment = mdbCommentAt(lines, block.startLine);
                if (!comment) { return; }
                var source = lines.slice(comment.startLine, comment.endLine).join('\n');
                var removeArmed = false;
                openEditor(btn, wrapper, comment.text, function(value) {
                    if (value === comment.text) { return null; }
                    var written = mdbWriteComment(value, nextCommentId(), commentAuthor, mdbReviewTime());
                    if (written) {
                        return { startLine: comment.startLine, endLine: comment.endLine, expected: source, replacement: written };
                    }
                    if (!removeArmed) {
                        removeArmed = true;
                        return { hold: 'The comment is empty — Save again to remove it.' };
                    }
                    // Removed with the blank lines around it, leaving one.
                    var start = comment.startLine > 0 && lines[comment.startLine - 1].trim() === '' ? comment.startLine - 1 : comment.startLine;
                    var end = lines[comment.endLine] !== undefined && lines[comment.endLine].trim() === '' ? comment.endLine + 1 : comment.endLine;
                    return { startLine: start, endLine: end, expected: lines.slice(start, end).join('\n'), replacement: '' };
                });
            });
        }

        /** An edit or insert button was clicked: open its editor on the block's lines as they are now. */
        function onBlockAction(btn) {
            var actions = btn.parentNode;
            var wrapper = actions && actions.parentNode;
            var block = wrapper && wrapper.__mdbBlock;
            if (!block || !blockEditable(block)) { return; }
            if (btn.classList.contains('mdb-comment-btn')) {
                addComment(actions, wrapper, block);
                return;
            }
            if (btn.classList.contains('mdb-edit-btn')) {
                var lines = shownLines();
                // The blank lines before the block belong to the edit, so
                // removing the leading newline merges it with the block before.
                var index = shownBlocks.indexOf(block);
                var floor = index > 0 ? shownBlocks[index - 1].endLine : 0;
                var start = block.startLine;
                while (start > floor && lines[start - 1].trim() === '') { start--; }
                var source = lines.slice(start, block.endLine).join('\n');
                openEditor(actions, wrapper, source, function(value) {
                    if (value === source) { return null; }
                    return { startLine: start, endLine: block.endLine, expected: source, replacement: trackedText(source, value) };
                });
                return;
            }
            openEditor(actions, wrapper, '', function(value) {
                if (!value) { return null; }
                var blockLines = shownLines().slice(block.startLine, block.endLine);
                var source = blockLines.join('\n');
                // A div: the text goes in at the end of its content, before the closing fence.
                if (block.type === 'readingDiv' && blockLines.length > 1 && /^ {0,3}:{3,}[ \t]*$/.test(blockLines[blockLines.length - 1])) {
                    var inner = blockLines.slice(0, -1).join('\n');
                    return { startLine: block.startLine, endLine: block.endLine, expected: source, replacement: trackedText(inner, inner + value) + '\n' + blockLines[blockLines.length - 1] };
                }
                return { startLine: block.startLine, endLine: block.endLine, expected: source, replacement: trackedText(source, source + value) };
            });
        }

        /** The attribution token of a mark the user writes: the review member id and the time, or none without an id. */
        function ownToken() {
            return mdbOwnToken(reviewMemberId, mdbReviewTime());
        }

        /** With Track changes on: `value` with its changes against `source` written as marks; else `value`. */
        function trackedText(source, value) {
            return trackingOn ? mdbTrackedEdit(source, value, ownToken()).text : value;
        }

        // ---- Edit mode's right-click menu: marks for the selected text, a comment at the point ----
        var selectionMenu = null;
        function hideSelectionMenu() {
            if (selectionMenu && selectionMenu.parentNode) { selectionMenu.parentNode.removeChild(selectionMenu); }
            selectionMenu = null;
        }

        /** How often `needle` (white space flexible) is in `hay`. */
        function countIn(hay, needle) {
            if (!needle) { return 0; }
            var re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'g');
            return (hay.match(re) || []).length;
        }

        /**
         * What a right-click at `e` is about: the block, the selected text (''
         * for a point) and the rendered text around it, by which the source is
         * found; or `{error}` saying why no mark can be written there.
         */
        function selectionTarget(e) {
            var sel = window.getSelection();
            var range = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
            var point = !range;
            if (point) {
                range = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
                if (!range && sel && sel.rangeCount) { range = sel.getRangeAt(0); }
            }
            if (!range) { return { error: 'Click or select inside the text of a paragraph.' }; }
            var el = function(node) { return node.nodeType === 1 ? node : node.parentElement; };
            var startEl = el(range.startContainer);
            var endEl = el(range.endContainer);
            var wrapper = startEl && startEl.closest('.mdb-block');
            if (!wrapper || !contentArea.contains(wrapper)) { return { error: 'Click or select inside the text of a paragraph.' }; }
            if (!endEl || endEl.closest('.mdb-block') !== wrapper) { return { error: 'Select within one paragraph: a mark does not span paragraphs.' }; }
            var block = wrapper.__mdbBlock;
            if (!block || !blockEditable(block)) { return { error: 'This part of the document cannot be edited here.' }; }
            if (block.type === 'code' || block.type === 'html' || block.type === 'hr') { return { error: 'A mark cannot be written into code or html.' }; }
            if (somComments && block.type === 'heading') { return { error: 'A heading of a TomSpecs document cannot carry a mark: comment in the text below it.' }; }
            if ((startEl.closest('.mdb-rm') || endEl.closest('.mdb-rm'))) { return { error: 'This is inside another mark: marks do not nest. Use the mark\'s own buttons.' }; }
            if (startEl.closest('code, .mdb-editor, .mdb-block-actions') || endEl.closest('code, .mdb-editor')) { return { error: 'A mark cannot be written into code.' }; }
            var selected = point ? '' : range.toString();
            if (!point && !selected.trim()) { return { error: 'Select the text first.' }; }
            var textOf = function(node, from, to) { return node.nodeType === 3 ? String(node.nodeValue || '').slice(from, to) : ''; };
            var before = textOf(range.startContainer, Math.max(0, range.startOffset - 40), range.startOffset);
            var endOffset = point ? range.startOffset : range.endOffset;
            var after = textOf(point ? range.startContainer : range.endContainer, endOffset, endOffset + 40);
            var lead = document.createRange();
            lead.selectNodeContents(wrapper);
            lead.setEnd(range.startContainer, range.startOffset);
            return {
                wrapper: wrapper, block: block, selected: selected, before: before, after: after,
                occurrence: countIn(lead.toString(), selected.trim()), renderedCount: countIn(wrapper.textContent || '', selected.trim()),
            };
        }

        /** The edit that writes a mark of `kind` for `target` into its block, as its lines are now; `{hold}` when it cannot. */
        function selectionEdit(target, kind, text) {
            var block = target.block;
            var source = shownLines().slice(block.startLine, block.endLine).join('\n');
            var where = mdbLocateSelection(source, target.selected.trim(), target.before, target.after, target.occurrence, target.renderedCount);
            if (where.error) { return { hold: where.error }; }
            var written = mdbSelectionMark(source, where, kind, text, ownToken());
            if (written.error) { return { hold: written.error }; }
            return { startLine: block.startLine, endLine: block.endLine, expected: source, replacement: written.text };
        }

        /** Open the editor under the block for a mark that needs text (a comment, a replacement). */
        function openSelectionEditor(target, kind, hint) {
            var trigger = document.createElement('span');
            var box = openEditor(trigger, target.wrapper, '', function(value) { return selectionEdit(target, kind, value); });
            var area = box.querySelector('textarea');
            if (area) { area.placeholder = hint; area.rows = 3; }
        }

        function showSelectionMenu(e) {
            hideSelectionMenu();
            var target = selectionTarget(e);
            var pop = document.createElement('div');
            pop.className = 'mdb-options-pop mdb-sel-menu';
            /** One entry: an icon, a label, what a click does. */
            var item = function(icon, label, title, run) {
                var entry = document.createElement('div');
                entry.className = 'mdb-option';
                entry.dataset.selAction = icon;
                entry.title = title;
                entry.innerHTML = '<span class="codicon codicon-' + icon + '"></span>';
                entry.appendChild(document.createTextNode(label));
                // The selection stays while the menu is used.
                entry.addEventListener('mousedown', function(ev) { ev.preventDefault(); });
                entry.addEventListener('click', function(ev) { ev.stopPropagation(); hideSelectionMenu(); run(); });
                pop.appendChild(entry);
            };
            if (target.error) {
                var reason = document.createElement('div');
                reason.className = 'mdb-sel-reason';
                reason.textContent = target.error;
                pop.appendChild(reason);
            } else if (target.selected) {
                var quoted = target.selected.trim().replace(/\s+/g, ' ');
                var shown = quoted.length > 32 ? quoted.slice(0, 30) + '…' : quoted;
                item('comment', 'Comment on “' + shown + '”…', 'Highlight the selection and write a comment on it: {== text ==}{>> comment <<}', function() {
                    openSelectionEditor(target, 'comment', 'The comment on “' + shown + '”');
                });
                item('trash', 'Mark for deletion', 'Suggest deleting the selection: {-- text --}', function() {
                    var edit = selectionEdit(target, 'delete', '');
                    if (edit.hold) { showSelectionReason(e, edit.hold); return; }
                    postEdit(edit);
                });
                item('replace', 'Replace with…', 'Suggest a replacement for the selection: {~~ old ~> new ~~}', function() {
                    openSelectionEditor(target, 'replace', 'The text to replace “' + shown + '” with');
                });
            } else {
                item('comment', 'Insert comment here…', 'Write a comment at this point: {>> comment <<}', function() {
                    openSelectionEditor(target, 'point', 'The comment at this point');
                });
            }
            pop.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - 240)) + 'px';
            pop.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - 110)) + 'px';
            document.body.appendChild(pop);
            selectionMenu = pop;
        }

        /** Say why a one-click mark could not be written, where the menu was. */
        function showSelectionReason(e, text) {
            hideSelectionMenu();
            var pop = document.createElement('div');
            pop.className = 'mdb-options-pop mdb-sel-menu';
            var reason = document.createElement('div');
            reason.className = 'mdb-sel-reason';
            reason.textContent = text;
            pop.appendChild(reason);
            pop.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - 240)) + 'px';
            pop.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - 60)) + 'px';
            document.body.appendChild(pop);
            selectionMenu = pop;
        }

        if (contentArea) {
            contentArea.addEventListener('contextmenu', function(e) {
                // Only in edit mode; a text area keeps its own menu (copy, paste).
                if (!editMode || crlfMode || !mdbCan('editing')) { return; }
                if (e.target && e.target.closest && e.target.closest('textarea, input, .mdb-editor')) { return; }
                e.preventDefault();
                showSelectionMenu(e);
            });
            contentArea.addEventListener('scroll', hideSelectionMenu, { passive: true });
        }
        document.addEventListener('mousedown', function(e) {
            if (selectionMenu && !(e.target && e.target.closest && e.target.closest('.mdb-sel-menu'))) { hideSelectionMenu(); }
        });
        document.addEventListener('keydown', function(e) { if (e.key === 'Escape') { hideSelectionMenu(); } });

        /** `offset` is the marker's line within its block, read again on click. */
        function addAnswerButton(strong, block, offset, column) {
            var btn = iconButton('mdb-answer-btn', 'comment', 'Write or edit the answer');
            strong.insertAdjacentElement('afterend', btn);
            var startLines = shownLines();
            if (!mdbAnswerAt(startLines, block.startLine + offset, column).text) { btn.dataset.unanswered = '1'; }
            // The question's latest change (SOM §11.9.10): its header, its team answer, its members' answers.
            var asked = mdbQuestionAt(startLines, block.startLine + offset, runtimeQuestions());
            var changedAt = mdbLatestChangeTime(startLines.slice(asked ? asked.line : block.startLine + offset, block.startLine + offset + 1).join('\n'));
            if (changedAt) { btn.dataset.changedAt = changedAt; }
            /** The marker's line now: the block's lines move with edits above it. */
            btn.__mdbLine = function() { return block.startLine + offset; };
            /** The answer's lines and its question, read when used: an edit elsewhere may have moved them. */
            function where() {
                var lines = shownLines();
                var line = block.startLine + offset;
                return { lines: lines, line: line, current: mdbAnswerAt(lines, line, column), question: mdbQuestionAt(lines, line, runtimeQuestions()) };
            }
            function editFor(w, value) {
                return {
                    startLine: w.line, endLine: w.current.endLine,
                    expected: w.lines.slice(w.line, w.current.endLine).join('\n'),
                    replacement: mdbWriteAnswer(w.lines, w.line, column, value, mdbReviewTime()),
                };
            }
            btn.__mdbOpenAnswer = function() {
                hideOptions();
                // The answer already written opens in the editor; an unanswered
                // question opens with its recommended option. Save replaces
                // exactly the answer's lines (as the answer import reads them).
                var w = where();
                // After a team review: the option most members chose (SOM §11.9.8), else the recommended one.
                var most = mdbMostChosen(mdbIndividualAnswers(w.lines, w.line));
                var initial = w.current.text || (most ? mdbOptionAnswer(most) : w.question && w.question.recommended ? mdbOptionAnswer(w.question.recommended) : '');
                return openEditor(btn, btn, initial, function(value) {
                    if (value.trim() === w.current.text.trim()) { return null; }
                    return editFor(w, value);
                }, function(saved) {
                    // Nothing was saved: go on from behind this question all the same.
                    if (!saved) { setNavAnchor({ line: w.line + 1, ord: 0 }); }
                    navigate(1, ['unanswered']);
                });
            };
            btn.addEventListener('click', function(e) {
                e.stopPropagation();
                btn.__mdbOpenAnswer();
            });
            // Hovering the button offers the question's options: one click answers.
            btn.addEventListener('mouseenter', function() {
                var w = where();
                if (!w.question || w.question.options.length === 0) { return; }
                showOptions(btn, w.question, function(letter) { postEdit(editFor(w, mdbOptionAnswer(letter))); });
            });
            btn.addEventListener('mouseleave', function() { scheduleHideOptions(); });
            // An open question offers Grill me and Explain in detail.
            if (btn.dataset.unanswered === '1' && mdbQuestionAt(startLines, block.startLine + offset, runtimeQuestions())) {
                addAssistButtons(btn, where);
            }
            // Members answered it one by one: Keep open writes `open:` with a summary of their positions (CC-72).
            var individual = mdbIndividualAnswers(startLines, block.startLine + offset);
            if (individual.length) {
                var keep = iconButton('mdb-keep-open-btn', 'circle-large-outline', 'Keep open: answer `open:` with a summary of the positions');
                btn.insertAdjacentElement('afterend', keep);
                keep.addEventListener('click', function(e) {
                    e.stopPropagation();
                    var w = where();
                    var names = {};
                    Object.keys(teamMembers).forEach(function(id) { names[id] = teamMembers[id].displayName; });
                    var initial = /^open:/i.test(w.current.text) ? w.current.text : mdbOpenSummary(mdbIndividualAnswers(w.lines, w.line), names);
                    openEditor(keep, keep, initial, function(value) {
                        var text = value.trim();
                        if (!/^open:/i.test(text)) { text = 'open: ' + text; }
                        if (text === w.current.text.trim()) { return null; }
                        return editFor(w, text);
                    });
                });
            }
        }

        // ---- The options popup of an answer button ----
        var optionsPop = null;
        var hideOptionsTimer = null;
        function hideOptions() {
            if (hideOptionsTimer) { clearTimeout(hideOptionsTimer); hideOptionsTimer = null; }
            if (optionsPop && optionsPop.parentNode) { optionsPop.parentNode.removeChild(optionsPop); }
            optionsPop = null;
        }
        function scheduleHideOptions() {
            if (hideOptionsTimer) { clearTimeout(hideOptionsTimer); }
            hideOptionsTimer = setTimeout(hideOptions, 400);
        }
        function showOptions(btn, question, pick) {
            hideOptions();
            var pop = document.createElement('div');
            pop.className = 'mdb-options-pop';
            question.options.forEach(function(o) {
                var item = document.createElement('div');
                item.className = 'mdb-option' + (o.letter === question.recommended ? ' mdb-option-recommended' : '');
                item.textContent = mdbOptionAnswer(o.letter) + ' ' + o.text;
                item.title = o.letter === question.recommended ? 'Recommended — answer with this option' : 'Answer with this option';
                item.addEventListener('click', function(e) { e.stopPropagation(); hideOptions(); pick(o.letter); });
                pop.appendChild(item);
            });
            var write = document.createElement('div');
            write.className = 'mdb-option mdb-option-write';
            write.textContent = 'Write an answer…';
            write.addEventListener('click', function(e) { e.stopPropagation(); btn.__mdbOpenAnswer(); });
            pop.appendChild(write);
            pop.addEventListener('mouseenter', function() { if (hideOptionsTimer) { clearTimeout(hideOptionsTimer); hideOptionsTimer = null; } });
            pop.addEventListener('mouseleave', scheduleHideOptions);
            var r = btn.getBoundingClientRect();
            pop.style.left = Math.max(4, r.left) + 'px';
            pop.style.top = (r.bottom + 2) + 'px';
            document.body.appendChild(pop);
            optionsPop = pop;
        }

        // ---- Reviewing marks, comments and the whole document ----
        /** Post an edit that needs no editor (a one-click action); the host reports a failure itself. */
        function postEdit(edit) {
            var fileEdit = toFileEdit(edit);
            if (!fileEdit) { return; }
            var id = nextEditId++;
            pendingSaves[id] = { close: function() {}, status: document.createElement('div'), edit: edit };
            restoreScrollTop = contentArea.scrollTop;
            beginBusy('Saving…');
            vscode.postMessage({
                type: 'applyEdit', editId: id, filePath: currentFilePath, notifyOnError: true,
                startLine: fileEdit.startLine, endLine: fileEdit.endLine, expected: fileEdit.expected, replacement: fileEdit.replacement,
            });
        }

        /** The mark's markup and its occurrence among the identical marks of its block. */
        function markAt(span) {
            var wrapper = span && span.closest('.mdb-block');
            var block = wrapper && wrapper.__mdbBlock;
            if (!block) { return null; }
            var raw = span.dataset.raw;
            var occurrence = 0;
            var all = wrapper.querySelectorAll('.mdb-rm');
            for (var i = 0; i < all.length && all[i] !== span; i++) { if (all[i].dataset.raw === raw) { occurrence++; } }
            return { wrapper: wrapper, block: block, raw: raw, occurrence: occurrence };
        }

        var REVIEW_BUSY = { accept: 'Accepting…', reject: 'Rejecting…', remove: 'Removing…', comment: 'Commenting…', edit: 'Saving the comment…' };

        /**
         * One mark decided — accepted, rejected or (a comment) removed — or a
         * comment written on a change or edited (`text`): the host does it with the
         * TomSpecs runtime (annot4, SOM §11.9.3) on the block's lines.
         */
        function postReviewMark(span, decision, text) {
            var at = markAt(span);
            if (at && copyAt(at.block.startLine)) { return; }
            var range = at && mapRange(at.block.startLine, at.block.endLine);
            if (!range) { return; }
            // The mark goes away: the next one takes its place.
            setNavAnchor(navKey(span));
            restoreScrollTop = contentArea.scrollTop;
            beginBusy(REVIEW_BUSY[decision] || 'Saving…');
            var message = {
                type: 'reviewMark', filePath: currentFilePath,
                startLine: range.start, endLine: range.end,
                expected: shownLines().slice(at.block.startLine, at.block.endLine).join('\n'),
                markup: at.raw, occurrence: at.occurrence, decision: decision,
            };
            if (text !== undefined) { message.text = text; }
            vscode.postMessage(message);
        }

        /** Accept, reject or remove one mark: the host decides it with the TomSpecs runtime (annot4). */
        function decideReviewMark(btn) {
            var decision = btn.classList.contains('mdb-rm-accept') ? 'accept' : btn.classList.contains('mdb-rm-reject') ? 'reject' : 'remove';
            postReviewMark(btn.closest('.mdb-rm'), decision);
        }

        /**
         * Why a comment text cannot be written, or null: the runtime refuses an
         * empty one, a mark delimiter (it would open or close a mark) and a blank
         * line (a mark does not span one). Checked here so the editor keeps the text.
         */
        function inlineCommentError(text) {
            if (!text.trim()) { return 'Write the comment first.'; }
            if (/\{>>|\{==|\{\+\+|\{--|\{~~|<<\}/.test(text)) { return 'A comment cannot contain a mark delimiter ({>> {== {++ {-- {~~ <<}).'; }
            if (/\n[ \t]*\n/.test(text)) { return 'A comment cannot contain a blank line.'; }
            return null;
        }

        /** Comment on a change: the editor opens empty; the runtime writes the change comment, quoting the change. */
        function commentOnChange(btn) {
            var span = btn.closest('.mdb-rm');
            var at = markAt(span);
            if (!at || !blockEditable(at.block)) { return; }
            openEditor(btn, at.wrapper, '', function(value) {
                var error = inlineCommentError(value);
                if (error) { return { hold: error }; }
                return { run: function() { postReviewMark(span, 'comment', value.trim()); } };
            });
        }

        /**
         * Edit the comment of an inline mark — a `{>> comment <<}` alone, a change
         * comment or a highlight's — in an editor under its block. The runtime
         * writes it (`editMarkComment`; a change comment keeps its quote); saved
         * empty, a comment is removed. A highlight's comment emptied, or one added
         * to a bare highlight, is written here (mdbEditInlineComment): the highlight
         * stays, which no runtime operation does.
         */
        function editInlineComment(btn) {
            var span = btn.closest('.mdb-rm');
            var at = markAt(span);
            if (!at || !blockEditable(at.block)) { return; }
            var mark = mdbCriticMark(at.raw);
            if (!mark) { return; }
            var initial = mark.kind === 'comment' ? mark.text : (mark.comment || '');
            var highlight = mark.kind === 'highlight';
            openEditor(btn, at.wrapper, initial, function(value) {
                if (value.trim() === initial) { return null; }
                if (highlight && (!mark.comment || !value.trim())) {
                    var source = shownLines().slice(at.block.startLine, at.block.endLine).join('\n');
                    var edited = mdbEditInlineComment(source, at.raw, at.occurrence, value);
                    if (edited.error) { return { hold: edited.error }; }
                    return { startLine: at.block.startLine, endLine: at.block.endLine, expected: source, replacement: edited.text };
                }
                if (!value.trim()) { return { run: function() { postReviewMark(span, 'remove'); } }; }
                var error = inlineCommentError(value);
                if (error) { return { hold: error }; }
                return { run: function() { postReviewMark(span, 'edit', value.trim()); } };
            });
        }

        /** Remove a comment block, and the blank line around it, with one click. */
        function removeCommentBlock(block) {
            var lines = shownLines();
            var comment = mdbCommentAt(lines, block.startLine);
            if (!comment) { return; }
            var start = comment.startLine > 0 && lines[comment.startLine - 1].trim() === '' ? comment.startLine - 1 : comment.startLine;
            var end = lines[comment.endLine] !== undefined && lines[comment.endLine].trim() === '' ? comment.endLine + 1 : comment.endLine;
            postEdit({ startLine: start, endLine: end, expected: lines.slice(start, end).join('\n'), replacement: '' });
        }

        function reviewAll(decision) {
            if (!currentFilePath) { return; }
            restoreScrollTop = contentArea.scrollTop;
            beginBusy(decision === 'reject' ? 'Rejecting all changes…' : 'Accepting all changes…');
            vscode.postMessage({ type: 'reviewAllChanges', filePath: currentFilePath, decision: decision });
        }
        var acceptAllBtn = document.getElementById('acceptAllBtn');
        var rejectAllBtn = document.getElementById('rejectAllBtn');
        if (acceptAllBtn) { acceptAllBtn.addEventListener('click', function() { reviewAll('accept'); }); }
        if (rejectAllBtn) { rejectAllBtn.addEventListener('click', function() { reviewAll('reject'); }); }

        // ---- Team review (SOM §11.9.8): who wrote what, conflicts, what is left ----
        // The members come from the round (its review's review.yaml, or a
        // round.yaml of the layout before; the `reviewTeam` message), the document's own review team and
        // its revision history (the somComments reading). Ids the document
        // names that no source knows are shown by id.
        /** @type {Array<{memberId: string, displayName: string, role: string, guest?: boolean}>} */
        var roundMembers = [];
        /** @type {Array<{memberId: string, displayName: string, role: string, guest?: boolean}>} */
        var docMembers = [];
        /** The document's revision history (CC-89): version, date, author, the round's team and reviewers. */
        var teamRevisions = [];
        /** Member id → `{displayName, role, guest}`, and the ids in team order (the colours follow it). */
        var teamMembers = {};
        var teamOrder = [];
        /** The one member shown ("only Alice's"); '' shows everyone. */
        var teamFilter = '';
        var teamBox = document.getElementById('teamReview');
        var teamBtn = document.getElementById('teamBtn');
        var teamPop = document.getElementById('teamPop');
        var unresolvedCountEl = document.getElementById('unresolvedCount');
        var nextUnresolvedBtn = document.getElementById('nextUnresolvedBtn');

        /** Rebuild the member table from the round, the document and its revisions; the round's names win. */
        function setTeam() {
            teamMembers = {};
            teamOrder = [];
            var add = function(m, guest) {
                if (!m || !m.memberId || teamMembers[m.memberId]) { return; }
                teamMembers[m.memberId] = { displayName: m.displayName || m.memberId, role: m.role || '', guest: !!(guest || m.guest) };
                teamOrder.push(m.memberId);
            };
            roundMembers.forEach(function(m) { add(m, m.guest); });
            docMembers.forEach(function(m) { add(m, false); });
            teamRevisions.forEach(function(r) {
                (r.team || []).forEach(function(m) { add(m, false); });
                (r.reviewers || []).forEach(function(m) { add(m, m.guest); });
            });
            decorateTeamReview();
        }
        function memberName(id) { return teamMembers[id] ? teamMembers[id].displayName : id; }
        /** Every member id the document names: authors, voters, individual answers, conflict alternatives. */
        function namedMembers() {
            var seen = {};
            var ids = [];
            var note = function(id) { if (id && !seen[id] && !mdbIsAgentAuthor(id)) { seen[id] = true; ids.push(id); } };
            teamOrder.forEach(note);
            if (docRoot) {
                docRoot.querySelectorAll('[data-authors]').forEach(function(el) { el.dataset.authors.split('|').forEach(note); });
                docRoot.querySelectorAll('[data-votes]').forEach(function(el) { el.dataset.votes.split('|').forEach(function(v) { note(v.slice(1)); }); });
                docRoot.querySelectorAll('[data-members]').forEach(function(el) { el.dataset.members.split('|').forEach(note); });
            }
            return ids;
        }
        /** A member's chip: the display name in the member's colour, the id and role in its title. */
        function memberChip(id, extraClass, prefix) {
            var chip = document.createElement('span');
            chip.className = 'mdb-chip' + (extraClass ? ' ' + extraClass : '');
            chip.dataset.member = id;
            chip.dataset.prefix = prefix || '';
            paintChip(chip);
            return chip;
        }
        /** A chip's name, colour and title from what is known of its member now. */
        function paintChip(chip) {
            var id = chip.dataset.member;
            var info = teamMembers[id];
            chip.style.setProperty('--mdb-member', mdbMemberColor(id, teamOrder));
            chip.textContent = (chip.dataset.prefix || '') + memberName(id) + (info && info.guest ? ' (guest)' : '');
            chip.title = id + (info && info.role ? ' — ' + info.role : '') + (info && info.guest ? ' — guest, not on the team' : '') + (id === reviewMemberId ? ' (you)' : '');
        }
        function chipRow(className) {
            var row = document.createElement('span');
            row.className = 'mdb-chip-row' + (className ? ' ' + className : '');
            return row;
        }

        /**
         * Chips on the marks (authors, and the votes on a base mark), on comment
         * blocks and on individual answers (`**Answer (alice, bob):**` shown with the
         * display names, CC-71), the filter applied, the counter brought up to date.
         * Runs after every render and patch and when the team becomes known.
         */
        function decorateTeamReview() {
            if (!docRoot) { updateTeamUi(); return; }
            docRoot.querySelectorAll('.mdb-chip-row').forEach(function(el) { el.remove(); });
            docRoot.querySelectorAll('.mdb-rm[data-authors], .mdb-rm[data-votes]').forEach(function(mark) {
                var row = chipRow('mdb-chip-row-mark');
                authorsOf(mark).filter(function(a) { return !mdbIsAgentAuthor(a); }).forEach(function(a) { row.appendChild(memberChip(a)); });
                (mark.dataset.votes ? mark.dataset.votes.split('|') : []).forEach(function(v) {
                    var accept = v.charAt(0) === '+';
                    row.appendChild(memberChip(v.slice(1), accept ? 'mdb-vote mdb-vote-accept' : 'mdb-vote mdb-vote-reject', accept ? '✓ ' : '✗ '));
                });
                if (row.childNodes.length) {
                    var actions = mark.querySelector(':scope > .mdb-rm-actions');
                    mark.insertBefore(row, actions || null);
                }
            });
            docRoot.querySelectorAll('.mdb-comment-block[data-authors]').forEach(function(block) {
                var author = block.dataset.authors;
                if (mdbIsAgentAuthor(author)) { return; }
                block.style.setProperty('--mdb-member', mdbMemberColor(author, teamOrder));
                block.classList.add('mdb-member-block');
                var row = chipRow('mdb-chip-row-comment');
                row.appendChild(memberChip(author));
                block.insertBefore(row, block.firstChild);
            });
            docRoot.querySelectorAll('strong').forEach(function(el) {
                var ids = el.dataset.members ? el.dataset.members.split('|') : null;
                if (!ids) {
                    var m = /^Answer \(([^)]*)\):?$/.exec(textWithTimes(el).trim());
                    if (!m) { return; }
                    var parts = m[1].split(',').map(function(x) { return x.trim(); });
                    ids = parts.filter(function(x) { return x && !MDB_CHANGE_TIME.test(x); });
                    if (ids.length === 0) { return; }
                    el.dataset.members = ids.join('|');
                    var time = parts.filter(function(x) { return MDB_CHANGE_TIME.test(x); })[0];
                    if (time) { el.dataset.changedAt = time; }
                }
                // The members' names, and the time the answer records as its label.
                el.textContent = 'Answer (' + ids.map(memberName).join(', ') + (el.dataset.changedAt ? ', ' : '') + '):';
                if (el.dataset.changedAt) {
                    var label = changeTimeElement(el.dataset.changedAt);
                    if (label) { el.insertBefore(label, el.lastChild.splitText(el.lastChild.length - 2)); }
                }
                el.title = ids.join(', ');
                var line = el.closest('p, li') || el;
                line.dataset.authors = ids.join('|');
                line.classList.add('mdb-individual-answer');
                var row = chipRow('mdb-chip-row-answer');
                ids.forEach(function(id) { row.appendChild(memberChip(id)); });
                el.insertAdjacentElement('afterend', row);
            });
            // Chips drawn before the team was known (a conflict's choices): their names and colours now.
            docRoot.querySelectorAll('.mdb-conflict-bar .mdb-chip').forEach(paintChip);
            applyTeamFilter();
            updateTeamUi();
        }

        /** "Only Alice's": the other members' marks, comments and answers dimmed, and the arrows skip them. */
        function applyTeamFilter() {
            if (!docRoot) { return; }
            docRoot.querySelectorAll('.mdb-team-dim').forEach(function(el) { el.classList.remove('mdb-team-dim'); });
            if (!teamFilter) { return; }
            docRoot.querySelectorAll('[data-authors]').forEach(function(el) {
                if (el.dataset.authors.split('|').indexOf(teamFilter) < 0) { el.classList.add('mdb-team-dim'); }
            });
        }
        function setTeamFilter(id) {
            teamFilter = id;
            navHiddenAuthors = {};
            if (id) {
                namedMembers().forEach(function(a) { if (a !== id) { navHiddenAuthors[a] = true; } });
                docRoot && docRoot.querySelectorAll('[data-authors]').forEach(function(el) {
                    el.dataset.authors.split('|').forEach(function(a) { if (a !== id) { navHiddenAuthors[a] = true; } });
                });
                navHiddenAuthors[NO_AUTHOR] = true;
            }
            applyTeamFilter();
            renderTeamPop();
            showNavCount();
            updateTeamUi();
        }

        /** Conflicts without a decision, team answers not written, change marks not decided. */
        function unresolvedCounts() {
            if (!docRoot) { return { conflicts: 0, questions: 0, changes: 0 }; }
            return {
                conflicts: docRoot.querySelectorAll('.mdb-conflict[data-open="1"]').length,
                questions: docRoot.querySelectorAll('.mdb-answer-btn[data-unanswered="1"]').length,
                changes: docRoot.querySelectorAll('.mdb-rm[data-kind="change"]').length,
            };
        }
        /** The counter and Next unresolved, and the Team button while the document has a team or members' marks. */
        function updateTeamUi() {
            var c = unresolvedCounts();
            var left = c.conflicts + c.questions + c.changes;
            var team = namedMembers().length > 0 || c.conflicts > 0;
            if (unresolvedCountEl) {
                unresolvedCountEl.hidden = !team;
                unresolvedCountEl.textContent = c.conflicts + ' ⚖ · ' + c.questions + ' ? · ' + c.changes + ' ±';
                unresolvedCountEl.title = 'Left to decide: ' + c.conflicts + ' conflict' + (c.conflicts === 1 ? '' : 's') + ', '
                    + c.questions + ' open question' + (c.questions === 1 ? '' : 's') + ', ' + c.changes + ' undecided change' + (c.changes === 1 ? '' : 's');
                unresolvedCountEl.classList.toggle('mdb-all-resolved', left === 0);
            }
            if (nextUnresolvedBtn) {
                nextUnresolvedBtn.hidden = !team;
                nextUnresolvedBtn.disabled = left === 0;
            }
            if (teamBox) { teamBox.hidden = !team; }
            if (teamBtn) { teamBtn.textContent = teamFilter ? 'Only ' + memberName(teamFilter) : 'Team'; }
        }

        /** The Team popup: the legend with the filter and per-author decisions, then the revision history. */
        function renderTeamPop() {
            if (!teamPop) { return; }
            teamPop.innerHTML = '';
            var head = document.createElement('div');
            head.className = 'nav-kind-head';
            head.textContent = 'Members';
            teamPop.appendChild(head);
            var ids = namedMembers();
            var changeAuthors = {};
            if (docRoot) {
                docRoot.querySelectorAll('.mdb-rm[data-kind="change"][data-authors]').forEach(function(el) {
                    authorsOf(el).forEach(function(a) { changeAuthors[a] = (changeAuthors[a] || 0) + 1; });
                });
            }
            var everyone = document.createElement('div');
            everyone.className = 'mdb-team-row';
            var all = document.createElement('button');
            all.className = 'mdb-team-btn' + (teamFilter ? '' : ' mdb-team-active');
            all.dataset.teamOnly = '';
            all.textContent = 'Everyone';
            all.title = 'Show every member\'s marks, comments and answers';
            everyone.appendChild(all);
            teamPop.appendChild(everyone);
            ids.forEach(function(id) {
                var row = document.createElement('div');
                row.className = 'mdb-team-row';
                var only = document.createElement('button');
                only.className = 'mdb-team-btn mdb-team-only' + (teamFilter === id ? ' mdb-team-active' : '');
                only.dataset.teamOnly = id;
                only.title = 'Only ' + memberName(id) + '\'s marks, comments and answers';
                only.appendChild(memberChip(id));
                row.appendChild(only);
                var info = teamMembers[id];
                if (info && info.role) {
                    var role = document.createElement('span');
                    role.className = 'mdb-team-role';
                    role.textContent = info.role;
                    row.appendChild(role);
                }
                if (changeAuthors[id]) {
                    ['accept', 'reject'].forEach(function(decision) {
                        var b = document.createElement('button');
                        b.className = 'mdb-team-btn mdb-team-decide codicon codicon-' + (decision === 'accept' ? 'check-all' : 'discard');
                        b.dataset.teamDecide = decision;
                        b.dataset.teamAuthor = id;
                        b.title = (decision === 'accept' ? 'Accept' : 'Reject') + ' all of ' + memberName(id) + '\'s changes (' + changeAuthors[id] + ')';
                        row.appendChild(b);
                    });
                }
                teamPop.appendChild(row);
            });
            if (teamRevisions.length) {
                var rh = document.createElement('div');
                rh.className = 'nav-kind-head';
                rh.textContent = 'Revision history';
                teamPop.appendChild(rh);
                teamRevisions.forEach(function(r) {
                    var entry = document.createElement('div');
                    entry.className = 'mdb-team-revision';
                    var title = document.createElement('div');
                    title.className = 'mdb-team-revision-title';
                    title.textContent = [r.version ? 'v' + r.version : '', r.date, r.author].filter(Boolean).join(' · ') + (r.summary ? ' — ' + r.summary : '');
                    entry.appendChild(title);
                    var lists = [['Team', r.team || []], ['Reviewers', r.reviewers || []]];
                    lists.forEach(function(pair) {
                        if (!pair[1].length) { return; }
                        var line = document.createElement('div');
                        line.className = 'mdb-team-revision-line';
                        line.appendChild(document.createTextNode(pair[0] + ': '));
                        pair[1].forEach(function(m) {
                            var chip = memberChip(m.memberId, m.guest ? 'mdb-chip-guest' : '');
                            if (m.guest && chip.textContent.indexOf('(guest)') < 0) { chip.textContent += ' (guest)'; }
                            line.appendChild(chip);
                        });
                        entry.appendChild(line);
                    });
                    teamPop.appendChild(entry);
                });
            }
        }
        if (teamBtn && teamPop) {
            teamBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                if (teamPop.hidden) { renderTeamPop(); }
                teamPop.hidden = !teamPop.hidden;
            });
            teamPop.addEventListener('click', function(e) {
                e.stopPropagation();
                var btn = e.target && e.target.closest ? e.target.closest('button') : null;
                if (!btn) { return; }
                if (btn.dataset.teamOnly !== undefined) { setTeamFilter(btn.dataset.teamOnly); return; }
                if (btn.dataset.teamDecide && currentFilePath) {
                    teamPop.hidden = true;
                    restoreScrollTop = contentArea.scrollTop;
                    beginBusy(btn.dataset.teamDecide === 'reject' ? 'Rejecting…' : 'Accepting…');
                    vscode.postMessage({
                        type: 'reviewAuthorChanges', filePath: currentFilePath, author: btn.dataset.teamAuthor,
                        name: memberName(btn.dataset.teamAuthor), decision: btn.dataset.teamDecide,
                    });
                }
            });
            document.addEventListener('click', function() { teamPop.hidden = true; });
        }
        if (nextUnresolvedBtn) { nextUnresolvedBtn.addEventListener('click', function() { navigate(1, ['unresolved']); }); }

        // ---- Conflict blocks: a choice per alternative, keep base, rewrite, Decide, keep open ----
        /** The edit a choice makes on the conflict that opens on the block's first line, read when used. */
        function conflictEdit(block, choice) {
            var lines = shownLines();
            var c = mdbConflictAt(lines, block.startLine);
            return c ? mdbConflictEdit(lines, c, choice) : null;
        }
        function decorateConflict(wrapper, block) {
            var lines = shownLines();
            var c = mdbConflictAt(lines, block.startLine);
            if (!c) { return; }
            wrapper.classList.add('mdb-conflict');
            var unresolved = !c.decision || /^open:/i.test(c.decision);
            wrapper.dataset.open = unresolved ? '1' : '0';
            wrapper.dataset.members = c.alternatives.reduce(function(all, a) { return all.concat(a.members); }, []).join('|');
            var bar = document.createElement('div');
            bar.className = 'mdb-conflict-bar';
            /** @type {{letter?: string, text?: string} | null} */
            var chosen = null;
            var status = document.createElement('span');
            status.className = 'mdb-editor-status';
            var decide = document.createElement('button');
            decide.className = 'mdb-editor-btn mdb-conflict-decide';
            decide.innerHTML = '<span class="codicon codicon-check"></span> Decide';
            decide.title = 'Write the chosen text into the paragraph and remove the conflict';
            decide.disabled = true;
            var pick = function(btn, choice) {
                chosen = choice;
                bar.querySelectorAll('.mdb-conflict-choice').forEach(function(b) { b.classList.toggle('mdb-team-active', b === btn); });
                decide.disabled = false;
            };
            var option = function(label, title, choice, members) {
                var btn = document.createElement('button');
                btn.className = 'mdb-editor-btn mdb-conflict-choice';
                btn.dataset.choice = choice.letter;
                btn.title = title;
                btn.appendChild(document.createTextNode(label + ' '));
                (members || []).forEach(function(id) { btn.appendChild(memberChip(id)); });
                btn.addEventListener('click', function(e) { e.stopPropagation(); pick(btn, choice); });
                bar.appendChild(btn);
            };
            c.alternatives.forEach(function(a) { option('(' + a.letter + ')', 'Take ' + a.members.map(memberName).join(', ') + '\'s text: ' + a.text, { letter: a.letter }, a.members); });
            option('Keep base', 'Keep the text as it was: ' + c.base, { letter: 'base' }, []);
            var rewrite = document.createElement('button');
            rewrite.className = 'mdb-editor-btn mdb-conflict-rewrite';
            rewrite.innerHTML = '<span class="codicon codicon-edit"></span> Rewrite…';
            rewrite.title = 'Write the text yourself, starting from the chosen one';
            rewrite.addEventListener('click', function(e) {
                e.stopPropagation();
                var initial = mdbConflictChosenText(c, chosen || { letter: 'base' }) || '';
                openEditor(rewrite, wrapper, initial, function(value) {
                    if (!value.trim()) { return { hold: 'Write the text first.' }; }
                    return conflictEdit(block, { text: value.trim() });
                });
            });
            bar.appendChild(rewrite);
            decide.addEventListener('click', function(e) {
                e.stopPropagation();
                if (!chosen) { return; }
                var edit = conflictEdit(block, chosen);
                if (!edit) { status.textContent = 'That alternative is not there any more; reload.'; return; }
                setNavAnchor(navKey(wrapper));
                postEdit(edit);
            });
            bar.appendChild(decide);
            var keepOpen = document.createElement('button');
            keepOpen.className = 'mdb-editor-btn mdb-conflict-open';
            keepOpen.innerHTML = '<span class="codicon codicon-circle-large-outline"></span> Keep open…';
            keepOpen.title = 'Hand it back undecided: `open:` and a summary of the positions';
            keepOpen.addEventListener('click', function(e) {
                e.stopPropagation();
                var initial = /^open:/i.test(c.decision) ? c.decision : 'open: ' + c.alternatives.map(function(a) {
                    return a.members.map(memberName).join(', ') + ' (' + a.letter + ') ' + a.text.replace(/\s*\n\s*/g, ' ');
                }).join('; ');
                openEditor(keepOpen, wrapper, initial, function(value) {
                    var text = value.trim();
                    if (!/^open:/i.test(text)) { text = 'open: ' + text; }
                    return conflictEdit(block, { open: text });
                });
            });
            bar.appendChild(keepOpen);
            bar.appendChild(status);
            if (!unresolved) {
                status.textContent = 'Decided: ' + c.decision + ' — applied when the annotations are removed.';
            }
            wrapper.appendChild(bar);
        }

        // ---- Navigation: from change to change, comment to comment, question to question ----
        var NAV_TARGETS = {
            changes: '.mdb-rm[data-kind="change"]',
            comments: '.mdb-comment-block',
            inline: '.mdb-rm[data-kind="note"]',
            questions: '.mdb-answer-btn',
            unanswered: '.mdb-answer-btn[data-unanswered="1"]',
            marked: '.mdb-check-here',
            agent: '.mdb-comment-block[data-agent="1"], .mdb-rm[data-kind="note"][data-agent="1"]',
            conflicts: '.mdb-conflict',
            errors: '.mdb-rd[data-kind="rejected"]',
            // A release's changes: its change marks and the headings of the sections it changed (never decided).
            releaseChanges: '.mdb-rm[data-kind="release-change"], .md-heading[data-changes]',
            // Next unresolved: a conflict without a decision, a question without a team answer, an undecided change.
            unresolved: '.mdb-conflict[data-open="1"], .mdb-answer-btn[data-unanswered="1"], .mdb-rm[data-kind="change"]',
        };
        // ---- Whose: the authors whose comments and changes the arrows find ----
        // Every author the document names (comment blocks' `(author)`, attribution
        // tokens) plus "no author", all ticked at first; an author seen later
        // comes in ticked. Questions and markers are found whoever wrote them.
        var NO_AUTHOR = '';
        var navHiddenAuthors = {};
        var navAuthorsEl = document.getElementById('navAuthors');
        function authorsOf(el) {
            return el.dataset && el.dataset.authors ? el.dataset.authors.split('|') : [];
        }
        /** Whether the author filter lets `el` through. */
        function navAuthorAllows(el) {
            if (!el.classList.contains('mdb-comment-block') && !el.classList.contains('mdb-rm')) { return true; }
            var authors = authorsOf(el);
            if (authors.length === 0) { return !navHiddenAuthors[NO_AUTHOR]; }
            return authors.some(function(a) { return !navHiddenAuthors[a]; });
        }
        // ---- Changed since: what was written or changed at or after a chosen time ----
        // Comment blocks, marks and questions record their change time (SOM
        // §11.9.10, `data-changed-at`); one written without a time is older than
        // any time chosen. Markers and conflicts carry no time and stay found.
        var navSinceEl = document.getElementById('navSince');
        var navSinceAtEl = document.getElementById('navSinceAt');
        /** The chosen time as epoch ms; null for any time (or a chosen time not filled in yet). */
        function navSinceMs() {
            var choice = navSinceEl ? navSinceEl.value : '';
            var now = Date.now();
            if (choice === '1h') { return now - 3600000; }
            if (choice === '24h') { return now - 86400000; }
            if (choice === '7d') { return now - 7 * 86400000; }
            if (choice === 'today') { var d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
            if (choice === 'custom' && navSinceAtEl && navSinceAtEl.value) {
                var ms = Date.parse(navSinceAtEl.value);
                return isNaN(ms) ? null : ms;
            }
            return null;
        }
        /** Whether the "changed since" filter lets `el` through. */
        function navSinceAllows(el) {
            var since = navSinceMs();
            if (since === null) { return true; }
            if (!el.classList.contains('mdb-comment-block') && !el.classList.contains('mdb-rm') && !el.classList.contains('mdb-answer-btn')) { return true; }
            var at = el.dataset.changedAt ? Date.parse(el.dataset.changedAt) : NaN;
            return !isNaN(at) && at >= since;
        }
        if (navSinceEl) {
            navSinceEl.addEventListener('change', function() {
                if (navSinceAtEl) { navSinceAtEl.hidden = navSinceEl.value !== 'custom'; }
            });
        }
        // ---- Change item: the release changes of one change item (release_cycles 05a_rcy1) ----
        // Every change item the document's release change marks and headings name; with one chosen, the
        // release-change targets are only its own. Other kinds are not filtered.
        var navChangeItem = '';
        var navChangeItemsEl = document.getElementById('navChangeItems');
        function changeItemsOf(el) {
            return el.dataset && el.dataset.changes ? el.dataset.changes.split(',') : [];
        }
        /** Whether the change-item filter lets `el` through. */
        function navChangeItemAllows(el) {
            if (!navChangeItem || !el.dataset || el.dataset.changes === undefined) { return true; }
            return changeItemsOf(el).indexOf(navChangeItem) >= 0;
        }
        /** Rebuild the Change item list from the document shown: All, then each item it names, in order. */
        function renderNavChangeItems() {
            if (!navChangeItemsEl) { return; }
            var items = [];
            Array.prototype.forEach.call(docRoot ? docRoot.querySelectorAll('[data-changes]') : [], function(el) {
                changeItemsOf(el).forEach(function(item) { if (items.indexOf(item) < 0) { items.push(item); } });
            });
            items.sort(function(a, b) { return a.localeCompare(b, undefined, { numeric: true }); });
            if (navChangeItem && items.indexOf(navChangeItem) < 0) { navChangeItem = ''; }
            navChangeItemsEl.innerHTML = '';
            if (items.length === 0) {
                navChangeItemsEl.textContent = 'No release changes';
                return;
            }
            [''].concat(items).forEach(function(item) {
                var label = document.createElement('label');
                var radio = document.createElement('input');
                radio.type = 'radio';
                radio.name = 'navChangeItem';
                radio.dataset.navChangeItem = item;
                radio.checked = item === navChangeItem;
                label.appendChild(radio);
                label.appendChild(document.createTextNode(' ' + (item || 'Every change item')));
                navChangeItemsEl.appendChild(label);
            });
        }
        if (navChangeItemsEl) {
            navChangeItemsEl.addEventListener('change', function(e) {
                var radio = e.target;
                if (!radio || radio.dataset.navChangeItem === undefined) { return; }
                navChangeItem = radio.dataset.navChangeItem;
                // Choosing an item steps through its changes: the release changes are what the arrows find.
                if (navChangeItem) {
                    navKindBoxes.forEach(function(b) { b.checked = b.dataset.navKind === 'releaseChanges'; });
                }
            });
        }
        /** Whether the author, the "changed since" and the change-item filters let `el` through. */
        function navAllows(el) {
            return navAuthorAllows(el) && navSinceAllows(el) && navChangeItemAllows(el);
        }
        /** The targets of `selector` in document order that the filters let through. */
        function navTargetsOf(selector) {
            return Array.prototype.slice.call(docRoot.querySelectorAll(selector)).filter(navAllows);
        }
        /** Rebuild the Whose list from the document shown, keeping what was unticked. */
        function renderNavAuthors() {
            if (!navAuthorsEl) { return; }
            var seen = {};
            Array.prototype.forEach.call(docRoot.querySelectorAll('.mdb-comment-block, .mdb-rm'), function(el) {
                var authors = authorsOf(el);
                if (authors.length === 0) { seen[NO_AUTHOR] = true; }
                authors.forEach(function(a) { seen[a] = true; });
            });
            var names = Object.keys(seen).filter(function(a) { return a !== NO_AUTHOR; }).sort(function(a, b) {
                return Number(mdbIsAgentAuthor(a)) - Number(mdbIsAgentAuthor(b)) || a.localeCompare(b);
            });
            if (seen[NO_AUTHOR]) { names.push(NO_AUTHOR); }
            navAuthorsEl.innerHTML = '';
            if (names.length === 0) {
                navAuthorsEl.textContent = 'No comments or changes';
                return;
            }
            names.forEach(function(name) {
                var label = document.createElement('label');
                var box = document.createElement('input');
                box.type = 'checkbox';
                box.dataset.navAuthor = name;
                box.checked = !navHiddenAuthors[name];
                label.appendChild(box);
                label.appendChild(document.createTextNode(' ' + (name === NO_AUTHOR ? '(no author)' : name + (name === reviewMemberId ? ' (you)' : ''))));
                navAuthorsEl.appendChild(label);
            });
        }
        if (navAuthorsEl) {
            navAuthorsEl.addEventListener('change', function(e) {
                var box = e.target;
                if (!box || box.dataset.navAuthor === undefined) { return; }
                if (box.checked) { delete navHiddenAuthors[box.dataset.navAuthor]; } else { navHiddenAuthors[box.dataset.navAuthor] = true; }
            });
        }
        var navKindBtn = document.getElementById('navKindBtn');
        var navKindPop = document.getElementById('navKindPop');
        var navKindBoxes = navKindPop ? Array.prototype.slice.call(navKindPop.querySelectorAll('input[data-nav-kind]')) : [];
        /** The kinds ticked in the popup, in its order. */
        function navKinds() {
            return navKindBoxes.filter(function(b) { return b.checked; }).map(function(b) { return b.dataset.navKind; });
        }
        /** One selector for every target of `kinds`: querySelectorAll gives them in document order. */
        function navSelector(kinds) {
            return kinds.map(function(k) { return NAV_TARGETS[k]; }).filter(Boolean).join(', ');
        }
        function updateNavKindLabel() {
            if (!navKindBtn) { return; }
            var ticked = navKindBoxes.filter(function(b) { return b.checked; });
            var name = function(b) { return b.parentNode.textContent.trim(); };
            navKindBtn.textContent = ticked.length === 0 ? 'Nothing'
                : ticked.length === navKindBoxes.length ? 'All'
                    : name(ticked[0]) + (ticked.length > 1 ? ' + ' + (ticked.length - 1) : '');
            navKindBtn.title = 'What the arrows step through: ' + (ticked.length ? ticked.map(name).join(', ') : 'nothing') + ' — tick one kind or several';
            // A "changed since" filter in force is said on the button too.
            var since = navSinceEl && navSinceEl.value ? navSinceEl.options[navSinceEl.selectedIndex].textContent.replace(/…$/, '') : '';
            if (since) {
                navKindBtn.textContent += ' · since';
                navKindBtn.title += '; only what changed since: ' + since.toLowerCase();
            }
        }
        var navCurrent = null;
        // Where navigation goes on from after a save or a decision replaced
        // the element navigated to last: `{line, ord}` (mdbNavPick), or null.
        var navAnchor = null;
        function setNavAnchor(key) {
            if (!key) { return; }
            if (navCurrent) { navCurrent.classList.remove('mdb-nav-current'); }
            navCurrent = null;
            navAnchor = key;
        }
        /** A target's position: its source line and, for a mark, its index among the block's marks. */
        function navKey(el) {
            if (el.__mdbLine) { return { line: el.__mdbLine(), ord: 0 }; }
            var wrapper = el.closest('.mdb-block');
            var block = wrapper && wrapper.__mdbBlock;
            if (!block) { return null; }
            var ord = 0;
            if (el.classList.contains('mdb-rm')) { ord = Array.prototype.indexOf.call(wrapper.querySelectorAll('.mdb-rm'), el); }
            return { line: block.startLine, ord: ord };
        }
        /** What is shown above a target when going there: its question, the paragraph a comment is on. */
        function navContext(el) {
            if (el.__mdbLine) {
                var q = mdbQuestionAt(shownLines(), el.__mdbLine(), runtimeQuestions());
                if (q) {
                    for (var i = 0; i < shownBlocks.length; i++) {
                        if (shownBlocks[i].startLine <= q.line && q.line < shownBlocks[i].endLine && shownWrappers[i]) { return shownWrappers[i]; }
                    }
                }
            }
            if (el.classList.contains('mdb-comment-block')) {
                var before = el.previousElementSibling;
                return before && before.classList.contains('mdb-block') ? before : el;
            }
            return el.closest('.mdb-block') || el;
        }
        function navigate(delta, forceKinds) {
            if (openEditors > 0) { return; }
            var kinds = forceKinds || navKinds();
            var selector = navSelector(kinds);
            if (!selector) { return; }
            var targets = navTargetsOf(selector);
            if (targets.length === 0) { return; }
            var index = navCurrent && navCurrent.isConnected ? targets.indexOf(navCurrent) : -1;
            if (index >= 0) {
                index = (index + delta + targets.length) % targets.length;
            } else if (navAnchor) {
                index = mdbNavPick(targets.map(navKey), navAnchor, delta);
                if (index < 0) { index = 0; }
            } else if (delta > 0) {
                // From the reading position: the first one at or below the top of the view.
                index = targets.findIndex(function(t) { return offsetInView(t) >= 0; });
                if (index < 0) { index = 0; }
            } else {
                index = -1;
                for (var i = targets.length - 1; i >= 0; i--) { if (offsetInView(targets[i]) < 0) { index = i; break; } }
                if (index < 0) { index = targets.length - 1; }
            }
            if (navCurrent) { navCurrent.classList.remove('mdb-nav-current'); }
            navAnchor = null;
            navCurrent = targets[index];
            navCurrent.classList.add('mdb-nav-current');
            showNavCount();
            // An unanswered question opens ready to answer, the recommended option filled in.
            var editor = kinds.indexOf('unanswered') >= 0 && navCurrent.dataset.unanswered === '1' && navCurrent.__mdbOpenAnswer
                ? navCurrent.__mdbOpenAnswer() : null;
            // The question (or the commented paragraph) at the top, the target — or its editor — in view.
            jumpWithinDocument(navCurrent, navContext(navCurrent), editor || navCurrent);
        }
        /**
         * How many targets the ticked kinds have and which is current (`2/4`,
         * `–/4` before the first step): after each step and change of the
         * kinds at once, after a change of the document (a decision, a save, a
         * render) once it has settled.
         */
        var navCountEl = document.getElementById('navCount');
        function showNavCount() {
            if (!navCountEl) { return; }
            var selector = navSelector(navKinds());
            if (!selector) { navCountEl.textContent = ''; return; }
            var targets = navTargetsOf(selector);
            var index = navCurrent && navCurrent.isConnected ? targets.indexOf(navCurrent) : -1;
            navCountEl.textContent = mdbCountLabel(index, targets.length);
        }
        var navCountTimer = null;
        if (typeof MutationObserver !== 'undefined') {
            new MutationObserver(function() {
                if (navCountTimer) { clearTimeout(navCountTimer); }
                navCountTimer = setTimeout(function() { navCountTimer = null; showNavCount(); updateErrorHint(); applyEmbedded(); }, 100);
            }).observe(contentArea, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-unanswered'] }); // docRoot is replaced on a full render
        }
        var navPrevBtn = document.getElementById('navPrevBtn');
        var navNextBtn = document.getElementById('navNextBtn');
        if (navPrevBtn) { navPrevBtn.addEventListener('click', function() { navigate(-1); }); }
        if (navNextBtn) { navNextBtn.addEventListener('click', function() { navigate(1); }); }
        if (navKindPop) {
            navKindPop.addEventListener('change', function() {
                updateNavKindLabel();
                showNavCount();
                // Other kinds go on from the current target: after it while it is
                // still one of them, else from its place.
                if (navCurrent && navCurrent.isConnected) {
                    var selector = navSelector(navKinds());
                    if (!selector || !navCurrent.matches(selector) || !navAllows(navCurrent)) { setNavAnchor(navKey(navCurrent)); }
                } else if (navCurrent) {
                    navCurrent.classList.remove('mdb-nav-current');
                    navCurrent = null;
                }
            });
            navKindPop.addEventListener('click', function(e) { e.stopPropagation(); });
        }
        if (navKindBtn && navKindPop) {
            navKindBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                if (navKindPop.hidden) { renderNavAuthors(); renderNavChangeItems(); }
                navKindPop.hidden = !navKindPop.hidden;
            });
            document.addEventListener('click', function() { navKindPop.hidden = true; });
            updateNavKindLabel();
        }

        function escapeHtml(text) {
            var div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        }

        // ---- Anchor Scrolling ----
        /** The element of the shown document an anchor names, or null (the lookup scrollToAnchor goes to). */
        function anchorTarget(anchor, byId) {
            if (!anchor || !contentArea) { return null; }

            // The order (vscimpb150): an element with that exact id; a heading or an
            // anchored table row carrying the anchor as its section id (`<!--[TOKEN]-->`,
            // data-fullid: its last id, or a dotted full id as a whole; the first in
            // document order); the marked slug; the heading text. A section id the host
            // found in the file (`byId`, the fragment-by-id step of the link resolution,
            // 05b_rdv1) is looked up by id only: never by slug or heading text.
            var target = document.getElementById(anchor);
            // An empty anchor inside a heading (`<a id="…"></a>`, the form SOM Markdown writes): the heading is the target.
            if (target && !String(target.textContent || '').trim() && target.closest) {
                target = target.closest('h1, h2, h3, h4, h5, h6, [class^="heading"]') || target;
            }

            if (!target) {
                var sectioned = Array.prototype.filter.call(
                    contentArea.querySelectorAll('h1, h2, h3, h4, h5, h6, tr.mdb-id-row'),
                    function(h) { return !!(h.dataset && h.dataset.fullid); });
                var at = mdbSectionAnchorIndex(anchor, sectioned.map(function(h) { return h.dataset.fullid; }));
                if (at >= 0) { target = sectioned[at]; }
            }

            // If not found, try common heading ID patterns generated by marked.js
            if (!target && !byId) {
                // marked.js generates IDs by lowercasing and replacing spaces/special chars
                var normalizedAnchor = anchor.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');
                target = document.getElementById(normalizedAnchor);
            }

            // Try finding by heading text content: the heading's own words, without its
            // section-id label and fold controls, trimmed (the rendered text ends in a space).
            if (!target && !byId) {
                var headings = contentArea.querySelectorAll('h1, h2, h3, h4, h5, h6');
                for (var i = 0; i < headings.length; i++) {
                    var h = headings[i];
                    var headingId = h.id || '';
                    var words = h.cloneNode(true);
                    Array.prototype.forEach.call(
                        words.querySelectorAll('.md-heading-id, .md-heading-fullid, .mdb-heading-changes, .mdb-fold-btn, .mdb-fold-level, button'),
                        function(el) { el.remove(); });
                    var headingText = (words.textContent || '').trim().toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');
                    if (headingId === anchor || headingText === anchor || headingText === anchor.toLowerCase()) {
                        target = h;
                        break;
                    }
                }
            }

            return target || null;
        }

        function scrollToAnchor(anchor, record, byId) {
            if (!anchor || !contentArea) return false;
            var target = anchorTarget(anchor, byId);
            if (target && record) {
                jumpWithinDocument(target);
                return true;
            }
            if (target) {
                revealElement(target);
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                // Add a brief highlight effect
                target.style.transition = 'background-color 0.3s';
                target.style.backgroundColor = 'var(--vscode-editor-findMatchHighlightBackground)';
                setTimeout(function() {
                    target.style.backgroundColor = '';
                }, 1500);
                return true;
            }
            return false;
        }

        function initMermaid() {
            if (typeof mermaid === 'undefined' || !contentArea) return;
            try {
                contentArea.querySelectorAll('pre > code.language-mermaid').forEach(function(codeEl) {
                    var pre = codeEl.parentElement;
                    if (!pre || !pre.parentElement) return;
                    var mermaidDiv = document.createElement('div');
                    mermaidDiv.className = 'mermaid';
                    mermaidDiv.textContent = codeEl.textContent || '';
                    pre.parentElement.replaceChild(mermaidDiv, pre);
                });
                mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'loose' });
                mermaid.run({ nodes: contentArea.querySelectorAll('.mermaid') });
            } catch (err) {
                console.error('Mermaid render failed', err);
            }
        }

        // ---- Links in plain text ----
        // Headings carry their dotted full id (`SBP.STKG.TOENV`); a section
        // reference `STKG > TOENV` names its last id and, outer first, ids
        // above it. Indexed by last id after each full render.
        var headingsById = {};

        function indexHeadings(headings, rows) {
            headingsById = {};
            headings.concat(rows || []).forEach(function(h) {
                var full = h.dataset.fullid || '';
                var last = full.slice(full.lastIndexOf('.') + 1);
                (headingsById[last] = headingsById[last] || []).push(h);
            });
        }

        function headingForRef(ids) {
            var candidates = headingsById[ids[ids.length - 1]];
            if (!candidates) { return null; }
            var i = mdbResolveSectionRef(ids, candidates.map(function(h) { return h.dataset.fullid; }));
            return i >= 0 ? candidates[i] : null;
        }

        /** Turn section references and plain-text .md paths in these blocks into links. */
        function linkify(wrappers) {
            wrappers.forEach(function(wrapper) {
                var walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
                var nodes = [];
                for (var n = walker.nextNode(); n; n = walker.nextNode()) {
                    var host = n.parentNode;
                    if (host && host.closest && host.closest('a, pre, button, textarea, .md-heading-fullid, .md-heading-id, .mdb-heading-changes')) { continue; }
                    nodes.push(n);
                }
                nodes.forEach(linkifyTextNode);
            });
        }

        function linkifyTextNode(node) {
            var text = node.nodeValue || '';
            var found = [];
            mdbSectionRefs(text).forEach(function(r) {
                var target = headingForRef(r.ids);
                // A single id inside its own heading is that heading's name, not a reference to it.
                if (target && !(r.ids.length === 1 && target.contains(node))) { found.push({ start: r.start, end: r.end, ref: r.ids.join(' > ') }); }
            });
            mdbMdPaths(text).forEach(function(m) { found.push({ start: m.start, end: m.end, path: m.path }); });
            // Todo ids of a known quest (vscimpb207): only those the host found in its index.
            if (docTodoIds) {
                TODO_ID_CANDIDATE.lastIndex = 0;
                for (var tm = TODO_ID_CANDIDATE.exec(text); tm; tm = TODO_ID_CANDIDATE.exec(text)) {
                    if (Object.prototype.hasOwnProperty.call(docTodoIds, tm[0])) {
                        found.push({ start: tm.index, end: tm.index + tm[0].length, todo: tm[0], quest: docTodoIds[tm[0]] });
                    }
                }
            }
            if (found.length === 0) { return; }
            found.sort(function(a, b) { return a.start - b.start; });
            var frag = document.createDocumentFragment();
            var at = 0;
            found.forEach(function(f) {
                if (f.start < at) { return; }   // overlaps the one before
                if (f.start > at) { frag.appendChild(document.createTextNode(text.slice(at, f.start))); }
                var a = document.createElement('a');
                a.textContent = text.slice(f.start, f.end);
                if (f.todo) {
                    var slash = f.todo.indexOf('/');
                    a.className = 'todo-id-link';
                    a.href = '#';
                    a.dataset.todoLink = slash > 0 ? f.todo.slice(slash + 1) : f.todo;
                    a.dataset.todoLinkQuest = f.quest || '';
                    a.title = 'Open todo ' + (f.quest ? f.quest + '/' : '') + a.dataset.todoLink + ' in the @TOM TODO panel';
                } else if (f.ref) {
                    a.className = 'mdb-secref';
                    a.href = '#';
                    a.dataset.secref = f.ref;
                    a.title = 'Go to ' + f.ref;
                } else {
                    a.className = 'mdb-autolink';
                    a.setAttribute('href', f.path);
                }
                frag.appendChild(a);
                at = f.end;
            });
            if (at < text.length) { frag.appendChild(document.createTextNode(text.slice(at))); }
            node.parentNode.replaceChild(frag, node);
        }

        // ---- Navigation within the document ----
        // Following a section reference or an anchor records where the reader
        // was; the second pair of arrows walks those positions back and forth.
        var docBack = [];
        var docForward = [];

        /** The top-level element at the top of the view, or null. */
        function topVisibleElement() {
            if (!document.elementFromPoint) { return null; }
            var r = contentArea.getBoundingClientRect();
            for (var y = r.top + 8; y < r.top + 120; y += 16) {
                var hit = topElementOf(document.elementFromPoint(r.left + r.width / 2, y));
                if (hit) { return hit; }
            }
            return null;
        }

        function offsetInView(el) {
            return el.getBoundingClientRect().top - contentArea.getBoundingClientRect().top;
        }

        function capturePosition() {
            var el = topVisibleElement();
            return { el: el, delta: el ? offsetInView(el) : 0, scrollTop: contentArea.scrollTop };
        }

        function restorePosition(pos) {
            if (pos.el && pos.el.isConnected) {
                revealElement(pos.el);
                contentArea.scrollTop += offsetInView(pos.el) - pos.delta;
            } else {
                contentArea.scrollTop = pos.scrollTop;
            }
        }

        // ---- Reading position across documents ----
        // The panel's history (backend) keeps, per visited document, the source
        // line of the block at the top of the view and its offset: sent with
        // every navigation message and, debounced, after scrolling.

        function readingPosition() {
            var el = topVisibleElement();
            var block = el && el.__mdbBlock;
            return { line: block ? block.startLine : null, delta: el ? offsetInView(el) : 0, scrollTop: contentArea.scrollTop };
        }

        /** The wrapper of the first block starting at or after `line`. */
        function wrapperAtLine(line) {
            var lo = 0;
            var hi = shownBlocks.length;
            while (lo < hi) {
                var mid = (lo + hi) >> 1;
                if (shownBlocks[mid].startLine < line) { lo = mid + 1; } else { hi = mid; }
            }
            return shownWrappers[lo] || null;
        }

        function restoreReadingPosition(pos) {
            var el = typeof pos.line === 'number' ? wrapperAtLine(pos.line) : null;
            if (!el) {
                contentArea.scrollTop = pos.scrollTop || 0;
                return;
            }
            revealElement(el);
            var place = function() {
                var off = offsetInView(el) - (pos.delta || 0);
                if (Math.abs(off) > 1) { contentArea.scrollTop += off; }
                return Math.abs(off) <= 1;
            };
            place();
            // Blocks laid out only once on screen get their real height over
            // the next frames: keep placing the block until it holds still,
            // unless the reader starts scrolling.
            var stableFrames = 0;
            var frames = 0;
            var gen = renderGen;
            readerMoved = false;
            requestAnimationFrame(function settle() {
                if (readerMoved || gen !== renderGen || !el.isConnected) { return; }
                stableFrames = place() ? stableFrames + 1 : 0;
                if (stableFrames < 3 && ++frames < 60) { requestAnimationFrame(settle); }
            });
        }

        // The reader scrolling by hand ends the settling above.
        var readerMoved = false;
        ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function(type) {
            if (contentArea) { contentArea.addEventListener(type, function() { readerMoved = true; }, { passive: true }); }
        });

        var positionTimer = null;
        if (contentArea) {
            contentArea.addEventListener('scroll', function() {
                clearTimeout(positionTimer);
                positionTimer = setTimeout(function() {
                    if (!currentFilePath || contentArea.getAttribute('aria-busy') === 'true') { return; }
                    vscode.postMessage({ type: 'readingPosition', filePath: currentFilePath, position: readingPosition() });
                }, 300);
            });
        }

        // ---- Review navigation (capability reviewNavigation) ----
        // The host reveals an item of the document (`revealItem`: a heading, a question, a comment, an inline mark,
        // a proposed answer, a conflict block — by its line or its id); the page reports the heading in view
        // (`headingInView`, throttled, only when it changes) so a host can follow the reader in its outline.

        /** The first shown line of file line `line` (the same line without CR/LF conversion), or -1. */
        function shownLineOfFile(line) {
            if (typeof line !== 'number' || line < 0) { return -1; }
            if (!crlfMode || !lineMap) { return line; }
            for (var k = 0; k < lineMap.length; k++) { if (lineMap[k] >= line) { return k; } }
            return -1;
        }

        /** The shown line of a review block's header with id `id` (`> **❓ BQ-81 — …`, `> ⬆️ **C-12** …`, `> ⚖️ **X-1 — …`), or -1. */
        function reviewHeaderLine(id) {
            var escId = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            var head = new RegExp('^\\s*(?:>\\s*)+(?:[^*\\s]+\\s*)?\\*\\*(?:\u2753\\s*)?' + escId + '(?=[\\s(:*\u2014\u2013-]|$)');
            var lines = shownLines();
            var inFence = false;
            for (var i = 0; i < lines.length; i++) {
                if (/^\s*(```|~~~)/.test(lines[i])) { inFence = !inFence; continue; }
                if (!inFence && head.test(lines[i])) { return i; }
            }
            return -1;
        }

        /** The proposed answer under the question whose header is on shown line `header`, or -1. */
        function proposedAnswerLine(header) {
            var lines = shownLines();
            for (var j = header + 1; j < lines.length && /^\s*>/.test(lines[j]); j++) {
                if (/\*\*Proposed answer\*\*/.test(lines[j])) { return j; }
            }
            return -1;
        }

        /** The wrapper of the block that holds shown line `line`, or null. */
        function wrapperHolding(line) {
            var at = -1;
            for (var k = 0; k < shownBlocks.length && shownBlocks[k].startLine <= line; k++) { at = k; }
            // A line between two blocks (a blank line) belongs to the block before it.
            return at < 0 ? null : shownWrappers[at] || null;
        }

        /** The element `revealItem` names, or null. */
        function revealTarget(item) {
            var line = -1;
            if (typeof item.line === 'number') {
                line = shownLineOfFile(item.line);
            } else if (item.id) {
                line = reviewHeaderLine(item.id);
                if (line >= 0 && item.kind === 'proposedAnswer') { line = proposedAnswerLine(line); }
                if (line < 0 && item.kind !== 'proposedAnswer') {
                    var heading = anchorTarget(String(item.id), false);
                    if (heading) { return heading; }
                }
            }
            if (line < 0) { return null; }
            var wrapper = wrapperHolding(line);
            if (!wrapper) { return null; }
            if (item.markup) {
                var marks = Array.prototype.filter.call(wrapper.querySelectorAll('.mdb-rm'), function(m) { return m.dataset.raw === item.markup; });
                var mark = marks[Math.max(0, Number(item.occurrence) || 0)];
                if (mark) { return mark; }
            }
            return wrapper;
        }

        /** Scroll to the item and highlight it; answers whether it was found. */
        function revealItem(item) {
            var target = revealTarget(item || {});
            if (!target) { return false; }
            revealElement(target);
            if (target.scrollIntoView) { target.scrollIntoView({ block: 'center' }); }
            Array.prototype.forEach.call(document.querySelectorAll('.mdb-revealed'), function(el) { el.classList.remove('mdb-revealed'); });
            target.classList.add('mdb-revealed');
            setTimeout(function() { target.classList.remove('mdb-revealed'); }, 2000);
            window.__mdbLastReveal = target;
            return true;
        }

        /** A `revealItem` that came while the document was being rendered: done once it is. */
        var pendingReveal = null;
        var rendering = false;
        function takeReveal(item) {
            if (rendering) { pendingReveal = item; return; }
            if (!revealItem(item)) { pendingReveal = item; }
        }

        /** The words of a heading, without its id label and controls. */
        function headingWords(h) {
            var words = h.cloneNode(true);
            Array.prototype.forEach.call(
                words.querySelectorAll('.md-heading-id, .md-heading-fullid, .mdb-heading-changes, .mdb-fold-btn, .mdb-fold-level, button'),
                function(el) { el.remove(); });
            return (words.textContent || '').trim();
        }

        /** The heading in view: the last heading at or above the top of the view (else the first below it), or null. */
        function headingInView() {
            if (!docRoot || !contentArea) { return null; }
            var top = contentArea.getBoundingClientRect().top + 8;
            var found = null;
            var headings = docRoot.querySelectorAll('h1, h2, h3, h4, h5, h6');
            for (var i = 0; i < headings.length; i++) {
                var h = headings[i];
                if (!h.offsetParent && h.getClientRects().length === 0 && found) { continue; }
                if (h.getBoundingClientRect().top <= top || !found) { found = h; } else { break; }
            }
            if (!found) { return null; }
            var wrapper = found.closest ? found.closest('.mdb-block') : null;
            var block = wrapper && wrapper.__mdbBlock;
            var shown = block ? block.startLine : -1;
            var line = shown >= 0 ? fileLine(shown) : -1;
            var full = (found.dataset && found.dataset.fullid) || '';
            var words = headingWords(found);
            // Its section id; else its anchor: the element's id, or the slug a link to it writes.
            var slug = words.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');
            return {
                line: line >= 0 ? line : null,
                id: full ? full.slice(full.lastIndexOf('.') + 1) : (found.id || slug || null),
                fullId: full || null,
                text: words,
                level: Number(found.tagName.slice(1)) || 0,
            };
        }

        var headingReported = undefined;
        var headingTimer = null;
        var headingLast = 0;
        /** Report the heading in view when it changed: at most every 250 ms while the reader scrolls, and once after. */
        function reportHeading() {
            if (!mdbCan('reviewNavigation') || !currentFilePath) { return; }
            var run = function() {
                headingTimer = null;
                headingLast = Date.now();
                var heading = headingInView();
                var key = JSON.stringify([currentFilePath, heading]);
                if (key === headingReported) { return; }
                headingReported = key;
                vscode.postMessage({ type: 'headingInView', filePath: currentFilePath, heading: heading });
            };
            if (headingTimer) { return; }
            headingTimer = setTimeout(run, Math.max(0, 250 - (Date.now() - headingLast)));
        }
        if (contentArea) { contentArea.addEventListener('scroll', reportHeading, { passive: true }); }

        function flash(el) {
            el.style.transition = 'background-color 0.3s';
            el.style.backgroundColor = 'var(--vscode-editor-findMatchHighlightBackground)';
            setTimeout(function() { el.style.backgroundColor = ''; }, 1500);
        }

        /**
         * Go to `target`, remembering where the reader was. With `context`, that
         * is put at the top instead (the question of an answer), as long as
         * `keep` (the target, or its open editor) stays in view.
         */
        function jumpWithinDocument(target, context, keep) {
            docBack.push(capturePosition());
            docForward = [];
            revealElement(target);
            if (keep) {
                var view = contentArea.clientHeight || contentArea.getBoundingClientRect().height;
                var keepBottom = keep.getBoundingClientRect().bottom - contentArea.getBoundingClientRect().top;
                contentArea.scrollTop += mdbRevealDelta(offsetInView(context || target), keepBottom, view, 8);
            } else {
                contentArea.scrollTop += offsetInView(target) - 8;
            }
            flash(target);
            updateDocNav();
        }

        function updateDocNav() {
            if (docBackBtn) { docBackBtn.disabled = docBack.length === 0; }
            if (docForwardBtn) { docForwardBtn.disabled = docForward.length === 0; }
        }

        function resetDocNav() {
            docBack = [];
            docForward = [];
            updateDocNav();
        }

        if (docBackBtn) {
            docBackBtn.addEventListener('click', function() {
                if (docBack.length === 0) { return; }
                docForward.push(capturePosition());
                restorePosition(docBack.pop());
                updateDocNav();
            });
        }
        if (docForwardBtn) {
            docForwardBtn.addEventListener('click', function() {
                if (docForward.length === 0) { return; }
                docBack.push(capturePosition());
                restorePosition(docForward.pop());
                updateDocNav();
            });
        }

        // ---- Export / Import of the readable rendition (capability readableExchange) ----
        // A TomSpecs document only: Export writes `<stem>.readable.md` (the strip's switches chosen here, the
        // stakeholder preset first), then HTML or PDF from it; Import merges a changed copy back after a preview of
        // what it would do (merged values, PLACED pieces, conflicts). The host does the work (src/tools/readable-exchange.ts).
        var READABLE_KINDS = ['provenance', 'trace', 'editorial', 'aside', 'linked', 'derived', 'comments'];
        var READABLE_KIND_TITLES = {
            provenance: 'where a statement came from', trace: 'what a statement rests on', editorial: 'notes for authors and checkers',
            aside: 'secondary text', linked: 'where else a section stands', derived: 'values derived from others', comments: 'review comments, questions and marks',
        };
        var exchangeBox = document.getElementById('readableExchange');
        var exchangeDialog = document.getElementById('exchangeDialog');
        /** Whether the shown file is a TomSpecs document (its rendition or its YAML). */
        function isSpecDocument(file) { return /\.tomspecs\.(md|yaml)$/.test(String(file || '')); }
        function updateExchangeButtons() {
            if (exchangeBox) { exchangeBox.hidden = !(mdbCan('readableExchange') && isSpecDocument(currentFilePath)); }
        }
        function closeExchangeDialog() {
            if (!exchangeDialog) { return; }
            exchangeDialog.hidden = true;
            exchangeDialog.innerHTML = '';
        }
        /** The stakeholder preset (`-drop:all --heading-divs`) or everything kept. */
        function applyExportPreset(name) {
            Array.prototype.forEach.call(exchangeDialog.querySelectorAll('select[data-kind]'), function(sel) { sel.value = name === 'stakeholder' ? 'drop' : 'keep'; });
            exchangeDialog.querySelector('#xHeadingDivs').checked = name === 'stakeholder';
            exchangeDialog.querySelector('#xAppendixRefs').checked = false;
        }
        function openExportDialog() {
            if (!exchangeDialog) { return; }
            var rows = READABLE_KINDS.map(function(kind) {
                var choices = kind === 'comments' ? ['keep', 'drop'] : ['keep', 'drop', 'unmark', 'appendix'];
                return '<tr><td title="' + escapeHtml(READABLE_KIND_TITLES[kind]) + '">' + escapeHtml(kind) + '</td><td><select data-kind="' + kind + '">'
                    + choices.map(function(c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') + '</select></td></tr>';
            }).join('');
            exchangeDialog.innerHTML = '<div class="mdb-exchange-box" role="dialog" aria-label="Export">'
                + '<h3>Export a readable rendition</h3>'
                + '<div class="mdb-exchange-row">Preset: <button class="mdb-exchange-btn" data-preset="stakeholder">Stakeholder</button>'
                + ' <button class="mdb-exchange-btn" data-preset="full">Everything</button></div>'
                + '<table class="mdb-exchange-kinds">' + rows + '</table>'
                + '<label class="mdb-exchange-row"><input type="checkbox" id="xHeadingDivs"> Deep headings (level 7 and more) as styled divs</label>'
                + '<label class="mdb-exchange-row"><input type="checkbox" id="xAppendixRefs"> A link from each moved note to its appendix entry</label>'
                + '<div class="mdb-exchange-row">Format: '
                + ['pdf', 'html', 'readable'].map(function(f) { return '<label><input type="radio" name="xFormat" value="' + f + '"' + (f === 'pdf' ? ' checked' : '') + '> ' + (f === 'readable' ? '.readable.md only' : f.toUpperCase()) + '</label>'; }).join(' ')
                + '</div>'
                + '<div class="mdb-exchange-actions"><button class="mdb-exchange-btn mdb-exchange-primary" data-exchange="export">Export</button>'
                + '<button class="mdb-exchange-btn" data-exchange="cancel">Cancel</button></div></div>';
            applyExportPreset('stakeholder');
            exchangeDialog.hidden = false;
        }
        /** The dialog's choices as the export message's switches. */
        function exportChoices() {
            var out = { drop: [], unmark: [], appendix: [] };
            Array.prototype.forEach.call(exchangeDialog.querySelectorAll('select[data-kind]'), function(sel) {
                if (out[sel.value]) { out[sel.value].push(sel.dataset.kind); }
            });
            var format = exchangeDialog.querySelector('input[name="xFormat"]:checked');
            out.headingDivs = exchangeDialog.querySelector('#xHeadingDivs').checked;
            out.appendixReferences = exchangeDialog.querySelector('#xAppendixRefs').checked;
            out.format = format ? format.value : 'pdf';
            return out;
        }
        function previewList(title, entries, cls) {
            if (!entries || !entries.length) { return ''; }
            return '<h4>' + escapeHtml(title) + ' (' + entries.length + ')</h4><ul class="' + cls + '">' + entries.map(function(e) {
                var ex = e.excerpts
                    ? '<div class="mdb-exchange-excerpts"><div><b>Original:</b> ' + escapeHtml(e.excerpts.original) + '</div><div><b>Exported:</b> ' + escapeHtml(e.excerpts.exported)
                        + '</div><div><b>Edited:</b> ' + escapeHtml(e.excerpts.edited) + '</div></div>'
                    : '';
                return '<li><code>' + escapeHtml(e.label) + '</code>' + (e.code ? ' <span class="mdb-exchange-code">' + escapeHtml(e.code) + '</span>' : '') + ' — ' + escapeHtml(e.message) + ex + '</li>';
            }).join('') + '</ul>';
        }
        /** The host's merge preview: what the import would write, Apply only when it merges cleanly. */
        function showImportPreview(msg) {
            if (!exchangeDialog) { return; }
            var p = msg.preview || {};
            var head = p.ok === false
                ? '<p class="mdb-exchange-error">' + escapeHtml(p.error || 'The copy could not be read.') + '</p>'
                : '<p>' + escapeHtml(msg.source || 'The copy') + ' onto <code>' + escapeHtml(p.file || '') + '</code>'
                    + (p.stale ? ' — the document changed since the export: merged three-way from the original it was made from.' : '.') + '</p>'
                    + (p.merged && p.merged.length ? '' : '<p>Nothing changed in the copy: there is nothing to merge.</p>');
            exchangeDialog.innerHTML = '<div class="mdb-exchange-box" role="dialog" aria-label="Import">'
                + '<h3>Import a changed readable rendition</h3>' + head
                + previewList('Conflicts — nothing is written while there are any', p.conflicts, 'mdb-exchange-conflicts')
                + previewList('Refused edits', p.refusals, 'mdb-exchange-conflicts')
                + previewList('Put back after an edited run — check them (PLACED)', p.placed, 'mdb-exchange-placed')
                + previewList('Values merged', p.merged, 'mdb-exchange-merged')
                + '<div class="mdb-exchange-actions"><button class="mdb-exchange-btn mdb-exchange-primary" data-exchange="apply"' + (p.canApply ? '' : ' disabled') + '>Apply</button>'
                + '<button class="mdb-exchange-btn" data-exchange="cancel">Cancel</button></div></div>';
            exchangeDialog.dataset.token = String(msg.token || '');
            exchangeDialog.hidden = false;
        }
        if (exchangeBox) {
            document.getElementById('exportBtn').addEventListener('click', openExportDialog);
            document.getElementById('importBtn').addEventListener('click', function() {
                beginBusy('Reading the copy…');
                vscode.postMessage({ type: 'readableImport', filePath: currentFilePath });
            });
        }
        if (exchangeDialog) {
            exchangeDialog.addEventListener('click', function(e) {
                var t = e.target;
                var preset = t.closest && t.closest('[data-preset]');
                if (preset) { applyExportPreset(preset.dataset.preset); return; }
                var act = t.closest && t.closest('[data-exchange]');
                if (!act || act.disabled) { return; }
                if (act.dataset.exchange === 'export') {
                    var c = exportChoices();
                    closeExchangeDialog();
                    beginBusy('Exporting…');
                    vscode.postMessage({ type: 'readableExport', filePath: currentFilePath, drop: c.drop, unmark: c.unmark, appendix: c.appendix,
                        appendixReferences: c.appendixReferences, headingDivs: c.headingDivs, format: c.format });
                } else if (act.dataset.exchange === 'apply') {
                    var token = exchangeDialog.dataset.token;
                    closeExchangeDialog();
                    beginBusy('Merging…');
                    vscode.postMessage({ type: 'readableImportApply', filePath: currentFilePath, token: token });
                } else {
                    closeExchangeDialog();
                }
            });
        }

        // ---- Clicks in the content: links, section references, block actions ----
        if (contentArea) {
            contentArea.addEventListener('click', function(e) {
                var t = e.target;
                if (!t || !t.closest) { return; }
                // A section copy's banner: Go to the holder, Edit with the holder.
                var copyBtn = t.closest('.mdb-copy-btn');
                if (copyBtn) {
                    e.stopPropagation();
                    e.preventDefault();
                    onCopyAction(copyBtn);
                    return;
                }
                // A reading element's toggle, tag or marker: open or close that element.
                if (onReadingToggle(t)) {
                    e.stopPropagation();
                    e.preventDefault();
                    return;
                }
                var rejectedBtn = t.closest('.mdb-rejected-btn');
                if (rejectedBtn) {
                    e.stopPropagation();
                    e.preventDefault();
                    if (!rejectedBtn.disabled) { resolveRejected(rejectedBtn); }
                    return;
                }
                var review = t.closest('.mdb-rm-btn');
                if (review) {
                    e.stopPropagation();
                    if (review.classList.contains('mdb-rm-edit')) { editInlineComment(review); }
                    else if (review.classList.contains('mdb-rm-comment')) { commentOnChange(review); }
                    else { decideReviewMark(review); }
                    return;
                }
                var removeComment = t.closest('.mdb-comment-remove-btn');
                if (removeComment) {
                    e.stopPropagation();
                    var holder = removeComment.closest('.mdb-block');
                    if (holder && holder.__mdbBlock) { removeCommentBlock(holder.__mdbBlock); }
                    return;
                }
                var action = t.closest('.mdb-edit-btn, .mdb-insert-btn, .mdb-comment-btn');
                if (action) {
                    e.stopPropagation();
                    onBlockAction(action);
                    return;
                }
                var link = t.closest('a');
                if (!link || !docRoot.contains(link)) { return; }
                e.preventDefault();
                if (link.classList.contains('todo-id-link')) {
                    // A todo id (vscimpb207): opened in the @TOM TODO panel, as on the other pages (todoLinks.js).
                    vscode.postMessage({ type: 'revealTodo', quest: link.dataset.todoLinkQuest || '', id: link.dataset.todoLink || '' });
                    return;
                }
                if (link.classList.contains('mdb-secref')) {
                    var target = headingForRef(link.dataset.secref.split(' > '));
                    if (target) { jumpWithinDocument(target); }
                    return;
                }
                var href = link.getAttribute('href') || '';
                if (!href || /^(https?:|mailto:)/.test(href)) { return; }
                // Without a host that navigates, a link into this document is followed here; others stay.
                if (!mdbCan('navigation')) {
                    if (href.charAt(0) === '#') { scrollToAnchor(decodeURIComponent(href.slice(1)), true); }
                    return;
                }
                vscode.postMessage({ type: 'navigateLink', href: href, filePath: currentFilePath, position: readingPosition() });
            });
        }

        // ---- Link popup: open a linked document here or in a new browser ----
        var linkPopup = document.createElement('div');
        linkPopup.className = 'mdb-link-popup';
        linkPopup.innerHTML = '<button class="mdb-link-popup-btn" data-target="same" title="Open in this MD Browser">'
            + '<span class="codicon codicon-arrow-right"></span> Open here</button>'
            + '<button class="mdb-link-popup-btn" data-target="new" title="Open in a new MD Browser editor">'
            + '<span class="codicon codicon-empty-window"></span> Open in new MD Browser</button>';
        document.body.appendChild(linkPopup);
        var popupLink = null;
        var popupShowTimer = null;
        var popupHideTimer = null;

        function hideLinkPopup() {
            clearTimeout(popupShowTimer);
            clearTimeout(popupHideTimer);
            linkPopup.classList.remove('visible');
            popupLink = null;
        }

        function showLinkPopup(link) {
            popupLink = link;
            linkPopup.classList.add('visible');
            var r = link.getBoundingClientRect();
            var w = linkPopup.offsetWidth || 260;
            var h = linkPopup.offsetHeight || 28;
            linkPopup.style.left = Math.max(4, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
            linkPopup.style.top = (r.bottom + h + 6 > window.innerHeight ? r.top - h - 4 : r.bottom + 4) + 'px';
        }

        function popupLinkAt(target) {
            var a = target && target.closest ? target.closest('a[href]') : null;
            if (!a || !docRoot.contains(a) || a.classList.contains('mdb-secref') || a.classList.contains('todo-id-link')) { return null; }
            return mdbIsMdLink(a.getAttribute('href')) ? a : null;
        }

        if (contentArea) {
            contentArea.addEventListener('mouseover', function(e) {
                var a = popupLinkAt(e.target);
                if (!a) { return; }
                clearTimeout(popupHideTimer);
                if (popupLink === a) { return; }
                clearTimeout(popupShowTimer);
                popupShowTimer = setTimeout(function() { showLinkPopup(a); }, 300);
            });
            contentArea.addEventListener('mouseout', function(e) {
                var a = popupLinkAt(e.target);
                if (!a) { return; }
                var to = e.relatedTarget;
                if (to && (a.contains(to) || linkPopup.contains(to))) { return; }
                clearTimeout(popupShowTimer);
                popupHideTimer = setTimeout(hideLinkPopup, 300);
            });
            contentArea.addEventListener('scroll', hideLinkPopup);
        }
        linkPopup.addEventListener('mouseenter', function() { clearTimeout(popupHideTimer); });
        linkPopup.addEventListener('mouseleave', function() { popupHideTimer = setTimeout(hideLinkPopup, 300); });
        linkPopup.addEventListener('click', function(e) {
            var btn = e.target && e.target.closest ? e.target.closest('.mdb-link-popup-btn') : null;
            if (!btn || !popupLink) { return; }
            vscode.postMessage({
                type: 'navigateLink', href: popupLink.getAttribute('href'), newPanel: btn.dataset.target === 'new',
                filePath: currentFilePath, position: readingPosition(),
            });
            hideLinkPopup();
        });

        // ---- Search ----
        // The text of each top-level element, lower-cased, is indexed once per
        // render (or patch); every keystroke searches that index. Matches are
        // painted with the CSS Custom Highlight API, so the DOM is never touched.
        // Matches are kept as two parallel number arrays (element index, offset)
        // with no cap: a cap left a short query without any match past the
        // first part of a large document, so it could not start where the
        // reader is.
        var search = { query: '', texts: null, els: null, mEl: [], mAt: [], current: -1 };
        var searchScope = document.getElementById('searchScope');

        /** What the search looks in: the whole document, or (category Errors) the rejected blocks. */
        function searchScopeElements() {
            if (searchScope && searchScope.value === 'errors') {
                return Array.prototype.slice.call(contentArea.querySelectorAll('.mdb-rd[data-kind="rejected"]'));
            }
            return topElements();
        }

        function searchIndex() {
            if (!search.texts) {
                search.els = searchScopeElements();
                search.texts = search.els.map(function(el) { return (el.textContent || '').toLowerCase(); });
            }
        }

        /**
         * Find the query. With `jump`, go to the first match at or after where
         * the reader is: the current match while it is in view (so typing on
         * stays on it), else the block at the top of the view; past the last
         * match, the first from the top.
         */
        function runSearch(jump) {
            var q = searchInput ? searchInput.value.toLowerCase() : '';
            var from = jump ? searchStart() : null;
            search.query = q;
            search.mEl = [];
            search.mAt = [];
            if (q) {
                searchIndex();
                for (var i = 0; i < search.texts.length; i++) {
                    var text = search.texts[i];
                    for (var at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
                        search.mEl.push(i);
                        search.mAt.push(at);
                    }
                }
            }
            if (jump) {
                search.current = matchAtOrAfter(from.el, from.at);
                showSearchMatch(true);
            } else {
                search.current = Math.min(search.current, search.mEl.length - 1);
                showSearchMatch(false);
            }
        }

        /** Where a search starts: the current match while it is in view, else the top of the view. */
        function searchStart() {
            var c = search.current;
            if (c >= 0 && c < search.mEl.length && search.els) {
                var el = search.els[search.mEl[c]];
                var off = el && el.isConnected ? offsetInView(el) : -1;
                if (off >= 0 && off <= contentArea.clientHeight) { return { el: search.mEl[c], at: search.mAt[c] }; }
            }
            searchIndex();
            var top = topVisibleElement();
            var index = top ? search.els.indexOf(top) : -1;
            // Errors only: the first error at or below the top of the view.
            if (index < 0 && searchScope && searchScope.value === 'errors') {
                index = search.els.findIndex(function(e) { return offsetInView(e) >= 0; });
            }
            return { el: Math.max(0, index), at: 0 };
        }

        /** The first match at or after (element, offset), wrapping to the first; -1 when there is none. */
        function matchAtOrAfter(el, at) {
            var n = search.mEl.length;
            if (n === 0) { return -1; }
            var lo = 0;
            var hi = n;
            while (lo < hi) {
                var mid = (lo + hi) >> 1;
                if (search.mEl[mid] < el || (search.mEl[mid] === el && search.mAt[mid] < at)) { lo = mid + 1; } else { hi = mid; }
            }
            return lo < n ? lo : 0;
        }

        function firstMatchFromView() {
            var from = searchStart();
            return matchAtOrAfter(from.el, from.at);
        }

        /** A Range over `length` characters at `offset` of `el`'s text. */
        function textRange(el, offset, length) {
            var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            var range = document.createRange();
            var seen = 0;
            var started = false;
            for (var n = walker.nextNode(); n; n = walker.nextNode()) {
                var len = n.nodeValue.length;
                if (!started && offset < seen + len) {
                    range.setStart(n, offset - seen);
                    started = true;
                }
                if (started && offset + length <= seen + len) {
                    range.setEnd(n, offset + length - seen);
                    return range;
                }
                seen += len;
            }
            return null;
        }

        var highlightsSupported = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';

        function showSearchMatch(scroll) {
            var n = search.mEl.length;
            if (searchClearBtn) { searchClearBtn.classList.toggle('visible', !!(searchInput && searchInput.value)); }
            if (searchCount) {
                searchCount.textContent = !search.query ? '' : mdbCountLabel(search.current, n);
                searchCount.title = !search.query ? '' : n === 0 ? 'No results' : 'Current match / matches';
            }
            if (searchPrevBtn) { searchPrevBtn.disabled = n === 0 || openEditors > 0; }
            if (searchNextBtn) { searchNextBtn.disabled = n === 0 || openEditors > 0; }
            if (highlightsSupported) {
                CSS.highlights.delete('mdb-search');
                CSS.highlights.delete('mdb-search-current');
            }
            if (search.current < 0 || n === 0) { return; }
            var matchEl = search.mEl[search.current];
            var el = search.els[matchEl];
            if (scroll) { revealElement(el); }
            var range = textRange(el, search.mAt[search.current], search.query.length);
            // The match itself may sit in a collapsed block or a marker span inside the block: open those around it.
            if (scroll && range && range.startContainer) {
                var at = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                if (revealReading(at)) { range = textRange(el, search.mAt[search.current], search.query.length); }
            }
            if (highlightsSupported) {
                // The other matches near this one, so the neighbourhood is visible too.
                var near = [];
                for (var i = Math.max(0, search.current - 200); i < Math.min(n, search.current + 200); i++) {
                    if (i === search.current || Math.abs(search.mEl[i] - matchEl) > 40) { continue; }
                    var r = textRange(search.els[search.mEl[i]], search.mAt[i], search.query.length);
                    if (r) { near.push(r); }
                }
                CSS.highlights.set('mdb-search', new Highlight(...near));
                if (range) { CSS.highlights.set('mdb-search-current', new Highlight(range)); }
            }
            if (!scroll) { return; }
            contentArea.scrollTop += offsetInView(el) - contentArea.clientHeight / 3;
            if (range && range.getBoundingClientRect) {
                var rr = range.getBoundingClientRect();
                var ar = contentArea.getBoundingClientRect();
                if (rr.height && (rr.top < ar.top || rr.bottom > ar.bottom)) {
                    contentArea.scrollTop += rr.top - ar.top - contentArea.clientHeight / 3;
                }
            }
        }

        function stepSearch(delta) {
            var n = search.mEl.length;
            if (n === 0) { return; }
            search.current = search.current < 0
                ? (delta > 0 ? firstMatchFromView() : (firstMatchFromView() - 1 + n) % n)
                : (search.current + delta + n) % n;
            showSearchMatch(true);
        }

        if (searchInput) {
            // Keystrokes that queue up while a search runs are searched once, for the latest text.
            var searchQueued = false;
            searchInput.addEventListener('input', function() {
                if (searchQueued) { return; }
                searchQueued = true;
                setTimeout(function() {
                    searchQueued = false;
                    runSearch(true);
                }, 0);
            });
            searchInput.addEventListener('keydown', function(e) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    stepSearch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                    searchInput.value = '';
                    runSearch(false);
                }
            });
        }
        if (searchNextBtn) { searchNextBtn.addEventListener('click', function() { stepSearch(1); }); }
        if (searchScope) {
            searchScope.addEventListener('change', function() {
                search.texts = null;
                search.current = -1;
                runSearch(true);
                postPanelSettings(false);
            });
        }
        if (searchClearBtn) {
            searchClearBtn.addEventListener('click', function() {
                searchInput.value = '';
                runSearch(false);
                searchInput.focus();
            });
        }
        if (searchPrevBtn) { searchPrevBtn.addEventListener('click', function() { stepSearch(-1); }); }
        document.addEventListener('keydown', function(e) {
            if ((e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F') && searchInput) {
                e.preventDefault();
                searchInput.focus();
                searchInput.select();
            }
        });

        // ---- The document changed on disk while editors are open (vscimpb66b) ----
        // Only a refresh whose text differs from what is shown counts (vscimpb204b): the host
        // sends a refresh from disk only when the text changed, and the same text again is
        // passed over here. A refresh no longer waits silently for the last editor to close: editors
        // holding nothing typed go and the new version shows; with typed text the
        // bar asks first. A save of text typed against the old version is refused
        // by the host when its lines changed (`expected`), so it never overwrites
        // the new answer.

        /** Close every open editor without rendering a held refresh (the caller renders). */
        function closeAllEditors() {
            pendingContent = null;
            liveEditors.slice().forEach(function(e) { e.close(); });
            Array.prototype.forEach.call(docRoot.querySelectorAll('.mdb-editor'), function(ed) { ed.parentNode.removeChild(ed); });
            liveEditors = [];
            openEditors = 0;
            updateEditorLocks();
        }

        function hideChangeBar() {
            var bar = document.getElementById('mdbChangeBar');
            if (bar) { bar.hidden = true; }
        }

        /** The ask: the document changed (`ids`) while text is typed in `count` editors. */
        function showChangeBar(ids, count) {
            var bar = document.getElementById('mdbChangeBar');
            if (!bar) {
                bar = document.createElement('div');
                bar.id = 'mdbChangeBar';
                bar.className = 'mdb-change-bar';
                bar.setAttribute('role', 'alert');
                document.body.insertBefore(bar, document.body.firstChild);
            }
            bar.textContent = '';
            var text = document.createElement('span');
            text.className = 'mdb-change-text';
            text.textContent = (ids.length ? ids.join(', ') + (ids.length === 1 ? ' was' : ' were') : 'The document was')
                + ' changed on disk while you are typing in ' + (count === 1 ? 'an editor' : count + ' editors') + '.';
            bar.appendChild(text);
            var show = document.createElement('button');
            show.className = 'mdb-change-btn';
            show.dataset.changeAction = 'show';
            show.textContent = 'Show the new version';
            show.title = 'Close the editors (your typed text is dropped) and show what is in the file now';
            show.addEventListener('click', function() {
                var held = pendingContent;
                hideChangeBar();
                closeAllEditors();
                if (held) { handleContent(held); }
            });
            var keep = document.createElement('button');
            keep.className = 'mdb-change-btn';
            keep.dataset.changeAction = 'keep';
            keep.textContent = 'Keep my text';
            keep.title = 'Go on typing; the new version shows when you close the editors. A save over lines that changed is refused, so it never overwrites the new text.';
            keep.addEventListener('click', function() { hideChangeBar(); });
            bar.appendChild(show);
            bar.appendChild(keep);
            bar.hidden = false;
        }

        /** Scroll to the first question a refresh changed and mark the changed ones briefly. */
        function showChangedQuestions(changed) {
            if (!changed || !changed.length || shownCrlf) { return; }
            var wrappers = Array.prototype.slice.call(docRoot.querySelectorAll('.mdb-block'));
            var first = null;
            changed.forEach(function(q) {
                var w = wrappers.find(function(el) {
                    var b = el.__mdbBlock;
                    return b && b.startLine <= q.line && q.line < b.endLine;
                });
                if (!w) { return; }
                if (!first) { first = w; }
                w.classList.add('mdb-changed');
                setTimeout(function() { w.classList.remove('mdb-changed'); }, 2500);
            });
            if (first) {
                revealElement(first);
                if (typeof first.scrollIntoView === 'function') { first.scrollIntoView({ block: 'center' }); }
            }
        }

        function handleContent(msg) {
            // A document of a release folder shows its headings' change ids as the section-history badge.
            releaseDocument = msg.releaseDocument === true;
            var forced = forceRender;
            forceRender = false;
            // The host answered a change with the new content.
            endBusy();
            if (forced) {
                // Reload: open editors go with the old rendering.
                Array.prototype.forEach.call(docRoot.querySelectorAll('.mdb-editor'), function(ed) { ed.parentNode.removeChild(ed); });
                openEditors = 0;
                liveEditors = [];
                pendingContent = null;
                hideChangeBar();
                updateEditorLocks();
                if (msg.filePath === currentFilePath && contentArea) { restoreScrollTop = contentArea.scrollTop; }
            }
            var sameFileText = msg.filePath === currentFilePath && !msg.error;
            // The shown document's text changed (an answer typed, a mark decided, the file changed on the host's
            // side): the host refreshes what it lists of it (capability reviewNavigation).
            if (sameFileText && shownText && msg.content !== shownText) {
                vscode.postMessage({ type: 'documentChanged', filePath: currentFilePath, contentLength: (msg.content || '').length, cause: mdbChangeRequest || 'external' });
                mdbChangeRequest = null;
            }
            // The questions this refresh changes (not after our own save: the reader stays put).
            changedOnRender = sameFileText && restoreScrollTop === null && typeof mdbChangedQuestions === 'function' && shownText && msg.content !== shownText
                ? mdbChangedQuestions(shownText, msg.content || '') : null;
            // The same text again (the file only touched — its time changed —, a reveal, our own save coming back):
            // nothing changed, so open editors stay and nothing is asked (vscimpb204b).
            var unchanged = sameFileText && msg.content === shownText && (typeof msg.crlf !== 'boolean' || msg.crlf === shownCrlf);
            if (openEditors > 0 && sameFileText && !unchanged) {
                var typed = liveEditors.filter(function(e) { return e.area.value !== e.initial; });
                if (typed.length === 0) {
                    // Nothing typed: the editors go, the new version shows.
                    closeAllEditors();
                } else {
                    // Typed text: hold the refresh and ask.
                    pendingContent = msg;
                    showChangeBar((changedOnRender || []).map(function(q) { return q.id; }), typed.length);
                    return;
                }
            }
            if (msg.error) {
                contentArea.innerHTML = '<div class="empty-state error-state">'
                    + '<span class="codicon codicon-error"></span>'
                    + '<div>' + escapeHtml(msg.error) + '</div>'
                    + '</div>';
                if (filePathEl) { filePathEl.textContent = 'Error'; }
            } else {
                var prevFilePath = currentFilePath;
                var incomingFilePath = msg.filePath || '';
                var sameFile = !!prevFilePath && prevFilePath === incomingFilePath;
                var incomingLiveMode = msg.liveMode === true;

                // Sample follow-tail *before* we replace the DOM,
                // otherwise scrollTop is meaningless. We only trust
                // the sample when it's a re-render of the same
                // file — a navigation to a different file resets
                // followTail to true so the view starts at the
                // bottom (live) or top (normal) rather than
                // wherever the previous file happened to be.
                if (sameFile) {
                    followTail = isNearBottom();
                } else {
                    followTail = true;
                }

                liveMode = incomingLiveMode;
                currentFilePath = incomingFilePath;
                updateExchangeButtons();
                // Persist enough to restore this panel after a window reload
                // (the backend's WebviewPanelSerializer reads filePath +
                // liveMode back from here in deserializeWebviewPanel).
                if (incomingFilePath) {
                    vscode.setState(Object.assign({}, (vscode.getState && vscode.getState()) || {}, { filePath: incomingFilePath, liveMode: liveMode }));
                }
                // The backend is authoritative for CR/LF state; sync the
                // local flag + button so a reload/restore renders correctly.
                lineMap = Array.isArray(msg.lineMap) ? msg.lineMap : null;
                if (typeof msg.crlf === 'boolean') {
                    crlfMode = msg.crlf;
                    if (crlfBtn) crlfBtn.classList.toggle('active', crlfMode);
                }
                if (filePathEl) { filePathEl.textContent = msg.relativePath || msg.fileName || ''; }
                if (typeof msg.author === 'string') { commentAuthor = msg.author; }
                reviewMemberId = typeof msg.memberId === 'string' ? msg.memberId : '';
                // Also when the text is the same and is not rendered again (the setting changed).
                markOwnLines();
                var text = msg.content || '';
                // The images of this document (a host of an older build sends none: sources stay as written).
                docImages = msg.images && typeof msg.images === 'object' ? msg.images : null;
                docTodoIds = msg.todoIds && typeof msg.todoIds === 'object' ? msg.todoIds : null;
                resolveImagesIn(contentArea);
                // What the host read for an earlier text no longer fits this one.
                if (!sameFile || text !== shownText) { somComments = null; embeddedShown = null; }
                if (!sameFile) {
                    roundMembers = [];
                    docMembers = [];
                    teamRevisions = [];
                    teamFilter = '';
                    setTeam();
                }
                // The same text again (the file watcher after our own save, a
                // reload with nothing changed): what is shown is already it.
                if (!forced && sameFile && text === shownText && crlfMode === shownCrlf && docRoot.parentNode === contentArea && docRoot.querySelector('.mdb-block')) {
                    restoreScrollTop = null;
                    return;
                }
                // A live panel whose file grew at its end: only the tail is rendered.
                if (liveMode && sameFile && !forced && !msg.anchor && crlfMode === shownCrlf && appendRender(text)) {
                    if (search.query) { runSearch(false); }
                    if (followTail) { requestAnimationFrame(function() { scrollToBottom(); }); }
                    return;
                }
                shownText = text;
                shownCrlf = crlfMode;
                shownLinesCache = null;
                var anchor = msg.anchor;
                var anchorById = msg.anchorById === true;
                var position = msg.position;
                if (!sameFile) {
                    resetDocNav();
                    search.current = -1;
                    // Opening a reading element is kept for a re-render of the same file only.
                    readingOpen = {};
                }
                rendering = true;
                renderDocument(shownText, function() {
                    rendering = false;
                    if (search.query) { runSearch(false); }
                    initMermaid();
                    indentApplied = false;  // a fresh render carries no indent styles
                    finishFolding(sameFile);
                    if (readKindPop && !readKindPop.hidden) { renderReadingKinds(); }
                    applyIndent();
                    var changed = sameFile ? changedOnRender : null;
                    changedOnRender = null;
                    afterRender(sameFile, anchor, position, anchorById);
                    showChangedQuestions(changed);
                    if (pendingReveal) { var item = pendingReveal; pendingReveal = null; setTimeout(function() { revealItem(item); reportHeading(); }, 60); }
                    reportHeading();
                    if (afterNextRender) {
                        var then = afterNextRender;
                        afterNextRender = null;
                        then(true);
                    }
                });
            }
        }

        /** Where the reader is put after a full render. */
        function afterRender(sameFile, anchor, position, anchorById) {
            decorateTeamReview();
            markOwnLines();
            if (sameFile && restoreScrollTop !== null) {
                // Our own save re-rendered the document: stay where the
                // reader was, also once Mermaid has resized the page.
                var keep = restoreScrollTop;
                restoreScrollTop = null;
                contentArea.scrollTop = keep;
                requestAnimationFrame(function() { contentArea.scrollTop = keep; });
                return;
            }
            if (!sameFile && position) {
                // Back / forward to a document read before: where the reader left it.
                restoreReadingPosition(position);
                return;
            }
            if (anchor) {
                setTimeout(function() { scrollToAnchor(anchor, false, anchorById); anchorReached(anchor); }, 50);
            } else if (liveMode && followTail) {
                // Layout may not be final yet (Mermaid blocks can resize the
                // doc after they render): wait a frame, then pin to the bottom.
                requestAnimationFrame(function() { scrollToBottom(); });
            } else if (!sameFile) {
                contentArea.scrollTop = 0;
            }
            // Same-file re-render without live follow: the reading position stays.
        }

        // ---- Message Handling ----
        window.addEventListener('message', function(e) {
            var msg = e.data;
            if (!msg || !msg.type) return;

            // A long comment rendered by the host for the overlay (mdViewButtonsHtml).
            if (msg.type === 'markdownHtml') {
                if (typeof tomMdOverlayShow === 'function') { tomMdOverlayShow(msg.title || '', msg.html || ''); }
                return;
            }

            if (msg.type === 'mdContent') {
                // The panel's settings first, so the document renders with them.
                if (Object.prototype.hasOwnProperty.call(msg, 'settings')) { applyPanelSettings(msg.settings); }
                handleContent(msg);
            } else if (msg.type === 'somComments') {
                // Only for the text shown: the host read exactly that text.
                if (msg.filePath === currentFilePath && msg.contentLength === (shownText || '').length) {
                    somComments = { nextCommentNumber: msg.nextCommentNumber, formFieldRanges: msg.formFieldRanges || [], questions: msg.questions || {} };
                    applySomComments();
                    docMembers = Array.isArray(msg.team) ? msg.team : [];
                    teamRevisions = Array.isArray(msg.revisions) ? msg.revisions : [];
                    setTeam();
                }
            } else if (msg.type === 'embeddedSections') {
                // Only for the text shown: the host read exactly that text.
                if (msg.filePath === currentFilePath && msg.contentLength === (shownText || '').length) {
                    embeddedShown = { filePath: msg.filePath, contentLength: msg.contentLength, sections: Array.isArray(msg.sections) ? msg.sections : [] };
                    applyEmbedded();
                }
            } else if (msg.type === 'reviewTeam') {
                // The round the file belongs to (its review.yaml): its team and guests.
                if (msg.filePath === currentFilePath) {
                    roundMembers = Array.isArray(msg.members) ? msg.members : [];
                    setTeam();
                }
            } else if (msg.type === 'sectionHistoryAnswer') {
                // The section history could not be written (no round report yet, no release): a short notice.
                showSectionHistoryNotice(String(msg.text || ''));
            } else if (msg.type === 'readableImportPreview') {
                endBusy();
                showImportPreview(msg);
            } else if (msg.type === 'actionDone') {
                // A review decision the host answered without new content (nothing to change, or refused).
                endBusy();
            } else if (msg.type === 'editResult') {
                endBusy();
                var saved = pendingSaves[msg.editId];
                delete pendingSaves[msg.editId];
                if (saved) {
                    if (msg.ok) {
                        saved.close();
                        // Navigation goes on from behind what was just saved.
                        setNavAnchor({ line: saved.edit.startLine + saved.edit.replacement.split('\n').length, ord: 0 });
                        // Patch the region the edit touched; the file's own
                        // refresh that follows is then the same text and skipped.
                        var patched = patchAfterSave(saved.edit);
                        if (patched) { restoreScrollTop = null; }
                        // Save and next: on the patched document now, else once the full render is in.
                        if (saved.after) {
                            if (patched) { saved.after(true); } else { afterNextRender = saved.after; }
                        }
                        // The edit moved lines: wait for the host's reading of the new text.
                        somComments = null;
                        applySomComments();
                    } else {
                        restoreScrollTop = null;
                        saved.status.textContent = msg.error || 'Could not save.';
                        saved.status.classList.add('error');
                    }
                }
            } else if (msg.type === 'navState') {
                backBtn.disabled = !msg.canGoBack;
                forwardBtn.disabled = !msg.canGoForward;
            } else if (msg.type === 'revealItem') {
                if (!msg.filePath || msg.filePath === currentFilePath) { takeReveal(msg); }
            } else if (msg.type === 'scrollToAnchor') {
                // Scroll to anchor within current document
                if (msg.anchor) {
                    scrollToAnchor(msg.anchor, true, msg.anchorById === true);
                    anchorReached(msg.anchor);
                }
            } else if (msg.type === 'reconnected') {
                // Backend re-attached the watch and pushed fresh content; pin to
                // the tail and briefly flash the button so the user sees it worked.
                followTail = true;
                if (msg.liveMode) {
                    requestAnimationFrame(function() { scrollToBottom(); });
                }
                if (reconnectBtn) {
                    reconnectBtn.classList.add('reconnect-ok');
                    setTimeout(function() { reconnectBtn.classList.remove('reconnect-ok'); }, 800);
                }
            }
        });

        // ---- One column below 600 px (a phone, a narrow editor group; style.css) ----
        // The toolbar shows Back, the document's title and a menu that opens the rest; the ask bar sits at the bottom
        // (the content keeps room above it); an Answer field being typed into stays above the on-screen keyboard; a
        // diagram opens full screen on a tap. Above 600 px none of it shows or acts.
        (function () {
            var narrow = window.matchMedia ? window.matchMedia('(max-width: 600px)') : { matches: false };
            var titleEl = document.getElementById('mdbDocTitle');
            var menuBtn = document.getElementById('mdbMenuBtn');
            if (menuBtn) menuBtn.addEventListener('click', function () {
                var open = document.body.classList.toggle('mdb-menu-open');
                menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            });
            window.addEventListener('message', function (e) {
                var m = e.data;
                if (m && m.type === 'mdContent' && titleEl) { titleEl.textContent = m.fileName || m.relativePath || ''; }
                // A document picked from the menu's picker: the menu closes.
                if (m && m.type === 'mdContent') { document.body.classList.remove('mdb-menu-open'); if (menuBtn) { menuBtn.setAttribute('aria-expanded', 'false'); } }
            });
            var first = window.__INIT__ && window.__INIT__.content;
            if (first && titleEl) { titleEl.textContent = first.fileName || first.relativePath || ''; }
            var askBarEl = document.getElementById('askBar');
            function syncAskBar() { document.body.classList.toggle('mdb-has-ask-bar', !!askBarEl && !askBarEl.hidden); }
            if (askBarEl && window.MutationObserver) { new MutationObserver(syncAskBar).observe(askBarEl, { attributes: true, attributeFilter: ['hidden'] }); }
            syncAskBar();
            // The Answer field above the keyboard: the visual viewport shrinks when the keyboard opens.
            function keepEditorInView() {
                var active = document.activeElement;
                if (!narrow.matches || !active || active.tagName !== 'TEXTAREA' || !active.closest || !active.closest('.mdb-editor')) { return; }
                var editor = active.closest('.mdb-editor');
                if (editor && editor.scrollIntoView) { editor.scrollIntoView({ block: 'end' }); }
            }
            if (window.visualViewport) { window.visualViewport.addEventListener('resize', keepEditorInView); }
            document.addEventListener('focusin', function () { setTimeout(keepEditorInView, 300); });
            document.addEventListener('click', function (e) {
                var diagram = e.target && e.target.closest ? e.target.closest('.markdown-body .mermaid') : null;
                if (!diagram) { return; }
                if (diagram.classList.contains('mdb-diagram-full')) { diagram.classList.remove('mdb-diagram-full'); return; }
                if (narrow.matches) { diagram.classList.add('mdb-diagram-full'); }
            });
        })();

        // The reading modes start at the notation's defaults (one class per kind on the content area).
        applyReadingModes();

        // First-paint data from the host (window.__INIT__.content: an `mdContent` message).
        var firstPaint = window.__INIT__ && window.__INIT__.content;
        if (firstPaint && typeof firstPaint === 'object') { handleContent(firstPaint); }

        __mdBrowserBooted = true;
    } catch (err) {
        console.error('[MdBrowser] Boot error:', err);
        document.body.innerHTML = '<div style="padding:20px;color:red;">MD Browser failed to initialize: ' + err + '</div>';
    }
})();
