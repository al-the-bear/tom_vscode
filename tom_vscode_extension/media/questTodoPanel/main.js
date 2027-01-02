// @ts-nocheck
/* global vscode, qtGroupTodosByPrefix, qtOrderGroupsByStem, qtGroupTodosByQuestPrefix, qtTodoGroupsByQuest, qtTodoGroupsOf, qtTodoPrefix, qtCompareTodoIds, tomMdOverlayShow */
// Quest TODO panel client script — static body extracted from
// getQuestTodoScript() in src/handlers/questTodoPanel-handler.ts (Phase B.5
// webview restructuring). The single config-dependent line
// (var qtViewConfig = ...) is prepended by getQuestTodoScript() at load time;
// everything here is fully static. Uses the global 'vscode' handle defined by
// the host wrapper (popout / embedded / accordion), so it does NOT call
// acquireVsCodeApi() itself.

// The view config: the host's prepended line at the desk; on the remote (its own script) the page's `__INIT__`.
// eslint-disable-next-line no-use-before-define -- reads the line the desk prepends, else the remote's __INIT__
var qtViewConfig = (typeof qtViewConfig !== 'undefined' && qtViewConfig) || (window.__INIT__ && window.__INIT__.qtViewConfig) || {};
if (qtViewConfig.remote) {
    // The remote shell has no host wrapper: the page listens itself, and marks the body for its layout.
    window.__tomVscodeApi = vscode;
    window.addEventListener('message', function(event) { qtHandleMessage(event.data); });
    if (document.body) { document.body.classList.add('qt-remote'); }
}
/** The quests with an open window (the remote's `qtQueueOpen`); null at the desk: every Queue button shown. */
var qtQueueOpenQuests = null;

var qtCurrentQuestId = '';
var qtCurrentFile = 'all';
/** The selected todo's key ({@link qtKeyOf}): `<quest>/<id>` in a list of several quests, else its id. */
var qtSelectedTodoId = '';
/** The window's own quest: a bare id in a list of several quests is read as one of it. */
var qtWindowQuestId = '';
var qtTodos = [];
var qtDetailTodo = null;
// The quests of the quest select (qtQuests), for the After done group's quest picker.
var qtQuestList = [];
var qtFormScope = null;
var qtFormRefs = [];
var qtFormTags = [];
// Decisions the user still has to make. `qtDecisionOpen` is index-aligned and
// spliced in lock-step so an expanded row stays expanded across a re-render.
var qtFormDecisions = [];
var qtDecisionOpen = [];
var qtTagPickerCallback = null;
var qtFilterSearch = '';
/** The todos the list shows after its filters (the dependency cleanup's "the todos shown"). */
var qtVisibleTodos = [];
/** A filter that keeps every todo. `userAction`: [] all, ['yes'] the user's own todos, ['no'] the others. */
function qtEmptyFilterState() {
    return { status: [], priority: [], tags: [], userAction: [], blocking: [], overdue: [], createdFrom: '', createdTo: '', updatedFrom: '', updatedTo: '', completedFrom: '', completedTo: '' };
}
var qtFilterState = qtEmptyFilterState();
var qtSortFields = []; // [{field,asc}]
var SORTABLE_FIELDS = ['id','quest','status','priority','title','created','updated','completed_date'];
/** Group the list by id prefix (the sort picker's Group checkbox; default on). */
var qtGroupByPrefix = true;
/** The sort picker's "Sort groups by stem" (vscimpb175): the prefix groups ordered by their stem; only with grouping on. */
var qtGroupsByStem = false;
/** Group todo members hidden below (the action bar's toggle): a member shows only under its group todo, not again in its prefix group or among the todos without one. */
var qtHideGroupMembers = false;
/** Hide the generated wrappers (04_cex6: groups a process item filed around a todo); on by default. */
var qtHideGenerated = true;
/** Release planning (08a_rcy5): the candidates file, the candidates and change-set groups and their members are hidden unless this is on. */
var qtShowCandidates = false;
var qtUserName = '';
/** The roles under _ai/roles (the host answers qtRoles): the detail form's Role choices (gsel3). */
var qtRoles = [];
/** The window's Anthropic profiles (the host answers qtProfiles): the Profile field's choices (vscimpb174), {id, name, model}. */
var qtProfiles = [];
/* The guideline picker (gsel5, media/shared/aspectPicker.js): the sections and shared levels (qtAspects), the window's run's choices and default role. */
var qtAspects = null;
var qtAspectRun = undefined;
var qtAspectRunRole = '';
var qtNavHistory = [];
var qtNavIndex = -1;
var qtNavPushing = true;
var qtAutoSaveTimer = null;
var qtAllTodosForPicker = [];
var qtTagPickerScope = 'all';
var qtPathExtAppAvailability = {};
var qtPendingStatusChange = null;
var qtCurrentTemplate = '__none__';
/** The template list has arrived once: before it, the select's placeholder is no pick to keep. */
var qtTemplatesLoaded = false;
var qtPendingSelectTodoId = '';
/** The quest of the todo a reveal asked for ('' when it named none). */
var qtPendingSelectQuestId = '';
// ── Todo stack (batch send/queue) ──
// Ordered list of stacked todos ({id, sourceFile}); the circle under each
// row's status icon shows the 1-based stack index. Save-to-Queue enqueues one
// prompt per stacked todo (in stack order); Send combines all stacked todos
// into a single prompt.
var qtStack = [];
var qtLastStackedId = '';
var qtLastRenderOrder = [];
// ── Prefix groups ──
// Which groups are currently open, keyed by '#' + prefix (see
// qtGroupTodosByPrefix for why the keys are namespaced). Deliberately NOT
// persisted through qtPersistState: the list must come up fully collapsed
// after a window reload or a VS Code restart, and an empty set on every fresh
// script load IS that state — nothing to store, nothing to migrate.
var qtExpandedGroups = {};
/*
 * The quest scope (vscimpb137), from the host's qtScope: the scope, the quests it shows, whether
 * the panel shows several quests or files beyond the live ones (`qtScopeMulti`: the list is
 * `__all_quests__`, each row's source file `<quest>/<file>`), how they are arranged, the quest prefix.
 */
var qtScopeState = null;
var qtScopeQuests = [];
var qtScopeMulti = false;
var qtScopeOrder = 'combined';
var qtShowQuestPrefix = false;
/**
 * Queue buttons of todo groups (the group's header and its detail view) queue
 * the group as a GROUP item to the panel's queue target (vscimpb127).
 */
var QT_GROUP_QUEUE_AVAILABLE = true;

function qtPersistState() {
    vscode.postMessage({ type: 'qtSaveState', state: {
        questId: qtCurrentQuestId,
        file: qtCurrentFile,
        tagScope: qtTagPickerScope,
        sortFields: qtSortFields,
        grouped: qtGroupByPrefix,
        groupsByStem: qtGroupsByStem,
        hideGroupMembers: qtHideGroupMembers,
        hideGenerated: qtHideGenerated,
        showCandidates: qtShowCandidates,
        filterState: qtFilterState
    }});
}

/** Source file (basename) of a todo currently in the list, or undefined. */
function qtSourceFileForId(key) {
    var t = qtTodoByKey(key);
    return t ? (t.sourceFile || undefined) : undefined;
}

/**
 * The key a todo is selected, stacked, opened and acted on by (vscimpb177): `<quest>/<id>` in a list of several
 * quests (two quests may hold the same id), its id in a list of one quest (as before). Rows carry it in their
 * data attributes; {@link qtIdOfKey} / {@link qtSourceFileForId} turn it back into what the host is sent.
 */
function qtKeyOf(t) {
    if (!t) return '';
    var q = qtScopeMulti ? qtQuestKey(t) : '';
    return q ? q + '/' + t.id : String(t.id);
}

/** The key of todo `id` of quest `quest` (a key or bare id given as `id` is returned as the key it names). */
function qtKeyFor(quest, id) {
    if (!id) return '';
    if (!qtScopeMulti) return String(id);
    if (String(id).indexOf('/') > 0) return String(id);
    return (quest || qtWindowQuestId || '') ? (quest || qtWindowQuestId) + '/' + id : String(id);
}

/**
 * The list row a key names. A bare id in a list of several quests (a reveal request, saved state from before
 * vscimpb177) is read as the window's quest, else the first row with that id.
 */
function qtTodoByKey(key) {
    if (!key) return null;
    var i;
    for (i = 0; i < qtTodos.length; i++) { if (qtKeyOf(qtTodos[i]) === key) return qtTodos[i]; }
    if (qtScopeMulti && String(key).indexOf('/') < 0) {
        for (i = 0; i < qtTodos.length; i++) {
            if (String(qtTodos[i].id) === key && qtQuestKey(qtTodos[i]) === qtWindowQuestId) return qtTodos[i];
        }
        for (i = 0; i < qtTodos.length; i++) { if (String(qtTodos[i].id) === key) return qtTodos[i]; }
    }
    return null;
}

/** The quest of the todo in the detail pane: its own (the host resolves it in a list of several quests), else the list's. */
function qtDetailQuestId() {
    return (qtDetailTodo && qtDetailTodo._resolvedQuestId) || qtCurrentQuestId;
}

/** The key of the todo in the detail pane. */
function qtDetailKey() {
    if (!qtDetailTodo) return '';
    return qtScopeMulti ? qtKeyFor(qtDetailTodo._resolvedQuestId || '', qtDetailTodo.id) : String(qtDetailTodo.id);
}

/** Whether the detail pane shows list row `t` (same id and, in a list of several quests, the same quest). */
function qtDetailIsOf(t) {
    return !!qtDetailTodo && !!t && String(qtDetailTodo.id) === String(t.id) && (!qtScopeMulti || qtDetailKey() === qtKeyOf(t));
}

/** The todo id a key names. */
function qtIdOfKey(key) {
    var t = qtTodoByKey(key);
    if (t) return String(t.id);
    var k = String(key || '');
    var slash = qtScopeMulti ? k.indexOf('/') : -1;
    return slash > 0 ? k.substring(slash + 1) : k;
}

/** A key as the list knows it: a bare id of a several-quest list becomes its row's key (the window's quest first). */
function qtNormalizeKey(key) {
    var k = String(key || '');
    // A list of one quest: `<quest>/<id>` of that quest is its id.
    if (!qtScopeMulti && k.indexOf('/') > 0 && k.substring(0, k.indexOf('/')) === qtCurrentQuestId) { k = k.substring(k.indexOf('/') + 1); }
    var t = qtTodoByKey(k);
    return t ? qtKeyOf(t) : k;
}

/**
 * Quest id a todo belongs to, for the "quest" sort field. In the all-quests
 * aggregate the backend prefixes each todo's sourceFile with `<questId>/`
 * (readAllQuestsTodos), so the quest is the segment before the first slash;
 * in any single-quest view every todo shares the current quest.
 */
function qtQuestKey(t) {
    var sf = (t && t.sourceFile) || '';
    var slash = sf.indexOf('/');
    if (slash > 0) return sf.substring(0, slash);
    return qtCurrentQuestId || '';
}

/**
 * Ask the backend for a todo's detail. Always includes the todo's source file
 * so the detail resolves from whichever quest file is being browsed — not just
 * the main todos.<quest>.todo.yaml (bug: detail pane empty on secondary files).
 */
function qtRequestTodoDetail(key) {
    vscode.postMessage({ type: 'qtGetTodo', questId: qtCurrentQuestId, todoId: qtIdOfKey(key), sourceFile: qtSourceFileForId(key) });
}

function qtNavPush(todoId) {
    if (!qtNavPushing) return;
    qtNavHistory = qtNavHistory.slice(0, qtNavIndex + 1);
    qtNavHistory.push(todoId);
    qtNavIndex = qtNavHistory.length - 1;
    var navBack = document.getElementById('qt-btn-nav-back');
    var navFwd = document.getElementById('qt-btn-nav-fwd');
    if (navBack) { navBack.disabled = qtNavIndex <= 0; navBack.style.opacity = qtNavIndex <= 0 ? '0.3' : '1'; }
    if (navFwd) { navFwd.disabled = true; navFwd.style.opacity = '0.3'; }
}

(function initQuestTodoSection() {
    var questSel = document.getElementById('qt-quest-select');
    var fileSel = document.getElementById('qt-file-select');
    var openBtn = document.getElementById('qt-btn-open-yaml');
    var addBtn = document.getElementById('qt-btn-add-todo');
    var questLabel = questSel ? questSel.previousElementSibling : null;
    var fileLabel = fileSel ? fileSel.previousElementSibling : null;
    var fixedFileLabel = document.getElementById('qt-fixed-file-label');
    var navBack = document.getElementById('qt-btn-nav-back');
    var navFwd = document.getElementById('qt-btn-nav-fwd');
    if (!questSel) return; // section not rendered yet

    function qtNavUpdateButtons() {
        if (navBack) { navBack.disabled = qtNavIndex <= 0; navBack.style.opacity = qtNavIndex <= 0 ? '0.3' : '1'; }
        if (navFwd) { navFwd.disabled = qtNavIndex >= qtNavHistory.length - 1; navFwd.style.opacity = qtNavIndex >= qtNavHistory.length - 1 ? '0.3' : '1'; }
    }
    function qtNavGo(todoId) {
        qtNavPushing = false;
        qtSelectedTodoId = todoId;
        qtRenderList();
        qtRequestTodoDetail(todoId);
        qtNavPushing = true;
        qtNavUpdateButtons();
    }
    if (navBack) navBack.addEventListener('click', function() {
        if (qtNavIndex > 0) { qtNavIndex--; qtNavGo(qtNavHistory[qtNavIndex]); }
    });
    if (navFwd) navFwd.addEventListener('click', function() {
        if (qtNavIndex < qtNavHistory.length - 1) { qtNavIndex++; qtNavGo(qtNavHistory[qtNavIndex]); }
    });

    if (qtViewConfig.hideQuestSelect && questSel) {
        questSel.style.display = 'none';
        if (questLabel) { questLabel.style.display = 'none'; }
    }
    if (qtViewConfig.hideFileSelect && fileSel) {
        fileSel.style.display = 'none';
        if (fileLabel) { fileLabel.style.display = 'none'; }
    }
    if (qtViewConfig.fixedFileLabel && fixedFileLabel) {
        fixedFileLabel.textContent = qtViewConfig.fixedFileLabel;
        fixedFileLabel.style.display = '';
    }
    if (qtViewConfig.disableFileActions) {
        if (openBtn) {
            openBtn.disabled = true;
            openBtn.style.opacity = '0.3';
        }
        var popoutBtn0 = document.getElementById('qt-btn-popout');
        if (popoutBtn0) {
            popoutBtn0.style.display = 'none';
        }
    }

    questSel.addEventListener('change', function() {
        qtCurrentQuestId = this.value;
        qtCurrentFile = 'all';
        fileSel.value = 'all';
        var isSpecial = qtCurrentQuestId === '__all_quests__' || qtCurrentQuestId === '__all_workspace__';
        addBtn.disabled = isSpecial;
        addBtn.style.opacity = isSpecial ? '0.4' : '1';
        vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: 'all' });
        qtPersistState();
    });
    fileSel.addEventListener('change', function() {
        qtCurrentFile = this.value;
        vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
        qtPersistState();
    });
    openBtn.addEventListener('click', function() {
        if (qtCurrentQuestId) {
            vscode.postMessage({ type: 'qtOpenYaml', questId: qtCurrentQuestId, file: qtCurrentFile || 'all' });
        }
    });
    var popoutBtn = document.getElementById('qt-btn-popout');
    if (popoutBtn) popoutBtn.addEventListener('click', function() {
        vscode.postMessage({ type: 'qtPopout' });
    });
    addBtn.addEventListener('click', function() {
        var isSession = qtViewConfig && qtViewConfig.mode === 'session';
        var isWorkspaceFile = qtViewConfig && qtViewConfig.mode === 'workspace-file';
        if (!isSession && !isWorkspaceFile && qtCurrentFile === 'all') return;
        if (qtCurrentQuestId === '__all_quests__' || qtCurrentQuestId === '__all_workspace__') return;
        var id = 'todo-' + Date.now().toString(36);
        qtShowNewTodoForm(id);
    });
    // Add into a running / queued group (rmcfollow4): the handler asks the group, the title, the description, the id
    // (and the place, when the group's walk runs a member now) — on the phone through the page's pickers.
    var addIntoGroupBtn = document.getElementById('qt-btn-add-into-group');
    if (addIntoGroupBtn) {
        var quests = !qtViewConfig || (qtViewConfig.mode !== 'session' && qtViewConfig.mode !== 'workspace-file');
        if (!quests) { addIntoGroupBtn.style.display = 'none'; }
        addIntoGroupBtn.addEventListener('click', function() {
            if (!quests) { return; }
            vscode.postMessage({ type: 'qtAddIntoRunningGroup', questId: qtCurrentQuestId });
        });
    }
    // Mass Add button
    var massAddBtn = document.getElementById('qt-btn-mass-add');
    if (massAddBtn) massAddBtn.addEventListener('click', function() {
        var isSession = qtViewConfig && qtViewConfig.mode === 'session';
        var isWorkspaceFile = qtViewConfig && qtViewConfig.mode === 'workspace-file';
        if (!isSession && !isWorkspaceFile && qtCurrentFile === 'all') return;
        if (qtCurrentQuestId === '__all_quests__' || qtCurrentQuestId === '__all_workspace__') return;
        qtShowMassAddOverlay();
    });
    // Collapse-all button — closes every prefix group in the list pane.
    var btnCollapseAll = document.getElementById('qt-btn-collapse-all');
    if (btnCollapseAll) btnCollapseAll.addEventListener('click', function() { qtCollapseAllGroups(); });
    var btnExpandAll = document.getElementById('qt-btn-expand-all');
    if (btnExpandAll) btnExpandAll.addEventListener('click', function() { qtExpandAllGroups(); });
    var btnOnlyMine = document.getElementById('qt-btn-only-mine');
    if (btnOnlyMine) btnOnlyMine.addEventListener('click', function() { qtToggleOnlyUserActions(); });
    var btnGroupMembers = document.getElementById('qt-btn-group-members');
    if (btnGroupMembers) btnGroupMembers.addEventListener('click', function() { qtToggleGroupMembers(); });
    qtUpdateGroupMembersButton();
    var btnHideGenerated = document.getElementById('qt-btn-hide-generated');
    if (btnHideGenerated) { btnHideGenerated.addEventListener('click', function() { qtToggleHideGenerated(); }); }
    qtUpdateHideGeneratedButton();
    var btnShowCandidates = document.getElementById('qt-btn-show-candidates');
    if (btnShowCandidates) { btnShowCandidates.addEventListener('click', function() { qtSetShowCandidates(!qtShowCandidates); }); }
    // Clear todo stack button
    var btnClearStack = document.getElementById('qt-btn-clear-stack');
    if (btnClearStack) btnClearStack.addEventListener('click', function() { qtClearStack(); });
    qtUpdateStackButtons();
    // Archive / delete-to-file buttons (TRA02)
    var btnArchive = document.getElementById('qt-btn-archive');
    var btnArchiveAll = document.getElementById('qt-btn-archive-all');
    var btnDeleteFile = document.getElementById('qt-btn-delete-file');
    var btnDeleteCancelled = document.getElementById('qt-btn-delete-cancelled');
    if (btnArchive) btnArchive.addEventListener('click', function() {
        // Stacked todos win: archive the whole stack (server confirms first).
        if (qtStack.length) {
            vscode.postMessage({ type: 'qtArchiveStackedTodos', questId: qtCurrentQuestId, file: qtCurrentFile, todos: qtStackPayload() });
            return;
        }
        var sel = qtSelectedTodoEntry();
        if (!sel) return;
        vscode.postMessage({ type: 'qtArchiveTodo', questId: qtCurrentQuestId, file: qtCurrentFile, todoId: sel.id, sourceFile: sel.sourceFile });
    });
    if (btnDeleteFile) btnDeleteFile.addEventListener('click', function() {
        // Stacked todos win: delete the whole stack (server confirms first).
        if (qtStack.length) {
            vscode.postMessage({ type: 'qtDeleteStackedTodos', questId: qtCurrentQuestId, file: qtCurrentFile, todos: qtStackPayload() });
            return;
        }
        var sel = qtSelectedTodoEntry();
        if (!sel) return;
        vscode.postMessage({ type: 'qtDeleteTodoToFile', questId: qtCurrentQuestId, file: qtCurrentFile, todoId: sel.id, sourceFile: sel.sourceFile });
    });
    if (btnArchiveAll) btnArchiveAll.addEventListener('click', function() {
        vscode.postMessage({ type: 'qtArchiveAllCompleted', questId: qtCurrentQuestId, file: qtCurrentFile });
    });
    if (btnDeleteCancelled) btnDeleteCancelled.addEventListener('click', function() {
        vscode.postMessage({ type: 'qtDeleteAllCancelled', questId: qtCurrentQuestId, file: qtCurrentFile });
    });
    // Complete / cancel buttons (set status in place; no file move).
    var btnComplete = document.getElementById('qt-btn-complete');
    var btnCancel = document.getElementById('qt-btn-cancel');
    if (btnComplete) btnComplete.addEventListener('click', function() {
        if (qtStack.length) {
            vscode.postMessage({ type: 'qtCompleteStackedTodos', questId: qtCurrentQuestId, file: qtCurrentFile, todos: qtStackPayload(), completedBy: qtUserName || undefined });
            return;
        }
        var sel = qtSelectedTodoEntry();
        if (!sel) return;
        vscode.postMessage({ type: 'qtCompleteTodo', questId: qtCurrentQuestId, file: qtCurrentFile, todoId: sel.id, sourceFile: sel.sourceFile, expectStatus: sel.status, completedBy: qtUserName || undefined });
    });
    if (btnCancel) btnCancel.addEventListener('click', function() {
        if (qtStack.length) {
            vscode.postMessage({ type: 'qtCancelStackedTodos', questId: qtCurrentQuestId, file: qtCurrentFile, todos: qtStackPayload() });
            return;
        }
        var sel = qtSelectedTodoEntry();
        if (!sel) return;
        vscode.postMessage({ type: 'qtCancelTodo', questId: qtCurrentQuestId, file: qtCurrentFile, todoId: sel.id, sourceFile: sel.sourceFile, expectStatus: sel.status });
    });
    // Reopen (set not-started) button — mirrors cancel.
    var btnReopenSel = document.getElementById('qt-btn-reopen-sel');
    if (btnReopenSel) btnReopenSel.addEventListener('click', function() {
        if (qtStack.length) {
            vscode.postMessage({ type: 'qtReopenStackedTodos', questId: qtCurrentQuestId, file: qtCurrentFile, todos: qtStackPayload() });
            return;
        }
        var sel = qtSelectedTodoEntry();
        if (!sel) return;
        vscode.postMessage({ type: 'qtReopenSelectedTodo', questId: qtCurrentQuestId, file: qtCurrentFile, todoId: sel.id, sourceFile: sel.sourceFile, expectStatus: sel.status });
    });
    // The profile of the stacked todos, else the selected one (vscimpb174): the host asks which.
    var btnSetProfile = document.getElementById('qt-btn-set-profile');
    if (btnSetProfile) btnSetProfile.addEventListener('click', function() {
        var todos = qtStack.length ? qtStackPayload() : (function() { var sel = qtSelectedTodoEntry(); return sel ? [{ todoId: sel.id, sourceFile: sel.sourceFile }] : []; })();
        if (!todos.length) return;
        vscode.postMessage({ type: 'qtSetStackProfile', questId: qtCurrentQuestId, file: qtCurrentFile, todos: todos });
    });
    // Move selected todo(s) to another todo file (file picker on the server).
    var btnMoveFile = document.getElementById('qt-btn-move-file');
    if (btnMoveFile) btnMoveFile.addEventListener('click', function() {
        if (qtStack.length) {
            vscode.postMessage({ type: 'qtMoveTodosToPickedFile', questId: qtCurrentQuestId, file: qtCurrentFile, todos: qtStackPayload() });
            return;
        }
        var sel = qtSelectedTodoEntry();
        if (!sel) return;
        vscode.postMessage({ type: 'qtMoveTodosToPickedFile', questId: qtCurrentQuestId, file: qtCurrentFile, todos: [{ todoId: sel.id, sourceFile: sel.sourceFile }] });
    });
    qtUpdateArchiveButtons();
    // Filter/sort bar — new icon buttons with picker overlays
    var searchInput = document.getElementById('qt-search');
    var btnFilter = document.getElementById('qt-btn-filter');
    var btnSort = document.getElementById('qt-btn-sort');
    var btnReload = document.getElementById('qt-btn-reload');
    var btnDeleteAll = document.getElementById('qt-btn-delete-all');
    var btnOpenExt = document.getElementById('qt-btn-open-ext');
    var templateSelect = document.getElementById('qt-template-select');
    var addQueueBtn = document.getElementById('qt-btn-add-queue');
    var sendChatBtn = document.getElementById('qt-btn-send-chat');
    // The search field's clear button (x): shown while the field holds text; a click empties it and the filter.
    var searchClear = document.getElementById('qt-search-clear');
    function qtSyncSearchClear() { if (searchClear && searchInput) { searchClear.hidden = searchInput.value === ''; } }
    if (searchInput) searchInput.addEventListener('input', function() { qtFilterSearch = this.value.toLowerCase(); qtSyncSearchClear(); qtRenderList(); });
    if (searchInput && searchClear) {
        searchClear.addEventListener('click', function(e) {
            e.stopPropagation();
            searchInput.value = '';
            qtFilterSearch = '';
            qtSyncSearchClear();
            qtRenderList();
            searchInput.focus();
        });
        qtSyncSearchClear();
    }
    if (btnFilter) btnFilter.addEventListener('click', function(e) { e.stopPropagation(); qtToggleFilterPicker(); });
    if (btnSort) btnSort.addEventListener('click', function(e) { e.stopPropagation(); qtToggleSortPicker(); });
    if (btnReload) btnReload.addEventListener('click', function() { qtReloadView(); });
    // The dependency cleanup: the host asks which todos; "the ones shown" are the list's after its filters.
    var btnDepCleanup = document.getElementById('qt-btn-dep-cleanup');
    if (btnDepCleanup) btnDepCleanup.addEventListener('click', function() {
        vscode.postMessage({ type: 'qtDependencyCleanup', questId: qtCurrentQuestId, visible: qtVisibleTodos.map(function(t) { return { id: t.id, sourceFile: t.sourceFile || t._sourceFile || undefined }; }) });
    });
    if (btnDeleteAll) {
        if (qtViewConfig.mode === 'session') {
            btnDeleteAll.style.display = '';
        }
        btnDeleteAll.addEventListener('click', function() {
            vscode.postMessage({ type: 'qtDeleteAllSessionTodos' });
        });
    }
    if (btnOpenExt) btnOpenExt.addEventListener('click', function() {
        vscode.postMessage({ type: 'qtOpenExtApp', questId: qtCurrentQuestId, file: qtCurrentFile });
    });
    // Import button — show in all modes
    var btnImport = document.getElementById('qt-btn-import');
    if (btnImport) {
        btnImport.style.display = '';
        btnImport.addEventListener('click', function() {
            vscode.postMessage({ type: 'qtImportFromFile', questId: qtCurrentQuestId, file: qtCurrentFile });
        });
    }
    if (templateSelect) templateSelect.addEventListener('change', function() {
        qtCurrentTemplate = this.value || '__none__';
        qtRenderTemplateButton();
    });
    qtInitScopeControls();
    var templateBtn = document.getElementById('qt-template-btn');
    if (templateBtn) templateBtn.addEventListener('click', function(e) {
        e.preventDefault();
        qtPickTemplate();
    });
    /**
     * Save to Queue (the bar): the stacked todos, else the selected one. `defaultTarget` (the default queue
     * button, vscimpb151): straight into the default run's default session (default@default) at the end;
     * without it the host asks quest → run → session → next / end.
     */
    function qtQueueFromBar(btn, defaultTarget) {
        // Paused 2 s after a click: a double click or a bouncing mouse queues once (the host guards too).
        if (btn.disabled) return;
        qtPauseButton(btn);
        var tplId = qtSelectedTemplateId();
        var target = defaultTarget ? { defaultTarget: true } : {};
        // Stacked todos win: one queue prompt per stacked todo, in stack order.
        if (qtStack.length) {
            vscode.postMessage(Object.assign({
                type: 'qtQueueStackedTodos',
                questId: qtCurrentQuestId,
                file: qtCurrentFile,
                todos: qtStackPayload(),
                template: tplId,
            }, target));
            return;
        }
        if (!qtSelectedTodoId) {
            vscode.postMessage({ type: 'qtShowError', message: 'Select a todo first.' });
            return;
        }
        var effectiveTodoId = (qtDetailTodo && qtDetailTodo.id) ? qtDetailTodo.id : qtIdOfKey(qtSelectedTodoId);
        vscode.postMessage(Object.assign({
            type: 'qtAddCurrentTodoToQueue',
            questId: qtDetailTodo ? qtDetailQuestId() : qtCurrentQuestId,
            file: qtCurrentFile,
            todoId: effectiveTodoId,
            sourceFile: qtDetailTodo && qtDetailTodo._sourceFile ? qtDetailTodo._sourceFile : undefined,
            template: tplId,
        }, target));
    }
    if (addQueueBtn) addQueueBtn.addEventListener('click', function() { qtQueueFromBar(addQueueBtn, false); });
    var addQueueDefaultBtn = document.getElementById('qt-btn-add-queue-default');
    if (addQueueDefaultBtn) addQueueDefaultBtn.addEventListener('click', function() { qtQueueFromBar(addQueueDefaultBtn, true); });
    if (sendChatBtn) sendChatBtn.addEventListener('click', function() {
        if (sendChatBtn.disabled) return;
        qtPauseButton(sendChatBtn);
        var tplId = qtSelectedTemplateId();
        // Stacked todos win: all stacked todos combine into a SINGLE prompt.
        if (qtStack.length) {
            vscode.postMessage({
                type: 'qtSendStackedTodos',
                questId: qtCurrentQuestId,
                file: qtCurrentFile,
                todos: qtStackPayload(),
                template: tplId,
            });
            return;
        }
        if (!qtSelectedTodoId) {
            vscode.postMessage({ type: 'qtShowError', message: 'Select a todo first.' });
            return;
        }
        var effectiveTodoId = (qtDetailTodo && qtDetailTodo.id) ? qtDetailTodo.id : qtIdOfKey(qtSelectedTodoId);
        vscode.postMessage({
            type: 'qtSendCurrentTodoToChat',
            questId: qtDetailTodo ? qtDetailQuestId() : qtCurrentQuestId,
            file: qtCurrentFile,
            todoId: effectiveTodoId,
            sourceFile: qtDetailTodo && qtDetailTodo._sourceFile ? qtDetailTodo._sourceFile : undefined,
            template: tplId,
        });
    });
    // Close pickers on outside click
    document.addEventListener('click', function(e) {
        var fp = document.getElementById('qt-filter-picker');
        var sp = document.getElementById('qt-sort-picker');
        if (fp && fp.style.display !== 'none' && !fp.contains(e.target) && e.target !== btnFilter && !btnFilter.contains(e.target)) fp.style.display = 'none';
        if (sp && sp.style.display !== 'none' && !sp.contains(e.target) && e.target !== btnSort && !btnSort.contains(e.target)) sp.style.display = 'none';
    });

    // Draggable split between todo list and detail panel
    (function initQtSplitDrag() {
        var split = document.querySelector('.qt-split');
        var listPane = document.getElementById('qt-list-pane');
        var splitter = document.getElementById('qt-splitter');
        if (!split || !listPane || !splitter) return;
        var dragging = false;
        splitter.addEventListener('mousedown', function(e) {
            dragging = true;
            splitter.classList.add('dragging');
            e.preventDefault();
        });
        document.addEventListener('mousemove', function(e) {
            if (!dragging) return;
            var rect = split.getBoundingClientRect();
            var left = e.clientX - rect.left;
            var pct = (left / rect.width) * 100;
            pct = Math.max(20, Math.min(70, pct));
            listPane.style.width = pct + '%';
            listPane.style.flex = '0 0 ' + pct + '%';
        });
        document.addEventListener('mouseup', function() {
            if (!dragging) return;
            dragging = false;
            splitter.classList.remove('dragging');
        });
    })();
    // Request username from config
    // Send config + request initial data
    vscode.postMessage({ type: 'qtInitConfig', config: qtViewConfig });
    if (!qtViewConfig.remote) {
        // The edit form's choices: the remote shows the detail read only, so it asks none of them.
        vscode.postMessage({ type: 'qtGetTemplates' });
        // The roles under _ai/roles for the Role field (gsel3): the host answers qtRoles.
        vscode.postMessage({ type: 'qtGetRoles' });
        // The window's Anthropic profiles for the Profile field (vscimpb174): the host answers qtProfiles.
        vscode.postMessage({ type: 'qtGetProfiles' });
        // The guideline picker's sections and levels (gsel5): the host answers qtAspects.
        vscode.postMessage({ type: 'qtGetAspects' });
    }
    // The quest scope (vscimpb137): the host answers qtScope.
    vscode.postMessage({ type: 'qtGetScope' });
    // The Done notification toggle's state: the host answers qtDoneNotification, and again on every change.
    // (Where an item goes is asked per queue add and send, vscimpb139: no run or session in the bar.)
    // On the remote the session posts the queue toggles itself; the Done notification is the desk's.
    if (!qtViewConfig.remote) { vscode.postMessage({ type: 'qtGetDoneNotification' }); }
    qtApplyQueueToggles();
    var qtDoneNotificationBtn = document.getElementById('qt-done-notification');
    if (qtDoneNotificationBtn) {
        // Off and disabled until the host says a template is set (vscimpb146).
        qtSetDoneNotificationLook(false, false);
        qtDoneNotificationBtn.addEventListener('click', function(e) {
            e.preventDefault();
            if (qtDoneNotificationBtn.disabled) { return; }
            var on = qtDoneNotificationBtn.getAttribute('aria-pressed') !== 'true';
            qtSetDoneNotificationLook(on, true);
            vscode.postMessage({ type: 'qtSetDoneNotification', on: on });
        });
    }
    if (qtViewConfig.mode === 'session') {
        qtCurrentQuestId = '__session__';
        qtCurrentFile = 'all';
        vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
    } else if (qtViewConfig.mode === 'workspace-file') {
        qtCurrentQuestId = '__all_workspace__';
        qtCurrentFile = 'all';
        vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
    } else if (qtViewConfig.fixedQuestId) {
        qtCurrentQuestId = qtViewConfig.fixedQuestId;
        if (!qtWindowQuestId && qtViewConfig.fixedQuestId.indexOf('__') !== 0) qtWindowQuestId = qtViewConfig.fixedQuestId;
        // A hard fixedFile locks the view; otherwise pre-select defaultFile but
        // keep the file picker live so the user can switch files (Bug 4 + Bug 5).
        qtCurrentFile = qtViewConfig.fixedFile || qtViewConfig.defaultFile || 'all';
        vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
        vscode.postMessage({ type: 'qtGetFiles', questId: qtCurrentQuestId });
    } else {
        vscode.postMessage({ type: 'qtGetQuests' });
    }
    // A remote page opened on a todo (`?todo=`): the panel's pending-select path opens it.
    if (qtViewConfig.remote && qtViewConfig.select) { vscode.postMessage({ type: 'qtGetPendingSelect' }); }
})();

// ── Todo stack helpers ──

function qtStackIndexOf(id) {
    for (var i = 0; i < qtStack.length; i++) { if (qtStack[i].id === id) return i; }
    return -1;
}

function qtStackSourceFor(key) {
    return qtSourceFileForId(key) || '';
}

/**
 * Toggle a todo's stack membership (circle click). Un-stacking renumbers the
 * remaining entries automatically (indices derive from array position at
 * render time). Shift-click with an existing stack adds every todo between
 * the last picked one and the clicked one (in the current list order,
 * walking in the click direction), skipping already-stacked entries.
 */
function qtToggleStack(id, shiftKey) {
    if (!id) return;
    var existing = qtStackIndexOf(id);
    if (existing >= 0) {
        qtStack.splice(existing, 1);
        if (qtLastStackedId === id) qtLastStackedId = qtStack.length ? qtStack[qtStack.length - 1].id : '';
        qtRenderList();
        return;
    }
    if (shiftKey && qtStack.length && qtLastStackedId) {
        var from = qtLastRenderOrder.indexOf(qtLastStackedId);
        var to = qtLastRenderOrder.indexOf(id);
        if (from !== -1 && to !== -1) {
            var step = to >= from ? 1 : -1;
            for (var ri = from + step; step > 0 ? ri <= to : ri >= to; ri += step) {
                var rid = qtLastRenderOrder[ri];
                if (qtStackIndexOf(rid) === -1) qtStack.push({ id: rid, sourceFile: qtStackSourceFor(rid) });
            }
            qtLastStackedId = id;
            qtRenderList();
            return;
        }
    }
    qtStack.push({ id: id, sourceFile: qtStackSourceFor(id) });
    qtLastStackedId = id;
    qtRenderList();
}

function qtClearStack() {
    if (!qtStack.length) return;
    qtStack = [];
    qtLastStackedId = '';
    qtRenderList();
}

/** Message payload shape shared by qtQueueStackedTodos / qtSendStackedTodos. */
function qtStackPayload() {
    // A stack entry's `id` is its key ({@link qtKeyOf}); the host is sent the todo's id and its file.
    return qtStack.map(function(s) { return { todoId: qtIdOfKey(s.id), sourceFile: s.sourceFile || undefined }; });
}

/**
 * Resolve the template id to use for a queue/send action, read LIVE from the
 * dropdown so the user's current pick is always honoured — the module-level
 * qtCurrentTemplate can lag behind a template-list refresh. Falls back to the
 * cached value, then '__none__'.
 */
function qtSelectedTemplateId() {
    var sel = document.getElementById('qt-template-select');
    if (sel && sel.value) { qtCurrentTemplate = sel.value; }
    return qtCurrentTemplate || '__none__';
}

/** Load again what the panel shows: its scope's quests, or its quest and file (session and workspace views too). */
function qtReloadView() {
    if (!qtCurrentQuestId) return;
    vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
}

/** The scope controls: the quest picker, the three file toggles, the order, the quest prefix. */
function qtInitScopeControls() {
    var scopeBtn = document.getElementById('qt-scope-btn');
    if (scopeBtn) scopeBtn.addEventListener('click', function(e) {
        e.preventDefault();
        // PRODUCT TODOS: its scope is the selected product; the button selects another.
        vscode.postMessage({ type: qtViewConfig.followsProductSelection ? 'qtSelectProduct' : 'qtPickScope' });
    });
    var productSel = document.getElementById('qt-product-select');
    if (productSel) productSel.addEventListener('change', function() {
        var change = Object.assign({}, qtScopeState);
        if (productSel.value === '*') delete change.product; else change.product = productSel.value;
        vscode.postMessage({ type: 'qtSetScope', scope: change });
    });
    var productBtn = document.getElementById('qt-product-btn');
    if (productBtn) productBtn.addEventListener('click', function(e) { e.preventDefault(); vscode.postMessage({ type: 'qtPickScopeProduct' }); });
    var productNone = document.getElementById('qt-product-none-pick');
    if (productNone) productNone.addEventListener('click', function(e) { e.preventDefault(); vscode.postMessage({ type: 'qtSelectProduct' }); });
    ['live', 'archived', 'deleted'].forEach(function(kind) {
        var btn = document.getElementById('qt-files-' + kind);
        if (!btn) return;
        btn.addEventListener('click', function(e) {
            e.preventDefault();
            if (!qtScopeState) return;
            var files = Object.assign({}, qtScopeState.files);
            files[kind] = !files[kind];
            qtSetScope({ files: files });
        });
    });
    var order = document.getElementById('qt-quest-order');
    if (order) order.addEventListener('change', function() { qtSetScope({ order: order.value }); });
    var prefixBtn = document.getElementById('qt-quest-prefix');
    if (prefixBtn) prefixBtn.addEventListener('click', function(e) {
        e.preventDefault();
        qtSetScope({ prefix: !qtShowQuestPrefix });
    });
}

/** Change the scope: the host keeps it for this panel and answers qtScope. */
function qtSetScope(change) {
    if (!qtScopeState) return;
    vscode.postMessage({ type: 'qtSetScope', scope: Object.assign({}, qtScopeState, change) });
}

var QT_FILE_TITLES = {
    live: ['Live todos', 'the quest and session todo files'],
    archived: ['Archived todos', 'the -archived siblings: read-only, with Restore'],
    deleted: ['Deleted todos', 'the -deleted siblings: read-only, with Restore'],
};

function qtSetToggle(btn, on, title) {
    if (!btn) return;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('pressed', !!on);
    if (title) btn.title = title;
}

/**
 * The host's scope: show the controls, then load. Its own quest with live files (`plain`) is the
 * panel as it always was; anything else lists `__all_quests__` (the host reads the scope).
 */
function qtApplyScope(msg) {
    var box = document.getElementById('qt-scope-controls');
    if (!msg.available) { if (box) box.style.display = 'none'; return; }
    qtScopeState = msg.scope;
    qtScopeQuests = msg.quests || [];
    qtScopeOrder = (msg.scope && msg.scope.order) || 'combined';
    qtShowQuestPrefix = msg.prefix === true;
    if (box) box.style.display = '';
    // The scope picker takes the quest select's place, and names the quest: the label behind the file picker goes.
    var fixedLabel = document.getElementById('qt-fixed-file-label');
    if (fixedLabel) { fixedLabel.style.display = 'none'; }
    var questSel = document.getElementById('qt-quest-select');
    if (questSel) { questSel.style.display = 'none'; if (questSel.previousElementSibling) questSel.previousElementSibling.style.display = 'none'; }
    var scopeBtn = document.getElementById('qt-scope-btn');
    if (scopeBtn) {
        var nameEl = scopeBtn.querySelector('.qt-scope-name');
        if (nameEl) nameEl.textContent = msg.buttonText || '';
        scopeBtn.title = 'Quests: ' + (qtScopeQuests.join(', ') || 'none') + ' \u2014 click to pick one quest, the open windows\' quests or all quests';
    }
    ['live', 'archived', 'deleted'].forEach(function(kind) {
        var on = !!(msg.scope && msg.scope.files && msg.scope.files[kind]);
        qtSetToggle(document.getElementById('qt-files-' + kind), on, QT_FILE_TITLES[kind][0] + ': ' + (on ? 'shown' : 'hidden') + ' \u2014 ' + QT_FILE_TITLES[kind][1] + '. Click to ' + (on ? 'hide' : 'show') + ' them.');
    });
    var order = document.getElementById('qt-quest-order');
    if (order) { order.value = qtScopeOrder; order.style.display = qtScopeQuests.length > 1 ? '' : 'none'; }
    qtSetToggle(document.getElementById('qt-quest-prefix'), qtShowQuestPrefix, 'Quest in front of todo ids: ' + (qtShowQuestPrefix ? 'on' : 'off') + '. Click to turn it ' + (qtShowQuestPrefix ? 'off' : 'on') + '.');
    qtRenderProductPicker(msg);
    var fileSel = document.getElementById('qt-file-select');
    if (msg.plain) {
        var quest = qtScopeQuests[0];
        var wasMulti = qtScopeMulti;
        qtScopeMulti = false;
        if (fileSel && !qtViewConfig.hideFileSelect) { fileSel.style.display = ''; }
        if (wasMulti || quest !== qtCurrentQuestId) {
            qtCurrentQuestId = quest;
            qtCurrentFile = qtViewConfig.defaultFile || 'all';
            if (questSel) questSel.value = quest;
            if (fileSel) fileSel.value = qtCurrentFile;
            vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
            qtPersistState();
        } else {
            qtRenderList();
        }
        return;
    }
    qtScopeMulti = true;
    qtCurrentQuestId = '__all_quests__';
    qtCurrentFile = 'all';
    if (fileSel) fileSel.style.display = 'none';
    vscode.postMessage({ type: 'qtGetTodos', questId: '__all_quests__', file: 'all' });
}

/** Restore an archived or deleted todo into the live file it came from. */
function qtRestoreTodo(key) {
    if (!key) return;
    vscode.postMessage({ type: 'qtRestoreTodo', questId: qtCurrentQuestId, todoId: qtIdOfKey(key), sourceFile: qtSourceFileForId(key) });
}

/** A template name on the template button: at most 20 characters, cut with an ellipsis. */
function qtTemplateButtonText(name) {
    var s = String(name || '');
    return s.length > 20 ? s.slice(0, 19) + '\u2026' : s;
}

/** The template button shows the hidden select's selection (its label); the full name is in the tooltip. */
function qtRenderTemplateButton() {
    var btn = document.getElementById('qt-template-btn');
    var sel = document.getElementById('qt-template-select');
    if (!btn || !sel) { return; }
    var opt = sel.options[sel.selectedIndex];
    var label = opt ? opt.textContent : '(None)';
    var nameEl = btn.querySelector('.qt-template-name');
    if (nameEl) { nameEl.textContent = qtTemplateButtonText(label); }
    btn.title = 'Template: ' + label + ' \u2014 the template the Save to Queue and Send buttons use; click to pick another';
}

/** Open the template picker (a QuickPick in the host) with the templates the select offers. */
function qtPickTemplate() {
    var sel = document.getElementById('qt-template-select');
    if (!sel) { return; }
    var templates = Array.prototype.map.call(sel.options, function(o) { return { id: o.value, label: o.textContent }; });
    vscode.postMessage({ type: 'qtPickTemplate', templates: templates, selected: sel.value });
}

/**
 * The Done notification toggle: pressed (on) or not, disabled while no template is set (`available` false), with a
 * tooltip naming what it does and its state.
 */
function qtSetDoneNotificationLook(on, available) {
    var btn = document.getElementById('qt-done-notification');
    if (!btn) { return; }
    on = !!on && available !== false;
    btn.disabled = available === false;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('pressed', on);
    var icon = btn.querySelector('.codicon');
    if (icon) { icon.className = 'codicon ' + (on ? 'codicon-bell' : 'codicon-bell-slash'); }
    var what = 'A todo this panel queues or sends reports back when it is completed, next in the run and session it was queued into, when its After done has a notify prompt. When on, a todo without one sends Todo \u2014 Done Notification (Prompt Template Editor) instead. Kept per quest.';
    btn.title = available === false
        ? 'Done notification: unavailable — no Todo \u2014 Done Notification template is set (Prompt Template Editor). ' + what
        : 'Done notification: ' + (on ? 'ON' : 'OFF') + '. ' + what + ' Click to turn it ' + (on ? 'off' : 'on') + '.';
}

/** Is the group with this prefix currently expanded? Unknown ⇒ collapsed. */
function qtIsGroupExpanded(prefix) {
    return Object.prototype.hasOwnProperty.call(qtExpandedGroups, '#' + prefix);
}

/** Open/close one prefix group and re-render the list. */
function qtToggleGroup(prefix) {
    var key = '#' + prefix;
    if (Object.prototype.hasOwnProperty.call(qtExpandedGroups, key)) {
        delete qtExpandedGroups[key];
    } else {
        qtExpandedGroups[key] = true;
    }
    qtRenderList();
}

/** Open every prefix group of the todos loaded (the list is not re-rendered). */
function qtExpandAllGroupsState() {
    qtGroupTodosByPrefix(qtTodos).forEach(function(g) { qtExpandedGroups['#' + g.prefix] = true; });
    // Several quests by quest: every quest and each quest's groups.
    if (qtScopeMulti) {
        qtTodos.forEach(function(t) {
            var q = qtQuestKey(t);
            qtExpandedGroups['#' + qtQuestGroupKey(q)] = true;
            qtExpandedGroups['#' + q + '::' + qtTodoPrefix(t.id)] = true;
        });
    }
    (qtScopeMulti ? qtTodoGroupsByQuest(qtTodos, qtQuestKey) : qtTodoGroupsOf(qtTodos, qtCurrentQuestId)).forEach(function(g) { qtExpandedGroups['#' + qtTodoGroupKey(qtKeyOf(g.todo))] = true; });
}

/** The expand-state key of a todo group (vscimpb126) by its todo's key ({@link qtKeyOf}); `:` never occurs in a prefix. */
function qtTodoGroupKey(id) {
    return 'todogroup:' + String(id);
}

/**
 * Go to the todo `ref` names (an id of this quest, `<quest>/<id>` of another):
 * select it, open its group section when it is a group, show its details.
 */
function qtGoToTodoRef(ref, ownQuest) {
    if (!ref) return;
    // A bare ref names a todo of the quest it is written in (`ownQuest`: the row's or the group's quest).
    var baseQuest = ownQuest || (qtScopeMulti ? '' : qtCurrentQuestId);
    var targetQuestId = baseQuest || qtCurrentQuestId;
    var targetTodoId = ref;
    var slashIdx = ref.indexOf('/');
    if (slashIdx > 0) {
        targetQuestId = ref.substring(0, slashIdx);
        targetTodoId = ref.substring(slashIdx + 1);
    }
    var key = qtScopeMulti ? qtKeyFor(targetQuestId, targetTodoId) : (targetQuestId === qtCurrentQuestId ? targetTodoId : ref);
    var row = qtTodoByKey(key);
    if (qtViewConfig.remote && !row && targetQuestId && targetQuestId !== qtCurrentQuestId) {
        vscode.postMessage({ type: 'qtOpenTodoLink', questId: targetQuestId, todoId: targetTodoId });
        return;
    }
    if (row) { qtExpandedGroups['#' + qtTodoGroupKey(key)] = true; }
    qtSelectedTodoId = key;
    qtNavPush(key);
    qtRenderList();
    vscode.postMessage({ type: 'qtGetTodo', questId: row ? qtCurrentQuestId : targetQuestId, todoId: targetTodoId, sourceFile: row ? qtSourceFileForId(key) : undefined });
}

/**
 * The chip of a todo named from other quests (xqref1, `cross_quest`, derived by the host): the quests naming it — a
 * reference entry, a group, blocked_by, a placement, a member through its group — and, with ⏵, that one of them has
 * it queued; the title says how and where (quest, run, the item's state and what it waits for).
 */
function qtCrossQuestChip(t) {
    var x = t && t.cross_quest;
    if (!x || (!(x.from || []).length && !(x.queued || []).length)) { return ''; }
    var quests = [];
    (x.from || []).concat(x.queued || []).forEach(function(r) { if (quests.indexOf(r.quest) < 0) { quests.push(r.quest); } });
    var queued = (x.queued || []).length > 0;
    return '<span class="qt-xquest-chip' + (queued ? ' qt-xquest-queued' : '') + '" title="' + qtEsc(x.text || '') + '">\u2197 ' + qtEsc(quests.join(', ')) + (queued ? ' \u23f5' : '') + '</span>';
}

/** The detail's lines of a todo named from other quests (xqref1): one per quest naming it, one per item queueing it. */
function qtCrossQuestDetail(todo) {
    var x = todo && todo.cross_quest;
    if (!x || (!(x.from || []).length && !(x.queued || []).length)) { return ''; }
    var how = { ref: 'reference entry', comprised_of: 'in its group', blocked_by: 'blocks its', dependencies: 'a dependency of its', placement: 'partner placement', member: 'member of' };
    var lines = (x.from || []).map(function(r) {
        var what = r.how === 'member' ? how.member + ' ' + r.via + ' (' + r.todo + ')' : how[r.how] + ' ' + r.todo;
        return '<div class="qt-xquest-line">\u2197 <b>' + qtEsc(r.quest) + '</b>: ' + qtEsc(what) + '</div>';
    });
    (x.queued || []).forEach(function(q) {
        lines.push('<div class="qt-xquest-line qt-xquest-queued">\u23f5 queued in <b>' + qtEsc(q.quest + '/' + q.run) + '</b>: item ' + qtEsc(q.item) + ' ' + qtEsc(String(q.status).toUpperCase())
            + (q.running ? ', running it now' : '') + (q.waits ? ' (' + qtEsc(q.waits) + ')' : '') + '</div>');
    });
    return qtFormRow('Other quests', '<div id="qt-d-xquest" title="Named from other quests, and where they queue it: queueing it here asks first">' + lines.join('') + '</div>');
}

/** The chips of the groups a todo belongs to (`part_of`); a click goes to the group. */
function qtPartOfChips(t) {
    if (!t || !Array.isArray(t.part_of) || !t.part_of.length) return '';
    return t.part_of.map(function(ref) {
        var title = 'Member of the group ' + ref;
        var tg = qtTodoByKey(qtScopeMulti ? qtKeyFor(ref.indexOf('/') > 0 ? '' : qtQuestKey(t), ref) : ref);
        if (tg && tg.title) title += ' (' + tg.title + ')';
        return '<span class="qt-partof-chip" data-qt-partof="' + qtEsc(ref) + '" title="' + qtEsc(title + ' \u2014 click to go to it') + '">\ud83d\uddc2\ufe0f ' + qtEsc(ref) + '</span>';
    }).join('');
}

/**
 * The header of a todo group, two lines like a todo's row: the arrow, the folder icon, its title, member count,
 * progress and (with GROUP items) its queue button; below, its priority dot and its id.
 */
function qtRenderTodoGroupHeader(g, expanded) {
    var t = g.todo;
    var name = t.title || String(t.id);
    var done = t.status === 'completed';
    return '<div class="qt-todogroup-header' + (expanded ? '' : ' collapsed') + (qtKeyOf(t) === qtSelectedTodoId ? ' selected' : '') + '"' +
        ' data-qt-todogroup="' + qtEsc(qtKeyOf(t)) + '"' +
        ' title="' + qtEsc('Group ' + name + ' (' + t.id + '): click to open it; the arrow expands or collapses its members') + '">' +
        '<div class="qt-todogroup-row1">' +
        '<span class="codicon codicon-chevron-down qt-todogroup-toggle" title="' + (expanded ? 'Collapse' : 'Expand') + '"></span>' +
        '<span class="qt-todogroup-icon">' + (done ? '\u2705' : '\ud83d\uddc2\ufe0f') + '</span>' +
        '<span class="qt-group-label">' + qtEsc(name) + '</span>' +
        '<span class="qt-group-count">(' + g.total + ')</span>' +
        '<span class="qt-todogroup-progress" title="' + g.done + ' of ' + g.total + ' members done">' + g.done + '/' + g.total + '</span>' +
        qtTodoGroupWalkButton(t) +
        qtTodoGroupQueueButton(t, 'qt-todogroup-queue-btn') +
        '</div>' +
        '<div class="qt-todogroup-row2">' +
        (t.priority ? '<span class="qt-priority-dot ' + qtEsc(t.priority) + '" title="Priority: ' + qtEsc(t.priority) + '">\u25cf</span>' : '') +
        '<span class="tid">' + qtEsc(qtShowQuestPrefix && qtQuestKey(t) ? qtQuestKey(t) + '/' + t.id : t.id) + '</span>' +
        '</div>' +
        '</div>';
}

/**
 * The queue button of a tile: an individual todo is queued as the detail's Queue
 * button queues it — a normal prompt with the todo in the Todo buttons template,
 * the todo's id on the item — and a group todo as a GROUP item that walks its
 * members (vscimpb127). Both ask where (quest, run, session; the end, the top or
 * next as the queue-place switch says).
 */
/** Whether `t` is a group todo (status `group`, or members in `comprised_of`). */
function qtIsGroupTodo(t) {
    return !!t && (t.status === 'group' || (Array.isArray(t.comprised_of) && t.comprised_of.length > 0));
}

function qtQueueItemButton(t) {
    var group = qtIsGroupTodo(t);
    return '<button class="qt-queue-item-btn" data-qt-queue-item="' + qtEsc(qtKeyOf(t)) + '"' + (group ? ' data-qt-queue-group="1"' : '') + ' title="' +
        (group ? 'Queue as group: a GROUP item that walks the group\'s members in order' : 'Queue this todo: a prompt with the todo in the Todo buttons template (as the detail\'s Queue button)') +
        '; asks the quest, run and session">\u23e9</button>';
}

/** Queue todo `id` as a TODO item (a GROUP item for a group todo). */
function qtQueueAsTodoItem(key, asTodo) {
    vscode.postMessage(Object.assign({ type: 'qtQueueAsTodoItem', questId: qtCurrentQuestId, todoId: qtIdOfKey(key), sourceFile: qtSourceFileForId(key) }, asTodo ? { asTodo: true } : {}));
}

/** The queue button of a todo group (header or detail view); hidden until GROUP items exist (vscimpb127). */
function qtTodoGroupQueueButton(t, cls) {
    if (!QT_GROUP_QUEUE_AVAILABLE || !t) return '';
    return '<button class="' + cls + '" data-qt-todogroup-queue="' + qtEsc(qtKeyOf(t)) + '" title="Queue this group as a GROUP item to the panel\'s queue target">\u23f5</button>';
}

/**
 * The Queue Group Prompt button of a group todo (its header and its tile), as a prefix group's 🔁: the host asks
 * which group prompt, then queues a GROUP item that walks the members.
 */
function qtTodoGroupWalkButton(t) {
    if (!QT_GROUP_QUEUE_AVAILABLE || !t || t.status === 'completed' || t.status === 'cancelled') return '';
    return '<button class="qt-todogroup-walk-btn" data-qt-todogroup-walk="' + qtEsc(qtKeyOf(t)) + '" title="Queue Group Prompt: a GROUP item that walks the members of ' + qtEsc(t.id) + ' in order with a group prompt you pick…">\ud83d\udd01</button>';
}

/** Queue group todo `id` as a GROUP item with a group prompt the host asks for. */
function qtQueueTodoGroupWalk(key) {
    vscode.postMessage({ type: 'qtQueueGroupTodoPrompt', questId: qtCurrentQuestId, todoId: qtIdOfKey(key), sourceFile: qtSourceFileForId(key) });
}

/** Queue todo group `id` (a GROUP item) to the panel's queue target. */
function qtQueueTodoGroup(key) {
    vscode.postMessage({ type: 'qtQueueTodoGroup', questId: qtCurrentQuestId, todoId: qtIdOfKey(key), sourceFile: qtSourceFileForId(key) });
}

/** A member line for a member this list has no row of: another quest's, archived, or missing. */
function qtRenderGroupMemberLine(m, groupQuest, group) {
    var where = m.foreign ? '' : (m.found ? ' (archived)' : ' (not found)');
    return '<div class="qt-group-member-line' + (m.found ? '' : ' missing') + '" data-qt-member-ref="' + qtEsc(m.ref) + '"' +
        (groupQuest ? ' data-qt-member-quest="' + qtEsc(groupQuest) + '"' : '') +
        ' title="' + qtEsc((m.foreign ? 'A member from another quest: ' : 'A member: ') + m.ref + (m.title ? ' \u2014 ' + m.title : '') + where + (m.found ? ' \u2014 click to open it' : '')) + '">' +
        '<span class="status-icon">' + (m.found ? qtStatusIcon(m.status) : '\u2753') + '</span>' +
        '<span class="tid">' + qtEsc(m.ref) + '</span>' +
        '<span class="ttitle">' + qtEsc(m.title || '') + where + '</span>' +
        (group ? qtDoNextButton(m, m.ref, { kind: 'group', group: group, ref: m.ref }) : '') + '</div>';
}

/** Open every prefix group — the "Expand all" action-bar button. */
function qtExpandAllGroups() {
    qtExpandAllGroupsState();
    qtRenderList();
}

/** Close every prefix group — the "Collapse all" action-bar button. */
function qtCollapseAllGroups() {
    qtExpandedGroups = {};
    qtRenderList();
}

/**
 * Open the group a todo belongs to. The reveal path (`qtPendingSelect`) is an
 * explicit "show me this todo" request from elsewhere in the extension, so it
 * must not leave the row hidden inside a collapsed group — that would look
 * like the reveal did nothing.
 */
function qtExpandGroupForTodo(key) {
    var id = qtIdOfKey(key);
    qtExpandedGroups['#' + qtTodoPrefix(id)] = true;
    if (qtScopeMulti) {
        var row = qtTodoByKey(key);
        var q = row ? qtQuestKey(row) : '';
        if (q) {
            qtExpandedGroups['#' + qtQuestGroupKey(q)] = true;
            qtExpandedGroups['#' + q + '::' + qtTodoPrefix(id)] = true;
        }
    }
}

/**
 * The todos in `t.blocking` that are still open: a todo of this list that is
 * neither completed nor cancelled, and any todo the list does not hold (one of
 * another quest, `<quest>/<id>`, or of a file not shown), whose state the
 * panel cannot see.
 */
function qtOpenBlockedTodos(t) {
    return (t.blocking || []).filter(function(ref) {
        for (var i = 0; i < qtTodos.length; i++) {
            if (qtTodos[i].id === ref) {
                return qtTodos[i].status !== 'completed' && qtTodos[i].status !== 'cancelled';
            }
        }
        return true;
    });
}

/** ⛓️ beside the status icon of a todo that blocks open todos; its tooltip names them. */
function qtBlockingMark(t) {
    var open = qtOpenBlockedTodos(t);
    if (!open.length) return '';
    return '<span class="qt-blocking" title="Blocks: ' + qtEsc(open.join(', ')) + '">⛓️</span>';
}

/**
 * ⏳🔒 on a todo a queue item waits at for leases another run holds, and on its group (leasewait1, `leaseWait`, set by
 * the host): the tooltip names the resources and their holders; the queue editor offers Proceed anyway.
 */
function qtLeaseWaitMark(t) {
    if (!t.leaseWait) { return ''; }
    return '<span class="qt-lease-wait" title="' + qtEsc(t.leaseWait + '\n(Proceed anyway in the Prompt Queue)') + '">⏳🔒</span>';
}

/** One todo row of the list pane. */
/**
 * The prompt queue will run this todo: the number of the queue item that runs
 * it first (as the queue editor shows it), the tooltip naming every one
 * (`queued` / `queuedTitle`, set by the host from the items' todo id patterns).
 */
function qtQueuedMark(t) {
    if (!Array.isArray(t.queued) || t.queued.length === 0) return '';
    return '<span class="qt-queued" title="' + qtEsc(t.queuedTitle || ('Queued: #' + t.queued.join(', #'))) + '">⏵' + qtEsc(qtQueuedLabel(t.queued[0], qtQueuedRunAt(t, 0))) + '</span>';
}

/** The run of the `k`-th queue item that runs todo `t` (`queuedRuns`, set by the host); `default` when unknown. */
function qtQueuedRunAt(t, k) {
    return Array.isArray(t.queuedRuns) && t.queuedRuns[k] ? String(t.queuedRuns[k]) : 'default';
}

/** The longest run name a queue mark shows; a longer one is cut with … (the tooltip names it in full). */
var QT_QUEUED_RUN_MAX = 15;

/** A queue number as the mark shows it: `#2`, or `chg1 #2` outside the default run (each run tab numbers its own). */
function qtQueuedLabel(number, run) {
    if (!run || run === 'default') return '#' + number;
    var name = String(run);
    return (name.length > QT_QUEUED_RUN_MAX ? name.slice(0, QT_QUEUED_RUN_MAX - 1) + '\u2026' : name) + ' #' + number;
}

/** The 🔁 mark of a repeated todo, its rule (and when it is due again) in the tooltip. */
function qtRepeatMark(t) {
    if (!t.repeat) return '';
    var title = 'Repeated: ' + t.repeat + (t.status === 'waiting-for-repeat'
        ? (t.next_repeat ? ' — next ' + t.next_repeat.replace('T', ' ') : ' — waiting to be repeated by hand')
        : '');
    return '<span class="qt-repeat" title="' + qtEsc(title) + '">🔁</span>';
}

/** The 🔔 mark of a todo with reminders: its schedule and its one-shot reminders still to ring, in the tooltip. */
function qtRemindMark(t) {
    if (!t.reminders || !t.reminders.length) return '';
    return '<span class="qt-remind" title="' + qtEsc('Reminders: ' + t.reminders.join('; ')) + '">🔔</span>';
}

/**
 * The SESSION TODOS view's session switch (the host's plan, src/utils/sessionSwitch.ts):
 * a button for each of the most recent sessions that have todos, a dropdown with
 * all of them when there are more, each with its open-todo count.
 */
function qtRenderSessionSwitch(state) {
    var box = document.getElementById('qt-session-switch');
    if (!box) return;
    if (!state || !state.plan) { box.style.display = 'none'; box.innerHTML = ''; return; }
    var plan = state.plan;
    var counts = state.counts || {};
    var label = function(name) {
        var c = counts[name];
        return qtEsc(name) + ' <span class="qt-session-count" title="' + (c ? c.open + ' open, ' + c.total + ' in all' : 'no todos') + '">' + (c ? c.open : 0) + '</span>';
    };
    var html = '<span class="qt-session-label">Session:</span>';
    if (plan.showDropdown) {
        html += '<select class="qt-session-select" data-qt-session-select title="Every session with todos, most recently written first">' +
            plan.sessions.map(function(n) {
                var c = counts[n];
                return '<option value="' + qtEsc(n) + '"' + (n === plan.selected ? ' selected' : '') + '>' + qtEsc(n) + ' (' + (c ? c.open : 0) + ')</option>';
            }).join('') + '</select>';
    }
    html += plan.buttons.map(function(n) {
        return '<button class="qt-session-btn' + (n === plan.selected ? ' active' : '') + '" data-qt-session="' + qtEsc(n) + '" title="The todos of session ' + qtEsc(n) + '">' + label(n) + '</button>';
    }).join('');
    box.innerHTML = html;
    box.style.display = '';
}
document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-qt-session]') : null;
    if (!btn) return;
    vscode.postMessage({ type: 'qtSelectSession', session: btn.dataset.qtSession });
});
document.addEventListener('change', function(e) {
    if (e.target && e.target.dataset && e.target.dataset.qtSessionSelect !== undefined) {
        vscode.postMessage({ type: 'qtSelectSession', session: e.target.value });
    }
});

/**
 * A todo's target date (`due`): overdue (the date has passed and the todo is
 * open, computed by the host) a red calendar with the date; otherwise the date
 * as a quiet chip (vscimpb152aa).
 */
function qtDueMark(t) {
    if (!t.due) return '';
    if (t.overdue === true) {
        return '<span class="qt-due qt-overdue" title="Overdue: it was due on ' + qtEsc(t.due) + '"><span class="codicon codicon-calendar"></span> ' + qtEsc(t.due) + '</span>';
    }
    return '<span class="qt-due" title="Due on ' + qtEsc(t.due) + '"><span class="codicon codicon-calendar"></span> ' + qtEsc(t.due) + '</span>';
}

/**
 * The Do next button of a group member (vscimpb159). `doNext`: `{kind: 'prefix'}` in a prefix group (the host flags
 * the row `do_next_prefix`): renamed so the walk takes it next. `{kind: 'group', group}` in a group todo's section:
 * the member's Move to top buttons instead (qtMemberMoveButtons). Empty where it is not offered.
 */
function qtDoNextButton(t, ref, doNext) {
    if (!doNext || !t) { return ''; }
    if (doNext.kind === 'group') { return qtMemberMoveButtons(doNext.group, ref); }
    if (t.do_next_prefix !== true) { return ''; }
    var title = 'Do next: renamed so the walk over this group takes it right after the todo in progress (first when none is); asks to confirm the new id';
    return '<button class="qt-do-next-btn" data-qt-donext-kind="prefix" data-qt-donext-todo="' + qtEsc(String(t.id)) + '" data-qt-donext-quest="' + qtEsc(qtQuestKey(t)) + '" title="' + qtEsc(title) + '"><span class="codicon codicon-debug-step-out"></span></button>';
}

/** The group kinds whose members are ordered elsewhere (the release planning): no member order buttons. */
var QT_FIXED_ORDER_GROUP_KINDS = ['release', 'release_phase', 'candidates'];

/** One member order button (rmcfollow22): posts qtGroupMemberOrder with `action` for group `g` (and member `ref`). */
function qtMemberOrderButton(g, action, ref, label, title, cls) {
    return '<button class="qt-member-order-btn' + (cls ? ' ' + cls : '') + '" data-qt-member-order="' + action + '" data-qt-member-group="' + qtEsc(String(g.id)) + '"' +
        (ref ? ' data-qt-member-order-ref="' + qtEsc(ref) + '"' : '') + ' data-qt-member-quest="' + qtEsc(qtQuestKey(g)) + '" title="' + qtEsc(title) + '">' + label + '</button>';
}

/**
 * A group member's up buttons (rmcfollow22): Move to top (right after the member running now, else the last in
 * progress, else the last completed) and Move to top after the blocking members. Only on the members the host lists
 * as movable (`move_members`: open, not running).
 */
function qtMemberMoveButtons(g, ref) {
    if (!g || !Array.isArray(g.move_members) || g.move_members.indexOf(ref) < 0) { return ''; }
    return qtMemberOrderButton(g, 'top', ref, '\u2912', 'Move to top: right after the member running now (else the last in progress, else the last completed); a member it depends on stays before it') +
        qtMemberOrderButton(g, 'topAfterBlocking', ref, '\u2912\u26d3\ufe0f', 'Move to top, after the blocking members: right after the open members at the top that block another todo');
}

/** The members section's buttons on top (rmcfollow22): Sort by priority and Remove completed members. */
function qtMemberToolbar(g, doneCount) {
    if (!g || QT_FIXED_ORDER_GROUP_KINDS.indexOf(g.group_kind) >= 0) { return ''; }
    return '<div class="qt-member-toolbar">' +
        qtMemberOrderButton(g, 'sort', '', '<span class="codicon codicon-list-ordered"></span> Sort by priority', 'Sort the open members: blocking members first, then by priority, never before a member they wait for; shows the new order to apply') +
        (doneCount > 0 ? qtMemberOrderButton(g, 'removeCompleted', '', '<span class="codicon codicon-clear-all"></span> Remove completed', 'Remove the completed members from the group (the todos stay); asks to confirm') : '') +
        '</div>';
}

/** Post a member order action of a clicked qt-member-order-btn. */
function qtPostMemberOrder(btn) {
    var msg = { type: 'qtGroupMemberOrder', action: btn.getAttribute('data-qt-member-order'), questId: btn.getAttribute('data-qt-member-quest') || qtCurrentQuestId, groupId: btn.getAttribute('data-qt-member-group') || '' };
    var ref = btn.getAttribute('data-qt-member-order-ref');
    if (ref) { msg.ref = ref; }
    vscode.postMessage(msg);
}

function qtRenderTodoRow(t, doNext) {
    // The release todo: one row, opening the RELEASE TODOS editor (tom_todo_model 7).
    if (t.group_kind === 'release') return qtRenderReleaseTodoRow(t);
    var icon = qtStatusIcon(t.status);
    var cls = 'qt-todo-item status-' + (t.status || 'not-started');
    if (t.user_action === true) cls += ' user-action';
    if (t.overdue === true) cls += ' overdue';
    var key = qtKeyOf(t);
    if (key === qtSelectedTodoId) cls += ' selected';
    var showSrc = (qtCurrentFile === 'all' || qtCurrentQuestId === '__all_quests__' || qtCurrentQuestId === '__all_workspace__') && t.sourceFile;
    var srcLabel = showSrc ? '<span class="source-file">' + qtEsc(t.sourceFile) + '</span>' : '';
    var isSpecialMode = qtCurrentQuestId === '__all_quests__' || qtCurrentQuestId === '__all_workspace__';
    var isQuestMode = !isSpecialMode && qtCurrentQuestId;
    var isDone = t.status === 'completed' || t.status === 'cancelled';
    var moveBtn = '';
    var moveWsBtn = '';
    // The release menu (08a_rcy5): Add to candidates, Propose to product…, Show in release planning (the host offers what fits).
    var releaseBtn = t.release_menu === true && !retired ? '<button class="qt-release-menu-btn" data-qt-release-menu="' + qtEsc(key) + '" title="Release planning: Add to candidates, Propose to product…, Show in release planning"><span class="codicon codicon-project"></span></button>' : '';
    var trashBtn = '';
    var reopenBtn = '';
    var queueItemBtn = '';
    // Terminal (-archived / -deleted) files refuse archive/delete moves,
    // so suppress the per-item trash button for todos sourced from them.
    var isTerminalSrc = qtIsTerminalTodoFileName(t.sourceFile || qtCurrentFile);
    // An archived or deleted todo (the scope's file toggles, vscimpb137): read-only, one action, Restore.
    var retired = t.retired || '';
    var restoreBtn = '';
    if (retired) {
        cls += ' retired';
        restoreBtn = '<span class="qt-retired-badge" title="An ' + retired + ' todo: read-only">' + retired + '</span>' +
            '<button class="qt-restore-btn" data-qt-restore="' + qtEsc(key) + '" title="Restore: back into the live file it came from">↩️ Restore</button>';
    } else if (isDone) {
        trashBtn = isTerminalSrc ? '' : '<button class="qt-trash-btn" data-qt-trash="' + qtEsc(key) + '" title="Delete (move to -archived/-deleted file)">🗑️</button>';
        reopenBtn = '<button class="qt-reopen-btn" data-qt-reopen="' + qtEsc(key) + '" title="Reopen (set to not-started)">🔄</button>';
    } else if (t.status === 'waiting-for-repeat') {
        // A repeated todo waiting for its next repetition: Repeat now brings it back at once.
        reopenBtn = '<button class="qt-reopen-btn qt-repeat-now-btn" data-qt-reopen="' + qtEsc(key) + '" title="Repeat now (set to not-started)' + (t.next_repeat ? ' — otherwise due ' + qtEsc(t.next_repeat.replace('T', ' ')) : '') + '">⏭️</button>';
    } else {
        queueItemBtn = isQuestMode ? (qtIsGroupTodo(t) ? qtTodoGroupWalkButton(t) : '') + qtQueueItemButton(t) : '';
        moveBtn = isQuestMode && qtCurrentFile === 'all' ? '<button class="qt-move-btn" data-qt-move="' + qtEsc(key) + '" title="Move to main quest todo file">➡️</button>' : '';
        moveWsBtn = '<button class="qt-move-ws-btn" data-qt-movews="' + qtEsc(key) + '" title="' + (qtStack.length > 1 ? 'Move ' + qtStack.length + ' stacked todos to another group / quest / workspace / another quest…' : 'Move this todo to another group / quest / workspace / another quest…') + '">⬆️</button>';
    }
    var priorityBadge = t.priority && (t.priority === 'critical' || t.priority === 'high') ? '<span class="priority-badge ' + t.priority + '">' + t.priority.toUpperCase() + '</span>' : '';
    var priorityDot = t.priority ? '<span class="qt-priority-dot ' + qtEsc(t.priority) + '">●</span>' : '';
    var stackIdx = qtStackIndexOf(key);
    var circleTitle = stackIdx >= 0
        ? 'Remove from todo stack (#' + (stackIdx + 1) + ')'
        : 'Add to todo stack (shift-click: add range from last picked)';
    var stackCircle = retired ? '' : '<span class="qt-stack-circle' + (stackIdx >= 0 ? ' stacked' : '') + '" data-qt-stackid="' + qtEsc(key) + '" title="' + circleTitle + '">' + (stackIdx >= 0 ? (stackIdx + 1) : '') + '</span>';
    // The quest in front of the id (the prefix toggle, vscimpb137).
    var shownId = qtShowQuestPrefix && qtQuestKey(t) ? qtQuestKey(t) + '/' + t.id : t.id;
    return '<div class="' + cls + '" data-qt-id="' + qtEsc(key) + '">' +
        '<div class="qt-todo-item-row1">' +
        '<span class="status-icon">' + icon + '</span>' +
        (t.user_action === true ? '<span class="qt-user-action" title="Your to do: a prefix* queue walk passes it">👤</span>' : '') +
        qtRepeatMark(t) +
        qtRemindMark(t) +
        qtQueuedMark(t) +
        qtLeaseWaitMark(t) +
        qtVersionBlockMark(t) +
        qtBlockingMark(t) +
        qtDueMark(t) +
        '<span class="ttitle">' + qtEsc(t.title || '') + '</span>' +
        qtPointerChip(t) +
        // A wrapper a process item filed around a todo (04_cex6).
        (t.generated === true ? '<span class="qt-auto-badge" title="Generated: a group a process item filed around the todo it was queued for; completed and archived with its member">auto</span>' : '') +
        qtProductBadge(t) +
        qtProcessBadges(t) +
        qtDecisionChip(t) +
        qtPartOfChips(t) +
        qtCrossQuestChip(t) +
        qtTodoAspectIndicator(t) +
        qtProfileChip(t) +
        priorityBadge + (retired ? '' : qtDoNextButton(t, doNext && doNext.ref ? doNext.ref : String(t.id), doNext)) + queueItemBtn + moveBtn + moveWsBtn + releaseBtn + trashBtn + reopenBtn + restoreBtn + '</div>' +
        '<div class="qt-todo-item-row2">' +
        stackCircle +
        priorityDot +
        '<span class="tid">' + qtEsc(shownId) + '</span>' +
        srcLabel + '</div></div>';
}

/**
 * A group with queued todos (a collapsed group hides its rows' marks): the
 * first queue item that runs any of them, the tooltip naming every item and
 * how many of the group's todos are queued.
 */
function qtGroupQueuedMark(group) {
    var entries = [];
    var queuedTodos = 0;
    group.todos.forEach(function(t) {
        if (!Array.isArray(t.queued) || !t.queued.length) return;
        queuedTodos++;
        t.queued.forEach(function(n, k) {
            var run = qtQueuedRunAt(t, k);
            if (!entries.some(function(e) { return e.number === n && e.run === run; })) entries.push({ number: n, run: run });
        });
    });
    if (!entries.length) return '';
    // The default run first, then the others by name; each by number (as the host orders a todo's own).
    var runKey = function(r) { return r === 'default' ? '' : r; };
    entries.sort(function(a, b) { return runKey(a.run).localeCompare(runKey(b.run)) || a.number - b.number; });
    var label = function(e) { return '#' + e.number + (e.run !== 'default' ? ' (run ' + e.run + ')' : ''); };
    var title = 'Queued: ' + entries.map(function(e, k) { return label(e) + (k === 0 && entries.length > 1 ? ' (first)' : ''); }).join(', ') +
        ' \u2014 ' + queuedTodos + ' of ' + group.todos.length + ' todos';
    return '<span class="qt-queued qt-group-queued" title="' + qtEsc(title) + '">\u23f5' + qtEsc(qtQueuedLabel(entries[0].number, entries[0].run)) + '</span>';
}

/** The product choice the panel's scope makes for `quest` (01b_rcy4): undefined every todo, '' quest only, or an id. */
function qtProductChoiceFor(quest) {
    if (!qtScopeState) return undefined;
    if (qtScopeState.kind === 'one') return qtScopeState.product;
    return qtScopeState.productByQuest ? qtScopeState.productByQuest[quest] : undefined;
}

/** A todo's product badge: its product id, while the picker shows the whole quest. */
/**
 * The process badges of a todo (02b_rcy3): each todo process it carries, its position text and light (set by the
 * host), with Open process — the PROCESS view, pinned to it.
 */
function qtProcessBadges(t) {
    if (!t || !Array.isArray(t.processBadges) || !t.processBadges.length) { return ''; }
    return t.processBadges.map(function(b) {
        var what = 'The process ' + b.process + (b.owner ? ' (' + b.owner + ')' : '') + ': ' + b.text + (b.detail ? ' — ' + b.detail : '');
        // Another quest's process runs in that quest's window: shown, but opened there, not here (rmcfollow1).
        if (b.quest) {
            return '<span class="qt-process-badge light-' + qtEsc(b.light) + '" title="' + qtEsc(what + ' — a process of ' + b.quest + ': open it in its window') + '"' +
                ' data-qt-process-quest="' + qtEsc(b.quest) + '">' +
                '<span class="qt-light"></span>' + qtEsc(b.text) + '</span>';
        }
        return '<span class="qt-process-badge light-' + qtEsc(b.light) + '" title="' + qtEsc(what + ' — click: Open process') + '"' +
            ' data-qt-open-process="' + qtEsc(t.id) + '" data-qt-process-id="' + qtEsc(b.process) + '" data-qt-process-owner="' + qtEsc(b.owner || '') + '">' +
            '<span class="qt-light"></span>' + qtEsc(b.text) + '</span>';
    }).join('');
}

function qtProductBadge(t) {
    if (!t || !t.product) return '';
    var quest = qtQuestKey(t) || qtCurrentQuestId;
    if (qtProductChoiceFor(quest) !== undefined) return '';
    return '<span class="qt-product-badge" title="A todo of the product ' + qtEsc(t.product) + '">' + qtEsc(t.product) + '</span>';
}

/**
 * The quest/product picker of the scope controls (01b_rcy4): with one quest that has products a select (the quest,
 * quest only, each product); with several such quests a button (the host asks which quest, then which todos). PRODUCT
 * TODOS shows its selected product, and "No product selected" with a picker.
 */
function qtRenderProductPicker(msg) {
    var sel = document.getElementById('qt-product-select');
    var btn = document.getElementById('qt-product-btn');
    var none = document.getElementById('qt-product-none');
    var scopeBtn = document.getElementById('qt-scope-btn');
    if (!sel || !btn || !none) return;
    sel.style.display = 'none';
    btn.style.display = 'none';
    none.style.display = 'none';
    if (msg.productFollowsSelection) {
        if (scopeBtn) scopeBtn.title = msg.selectedProduct ? 'The selected product ' + msg.selectedProduct.ref + ' — click to select another' : 'No product selected — click to select one';
        if (!msg.selectedProduct) none.style.display = '';
        return;
    }
    var choices = msg.productChoices || {};
    var withProducts = (msg.quests || []).filter(function(q) { return choices[q] && choices[q].length; });
    if (!withProducts.length) return;
    if ((msg.quests || []).length === 1) {
        var quest = msg.quests[0];
        var current = qtProductChoiceFor(quest);
        var value = current === undefined ? '*' : current;
        var opts = [['*', 'The quest'], ['', 'Quest only']].concat(choices[quest].map(function(p) { return [p.id, p.id + ' — ' + p.name]; }));
        sel.innerHTML = opts.map(function(o) { return '<option value="' + qtEsc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + qtEsc(o[1]) + '</option>'; }).join('');
        sel.style.display = '';
        return;
    }
    var set = withProducts.filter(function(q) { return qtProductChoiceFor(q) !== undefined; }).length;
    btn.querySelector('.qt-product-btn-text').textContent = set ? 'Products (' + set + ')' : 'Products';
    btn.style.display = '';
}

/** The open decisions of a `decision-needed` todo, as the tooltips list them. */
function qtOpenDecisionText(t) {
    var open = Array.isArray(t.open_decisions) ? t.open_decisions : [];
    return open.length ? open.join('; ') : 'answer its decisions in the todo';
}

/**
 * A `decision-needed` todo's yellow chip: something to answer. A prefix* walk
 * runs the todos before it and holds only when it reaches this one.
 */
function qtDecisionChip(t) {
    if (t && t.status === 'failed') {
        return '<span class="qt-failed-chip" title="Failed: its work did not succeed; replan it (not-started) or cancel it. A queue walk holds here as at decision-needed.">failed</span>';
    }
    if (!t || t.status !== 'decision-needed') { return ''; }
    var open = Array.isArray(t.open_decisions) ? t.open_decisions.length : 0;
    var title = 'Decision needed' + (open ? ' (' + open + ' open)' : '') + ': ' + qtOpenDecisionText(t) +
        ' \u2014 a prefix* walk holds when it reaches this todo';
    return '<span class="qt-decision-chip" title="' + qtEsc(title) + '">decision-needed</span>';
}

/** A group holding `decision-needed` todos: a yellow ❓ with their count, the tooltip naming them. */
function qtGroupDecisionMark(group) {
    // Needing attention: open decisions, and failed todos to replan (tom_todo_model 7).
    var waiting = group.todos.filter(function(t) { return t && (t.status === 'decision-needed' || t.status === 'failed'); });
    if (!waiting.length) { return ''; }
    var anyFailed = waiting.some(function(t) { return t.status === 'failed'; });
    var title = waiting.length + ' todo' + (waiting.length === 1 ? '' : 's') + (anyFailed ? ' needing attention: ' : ' with open decisions: ') +
        waiting.map(function(t) { return t.id + (t.title ? ' (' + t.title + ')' : '') + ' \u2014 ' + (t.status === 'failed' ? 'failed, to replan' : qtOpenDecisionText(t)); }).join('; ');
    return '<span class="qt-decision-chip qt-group-decisions" title="' + qtEsc(title) + '">\u2753' + waiting.length + '</span>';
}

/** The thin separator line that heads one prefix group. */
function qtRenderGroupHeader(group, expanded) {
    var count = group.todos.length;
    // A walk and a rename run in one quest: the group's (a list of several quests), else the panel's own.
    var showWalk = !!group.prefix && !(qtScopeMulti && !group.quest);
    var groupQuest = group.quest || (qtCurrentQuestId && qtCurrentQuestId.indexOf('__') !== 0 ? qtCurrentQuestId : '');
    // The quest in front of the prefix, as on the todo ids, while that toggle is on.
    var label = qtShowQuestPrefix && group.quest ? group.quest + '/' + group.label : group.label;
    return '<div class="qt-group-header' + (expanded ? '' : ' collapsed') + '"' +
        ' data-qt-group="' + qtEsc(group.key || group.prefix) + '"' +
        (group.quest ? ' data-qt-group-quest="' + qtEsc(group.quest) + '"' : '') +
        ' title="' + (expanded ? 'Collapse' : 'Expand') + ' ' + qtEsc(group.label) + (group.quest ? ' of quest ' + qtEsc(group.quest) : '') + ' (' + count + ')">' +
        '<span class="codicon codicon-chevron-down"></span>' +
        '<span class="qt-group-label">' + qtEsc(label) + '</span>' +
        '<span class="qt-group-count">(' + count + ')</span>' +
        qtGroupQueuedMark(group) +
        qtGroupDecisionMark(group) +
        (showWalk
            ? '<button class="qt-group-walk-btn" data-qt-group-walk="' + qtEsc(group.prefix) + '" title="Queue Group Prompt: a walk over the todos of ' + qtEsc(group.prefix) + '* with a group prompt you pick…">🔁</button>'
            : '') +
        (group.prefix && groupQuest
            ? '<button class="qt-group-rename-btn" data-qt-group-rename="' + qtEsc(group.prefix) + '" title="Rename group ' + qtEsc(group.prefix) + '…: a new prefix for its live todos, references following, a stub per old id">✏️</button>'
            : '') +
        (qtGroupOpenTodos(group).length
            ? '<button class="qt-group-move-btn" data-qt-group-move="' + qtEsc(group.key || group.prefix) + '" title="Move the open todos of this group to another group / quest / workspace / another quest…">⬆️</button>'
            : '') +
        '</div>';
}

/** The todos of a group a move takes: every one not completed or cancelled. */
function qtGroupOpenTodos(group) {
    return group.todos.filter(function(t) { return t && t.status !== 'completed' && t.status !== 'cancelled'; });
}

function qtUpdateStackButtons() {
    var btn = document.getElementById('qt-btn-clear-stack');
    if (!btn) return;
    btn.disabled = !qtStack.length;
    btn.style.opacity = qtStack.length ? '1' : '0.4';
    btn.title = qtStack.length ? 'Clear todo stack (' + qtStack.length + ' stacked)' : 'Clear todo stack (empty)';
}

/**
 * The rows of one set of todos: the todo groups (vscimpb126) and the prefix groups, or a plain list.
 * `quest` (several quests by quest): the groups are that quest's, their expand keys its own. Every
 * group rendered goes into `groups` (the move button finds it there); the rows on screen into `renderOrder`.
 */
function qtListHtml(filtered, renderOrder, groups, quest, grouped) {
    var html = '';
    // Release phase todos are shown in the RELEASE TODOS editor, not as rows (tom_todo_model 7).
    filtered = filtered.filter(function(t) { return t.group_kind !== 'release_phase'; });
    // The release todos: one row each, at the top of the quest's list whatever the grouping (10_cex3). The shared
    // hide/unhide (Group todo members hidden) also hides what lies inside a release: its phase todos' groups and their
    // todos, which the RELEASE TODOS editor shows.
    var releaseRows = filtered.filter(function(t) { return t.group_kind === 'release'; });
    filtered = filtered.filter(function(t) { return t.group_kind !== 'release'; });
    if (qtHideGroupMembers && releaseRows.length) {
        var insideRelease = qtReleaseInsideKeys(releaseRows);
        filtered = filtered.filter(function(t) { return !insideRelease[qtQuestKey(t) + '/' + t.id]; });
    }
    for (var rr = 0; rr < releaseRows.length; rr++) {
        html += qtRenderReleaseTodoRow(releaseRows[rr]);
        renderOrder.push(qtKeyOf(releaseRows[rr]));
    }
    // Several quests in one set (not arranged by quest): the groups are still one quest's each, so a prefix two
    // quests use gives two groups, and a group todo's members are its own quest's.
    var perQuest = !quest && qtScopeMulti;
    // Todo groups (vscimpb126): a group todo heads its members, in `comprised_of`
    // order; a member — and the group todo itself — also stays in its prefix
    // group (shown twice) unless the "Group todo members" toggle hides it there.
    // Members are not in renderOrder, so a shift-click range never counts a row
    // twice.
    var todoGroups = !grouped ? [] : perQuest ? qtTodoGroupsByQuest(filtered, qtQuestKey) : qtTodoGroupsOf(filtered, quest || qtCurrentQuestId);
    // A release todo is one row (it opens the RELEASE TODOS editor), not a group heading its members.
    todoGroups = todoGroups.filter(function(g) { return !g.todo || g.todo.group_kind !== 'release'; });
    var below = filtered;
    if (grouped && qtHideGroupMembers && todoGroups.length) {
        // Hidden below: every member row, and every group todo (it heads its own section above), so a prefix
        // group made of group todos and their members disappears as a whole.
        var memberRows = [];
        todoGroups.forEach(function(g) {
            memberRows.push(g.todo);
            g.members.forEach(function(m) { if (m.row) memberRows.push(m.row); });
        });
        below = filtered.filter(function(t) { return memberRows.indexOf(t) < 0; });
    }
    var prefixGroups = !grouped ? [] : perQuest ? qtGroupTodosByQuestPrefix(below, qtQuestKey) : qtGroupTodosByPrefix(below);
    // vscimpb175: "Sort groups by stem" (in a list arranged by quest this runs per quest: the order inside each quest).
    if (qtGroupsByStem && prefixGroups.length) { prefixGroups = qtOrderGroupsByStem(prefixGroups); }
    prefixGroups.forEach(function(g) {
        if (quest) { g.key = quest + '::' + g.prefix; g.quest = quest; }
        groups.push(g);
    });
    for (var tgi = 0; tgi < todoGroups.length; tgi++) {
        var tg = todoGroups[tgi];
        var tgExpanded = qtIsGroupExpanded(qtTodoGroupKey(qtKeyOf(tg.todo)));
        html += qtRenderTodoGroupHeader(tg, tgExpanded);
        if (!tgExpanded) continue;
        html += '<div class="qt-todogroup-members">' + qtMemberToolbar(tg.todo, (tg.todo.group_members || []).filter(function(m) { return m.found && m.status === 'completed'; }).length);
        var phaseShown = -1;
        for (var tm = 0; tm < tg.members.length; tm++) {
            var member = tg.members[tm];
            // A group with phases: a sub-header where a phase starts (tom_todo_model 7).
            var phaseAt = qtPhaseOfMember(tg.todo, member.ref);
            if (phaseAt >= 0 && phaseAt !== phaseShown) {
                phaseShown = phaseAt;
                html += '<div class="qt-phase-header" data-qt-phase="' + (phaseAt + 1) + '">Phase ' + (phaseAt + 1) + '</div>';
            }
            if (member.row) { html += qtRenderTodoRow(member.row, { kind: 'group', group: tg.todo, ref: member.ref }); continue; }
            // A member of this quest the filter hides is left out, like any row.
            var memberQuest = qtQuestKey(tg.todo);
            var inList = !member.foreign && qtTodos.some(function(x) {
                return String(x.id) === (member.ref.indexOf('/') >= 0 ? member.ref.slice(member.ref.indexOf('/') + 1) : member.ref)
                    && (!qtScopeMulti || qtQuestKey(x) === memberQuest);
            });
            if (inList) continue;
            html += qtRenderGroupMemberLine(member, qtScopeMulti ? memberQuest : '', tg.todo);
        }
        html += '</div>';
    }
    for (var gi = 0; gi < prefixGroups.length; gi++) {
        var group = prefixGroups[gi];
        var expanded = qtIsGroupExpanded(group.key || group.prefix);
        html += qtRenderGroupHeader(group, expanded);
        if (!expanded) continue;
        for (var gt = 0; gt < group.todos.length; gt++) {
            html += qtRenderTodoRow(group.todos[gt], group.prefix ? { kind: 'prefix' } : null);
            renderOrder.push(qtKeyOf(group.todos[gt]));
        }
    }
    if (!grouped) {
        for (var pt = 0; pt < filtered.length; pt++) {
            html += qtRenderTodoRow(filtered[pt]);
            renderOrder.push(qtKeyOf(filtered[pt]));
        }
    }
    return html;
}

/** The expand key of a quest in a list arranged by quest. */
function qtQuestGroupKey(quest) {
    return 'quest:' + quest;
}

/** A quest's header in a list arranged by quest: its name and how many todos it shows. */
function qtRenderQuestHeader(quest, count, expanded) {
    return '<div class="qt-quest-header' + (expanded ? '' : ' collapsed') + '" data-qt-quest="' + qtEsc(quest) + '"' +
        ' title="' + (expanded ? 'Collapse' : 'Expand') + ' quest ' + qtEsc(quest) + ' (' + count + ')">' +
        '<span class="codicon codicon-chevron-down"></span>' +
        '<span class="codicon codicon-library"></span>' +
        '<span class="qt-group-label">' + qtEsc(quest) + '</span>' +
        '<span class="qt-group-count">(' + count + ')</span>' +
        '</div>';
}

function qtRenderList() {
    var pane = document.getElementById('qt-list-pane');
    if (!pane) return;
    // Prune stack entries whose todo vanished (reload, quest/file switch).
    if (qtStack.length) {
        var qtLiveIds = {};
        for (var li = 0; li < qtTodos.length; li++) qtLiveIds[qtKeyOf(qtTodos[li])] = true;
        qtStack = qtStack.filter(function(s) { return !!qtLiveIds[s.id]; });
        if (qtLastStackedId && !qtLiveIds[qtLastStackedId]) {
            qtLastStackedId = qtStack.length ? qtStack[qtStack.length - 1].id : '';
        }
    }
    qtUpdateStackButtons();
    qtUpdateShowCandidatesButton();
    if (!qtTodos.length) { pane.innerHTML = '<div class="qt-empty-detail">No todos found</div>'; return; }

    // Apply filters
    var filtered = qtVisibleTodos = qtTodos.filter(function(t) {
        if (qtHideGenerated && t.generated === true) { return false; }
        if (!qtShowCandidates && t.candidate_hidden === true) { return false; }
        if (qtFilterState.status.length && qtFilterState.status.indexOf(t.status || 'not-started') === -1) return false;
        if (qtFilterState.priority.length && qtFilterState.priority.indexOf(t.priority || '') === -1) return false;
        if (qtFilterState.tags.length) {
            var tTags = t.tags || [];
            var hasTag = false;
            for (var ti = 0; ti < qtFilterState.tags.length; ti++) { if (tTags.indexOf(qtFilterState.tags[ti]) >= 0) { hasTag = true; break; } }
            if (!hasTag) return false;
        }
        if (qtFilterState.userAction.length && qtFilterState.userAction.indexOf(t.user_action === true ? 'yes' : 'no') === -1) return false;
        if (qtFilterState.createdFrom && (t.created || '') < qtFilterState.createdFrom) return false;
        if (qtFilterState.createdTo && (t.created || '') > qtFilterState.createdTo) return false;
        if (qtFilterState.updatedFrom && (t.updated || '') < qtFilterState.updatedFrom) return false;
        if (qtFilterState.updatedTo && (t.updated || '') > qtFilterState.updatedTo) return false;
        // A todo without a completed_date is outside every Completed range.
        if (qtFilterState.completedFrom && (!t.completed_date || t.completed_date < qtFilterState.completedFrom)) return false;
        if (qtFilterState.completedTo && (!t.completed_date || t.completed_date > qtFilterState.completedTo)) return false;
        if (qtFilterState.blocking.length && qtFilterState.blocking.indexOf(qtOpenBlockedTodos(t).length ? 'yes' : 'no') === -1) return false;
        if ((qtFilterState.overdue || []).length && qtFilterState.overdue.indexOf(t.overdue === true ? 'yes' : 'no') === -1) return false;
        if (qtFilterSearch) {
            var hay = ((t.id || '') + ' ' + (t.title || '') + ' ' + (t.sourceFile || '')).toLowerCase();
            if (hay.indexOf(qtFilterSearch) === -1) return false;
        }
        return true;
    });

    // Apply multi-field sort; ties (and no field chosen) by id in natural order.
    {
        var priOrd = { critical: 0, high: 1, medium: 2, low: 3 };
        var staOrd = { 'in-progress': 0, 'blocked': 1, 'decision-needed': 2, 'failed': 2, 'not-started': 3, 'waiting-for-repeat': 4, 'group': 5, 'completed': 6, 'cancelled': 7 };
        // Rank 0 is falsy, so `|| 9` would sort the *first* rank last. Look the
        // key up instead of leaning on truthiness.
        var rank = function(table, key) {
            return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : 9;
        };
        filtered = filtered.slice().sort(function(a, b) {
            for (var si = 0; si < qtSortFields.length; si++) {
                var sf = qtSortFields[si];
                var cmp = 0;
                switch (sf.field) {
                    case 'id': cmp = qtCompareTodoIds(a, b); break;
                    case 'quest': cmp = qtQuestKey(a).localeCompare(qtQuestKey(b)); break;
                    case 'status': cmp = rank(staOrd, a.status) - rank(staOrd, b.status); break;
                    case 'priority': cmp = rank(priOrd, a.priority) - rank(priOrd, b.priority); break;
                    case 'title': cmp = (a.title || '').localeCompare(b.title || ''); break;
                    case 'created': cmp = (a.created || '').localeCompare(b.created || ''); break;
                    case 'updated': cmp = (b.updated || '').localeCompare(a.updated || ''); break;
                    case 'completed_date': cmp = (a.completed_date || '').localeCompare(b.completed_date || ''); break;
                }
                if (!sf.asc) cmp = -cmp;
                if (cmp !== 0) return cmp;
            }
            return qtCompareTodoIds(a, b);
        });
    }

    if (!filtered.length) { pane.innerHTML = '<div class="qt-empty-detail">No matching todos</div>'; return; }

    // Several quests (the scope, vscimpb137), arranged by quest: quests first, then each quest's groups
    // or its todos as a list. Otherwise one set: the groups of every quest shown together.
    var renderOrder = [];
    var html = '';
    var groups = [];
    var byQuest = qtScopeMulti && qtScopeQuests.length > 1 && qtScopeOrder !== 'combined';
    if (byQuest) {
        var questOrder = [];
        var perQuest = {};
        filtered.forEach(function(t) {
            var q = qtQuestKey(t);
            if (!perQuest[q]) { perQuest[q] = []; questOrder.push(q); }
            perQuest[q].push(t);
        });
        questOrder.sort();
        questOrder.forEach(function(q) {
            var qExpanded = qtIsGroupExpanded(qtQuestGroupKey(q));
            html += qtRenderQuestHeader(q, perQuest[q].length, qExpanded);
            if (!qExpanded) return;
            html += '<div class="qt-quest-members">';
            if (qtScopeOrder === 'quest-groups') {
                html += qtListHtml(perQuest[q], renderOrder, groups, q, true);
            } else {
                perQuest[q].forEach(function(t) { html += qtRenderTodoRow(t); renderOrder.push(qtKeyOf(t)); });
            }
            html += '</div>';
        });
    } else {
        html = qtListHtml(filtered, renderOrder, groups, '', qtGroupByPrefix);
    }
    qtLastRenderOrder = renderOrder;
    pane.innerHTML = html;

    pane.querySelectorAll('.qt-group-header').forEach(function(hdr) {
        hdr.addEventListener('click', function(e) {
            var walkBtn = e.target.closest ? e.target.closest('.qt-group-walk-btn') : null;
            if (walkBtn) {
                // The host asks which group prompt and queues the walk over `<prefix>*`.
                e.stopPropagation();
                if (walkBtn.disabled) return;
                qtPauseButton(walkBtn);
                vscode.postMessage({ type: 'qtQueueGroupPrompt', questId: hdr.getAttribute('data-qt-group-quest') || qtCurrentQuestId, prefix: walkBtn.getAttribute('data-qt-group-walk') || '' });
                return;
            }
            var renameBtn = e.target.closest ? e.target.closest('.qt-group-rename-btn') : null;
            if (renameBtn) {
                // The host asks for the new prefix and renames the group.
                e.stopPropagation();
                vscode.postMessage({ type: 'qtRenameGroup', questId: hdr.getAttribute('data-qt-group-quest') || qtCurrentQuestId, prefix: renameBtn.getAttribute('data-qt-group-rename') || '' });
                return;
            }
            var moveBtn = e.target.closest ? e.target.closest('.qt-group-move-btn') : null;
            if (moveBtn) {
                // The whole group in one move: one destination, one id decision.
                e.stopPropagation();
                var prefix = moveBtn.getAttribute('data-qt-group-move') || '';
                var group = groups.find(function(g) { return (g.key || g.prefix) === prefix; });
                if (!group) { return; }
                var todos = qtGroupOpenTodos(group).map(function(t) { return { todoId: t.id, sourceFile: t.sourceFile || undefined }; });
                // `groupTodoIds`: every todo of the group, for "Move to a group todo…" (membership takes them all).
                vscode.postMessage({ type: 'qtMoveTodosToDestination', questId: qtCurrentQuestId, file: qtCurrentFile, todos: todos,
                    groupTodoIds: group.todos.filter(function(t) { return t && t.id; }).map(function(t) { return t.id; }) });
                return;
            }
            qtToggleGroup(hdr.getAttribute('data-qt-group') || '');
        });
    });
    pane.querySelectorAll('.qt-quest-header').forEach(function(hdr) {
        hdr.addEventListener('click', function() { qtToggleGroup(qtQuestGroupKey(hdr.getAttribute('data-qt-quest') || '')); });
    });
    pane.querySelectorAll('.qt-restore-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            qtRestoreTodo(btn.getAttribute('data-qt-restore') || '');
        });
    });
    pane.querySelectorAll('.qt-todogroup-header').forEach(function(hdr) {
        hdr.addEventListener('click', function(e) {
            var id = hdr.getAttribute('data-qt-todogroup') || '';
            if (e.target.closest('.qt-todogroup-toggle')) { qtToggleGroup(qtTodoGroupKey(id)); return; }
            var walkBtn = e.target.closest('.qt-todogroup-walk-btn');
            if (walkBtn) {
                e.stopPropagation();
                qtPauseButton(walkBtn);
                qtQueueTodoGroupWalk(id);
                return;
            }
            var queueBtn = e.target.closest('.qt-todogroup-queue-btn');
            if (queueBtn) {
                e.stopPropagation();
                qtPauseButton(queueBtn);
                qtQueueTodoGroup(id);
                return;
            }
            // The header opens the group todo's details, as its tile does.
            qtSelectedTodoId = id;
            qtNavPush(id);
            qtRenderList();
            qtRequestTodoDetail(id);
        });
    });
    pane.querySelectorAll('.qt-group-member-line').forEach(function(el) {
        el.addEventListener('click', function() {
            if (el.classList.contains('missing')) return;
            qtGoToTodoRef(el.getAttribute('data-qt-member-ref') || '', el.getAttribute('data-qt-member-quest') || '');
        });
    });
    pane.querySelectorAll('.qt-todo-item').forEach(function(el) {
        el.addEventListener('click', function(e) {
            if (el.classList.contains('qt-release-row')) {
                e.stopPropagation();
                var rel = qtTodoByKey(el.dataset.qtId);
                var link = e.target.closest('[data-qt-release-open]');
                if (link) {
                    // Open in RELEASE EXPLORER / RELEASE PLANNING (10_cex3).
                    vscode.postMessage({ type: 'qtOpenRelease', target: link.getAttribute('data-qt-release-open'), questId: rel ? (qtQuestKey(rel) || qtCurrentQuestId) : qtCurrentQuestId, todoId: rel ? rel.id : qtIdOfKey(el.dataset.qtId), release: rel ? rel.release || '' : '', product: rel ? rel.product || '' : '' });
                    return;
                }
                vscode.postMessage({ type: 'qtOpenReleaseTodos', questId: rel ? (qtQuestKey(rel) || qtCurrentQuestId) : qtCurrentQuestId, todoId: rel ? rel.id : qtIdOfKey(el.dataset.qtId) });
                return;
            }
            var chip = e.target.closest('.qt-partof-chip');
            if (chip) {
                e.stopPropagation();
                var chipRow = qtTodoByKey(el.dataset.qtId);
                qtGoToTodoRef(chip.getAttribute('data-qt-partof') || '', chipRow && qtScopeMulti ? qtQuestKey(chipRow) : '');
                return;
            }
            var circleEl = e.target.closest('.qt-stack-circle');
            if (circleEl) {
                qtToggleStack(circleEl.getAttribute('data-qt-stackid'), e.shiftKey);
                return;
            }
            var tileWalk = e.target.closest('.qt-todogroup-walk-btn');
            if (tileWalk) {
                e.stopPropagation();
                if (tileWalk.disabled) return;
                qtPauseButton(tileWalk);
                qtQueueTodoGroupWalk(tileWalk.getAttribute('data-qt-todogroup-walk') || '');
                return;
            }
            var queueItem = e.target.closest('.qt-queue-item-btn');
            if (queueItem) {
                e.stopPropagation();
                if (queueItem.disabled) return;
                qtPauseButton(queueItem);
                var queueId = queueItem.getAttribute('data-qt-queue-item') || '';
                if (queueItem.getAttribute('data-qt-queue-group') === '1') {
                    qtQueueAsTodoItem(queueId);
                } else {
                    // An individual todo: as the detail's Queue button queues it (qtHandleTodoButtonClick).
                    vscode.postMessage({ type: 'qtTodoButton', target: 'queue', questId: qtCurrentQuestId, todoId: qtIdOfKey(queueId), sourceFile: qtSourceFileForId(queueId) });
                }
                return;
            }
            if (e.target.closest('.qt-move-btn') || e.target.closest('.qt-move-ws-btn') || e.target.closest('.qt-release-menu-btn') || e.target.closest('.qt-trash-btn') || e.target.closest('.qt-reopen-btn') || e.target.closest('.qt-restore-btn')) return;
            qtSelectedTodoId = el.dataset.qtId;
            qtNavPush(qtSelectedTodoId);
            qtRenderList();
            qtRequestTodoDetail(qtSelectedTodoId);
            // Refresh the send button + templates so they track the prompt
            // queue's current transport even if it changed since load (Bug 3).
            vscode.postMessage({ type: 'qtGetTemplates' });
        });
    });
    // Do next on a prefix group member (vscimpb159): the host renames it (asks to confirm the new id).
    pane.querySelectorAll('.qt-do-next-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            vscode.postMessage({ type: 'qtDoNext', kind: 'prefix', questId: btn.getAttribute('data-qt-donext-quest') || qtCurrentQuestId, todoId: btn.getAttribute('data-qt-donext-todo') || '' });
        });
    });
    // A group todo's members (rmcfollow22): Sort by priority, Remove completed, Move to top (also after the blocking).
    pane.querySelectorAll('.qt-member-order-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            qtPostMemberOrder(btn);
        });
    });
    pane.querySelectorAll('.qt-move-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var tid = qtIdOfKey(btn.dataset.qtMove);
            var mainFile = 'todos.' + qtCurrentQuestId + '.todo.yaml';
            vscode.postMessage({ type: 'qtMoveTodo', questId: qtCurrentQuestId, todoId: tid, targetFile: mainFile });
        });
    });
    pane.querySelectorAll('.qt-release-menu-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var key = btn.dataset.qtReleaseMenu;
            vscode.postMessage({ type: 'qtReleaseMenu', questId: qtQuestKey(qtTodoByKey(key)), todoId: qtIdOfKey(key), sourceFile: qtStackSourceFor(key) || qtSourceFileForId(key) || undefined });
        });
    });
    pane.querySelectorAll('.qt-move-ws-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var tid = btn.dataset.qtMovews;
            // More than one stacked todo: the move applies to the whole stack
            // (the server's picker says so). Otherwise the clicked todo.
            var todos = qtStack.length > 1 ? qtStackPayload() : [{ todoId: qtIdOfKey(tid), sourceFile: qtStackSourceFor(tid) || undefined }];
            vscode.postMessage({ type: 'qtMoveTodosToDestination', questId: qtCurrentQuestId, file: qtCurrentFile, todos: todos });
        });
    });
    pane.querySelectorAll('.qt-trash-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var tkey = btn.dataset.qtTrash;
            vscode.postMessage({ type: 'qtDeleteTodo', questId: qtCurrentQuestId, todoId: qtIdOfKey(tkey), sourceFile: qtSourceFileForId(tkey) || '' });
        });
    });
    pane.querySelectorAll('.qt-reopen-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var tid = btn.dataset.qtReopen;
            vscode.postMessage({ type: 'qtReopenTodo', questId: qtCurrentQuestId, todoId: qtIdOfKey(tid), sourceFile: qtSourceFileForId(tid) });
        });
    });
    qtUpdateArchiveButtons();
}

// ── Archive / delete-to-file buttons (TRA02) ──

/**
 * Client-side mirror of isArchivedOrDeletedTodoFile (todoArchiveNames.ts):
 * a todo file is TERMINAL when the FIRST dot-separated segment of its
 * basename ends in -archived or -deleted. Terminal files can never be
 * archive/delete sources, so all four buttons hide for them.
 */
function qtIsTerminalTodoFileName(name) {
    if (!name) return false;
    var base = String(name).split(/[\\/]/).pop() || '';
    var dot = base.indexOf('.');
    var seg = dot === -1 ? base : base.substring(0, dot);
    return /-archived$/.test(seg) || /-deleted$/.test(seg);
}

/** Selected todo's list entry, with the (fresher) detail-pane status when the detail matches. */
function qtSelectedTodoEntry() {
    if (!qtSelectedTodoId) return null;
    var entry = null;
    entry = qtTodoByKey(qtSelectedTodoId);
    if (!entry) return null;
    var status = entry.status;
    if (qtDetailTodo && qtDetailIsOf(entry) && qtDetailTodo.status) status = qtDetailTodo.status;
    return { id: entry.id, status: status || 'not-started', sourceFile: entry.sourceFile || '' };
}

/**
 * Recompute visibility + enablement of the four archive/delete buttons.
 * Called on selection change (via qtRenderList), status edits, and
 * quest/file switches.
 */
function qtUpdateArchiveButtons() {
    var btnArchive = document.getElementById('qt-btn-archive');
    var btnArchiveAll = document.getElementById('qt-btn-archive-all');
    var btnDelete = document.getElementById('qt-btn-delete-file');
    var btnDeleteCancelled = document.getElementById('qt-btn-delete-cancelled');
    var btnComplete = document.getElementById('qt-btn-complete');
    var btnCancel = document.getElementById('qt-btn-cancel');
    if (!btnArchive || !btnArchiveAll || !btnDelete || !btnDeleteCancelled) return;

    var isSession = qtViewConfig && qtViewConfig.mode === 'session';
    var isWorkspaceFile = qtViewConfig && qtViewConfig.mode === 'workspace-file';
    var isSpecialQuest = qtCurrentQuestId === '__all_quests__' || qtCurrentQuestId === '__all_workspace__';

    // Concrete file scope (empty when browsing "All files" / aggregate views).
    var scopeFile = '';
    if (isWorkspaceFile) scopeFile = 'workspace.todo.yaml';
    else if (qtCurrentFile && qtCurrentFile !== 'all') scopeFile = qtCurrentFile;

    // Session todos live in the stable per-host session file (TRA04);
    // TRB1 adds the archive/delete top-bar buttons for session mode.
    var hideAll = isSession ||
        (scopeFile && qtIsTerminalTodoFileName(scopeFile));

    function setBtn(btn, visible, enabled) {
        btn.style.display = (!hideAll && visible) ? '' : 'none';
        btn.disabled = !enabled;
        btn.style.opacity = enabled ? '1' : '0.4';
    }

    var stackCount = qtStack.length;
    var sel = qtSelectedTodoEntry();
    // Source file the single-todo actions would operate on.
    var selSource = sel ? (sel.sourceFile || scopeFile) : scopeFile;
    var selSourceTerminal = selSource ? qtIsTerminalTodoFileName(selSource) : false;

    // Archive/Delete work on ANY status and act on the whole stack when one
    // exists, otherwise on the single selected todo. Visible when a stack
    // exists OR a non-terminal single todo is selected; the stack path is
    // confirmed server-side before it moves anything.
    var singleVisible = stackCount > 0 || (!!sel && !selSourceTerminal);
    var actionable = stackCount > 0 || !!sel;
    setBtn(btnArchive, singleVisible, actionable);
    setBtn(btnDelete, singleVisible, actionable);
    btnArchive.title = stackCount > 0 ? 'Archive ' + stackCount + ' stacked todo(s)' : 'Archive selected todo';
    btnDelete.title = stackCount > 0 ? 'Delete ' + stackCount + ' stacked todo(s)' : 'Delete selected todo';

    // Complete/Cancel set the status in place (no file move). Same visibility
    // rule as archive/delete: whole stack, otherwise a non-terminal single todo.
    if (btnComplete) {
        setBtn(btnComplete, singleVisible, actionable);
        btnComplete.title = stackCount > 0 ? 'Mark ' + stackCount + ' stacked todo(s) completed' : 'Mark selected todo completed';
    }
    if (btnCancel) {
        setBtn(btnCancel, singleVisible, actionable);
        btnCancel.title = stackCount > 0 ? 'Mark ' + stackCount + ' stacked todo(s) cancelled' : 'Mark selected todo cancelled';
    }

    // Reopen (set not-started) — same visibility rule as complete/cancel.
    var btnReopenSel = document.getElementById('qt-btn-reopen-sel');
    if (btnReopenSel) {
        setBtn(btnReopenSel, singleVisible, actionable);
        btnReopenSel.title = stackCount > 0 ? 'Mark ' + stackCount + ' stacked todo(s) not-started' : 'Mark selected todo not-started';
    }

    // Move to another todo file — only in a concrete quest (not aggregates,
    // workspace-file, or session mode). Acts on the stack, otherwise the
    // single selected todo.
    var btnMoveFile = document.getElementById('qt-btn-move-file');
    if (btnMoveFile) {
        var moveVisible = !isWorkspaceFile && !isSpecialQuest && singleVisible;
        setBtn(btnMoveFile, moveVisible, actionable);
        btnMoveFile.title = stackCount > 0 ? 'Move ' + stackCount + ' stacked todo(s) to another todo file' : 'Move selected todo(s) to another todo file';
    }

    // The profile of the stack / the selected todo (vscimpb174): where Move to another file is.
    var btnSetProfileVis = document.getElementById('qt-btn-set-profile');
    if (btnSetProfileVis) {
        setBtn(btnSetProfileVis, !isWorkspaceFile && !isSpecialQuest && singleVisible, actionable);
        btnSetProfileVis.title = stackCount > 0 ? 'Set the profile of ' + stackCount + ' stacked todo(s)\u2026' : 'Set the profile of the selected todo\u2026';
    }

    // Bulk buttons need a concrete, non-terminal file scope.
    var bulkVisible = !!scopeFile && (isWorkspaceFile || !isSpecialQuest);
    setBtn(btnArchiveAll, bulkVisible, bulkVisible);
    setBtn(btnDeleteCancelled, bulkVisible, bulkVisible);
}

function qtStatusIcon(s) {
    switch(s) {
        case 'in-progress': return '🔄';
        case 'completed': return '✅';
        case 'blocked': return '⛔';
        case 'decision-needed': return '❓';
        // The work did not succeed: it needs attention (tom_todo_model 7).
        case 'failed': return '❗';
        case 'waiting-for-repeat': return '⏳';
        case 'group': return '🗂️';
        case 'cancelled': return '🚫';
        default: return '⬜';
    }
}

// ── Filter picker ──
function qtToggleFilterPicker() {
    var el = document.getElementById('qt-filter-picker');
    if (!el) return;
    if (el.style.display !== 'none') { el.style.display = 'none'; return; }
    document.getElementById('qt-sort-picker').style.display = 'none';
    qtRenderFilterPicker();
    el.style.display = '';
}

function qtHasActiveFilters() {
    return qtFilterState.status.length > 0 || qtFilterState.priority.length > 0 || qtFilterState.tags.length > 0 ||
        qtFilterState.userAction.length > 0 || qtFilterState.blocking.length > 0 || (qtFilterState.overdue || []).length > 0 ||
        !!(qtFilterState.createdFrom || qtFilterState.createdTo || qtFilterState.updatedFrom || qtFilterState.updatedTo ||
            qtFilterState.completedFrom || qtFilterState.completedTo);
}

function qtUpdateFilterIndicator() {
    var btn = document.getElementById('qt-btn-filter');
    if (btn) {
        if (qtHasActiveFilters()) btn.classList.add('active-indicator');
        else btn.classList.remove('active-indicator');
    }
    var mine = document.getElementById('qt-btn-only-mine');
    if (mine) mine.classList.toggle('active-indicator', qtShowsOnlyUserActions());
}

/** The "Group todo members hidden / shown" toggle's look: pressed while members are hidden below. */
function qtUpdateGroupMembersButton() {
    var btn = document.getElementById('qt-btn-group-members');
    if (!btn) return;
    btn.classList.toggle('active-indicator', qtHideGroupMembers);
    btn.setAttribute('aria-pressed', qtHideGroupMembers ? 'true' : 'false');
    btn.title = 'Group todo members: ' + (qtHideGroupMembers
        ? 'hidden below — a member, and the group todo itself, shows only in its group\'s section, not again in its prefix group or among the other todos'
        : 'shown — a member, and the group todo itself, shows in its group\'s section and again in its prefix group or among the other todos')
        + ' (with the list grouped). Click to ' + (qtHideGroupMembers ? 'show them again' : 'hide them') + '.';
    var icon = btn.querySelector('.codicon');
    if (icon) { icon.className = 'codicon ' + (qtHideGroupMembers ? 'codicon-eye-closed' : 'codicon-eye'); }
}

/** The "hide generated" toggle's look: pressed while the generated wrappers are hidden (the default). */
function qtUpdateHideGeneratedButton() {
    var btn = document.getElementById('qt-btn-hide-generated');
    if (!btn) { return; }
    btn.classList.toggle('active-indicator', qtHideGenerated);
    btn.setAttribute('aria-pressed', qtHideGenerated ? 'true' : 'false');
    btn.title = 'Generated groups (a process item\'s wrappers around a todo): ' + (qtHideGenerated ? 'hidden' : 'shown, with an auto badge')
        + '. Click to ' + (qtHideGenerated ? 'show them' : 'hide them') + '.';
}

/**
 * The *Candidates and change sets* toggle (08a_rcy5): shown while the list has such rows (or it is on), with how many the
 * current scope hides.
 */
function qtUpdateShowCandidatesButton() {
    var btn = document.getElementById('qt-btn-show-candidates');
    if (!btn) { return; }
    var count = qtTodos.filter(function(t) { return t.candidate_hidden === true; }).length;
    btn.style.display = count || qtShowCandidates ? '' : 'none';
    btn.classList.toggle('active-indicator', qtShowCandidates);
    btn.setAttribute('aria-pressed', qtShowCandidates ? 'true' : 'false');
    var badge = btn.querySelector('.qt-candidates-count');
    if (badge) { badge.textContent = qtShowCandidates || !count ? '' : String(count); }
    btn.title = 'Candidates and change sets (the candidates file, the candidates and change-set groups and their members): '
        + (qtShowCandidates ? 'shown' : count + ' hidden') + '. Click to ' + (qtShowCandidates ? 'hide them' : 'show them') + '.';
}

/** Show or hide the candidates and change sets. */
function qtSetShowCandidates(on) {
    qtShowCandidates = on === true;
    qtUpdateShowCandidatesButton();
    qtRenderList();
    qtPersistState();
}

/** Hide or show the generated wrappers. */
function qtToggleHideGenerated() {
    qtHideGenerated = !qtHideGenerated;
    qtUpdateHideGeneratedButton();
    qtRenderList();
    qtPersistState();
}

/** Hide or show the group todo members below their group todos. */
function qtToggleGroupMembers() {
    qtHideGroupMembers = !qtHideGroupMembers;
    qtUpdateGroupMembersButton();
    qtRenderList();
    qtPersistState();
}

/** Is the list showing only the user's own todos (the 👤 toggle)? */
function qtShowsOnlyUserActions() {
    return qtFilterState.userAction.length === 1 && qtFilterState.userAction[0] === 'yes';
}

/**
 * The 👤 toggle: only the user's own todos (`user_action: true`), or all todos
 * again. Showing only them opens every prefix group, so none hides in a
 * collapsed one.
 */
function qtToggleOnlyUserActions() {
    if (qtShowsOnlyUserActions()) {
        qtFilterState.userAction = [];
    } else {
        qtFilterState.userAction = ['yes'];
        qtExpandAllGroupsState();
    }
    qtUpdateFilterIndicator();
    qtRenderList();
    qtPersistState();
}

function qtRenderFilterPicker() {
    var el = document.getElementById('qt-filter-picker');
    if (!el) return;
    var statuses = ['not-started','in-progress','blocked','decision-needed','failed','waiting-for-repeat','group','completed','cancelled'];
    var priorities = ['critical','high','medium','low'];
    // Collect all tags from current todos
    var allTags = [];
    var tagSet = {};
    qtTodos.forEach(function(t) { (t.tags || []).forEach(function(tag) { if (!tagSet[tag]) { tagSet[tag] = true; allTags.push(tag); } }); });
    allTags.sort();

    var html = '<div class="qt-picker-section-header">Status</div>';
    statuses.forEach(function(s) {
        var checked = qtFilterState.status.indexOf(s) >= 0;
        html += '<div class="qt-picker-option" data-qt-filter-type="status" data-qt-filter-val="' + s + '">' +
            '<span class="qt-check-box"><span class="codicon ' + (checked ? 'codicon-check' : '') + '"></span></span> ' + s + '</div>';
    });
    html += '<div class="qt-picker-section-header">Priority</div>';
    priorities.forEach(function(p) {
        var checked = qtFilterState.priority.indexOf(p) >= 0;
        html += '<div class="qt-picker-option" data-qt-filter-type="priority" data-qt-filter-val="' + p + '">' +
            '<span class="qt-check-box"><span class="codicon ' + (checked ? 'codicon-check' : '') + '"></span></span> ' + p + '</div>';
    });
    if (allTags.length) {
        html += '<div class="qt-picker-section-header">Tags</div>';
        allTags.forEach(function(tag) {
            var checked = qtFilterState.tags.indexOf(tag) >= 0;
            html += '<div class="qt-picker-option" data-qt-filter-type="tags" data-qt-filter-val="' + qtEsc(tag) + '">' +
                '<span class="qt-check-box"><span class="codicon ' + (checked ? 'codicon-check' : '') + '"></span></span> ' + qtEsc(tag) + '</div>';
        });
    }
    html += '<div class="qt-picker-section-header">User action</div>';
    [['yes', '👤 the user\'s own todos'], ['no', 'the other todos']].forEach(function(o) {
        var checked = qtFilterState.userAction.indexOf(o[0]) >= 0;
        html += '<div class="qt-picker-option" data-qt-filter-type="userAction" data-qt-filter-val="' + o[0] + '">' +
            '<span class="qt-check-box"><span class="codicon ' + (checked ? 'codicon-check' : '') + '"></span></span> ' + o[1] + '</div>';
    });
    html += '<div class="qt-picker-section-header">Blocking</div>';
    [['yes', '⛓️ blocks open todos'], ['no', 'blocks no open todo']].forEach(function(o) {
        var checked = qtFilterState.blocking.indexOf(o[0]) >= 0;
        html += '<div class="qt-picker-option" data-qt-filter-type="blocking" data-qt-filter-val="' + o[0] + '">' +
            '<span class="qt-check-box"><span class="codicon ' + (checked ? 'codicon-check' : '') + '"></span></span> ' + o[1] + '</div>';
    });
    html += '<div class="qt-picker-section-header">Overdue</div>';
    if (!qtFilterState.overdue) qtFilterState.overdue = [];
    [['yes', '📅 overdue (the due date has passed, still open)'], ['no', 'not overdue']].forEach(function(o) {
        var checked = qtFilterState.overdue.indexOf(o[0]) >= 0;
        html += '<div class="qt-picker-option" data-qt-filter-type="overdue" data-qt-filter-val="' + o[0] + '">' +
            '<span class="qt-check-box"><span class="codicon ' + (checked ? 'codicon-check' : '') + '"></span></span> ' + o[1] + '</div>';
    });
    html += '<div class="qt-picker-section-header">Date Ranges</div>';
    html += '<div class="qt-picker-date-row"><label>Created</label><input type="date" id="qt-fp-created-from" value="' + (qtFilterState.createdFrom || '') + '"><span>–</span><input type="date" id="qt-fp-created-to" value="' + (qtFilterState.createdTo || '') + '"></div>';
    html += '<div class="qt-picker-date-row"><label>Updated</label><input type="date" id="qt-fp-updated-from" value="' + (qtFilterState.updatedFrom || '') + '"><span>–</span><input type="date" id="qt-fp-updated-to" value="' + (qtFilterState.updatedTo || '') + '"></div>';
    html += '<div class="qt-picker-date-row"><label>Completed</label><input type="date" id="qt-fp-completed-from" value="' + (qtFilterState.completedFrom || '') + '"><span>–</span><input type="date" id="qt-fp-completed-to" value="' + (qtFilterState.completedTo || '') + '"></div>';
    html += '<div class="qt-picker-footer"><button class="secondary" id="qt-fp-reset">Reset</button><button class="primary" id="qt-fp-ok">OK</button></div>';
    el.innerHTML = html;

    // Attach click handlers for checkboxes (inline toggle)
    el.querySelectorAll('.qt-picker-option').forEach(function(opt) {
        opt.addEventListener('click', function() {
            var type = opt.dataset.qtFilterType;
            var val = opt.dataset.qtFilterVal;
            var arr = qtFilterState[type];
            var idx = arr.indexOf(val);
            if (idx >= 0) arr.splice(idx, 1); else arr.push(val);
            var icon = opt.querySelector('.qt-check-box .codicon');
            if (icon) { icon.className = 'codicon ' + (arr.indexOf(val) >= 0 ? 'codicon-check' : ''); }
        });
    });
    // Date range inputs
    var cfEl = document.getElementById('qt-fp-created-from');
    var ctEl = document.getElementById('qt-fp-created-to');
    var ufEl = document.getElementById('qt-fp-updated-from');
    var utEl = document.getElementById('qt-fp-updated-to');
    if (cfEl) cfEl.addEventListener('change', function() { qtFilterState.createdFrom = this.value; });
    if (ctEl) ctEl.addEventListener('change', function() { qtFilterState.createdTo = this.value; });
    if (ufEl) ufEl.addEventListener('change', function() { qtFilterState.updatedFrom = this.value; });
    if (utEl) utEl.addEventListener('change', function() { qtFilterState.updatedTo = this.value; });
    var cofEl = document.getElementById('qt-fp-completed-from');
    var cotEl = document.getElementById('qt-fp-completed-to');
    if (cofEl) cofEl.addEventListener('change', function() { qtFilterState.completedFrom = this.value; });
    if (cotEl) cotEl.addEventListener('change', function() { qtFilterState.completedTo = this.value; });
    // Reset
    document.getElementById('qt-fp-reset').addEventListener('click', function() {
        qtFilterState = qtEmptyFilterState();
        qtRenderFilterPicker();
        qtUpdateFilterIndicator();
        qtRenderList();
        qtPersistState();
    });
    // OK
    document.getElementById('qt-fp-ok').addEventListener('click', function() {
        el.style.display = 'none';
        qtUpdateFilterIndicator();
        qtRenderList();
        qtPersistState();
    });
}

// ── Sort picker ──
/** The Sort button is marked while the list is not in its default order (no field, grouped). */
function qtUpdateSortIndicator() {
    var sortBtn = document.getElementById('qt-btn-sort');
    if (!sortBtn) return;
    if (qtSortFields.length || !qtGroupByPrefix || qtGroupsByStem) sortBtn.classList.add('active-indicator');
    else sortBtn.classList.remove('active-indicator');
}

function qtToggleSortPicker() {
    var el = document.getElementById('qt-sort-picker');
    if (!el) return;
    if (el.style.display !== 'none') { el.style.display = 'none'; return; }
    document.getElementById('qt-filter-picker').style.display = 'none';
    qtRenderSortPicker();
    el.style.display = '';
}

function qtRenderSortPicker() {
    var el = document.getElementById('qt-sort-picker');
    if (!el) return;
    var pending = qtSortFields.slice(); // copy for editing
    var html = '<label class="qt-picker-option qt-sp-group" title="Group the list by id prefix; off: one plain list">'
        + '<input type="checkbox" id="qt-sp-group"' + (qtGroupByPrefix ? ' checked' : '') + '> Group by prefix</label>'
        // vscimpb175: the groups by their stem — only while the list is grouped.
        + '<label class="qt-picker-option qt-sp-stem' + (qtGroupByPrefix ? '' : ' disabled') + '" title="'
        + (qtGroupByPrefix
            ? 'Order the prefix groups by their stem, the prefix after its first underscore: 01b_flutterm has the stem flutterm, 02_wslayout- the stem wslayout. Groups with a stem first, alphabetically by stem (the same stem by its whole prefix: 01b_rdv before 02b_rdv); then groups without a stem (vscimpb, qr), alphabetically; Unprefixed last. Off: the groups in natural order of their prefix.'
            : 'Only while Group by prefix is on')
        + '"><input type="checkbox" id="qt-sp-stem"' + (qtGroupsByStem ? ' checked' : '') + (qtGroupByPrefix ? '' : ' disabled') + '> Sort groups by stem</label>'
        + '<div class="qt-picker-section-header">Sort Fields</div>'
        + '<div class="qt-picker-hint">None chosen: by id (number order). Groups in natural order of their prefix (by their stem with the option above).</div>';
    SORTABLE_FIELDS.forEach(function(field) {
        var idx = -1; var asc = true;
        for (var i = 0; i < pending.length; i++) { if (pending[i].field === field) { idx = i; asc = pending[i].asc; break; } }
        var numCls = idx >= 0 ? 'qt-sort-number' : 'qt-sort-number empty';
        var numLabel = idx >= 0 ? String(idx + 1) : '';
        var dirIcon = asc ? '↑' : '↓';
        html += '<div class="qt-picker-option" data-qt-sort-field="' + field + '">' +
            '<span class="' + numCls + '">' + numLabel + '</span> ' +
            field + ' <span class="qt-sort-dir" style="margin-left:auto;cursor:pointer;">' + (idx >= 0 ? dirIcon : '') + '</span></div>';
    });
    html += '<div class="qt-picker-footer"><button class="secondary" id="qt-sp-reset">Reset</button><button class="primary" id="qt-sp-ok">OK</button></div>';
    el.innerHTML = html;

    var groupBox = document.getElementById('qt-sp-group');
    if (groupBox) {
        groupBox.addEventListener('click', function(e) { e.stopPropagation(); });
        groupBox.addEventListener('change', function() {
            qtGroupByPrefix = !!groupBox.checked;
            qtUpdateSortIndicator();
            qtRenderList();
            qtPersistState();
            // The stem option is available only while grouped: drawn again enabled / disabled.
            qtRenderSortPicker();
        });
    }
    var stemBox = document.getElementById('qt-sp-stem');
    if (stemBox) {
        stemBox.addEventListener('click', function(e) { e.stopPropagation(); });
        stemBox.addEventListener('change', function() {
            if (!qtGroupByPrefix) { stemBox.checked = qtGroupsByStem; return; }
            qtGroupsByStem = !!stemBox.checked;
            qtUpdateSortIndicator();
            qtRenderList();
            qtPersistState();
        });
    }
    el.querySelectorAll('.qt-picker-option[data-qt-sort-field]').forEach(function(opt) {
        opt.addEventListener('click', function(e) {
            e.stopPropagation();
            var field = opt.dataset.qtSortField;
            var existing = -1;
            for (var i = 0; i < pending.length; i++) { if (pending[i].field === field) { existing = i; break; } }
            if (e.target.closest('.qt-sort-dir') && existing >= 0) {
                pending[existing].asc = !pending[existing].asc;
            } else if (existing >= 0) {
                pending.splice(existing, 1);
            } else {
                pending.push({ field: field, asc: true });
            }
            qtSortFields = pending;
            qtRenderSortPicker();
        });
    });
    document.getElementById('qt-sp-reset').addEventListener('click', function(e) {
        e.stopPropagation();
        qtSortFields = []; pending = [];
        qtGroupByPrefix = true;
        qtGroupsByStem = false;
        qtUpdateSortIndicator();
        qtRenderSortPicker();
        qtRenderList();
        qtPersistState();
    });
    document.getElementById('qt-sp-ok').addEventListener('click', function(e) {
        e.stopPropagation();
        qtSortFields = pending;
        el.style.display = 'none';
        qtUpdateSortIndicator();
        qtRenderList();
        qtPersistState();
    });
}

// ── The guideline picker (gsel5; media/shared/aspectPicker.js) ──

/** Whether this view's todos take guideline choices: quest todos (not session or workspace-file todos). */
function qtAspectsAvailable() {
    var mode = (typeof qtViewConfig !== 'undefined' && qtViewConfig && qtViewConfig.mode) || '';
    return !!(window.TomAspectPicker && qtAspects && mode !== 'session' && mode !== 'workspace-file'
        && qtCurrentQuestId !== '__all_workspace__' && qtCurrentQuestId !== '__session__');
}

/** A todo's levels: the quest default, the window, the window's run, its role's and role type's, its own. */
function qtTodoAspectView(todo, role) {
    if (!qtAspectsAvailable() || !todo) return null;
    var roleName = role !== undefined ? role : (todo.role || '');
    var r = (qtAspects.roles || {})[roleName || qtAspectRunRole] || {};
    return window.TomAspectPicker.view(qtAspects, {
        workspace: qtAspects.workspace, questDefault: qtAspects.questDefault, window: qtAspects.window, run: qtAspectRun,
        roleType: r.roleType, role: r.role, todo: todo.guidelines,
    }, 'todo');
}

/** The todo's own choices as text (`Answer: brief · Night: Remove`). */
function qtTodoAspectText(v) {
    var own = v.sections.filter(function(s) { return s.here !== undefined; })
        .map(function(s) { return s.label + ': ' + (s.here === 'remove' ? 'Remove' : s.here); });
    return own.length ? own.join(' \u00b7 ') : 'none of its own';
}

/** A list row's indicator: only when the todo chose something itself; the details on hover. */
function qtTodoAspectIndicator(t) {
    if (!t || !t.guidelines) return '';
    var v = qtTodoAspectView(t);
    return v ? window.TomAspectPicker.indicatorHtml(v, 'Guidelines of this todo') : '';
}

/** The detail form's row: the todo-level button and the todo's choices beside it. */
function qtTodoAspectRow(todo, role) {
    var v = qtTodoAspectView(todo, role);
    if (!v) return '<div id="qt-d-aspect-row"></div>';
    return '<div id="qt-d-aspect-row">' + qtFormRow('Guidelines',
        '<span class="qt-aspect-wrap" style="display:inline-flex;align-items:center;gap:4px;">'
        + window.TomAspectPicker.buttonHtml(v, { title: 'Guidelines of this todo', id: 'qt-d-aspect-btn' })
        + '<span class="tom-aspect-text" id="qt-d-aspect-text">' + qtEsc(qtTodoAspectText(v)) + '</span></span>') + '</div>';
}

/** The role the form shows (a changed Role field before it is saved), else the todo's. */
function qtCurrentFormRole(todo) {
    var sel = document.getElementById('qt-d-role');
    return sel ? sel.value : (todo && todo.role) || '';
}

/** Redraw the detail form's guideline row (new state, a changed role or choice). */
function qtRefreshTodoAspectRow() {
    var row = document.getElementById('qt-d-aspect-row');
    if (!row || !qtDetailTodo) return;
    row.outerHTML = qtTodoAspectRow(qtDetailTodo, qtCurrentFormRole(qtDetailTodo));
    qtWireTodoAspectButton();
}

/** The button opens the todo's picker; a choice is written to the todo at once. */
function qtWireTodoAspectButton() {
    var btn = document.getElementById('qt-d-aspect-btn');
    if (!btn) return;
    btn.addEventListener('click', function(e) {
        e.preventDefault();
        var todo = qtDetailTodo;
        var v = qtTodoAspectView(todo, qtCurrentFormRole(todo));
        if (!v) return;
        window.TomAspectPicker.open(btn, v, {
            title: 'Guidelines \u2014 todo ' + todo.id,
            onChoose: function(section, value) {
                vscode.postMessage({ type: 'aspectChoose', level: 'todo', questId: todo._resolvedQuestId || qtCurrentQuestId, todoId: todo.id, section: section, value: value });
            },
            onEditSections: function() { vscode.postMessage({ type: 'aspectEditSections' }); },
        });
    });
}

// ── Autosave helper ──
// ── The detail form while the todo changes on disk (todoedit1) ──
// The detail is rendered again whenever its todo arrives (a list refresh, a status change, another session's write).
// What the user is typing must survive that: the fields with unsaved input keep it, the focused field keeps focus,
// caret and scroll, the open decisions stay open. A field counts as unsaved from its input until the save that
// carried it is acknowledged (qtSaved); saves are answered in order, so a FIFO of edit generations matches them.

/** The detail form's field keys with unsaved input: key → the edit generation of the last input. */
var qtDirtyFields = {};
/** Every field key the user edited since the todo was shown (a save may send it empty only then). */
var qtEditedFields = {};
var qtEditGen = 0;
/** The edit generation each save in flight carried, oldest first. */
var qtSavesInFlight = [];
/** The key (quest and id) of the todo the form shows. */
var qtFormTodoKey = '';

/** A form field's stable key across renders: its id, or a decision field's index and name; '' for none. */
function qtFieldKey(el) {
    if (!el || !el.closest || !el.closest('#qt-detail-pane')) { return ''; }
    if (el.dataset && el.dataset.qtDecisionField) { return 'decision:' + el.dataset.qtDecisionIdx + ':' + el.dataset.qtDecisionField; }
    return el.id ? '#' + el.id : '';
}

/** The field of the rendered form with `key`, or null. */
function qtFieldByKey(key) {
    if (key.charAt(0) === '#') { return document.getElementById(key.slice(1)); }
    var parts = key.split(':');
    if (parts[0] !== 'decision') { return null; }
    return document.querySelector('#qt-detail-pane [data-qt-decision-idx="' + parts[1] + '"][data-qt-decision-field="' + parts[2] + '"]');
}

function qtHasUnsavedInput() {
    return Object.keys(qtDirtyFields).length > 0 || !!qtAutoSaveTimer || qtSavesInFlight.length > 0;
}

/** Whether the user is working in the detail form: a field of it has focus, or it has unsaved input. */
function qtDetailFormBusy() {
    var active = document.activeElement;
    return !!qtDetailTodo && (qtHasUnsavedInput() || !!(active && active !== document.body && active.closest && active.closest('#qt-detail-pane .qt-detail-form')));
}

function qtMarkFieldEdited(e) {
    if (!qtDetailTodo) { return; }
    var key = qtFieldKey(e.target);
    if (!key) { return; }
    qtEditGen++;
    qtDirtyFields[key] = qtEditGen;
    qtEditedFields[key] = true;
}
document.addEventListener('input', qtMarkFieldEdited, true);
document.addEventListener('change', qtMarkFieldEdited, true);

/** A save is acknowledged: the fields it carried are saved, unless typed in again since. */
function qtSaveAcknowledged(success) {
    var gen = qtSavesInFlight.shift();
    if (!success || gen === undefined) { return; }
    Object.keys(qtDirtyFields).forEach(function(k) { if (qtDirtyFields[k] <= gen) { delete qtDirtyFields[k]; } });
}

/** What a render of the same todo must keep: the unsaved values, the focus with caret and scroll, the open decisions. */
function qtCaptureFormState() {
    var pane = document.getElementById('qt-detail-pane');
    var active = document.activeElement;
    var state = {
        values: {},
        focus: qtFieldKey(active),
        selStart: null, selEnd: null, fieldScroll: 0,
        paneScroll: pane ? pane.scrollTop : 0,
        unsaved: qtHasUnsavedInput(),
        decisions: qtFormDecisions, decisionOpen: qtDecisionOpen,
        tags: qtFormTags, scope: qtFormScope, refs: qtFormRefs,
    };
    Object.keys(qtDirtyFields).forEach(function(k) { var el = qtFieldByKey(k); if (el) { state.values[k] = el.value; } });
    if (state.focus && active) {
        try { state.selStart = active.selectionStart; state.selEnd = active.selectionEnd; } catch (_e) { /* no selection on this element */ }
        state.fieldScroll = active.scrollTop || 0;
    }
    return state;
}

/** Put the captured state back into the form rendered again. */
function qtRestoreFormState(state) {
    Object.keys(state.values).forEach(function(k) { var el = qtFieldByKey(k); if (el) { el.value = state.values[k]; } });
    var pane = document.getElementById('qt-detail-pane');
    if (pane) { pane.scrollTop = state.paneScroll; }
    var el = state.focus ? qtFieldByKey(state.focus) : null;
    if (!el || el.disabled) { return; }
    el.focus();
    if (state.selStart !== null && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(state.selStart, state.selEnd); } catch (_e) { /* not a text field */ }
    }
    el.scrollTop = state.fieldScroll;
}

/**
 * Leave out of a save an empty title or description the user did not edit: only a render can have emptied it,
 * and writing it would wipe the stored text.
 */
function qtDropUneditedEmpties(updates) {
    [['title', '#qt-d-title'], ['description', '#qt-d-desc']].forEach(function(f) {
        if (updates[f[0]] === '' && !qtEditedFields[f[1]] && qtDetailTodo && qtDetailTodo[f[0]]) { delete updates[f[0]]; }
    });
    return updates;
}

function qtAutoSave() {
    if (qtAutoSaveTimer) clearTimeout(qtAutoSaveTimer);
    qtAutoSaveTimer = setTimeout(qtFlushAutoSave, 600);
}

/** Send the pending save of the shown todo now (the auto-save's timer, or another todo about to be shown). */
function qtFlushAutoSave() {
    if (qtAutoSaveTimer) { clearTimeout(qtAutoSaveTimer); }
    qtAutoSaveTimer = null;
    if (!qtDetailTodo) { return; }
    var updates = qtDropUneditedEmpties(qtCollectFormData());
    qtSavesInFlight.push(qtEditGen);
    var saveQuestId = (qtDetailTodo._resolvedQuestId) || qtCurrentQuestId;
    vscode.postMessage({
        type: 'qtSaveTodo',
        questId: saveQuestId,
        todoId: qtDetailTodo.id,
        sourceFile: qtDetailTodo && qtDetailTodo._sourceFile ? qtDetailTodo._sourceFile : undefined,
        updates: updates,
    });
}

/**
 * The detail form's group rows (vscimpb126): Members — a group's
 * `comprised_of`, editable (add, remove, reorder), shown for a group todo and
 * when the status is set to `group` — with its queue button, and Part of — the
 * groups the todo belongs to (derived, read-only).
 */
function qtRenderGroupRows(todo) {
    var isGroup = todo.status === 'group' || Array.isArray(todo.comprised_of);
    var members = todo.comprised_of || [];
    var done = 0;
    members.forEach(function(ref) { var i = qtMemberInfo(ref); if (i && (i.status === 'completed' || i.status === 'cancelled')) done++; });
    var html = '<div id="qt-d-members-row"' + (isGroup ? '' : ' style="display:none;"') + '>' +
        qtFormRow('Members' + (members.length ? ' (' + done + '/' + members.length + ' done)' : ''),
            '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;" id="qt-d-comprised-wrap" title="The group\'s members (comprised_of), in order; the group completes once every member is done">' +
            qtRenderTodoBadges(members, 'comprised-of') +
            '<button class="qt-edit-btn" id="qt-d-comprised-add" title="Add member">\u2795</button></div>' +
            (members.length ? '<div id="qt-d-member-toolbar">' + qtMemberToolbar(todo, members.filter(function(ref) { var i = qtMemberInfo(ref); return !!i && i.status === 'completed'; }).length) + '</div>' : '') +
            (QT_GROUP_QUEUE_AVAILABLE ? '<button class="qt-edit-btn" id="qt-d-group-queue" title="Queue this group as a GROUP item to the panel\'s queue target">\u23f5 Queue group</button>' : '')) +
        '</div>';
    if ((todo.part_of || []).length) {
        html += qtFormRow('Part of', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;" id="qt-d-partof-wrap" title="The groups whose members include this todo; edit Members on the group to change it">' +
            qtRenderTodoBadges(todo.part_of, 'part-of') + '</div>');
    }
    html += qtCrossQuestDetail(todo);
    return html;
}

// ── The detail form's sections (tododetail1) ──
// Every section follows one rule: an empty one shows only its header, closed and greyed (`▸ Repeat — not set`); a
// filled one starts open unless it is on QT_SECTIONS_CLOSED_BY_DEFAULT; a closed filled one shows a one-line summary
// in its header. A click on a header toggles it for the shown todo.

/** The sections closed when a todo is shown even when they hold something (their keys). Adjust here. */
var QT_SECTIONS_CLOSED_BY_DEFAULT = ['events', 'record'];

/** The detail sections in their order: key, label, and the summary of a todo-like record (`{filled, summary}`). */
var QT_DETAIL_SECTIONS = [
    ['decisions', 'Decisions', function(t) { return qtSumDecisions(t); }],
    ['work', 'Work analysis', function(t) { return qtSumWork(t); }],
    ['deps', 'Dependencies', function(t) { return qtSumDeps(t); }],
    ['repeat', 'Repeat', function(t) { return qtSumRepeat(t); }],
    ['reminders', 'Reminders', function(t) { return qtSumReminders(t); }],
    ['guidance', 'Guidelines & variables', function(t) { return qtSumGuidance(t); }],
    ['scope', 'Scope & resources', function(t) { return qtSumScope(t); }],
    ['links', 'Links', function(t) { return qtSumLinks(t); }],
    ['release', 'Release', function(t) { return qtSumRelease(t); }],
    ['processes', 'Processes', function(t) { return qtSumProcesses(t); }],
    ['body', 'Body', function(t) { return qtSumBody(t); }],
    ['ondone', 'After done', function(t) { return qtSumAfterDone(t); }],
    ['events', 'Events', function(t) { return qtSumEvents(t); }],
    ['dates', 'Dates', function(t) { return qtSumDates(t); }],
    ['record', 'All fields (YAML)', function(t) { return qtSumRecord(t); }],
];

/** The summary function of section `key`. */
function qtSectionSummaryOf(key) {
    for (var i = 0; i < QT_DETAIL_SECTIONS.length; i++) { if (QT_DETAIL_SECTIONS[i][0] === key) {return QT_DETAIL_SECTIONS[i][2];} }
    return null;
}

/** Whether section `key` starts open: filled and not on the closed-by-default list. */
function qtSectionStartsOpen(key, filled) {
    return !!filled && QT_SECTIONS_CLOSED_BY_DEFAULT.indexOf(key) < 0;
}

/** The header text after the label: `— not set` for an empty section, its summary (or `open to see details`) else. */
function qtSectionSummaryText(sum) {
    return '— ' + (sum.filled ? (sum.summary || 'open to see details') : 'not set');
}

/**
 * One section: header (chevron, label, summary, the header's buttons) and body. `s`: `{body, buttons?, bodyId?,
 * bodyTitle?}`; the summary comes from QT_DETAIL_SECTIONS for `todo`.
 */
function qtSection(key, label, todo, s) {
    var sumOf = qtSectionSummaryOf(key);
    var sum = sumOf ? sumOf(todo) : { filled: true, summary: '' };
    var open = qtSectionStartsOpen(key, sum.filled);
    return '<div class="qt-section-header' + (open ? '' : ' collapsed') + (sum.filled ? '' : ' empty') + '" data-qt-section="' + key + '">' +
        '<span class="codicon codicon-chevron-down"></span> <span class="qt-section-label">' + qtEsc(label) + '</span>' +
        '<span class="qt-section-summary" data-qt-section-summary="' + key + '">' + qtEsc(qtSectionSummaryText(sum)) + '</span>' +
        (s.buttons || '') + '</div>' +
        '<div class="qt-section-body' + (open ? '' : ' hidden') + '" data-qt-section-body="' + key + '"' +
        (s.bodyId ? ' id="' + s.bodyId + '"' : '') + (s.bodyTitle ? ' title="' + qtEsc(s.bodyTitle) + '"' : '') + '>' + s.body + '</div>';
}

/** Open section `key` (an add button in a closed section's header shows what it adds). */
function qtOpenSection(key) {
    var hdr = document.querySelector('.qt-section-header[data-qt-section="' + key + '"]');
    var body = document.querySelector('[data-qt-section-body="' + key + '"]');
    if (hdr) {hdr.classList.remove('collapsed');}
    if (body) {body.classList.remove('hidden');}
}

/** The shown todo as the form holds it now: the record with the form's values over it (for a summary). */
function qtFormTodo() {
    if (!qtDetailTodo) {return {};}
    var form = qtCollectFormData();
    var t = Object.assign({}, qtDetailTodo);
    Object.keys(form).forEach(function(k) { if (form[k] !== undefined) {t[k] = form[k];} });
    return t;
}

/** Recompute the header of section `key` from the form (when it is closed, its summary shows). */
function qtRefreshSectionSummary(key) {
    var sumOf = qtSectionSummaryOf(key);
    var hdr = document.querySelector('.qt-section-header[data-qt-section="' + key + '"]');
    var el = document.querySelector('[data-qt-section-summary="' + key + '"]');
    if (!sumOf || !hdr || !el || !qtDetailTodo) {return;}
    var sum = sumOf(qtFormTodo());
    el.textContent = qtSectionSummaryText(sum);
    hdr.classList.toggle('empty', !sum.filled);
}

// ── Summaries: `{filled, summary}` of a todo-like record (pure; the form's values may be null for cleared) ──

function qtPlural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
function qtList(v) { return Array.isArray(v) ? v : []; }
function qtJoin(parts) { return parts.filter(Boolean).join(' · '); }

function qtSumDecisions(t) {
    var d = qtList(t.decisions);
    var open = d.filter(function(x) { return !(x && typeof x.decision === 'string' && x.decision.trim()); }).length;
    return { filled: d.length > 0, summary: open + ' open of ' + d.length };
}

function qtSumWork(t) {
    var first = String(t.work_analysis || '').split('\n').map(function(l) { return l.trim(); }).filter(Boolean)[0] || '';
    return { filled: !!first, summary: first.length > 90 ? first.slice(0, 89) + '…' : first };
}

/** A todo's status for a summary: a todo of the shown quest by id (`<quest>/<id>` of it too); undefined when unknown. */
function qtTodoStatusOf(ref) {
    var s = String(ref || '');
    var slash = s.indexOf('/');
    if (slash > 0) {
        if (s.slice(0, slash) !== qtDetailQuestId()) {return undefined;}
        s = s.slice(slash + 1);
    }
    var info = qtMemberInfo(s);
    return info ? info.status : undefined;
}

function qtIsDoneStatus(status) { return status === 'completed' || status === 'cancelled'; }

/** The verdicts of the shown todo's `blocked_until` conditions (`met`, `open`, `unknown`), as the host posted them. */
var qtBlockedUntilVerdicts = {};
/** Each condition's status with the version known and the time of its check (verblock1), as the host posted them. */
var qtBlockedUntilStatuses = {};

/** A check time as `HH:MM`, with the date when it is not today. */
function qtCheckTimeLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) { return String(iso || ''); }
    var pad = function(n) { return (n < 10 ? '0' : '') + n; };
    var time = pad(d.getHours()) + ':' + pad(d.getMinutes());
    return d.toDateString() === new Date().toDateString() ? time : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + time;
}

/**
 * One `blocked_until` condition as a line (services' versionBlockText): `blocked until tom_build_kit ≥ 1.121.0 — now
 * 1.122.0 ✓ (checked 12:40)`, or `— pub.dev not reachable`, `— not on pub.dev`, `— not checked yet`.
 */
function qtVersionBlockText(st) {
    if (!st) { return ''; }
    var cond = st.package ? st.package + ' ' + (st.op === '>' ? '>' : '\u2265') + ' ' + st.min : String(st.condition || '').trim();
    var state = st.version
        ? 'now ' + st.version + ' ' + (st.verdict === 'met' ? '\u2713' : '\u2717') + (st.reason ? ' (last check: ' + st.reason + ')' : '')
        : (st.reason || 'not checked yet');
    return 'blocked until ' + cond + ' \u2014 ' + state + (st.checkedAt ? ' (checked ' + qtCheckTimeLabel(st.checkedAt) + ')' : '');
}

/** A blocked row waiting for a published version (verblock1): 📦 with each condition, its version and check time. */
function qtVersionBlockMark(t) {
    if (!Array.isArray(t.versionBlocks) || !t.versionBlocks.length) { return ''; }
    var lines = t.versionBlocks.map(qtVersionBlockText);
    var met = t.versionBlocks.every(function(st) { return st.verdict === 'met'; });
    return '<span class="qt-version-block' + (met ? ' qt-version-block-met' : '') + '" title="' + qtEsc(lines.join('\n') + (met ? '\n(met: released at the next check, or Check now in the detail)' : '\n(checked every 15 minutes by default; Check now in the detail)')) + '">\ud83d\udce6</span>';
}

/** The Check now button beside the `blocked_until` conditions (desk and phone). */
function qtVersionCheckButton(todo) {
    return '<button type="button" class="' + (qtViewConfig.remote ? 'qt-remote-btn' : 'qt-edit-btn') + ' qt-bu-check" data-qt-bu-check="' + qtEsc(todo.id) + '" data-qt-bu-source="' + qtEsc(todo.sourceFile || '') + '"' +
        ' title="Check the versions on pub.dev now (bypassing the cache) and release every todo whose conditions are met">Check now</button>' +
        ' <span class="qt-bu-status" id="qt-bu-status"></span>';
}

// Check now (verblock1): one delegated listener for the desk's detail and the phone's.
document.addEventListener('click', function(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-qt-bu-check]') : null;
    if (!btn) { return; }
    ev.preventDefault();
    btn.disabled = true;
    var status = document.getElementById('qt-bu-status');
    if (status) { status.textContent = 'checking\u2026'; }
    var msg = { type: 'qtCheckVersionBlocks', todoId: btn.getAttribute('data-qt-bu-check'), questId: qtDetailTodo ? qtTodoQuestOf(qtDetailTodo) : qtCurrentQuestId };
    var source = btn.getAttribute('data-qt-bu-source');
    if (source) { msg.sourceFile = source; }
    vscode.postMessage(msg);
});

function qtSumDeps(t) {
    var blockedBy = qtList(t.blocked_by);
    var until = qtList(t.blocked_until);
    var deps = qtList(t.dependencies);
    var blocking = qtList(t.blocking);
    var members = qtList(t.comprised_of);
    var partOf = qtList(t.part_of);
    var phases = qtList(t.phases);
    var parts = [];
    if (blockedBy.length) {
        var open = blockedBy.filter(function(b) { return !qtIsDoneStatus(qtTodoStatusOf(b)); }).length;
        parts.push('blocked by ' + blockedBy.length + ' (' + open + ' open)');
    }
    if (until.length) {
        var waiting = until.filter(function(c) { return qtBlockedUntilVerdicts[c] !== 'met'; });
        parts.push(waiting.length ? 'waits for ' + waiting.map(function(c) { return c.trim(); }).join(', ') : 'publish conditions met');
    }
    if (deps.length) {parts.push('depends on ' + deps.length);}
    if (blocking.length) {parts.push('blocks ' + blocking.length);}
    if (members.length) {
        var done = members.filter(function(m) { return qtIsDoneStatus(qtTodoStatusOf(m)); }).length;
        parts.push('members ' + done + '/' + members.length + ' done');
    }
    if (partOf.length) {parts.push('part of ' + partOf.join(', '));}
    if (phases.length) {parts.push(qtPlural(phases.length, 'phase'));}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

var QT_WEEKDAY_SHORT = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
var QT_NTH_WORDS = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', last: 'last' };

/** A repeat or remind rule in a few words: `weekly Mon 09:00`, `every 2 days after done`, `monthly on the last day`. */
function qtRuleText(r, remind) {
    if (!r || !r.rule) {return '';}
    var every = r.every && r.every > 1 ? r.every : 1;
    var unitWord = { days: 'day', weeks: 'week', months: 'month', years: 'year' };
    var dayPart = function() {
        if (r.day === 'last') {return 'on the last day';}
        if (r.nth !== undefined) {return 'on the ' + (QT_NTH_WORDS[r.nth] || r.nth) + ' ' + (QT_WEEKDAY_SHORT[r.weekday] || r.weekday || '');}
        if (r.working_day) {return 'on the ' + r.working_day + ' working day';}
        return typeof r.day === 'number' ? 'on day ' + r.day : '';
    };
    var text;
    switch (r.rule) {
        case 'manual': text = 'by hand'; break;
        case 'after': text = 'every ' + qtPlural(every, unitWord[r.unit] || 'day') + (remind ? ' after the one before' : ' after done'); break;
        case 'daily': text = every > 1 ? 'every ' + every + ' days' : 'daily'; break;
        case 'weekly': text = (every > 1 ? 'every ' + every + ' weeks' : 'weekly') + ' ' + qtList(r.weekdays).map(function(w) { return QT_WEEKDAY_SHORT[w] || w; }).join(', '); break;
        case 'monthly': text = (every > 1 ? 'every ' + every + ' months' : 'monthly') + ' ' + dayPart(); break;
        case 'yearly': text = (every > 1 ? 'every ' + every + ' years' : 'yearly') + ' in ' + (QT_RP_MONTHS[(r.month || 1) - 1] || '').slice(0, 3) + ' ' + dayPart(); break;
        default: text = String(r.rule);
    }
    if (r.time && r.rule !== 'manual') {text += ' ' + r.time;}
    if (r.until) {text += ' until ' + r.until;}
    if (r.count) {text += ' (' + r.count + '×)';}
    return text.replace(/\s+/g, ' ').trim();
}

/** A moment `2026-12-17T08:00+01:00` as `2026-12-17 08:00` (`short`: `12-17 08:00`). */
function qtMomentText(m, short) {
    var s = String(m || '');
    var hit = /^(\d{4})-(\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(s);
    if (!hit) {return s;}
    return (short ? hit[2] : hit[1] + '-' + hit[2]) + ' ' + hit[3];
}

function qtSumRepeat(t) {
    if (!t.repeat) {return { filled: false, summary: '' };}
    var parts = [qtRuleText(t.repeat, false)];
    if (t.repeat_count) {parts.push('done ' + t.repeat_count + '×');}
    if (t.next_repeat) {parts.push('next ' + qtMomentText(t.next_repeat, false));}
    else if (t.status === 'waiting-for-repeat') {parts.push('waits to be repeated by hand');}
    return { filled: true, summary: qtJoin(parts) };
}

function qtSumReminders(t) {
    var one = qtList(t.reminders);
    var parts = [];
    if (t.remind) {
        parts.push(qtRuleText(t.remind, true));
        parts.push(t.next_remind ? 'next ' + qtMomentText(t.next_remind, true) : 'ended');
        if (t.remind_count) {parts.push('sent ' + t.remind_count + '×');}
    }
    if (one.length) {
        var rang = one.filter(function(e) { return e && e.acknowledged; }).length;
        parts.push(one.length + ' one-shot (' + rang + ' rang)');
    }
    if (t.remind_target) {parts.push('→ ' + t.remind_target);}
    else if (t.remind_prompt) {parts.push('with a prompt');}
    if (t.due_reminded) {parts.push('due reminder sent');}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

function qtSumGuidance(t) {
    var aspects = t.guidelines && typeof t.guidelines === 'object' ? Object.keys(t.guidelines).length : 0;
    var cv = t.chat_variables && t.chat_variables.values ? Object.keys(t.chat_variables.values).length : 0;
    var parts = [];
    if (aspects) {parts.push(qtPlural(aspects, 'aspect'));}
    if (cv) {parts.push(qtPlural(cv, 'variable'));}
    if (t.guidelines_text && String(t.guidelines_text).trim()) {parts.push('guideline text');}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

function qtSumScope(t) {
    var sc = t.scope || {};
    var parts = [];
    if (qtList(sc.projects).length) {parts.push(qtPlural(sc.projects.length, 'project'));}
    if (sc.module) {parts.push('module ' + sc.module);}
    if (sc.area) {parts.push('area ' + sc.area);}
    if (qtList(sc.files).length) {parts.push(qtPlural(sc.files.length, 'file'));}
    if (qtList(t.resources).length) {parts.push(qtPlural(t.resources.length, 'resource'));}
    if (t.claim_hold === true) {parts.push('holds group claims');}
    if (t.claim_free === true) {parts.push('frees group claims');}
    if (t.leases === 'whole-group') {parts.push('holds the whole group');}
    if (t.ordered === true) {parts.push('ordered');}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

/** A change item's short form: `tom_uam@1.2.0#CHI-ITEM-3` → `CHI-ITEM-3`. */
function qtChangeItemShort(ci) { var s = String(ci || ''); var h = s.lastIndexOf('#'); return h >= 0 ? s.slice(h + 1) : s; }

function qtSumLinks(t) {
    var parts = [];
    var refs = qtList(t.references);
    if (refs.length) {parts.push(qtPlural(refs.length, 'reference'));}
    var spec = t.spec && typeof t.spec === 'object' ? t.spec : null;
    if (spec) {
        var items = qtList(spec.changeItems).map(qtChangeItemShort);
        parts.push(('spec ' + (items.length ? items.join(', ') : (spec.interface || spec.form || spec.provider || ''))).trim());
    }
    var issue = t.issue && typeof t.issue === 'object' ? t.issue : null;
    if (issue && issue.report && issue.report.number) {parts.push('issue #' + issue.report.number);}
    else if (issue) {parts.push('issue');}
    else if (t.origin_correlation_id || t.internal_correlation_id) {parts.push('issue ' + (t.origin_correlation_id || t.internal_correlation_id));}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

var QT_REVIEW_WORDS = { review: 'review on', no_review: 'review off', default: 'review default' };

function qtSumRelease(t) {
    var parts = [];
    if (t.product) {parts.push(t.product);}
    if (t.work_type) {parts.push('work type ' + t.work_type);}
    if (t.review) {parts.push(QT_REVIEW_WORDS[t.review] || 'review ' + t.review);}
    if (t.revisioning_mode) {parts.push(t.revisioning_mode);}
    if (t.group_kind) {parts.push(t.group_kind);}
    if (t.release) {parts.push('release ' + t.release);}
    if (t.release_phase) {parts.push('phase ' + t.release_phase);}
    if (t.change_item) {parts.push(qtChangeItemShort(t.change_item));}
    if (t.review_round) {parts.push('review round ' + t.review_round);}
    if (t.rework_round) {parts.push('rework round ' + t.rework_round);}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

function qtSumProcesses(t) {
    var list = qtList(t.processes);
    return {
        filled: list.length > 0,
        summary: qtJoin(list.map(function(p) {
            var name = p.owner ? p.process + '@' + p.owner : p.process;
            if (p.status) {return name + ': ' + p.status;}
            var where = qtProcessPosition(p.position);
            return where ? name + ' at ' + where : name;
        })),
    };
}

function qtSumBody(t) {
    var v = t._bodyView;
    return { filled: !!v, summary: v ? (t.body_type || v.kind || '') : '' };
}

function qtSumAfterDone(t) {
    var od = t.on_done && typeof t.on_done === 'object' ? t.on_done : null;
    var parts = [];
    if (od) {
        var acts = qtList(od.action);
        var targets = qtList(od.todos);
        acts.forEach(function(a) { parts.push(a === 'unblock' ? 'unblock ' + targets.length : a === 'notify' ? 'notify filed-by' : a); });
        if (!acts.length && targets.length) {parts.push(qtPlural(targets.length, 'target'));}
        if (od.instructions) {parts.push('instructions' + (od.quest ? ' → ' + od.quest + (od.run ? '/' + od.run : '') : ''));}
        if (od.finished_prompt) {parts.push('finished prompt');}
        if (od.notify_prompt) {parts.push('notify prompt');}
        if (od.report_to) {parts.push('report to ' + od.report_to);}
    }
    var fb = t.filed_by;
    if (fb && (fb.quest || fb.run)) {parts.push('filed by ' + [fb.quest, fb.run].filter(Boolean).join('/'));}
    return { filled: parts.length > 0, summary: qtJoin(parts) };
}

/** One `on_event` entry as a line: `status in-progress → completed: unblock, notify → q/run`. */
function qtEventLine(e) {
    if (!e || typeof e !== 'object') {return String(e);}
    var when = e.when === 'flow' ? 'flow' + (e.flow ? ' ' + e.flow : '') : e.when === 'member_added' ? 'member added' : 'status';
    var change = (e.from || e.to) ? ' ' + (e.from || '*') + ' → ' + (e.to || '*') : '';
    var acts = Array.isArray(e.action) ? e.action : (e.action ? [e.action] : []);
    var what = acts.join(', ') + (e.instructions ? (acts.length ? ', ' : '') + 'instructions' : '');
    var target = (e.quest || e.run) ? ' → ' + [e.quest || '(this quest)', e.run || ''].filter(Boolean).join('/') : '';
    return when + change + ': ' + (what || '(nothing)') + target;
}

function qtSumEvents(t) {
    var list = qtList(t.on_event);
    return { filled: list.length > 0, summary: qtPlural(list.length, 'event') };
}

/** An ISO-8601 duration in words: `PT2H` → `2 h`, `PT1H30M` → `1 h 30 min`, `P1D` → `1 d`. */
function qtDurationText(d) {
    var m = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(\d+(?:\.\d+)?S)?)?$/.exec(String(d || ''));
    if (!m) {return String(d || '');}
    var units = ['y', 'mo', 'w', 'd', 'h', 'min'];
    var parts = [];
    units.forEach(function(u, i) { if (m[i + 1] && parseInt(m[i + 1], 10)) {parts.push(m[i + 1] + ' ' + u);} });
    if (m[7] && parseFloat(m[7])) {parts.push(parseFloat(m[7]) + ' s');}
    return parts.join(' ') || String(d);
}

function qtShortDate(d) { var s = String(d || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(5, 10) : s; }

function qtSumDates(t) {
    var parts = [];
    if (t.due) {parts.push('due ' + qtShortDate(t.due) + (t.overdue === true ? ' (overdue)' : ''));}
    if (t.estimate) {parts.push('est. ' + qtDurationText(t.estimate));}
    if (t.completed_date) {parts.push('completed ' + qtShortDate(t.completed_date));}
    if (!parts.length && t.created) {parts.push('created ' + t.created);}
    var filled = !!(t.created || t.updated || t.due || t.completed_date || t.completed_by || t.estimate || t.author);
    return { filled: filled, summary: qtJoin(parts) };
}

function qtSumRecord(t) {
    return { filled: !!t._recordYaml, summary: 'open to see the record' };
}

// ── Section bodies that are new in the detail form ──

/** The `blocked_until` conditions with ✓ (pub.dev's latest meets it), ✗ (it does not) or ? (not known yet). */
function qtBlockedUntilMarksHtml(conditions) {
    return qtList(conditions).map(function(c) {
        var v = qtBlockedUntilVerdicts[c];
        var st = qtBlockedUntilStatuses[c];
        var mark = v === 'met' ? '✓' : v === 'open' ? '✗' : '?';
        var title = v === 'met' ? 'Met: pub.dev’s latest version satisfies it' : v === 'open' ? 'Not met yet: pub.dev’s latest version does not satisfy it' : 'Not known: ' + (st && st.reason ? st.reason : 'pub.dev was not reached (yet)');
        // The version known and the time of its check (verblock1).
        var now = st ? ' <span class="qt-bu-version">' + qtEsc(qtVersionBlockText(st).replace(/^blocked until .*? \u2014 /, '\u2014 ')) + '</span>' : '';
        return '<div class="qt-bu-line" data-qt-bu="' + qtEsc(c) + '"><span class="qt-bu-mark qt-bu-' + (v || 'unknown') + '" title="' + qtEsc(title) + '">' + mark + '</span> ' + qtEsc(c) + now + '</div>';
    }).join('');
}

function qtDepsBody(todo) {
    var isGroup = todo.status === 'group' || Array.isArray(todo.comprised_of);
    return qtFormRow('Dependencies', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;" id="qt-d-deps-wrap">' + qtRenderTodoBadges(todo.dependencies || [], 'deps') +
            '<button class="qt-edit-btn" id="qt-d-deps-add" title="Add dependency">➕</button></div>') +
        qtFormRow('Blocked By', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;" id="qt-d-blocked-wrap">' + qtRenderTodoBadges(todo.blocked_by || [], 'blocked-by') +
            '<button class="qt-edit-btn" id="qt-d-blocked-add" title="Add blocked-by">➕</button></div>') +
        qtFormRow('Blocked until', '<textarea id="qt-d-blocked-until" class="qt-short-area" placeholder="One per line: <package> >= x.y.z (or >), met once pub.dev’s latest version satisfies it" title="Publish conditions (blocked_until): the todo stays blocked until pub.dev’s latest version of each package satisfies its condition">' +
            qtEsc(qtList(todo.blocked_until).join('\n')) + '</textarea>' +
            '<div class="qt-field-error" id="qt-d-blocked-until-error"></div>' +
            '<div id="qt-d-blocked-until-marks">' + qtBlockedUntilMarksHtml(todo.blocked_until) + '</div>' +
            (qtList(todo.blocked_until).length ? '<div class="qt-bu-actions">' + qtVersionCheckButton(todo) + '</div>' : '')) +
        ((todo.blocking || []).length
            ? qtFormRow('Blocking', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;" id="qt-d-blocking-wrap" title="The todos whose Blocked By names this one; set Blocked By on those to change it">' +
                qtRenderTodoBadges(todo.blocking, 'blocking') + '</div>')
            : '') +
        qtRenderGroupRows(todo) +
        (isGroup ? qtFormRow('Phases', '<textarea id="qt-d-phases" placeholder="One line per phase: its members, comma-separated (as in Members); empty: one phase" title="Every member in exactly one phase; a member depends only on members of earlier phases">' + qtEsc(qtPhasesText(todo.phases)) + '</textarea>') : '');
}

function qtRemindersBody(todo) {
    var target = String(todo.remind_target || '');
    var slash = target.indexOf('/');
    var tQuest = slash > 0 ? target.slice(0, slash) : target;
    var tRun = slash > 0 ? target.slice(slash + 1) : '';
    var quests = qtQuestList.filter(function(q) { return q && q.indexOf('__') !== 0; });
    if (tQuest && quests.indexOf(tQuest) < 0) {quests = quests.concat([tQuest]);}
    var questOpts = '<option value="">(none)</option>' + quests.map(function(q) {
        return '<option value="' + qtEsc(q) + '"' + (q === tQuest ? ' selected' : '') + '>' + qtEsc(q) + '</option>';
    }).join('');
    return qtRemindSection(todo) +
        '<div class="qt-inline-row">' +
        qtFormRow('Target quest', '<select id="qt-d-remind-quest" title="remind_target: a reminder is also delivered as the prompt below to this quest and run; (none): only to you">' + questOpts + '</select>') +
        qtFormRow('Target run', '<input id="qt-d-remind-run" placeholder="default" value="' + qtEsc(tRun) + '" title="The run of the target quest (empty: default)">') +
        '</div>' +
        qtFormRow('Target prompt', '<textarea id="qt-d-remind-prompt" class="qt-short-area" placeholder="remind_prompt: the prompt a reminder delivers to the target quest and run">' + qtEsc(todo.remind_prompt || '') + '</textarea>') +
        qtRemindersSection(todo) +
        (todo.due_reminded ? qtFormRow('Due reminder', '<input readonly class="qt-readonly" value="' + qtEsc('sent ' + qtMomentText(todo.due_reminded, false)) + '" title="The one reminder for the due date went out (due_reminded); a new due date gets its own">') : '');
}

function qtGuidanceBody(todo) {
    return qtTodoAspectRow(todo, todo.role || '') +
        qtChatVarsSection(todo) +
        qtFormRow('Guidelines text', '<textarea id="qt-d-guidelines-text" placeholder="A Markdown guideline sent after the aspect guidelines">' + qtEsc(todo.guidelines_text || '') + '</textarea>');
}

function qtScopeBody(todo) {
    return qtScopeBodyHtml(qtFormScope) +
        qtFormRow('Resources', '<textarea id="qt-d-resources" placeholder="One per line: git://<server>/<owner>/<repository>[@<branch>][#<path>], git-release://…, named://<name>" title="What the todo claims beside its packages, in the resource notation; an older form is written in the notation, a short form is refused">' + qtEsc((todo.resources || []).join('\n')) + '</textarea>' +
            '<div class="qt-field-error" id="qt-d-resources-error"></div>') +
        qtFormRow('Group claims', '<span class="qt-claims">' +
            '<label title="claim_hold: the queue holds this todo’s claims for its group across the following stages of the same walk item, until a claim_free todo is completed or the item ends"><input type="checkbox" id="qt-d-claim-hold"' + (todo.claim_hold === true ? ' checked' : '') + '> hold for the group</label>' +
            '<label title="claim_free: when this todo is completed, the queue releases everything its group holds"><input type="checkbox" id="qt-d-claim-free"' + (todo.claim_free === true ? ' checked' : '') + '> free when completed</label></span>') +
        qtGroupLeasesRow(todo);
}

/**
 * A group todo's leases (rmcfollow21): `leases: whole-group` (the group holds every member's resources from its first
 * member to its last; unset, each member's while it runs) and `ordered` (its walk or loop never runs a later member
 * ahead of one waiting for a lease). Only for a group todo.
 */
function qtGroupLeasesRow(todo) {
    if (!qtIsGroupTodo(todo)) { return ''; }
    return qtFormRow('Group leases', '<span class="qt-claims">' +
        '<label title="leases: whole-group — the group holds every member’s resources from its first member to its last; unset, each member’s while it runs"><input type="checkbox" id="qt-d-leases-whole"' + (todo.leases === 'whole-group' ? ' checked' : '') + '> hold the whole group</label>' +
        '<label title="ordered — the walk or loop never runs a later member ahead of one that waits for a lease another run holds"><input type="checkbox" id="qt-d-ordered"' + (todo.ordered === true ? ' checked' : '') + '> ordered (never skip ahead)</label></span>');
}

function qtReadOnlyRow(label, value, title) {
    return qtFormRow(label, '<input readonly class="qt-readonly" value="' + qtEsc(value) + '"' + (title ? ' title="' + qtEsc(title) + '"' : '') + '>');
}

function qtLinksBody(todo) {
    var rows = '';
    var spec = todo.spec && typeof todo.spec === 'object' ? todo.spec : null;
    if (spec) {
        var title = 'Written by tom_specs; read-only here';
        if (spec.provider) {rows += qtReadOnlyRow('Spec provider', spec.provider, title);}
        if (spec.form) {rows += qtReadOnlyRow('Spec form', spec.form, title);}
        if (spec.interface) {rows += qtReadOnlyRow('Spec interface', spec.interface, title);}
        if (qtList(spec.changeItems).length) {rows += qtReadOnlyRow('Spec change items', spec.changeItems.join(', '), title);}
    }
    var issue = todo.issue && typeof todo.issue === 'object' ? todo.issue : null;
    if (issue) {
        var rep = issue.report || {};
        var where = rep.repo ? rep.repo + (rep.number ? '#' + rep.number : '') : (rep.number ? '#' + rep.number : '');
        rows += qtReadOnlyRow('Issue', qtJoin([where, issue.severity, rep.url]) || '(issue)', 'The issue extension (issue); its lifecycle runs in Processes');
    }
    if (todo.origin_correlation_id) {rows += qtReadOnlyRow('Origin correlation id', todo.origin_correlation_id, 'The issue link of a todo raised from an issue: the origin’s correlation id');}
    if (todo.internal_correlation_id) {rows += qtReadOnlyRow('Internal correlation id', todo.internal_correlation_id);}
    return qtRefsBodyHtml(qtFormRefs) + rows;
}

function qtEventsBody(todo) {
    return '<div class="qt-events" title="on_event: what the todo reacts to besides its completion; written by the release tools, read-only here">' +
        qtList(todo.on_event).map(function(e) { return '<div class="qt-event-line">' + qtEsc(qtEventLine(e)) + '</div>'; }).join('') + '</div>';
}

function qtRecordBody(todo) {
    return '<pre class="qt-record-yaml" title="The whole record as stored; read-only">' + qtEsc(todo._recordYaml || '') + '</pre>';
}

/** Check the Blocked until lines; a bad one is named and nothing is saved. */
function qtBlockedUntilError(lines) {
    var bad = lines.filter(function(l) { return !/^\s*[a-z0-9_]+\s*(>=|>)\s*\d+\.\d+\.\d+\s*$/.test(l); });
    return bad.length ? bad.map(function(l) { return '"' + l + '"'; }).join(', ') + ': each line is <package> >= x.y.z (or >)' : '';
}

/** Check an estimate: an ISO-8601 duration (`PT2H`, `PT1H30M`, `P1D`). */
function qtEstimateError(v) {
    if (!v) {return '';}
    return /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/.test(v) ? '' : '"' + v + '" is no ISO-8601 duration (e.g. PT2H, PT1H30M, P1D)';
}

/** Wire the new fields (each saves through the auto-save; a value the schema refuses is named and not saved). */
function qtWireNewDetailFields() {
    var bu = document.getElementById('qt-d-blocked-until');
    if (bu) {bu.addEventListener('change', function() {
        var lines = bu.value.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
        var err = qtBlockedUntilError(lines);
        document.getElementById('qt-d-blocked-until-error').textContent = err;
        if (err) {return;}
        document.getElementById('qt-d-blocked-until-marks').innerHTML = qtBlockedUntilMarksHtml(lines);
        qtAutoSave();
    });}
    var est = document.getElementById('qt-d-estimate');
    if (est) {est.addEventListener('change', function() {
        var err = qtEstimateError(est.value.trim());
        document.getElementById('qt-d-estimate-error').textContent = err;
        if (!err) {qtAutoSave();}
    });}
    ['qt-d-remind-quest', 'qt-d-remind-run', 'qt-d-remind-prompt', 'qt-d-claim-hold', 'qt-d-claim-free', 'qt-d-leases-whole', 'qt-d-ordered'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) {el.addEventListener('change', qtAutoSave);}
    });
}

/**
 * The new fields as the form sends them (absent where the form has no such field): `blocked_until` (null when
 * empty), `remind_target` (`<quest>/<run>`, '' clears it), `remind_prompt`, `claim_hold` / `claim_free`, a group's
 * `leases` (`whole-group`, '' clears it; a stored `per-member` is kept while unchecked) and `ordered`, `estimate`.
 */
function qtReadNewDetailFields() {
    var el = function(id) { return document.getElementById(id); };
    var out = {};
    if (el('qt-d-blocked-until')) {
        var lines = el('qt-d-blocked-until').value.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
        out.blocked_until = lines.length ? lines : null;
    }
    if (el('qt-d-remind-quest')) {
        var quest = el('qt-d-remind-quest').value.trim();
        out.remind_target = quest ? quest + '/' + (el('qt-d-remind-run').value.trim() || 'default') : '';
    }
    if (el('qt-d-remind-prompt')) {out.remind_prompt = el('qt-d-remind-prompt').value;}
    if (el('qt-d-claim-hold')) {out.claim_hold = el('qt-d-claim-hold').checked;}
    if (el('qt-d-claim-free')) {out.claim_free = el('qt-d-claim-free').checked;}
    if (el('qt-d-leases-whole')) {
        out.leases = el('qt-d-leases-whole').checked ? 'whole-group' : (qtDetailTodo && qtDetailTodo.leases === 'per-member' ? 'per-member' : '');
    }
    if (el('qt-d-ordered')) {out.ordered = el('qt-d-ordered').checked;}
    if (el('qt-d-estimate')) {out.estimate = el('qt-d-estimate').value.trim();}
    return out;
}

/** The host's pub.dev verdicts for the shown todo's `blocked_until`: the marks and the Dependencies summary. */
function qtApplyBlockedUntilVerdicts(msg) {
    if (!qtDetailTodo || msg.todoId !== qtDetailTodo.id) {return;}
    qtBlockedUntilVerdicts = msg.verdicts || {};
    qtBlockedUntilStatuses = {};
    (Array.isArray(msg.statuses) ? msg.statuses : []).forEach(function(st) { if (st && st.condition) { qtBlockedUntilStatuses[st.condition] = st; } });
    var remote = document.getElementById('qt-remote-blocked-until');
    if (remote) { remote.innerHTML = qtRemoteBlockedUntilLines(qtDetailTodo); }
    var marks = document.getElementById('qt-d-blocked-until-marks');
    var bu = document.getElementById('qt-d-blocked-until');
    if (marks && bu) {marks.innerHTML = qtBlockedUntilMarksHtml(bu.value.split('\n').map(function(l) { return l.trim(); }).filter(Boolean));}
    qtRefreshSectionSummary('deps');
}

function qtRenderDetail(todo) {
    if (qtViewConfig.remote) { qtRenderRemoteDetail(todo); return; }
    // The same todo rendered again (todoedit1): what the user is working on survives it. Another todo: the shown
    // one's pending save goes out first, and the new form starts clean.
    var nextKey = todo ? (todo._resolvedQuestId || '') + '\u0000' + todo.id : '';
    var kept = null;
    if (nextKey && nextKey === qtFormTodoKey && qtDetailTodo) {
        kept = qtCaptureFormState();
    } else {
        if (qtAutoSaveTimer) { qtFlushAutoSave(); }
        qtDirtyFields = {};
        qtEditedFields = {};
    }
    qtFormTodoKey = nextKey;
    qtDetailTodo = todo;
    var pane = document.getElementById('qt-detail-pane');
    if (!pane) return;
    if (!todo) { pane.innerHTML = '<div class="qt-empty-detail">Select a todo to view details</div>'; return; }
    // A reference entry: its record, read-only; the entry can only be removed (tom_todo_model 7).
    if (todo._pointer) { qtRenderPointerDetail(todo); return; }
    qtRequestReleaseChoices(qtDetailQuestId());

    if (kept && kept.unsaved) {
        // Unsaved edits of the lists (tags, scope, references, decisions) are the user's: kept over the disk's.
        qtFormTags = kept.tags;
        qtFormScope = kept.scope;
        qtFormRefs = kept.refs;
        qtFormDecisions = kept.decisions;
    } else {
        qtFormTags = (todo.tags || []).slice();
        qtFormScope = todo.scope ? JSON.parse(JSON.stringify(todo.scope)) : null;
        qtFormRefs = todo.references ? JSON.parse(JSON.stringify(todo.references)) : [];
        qtFormDecisions = todo.decisions ? JSON.parse(JSON.stringify(todo.decisions)) : [];
    }
    // Start collapsed — the point of the summary is to scan the list at a glance; the same todo keeps what was open.
    qtDecisionOpen = qtFormDecisions.map(function(_d, i) { return !!(kept && kept.decisionOpen[i]); });

    qtBlockedUntilVerdicts = {};
    qtBlockedUntilStatuses = {};

    pane.innerHTML = '<div class="qt-detail-form">' +
        qtFormRow('ID', '<span class="qt-id-row"><input id="qt-d-id" value="' + qtEsc(todo.id) + '" readonly class="qt-readonly">' + qtIdEditButton(todo) + '</span>') +
        qtFormRow('Title', qtTitleField(todo.title || '')) +
        qtFormRow('Description' + qtMdButtons('desc', 'Description'), '<textarea id="qt-d-desc" data-completion="on">' + qtEsc(todo.description || '') + '</textarea>') +
        '<div class="qt-inline-row">' +
        qtFormRow('Status', '<select id="qt-d-status">' + qtStatusOptions(todo.status) + '</select>' + qtDecisionChip({
            status: todo.status,
            open_decisions: (todo.decisions || []).filter(function(d) { return !(d && typeof d.decision === 'string' && d.decision.trim()); })
                .map(function(d) { return d && d.summary ? String(d.summary) : '(a decision)'; }),
        })) +
        qtFormRow('Priority', '<select id="qt-d-priority">' + qtPriorityOptions(todo.priority) + '</select>') +
        qtFormRow('Role', '<select id="qt-d-role" title="' + qtEsc(QT_ROLE_TITLE) + '">' + qtRoleOptions(todo.role) + '</select>') +
        qtFormRow('Profile', '<select id="qt-d-profile" title="' + qtEsc(QT_PROFILE_TITLE) + '">' + qtProfileOptions(todo.profile) + '</select>') +
        '</div>' +
        qtTodoButtonsRow(todo) +
        qtUserActionRow(todo.user_action === true, true) +
        qtFormRow('Tags', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">' +
            '<div class="qt-tag-chips" id="qt-d-tags">' + qtRenderTagChipsHtml(qtFormTags) + '</div>' +
            '<input class="qt-tag-input" id="qt-d-tag-input" placeholder="Add tag...">' +
            '<button class="qt-edit-btn" id="qt-d-tag-picker-btn" title="Pick from existing tags">🏷️</button></div>') +
        qtFormRow('Notes' + qtMdButtons('notes', 'Notes'), '<textarea id="qt-d-notes" data-completion="on">' + qtEsc(todo.notes || '') + '</textarea>') +
        qtSection('decisions', 'Decisions', todo, { body: qtDecisionsBodyHtml(), buttons: '<button class="qt-edit-btn" id="qt-decision-add-btn" title="Add decision">\u2795</button>' }) +
        qtSection('work', 'Work analysis', todo, { body: '<textarea id="qt-d-work-analysis" placeholder="How the todo is done (Markdown); the description says what, the notes how it went">' + qtEsc(todo.work_analysis || '') + '</textarea>' }) +
        qtSection('deps', 'Dependencies', todo, { body: qtDepsBody(todo) }) +
        qtNextActionRow(todo) +
        qtSection('repeat', 'Repeat', todo, { body: qtRepeatSection(todo) }) +
        qtSection('reminders', 'Reminders', todo, { body: qtRemindersBody(todo) }) +
        qtSection('guidance', 'Guidelines & variables', todo, { body: qtGuidanceBody(todo) }) +
        qtSection('scope', 'Scope & resources', todo, { body: qtScopeBody(todo), buttons: '<button class="qt-edit-btn" id="qt-scope-edit-btn" title="Edit scope">✏️</button>' }) +
        qtSection('links', 'Links', todo, { body: qtLinksBody(todo), buttons: qtRefAddButton() }) +
        qtReleaseSection(todo) +
        qtProcessesSection(todo) +
        qtBodySection(todo) +
        qtOnDoneSection(todo) +
        qtSection('events', 'Events', todo, { body: qtEventsBody(todo) }) +
        qtRenderDatesSection(todo) +
        qtSection('record', 'All fields (YAML)', todo, { body: qtRecordBody(todo) }) +
        '<div class="qt-form-actions">' +
        '<button class="icon-btn" id="qt-btn-delete" style="color:var(--vscode-errorForeground);">🗑️ Delete</button>' +
        '</div></div>';

    qtWireTitleField();
    ['qt-d-title','qt-d-desc','qt-d-notes','qt-d-work-analysis'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('input', qtAutoSave);
    });

    document.getElementById('qt-d-priority').addEventListener('change', qtAutoSave);
    document.getElementById('qt-d-role').addEventListener('change', function() {
        qtAutoSave();
        // The role's own guideline choices count in the todo's effective selection.
        qtRefreshTodoAspectRow();
    });
    qtWireTodoAspectButton();
    document.getElementById('qt-d-profile').addEventListener('change', qtAutoSave);
    qtWireChatVars(qtAutoSave);
    document.getElementById('qt-d-user-action').addEventListener('change', qtAutoSave);
    qtAttachOnDoneHandlers(todo);
    qtWireReleaseSection();
    qtRepeatFormSync();
    // A rule is saved once it is complete (a weekly rule needs a weekday).
    ['rp', 'rm'].forEach(function(k) {
        document.getElementById('qt-' + k).addEventListener('change', function() {
            // The add row of the Reminders section is not part of a rule.
            var r = qtReadRuleForm(k);
            if (r && r.rule === 'weekly' && (!r.weekdays || r.weekdays.length === 0)) return;
            qtAutoSave();
        });
    });
    qtAttachRemindersHandlers();
    qtWireNewDetailFields();
    document.getElementById('qt-btn-delete').addEventListener('click', function() {
        var delQuestId = (todo._resolvedQuestId) || qtCurrentQuestId;
        vscode.postMessage({ type: 'qtDeleteTodo', questId: delQuestId, todoId: todo.id, sourceFile: todo._sourceFile });
    });

    document.getElementById('qt-d-tag-input').addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && this.value.trim()) {
            qtFormTags.push(this.value.trim());
            this.value = '';
            qtRefreshTagChips();
            qtAutoSave();
        }
    });
    document.getElementById('qt-d-tag-picker-btn').addEventListener('click', function() { qtShowTagPicker(); });

    document.getElementById('qt-d-status').addEventListener('change', function() {
        var newStatus = this.value;
        var sel = this;
        var cdInput = document.getElementById('qt-d-completed-date');
        var cbInput = document.getElementById('qt-d-completed-by');
        if (newStatus === 'completed' || newStatus === 'cancelled') {
            var prev = (qtDetailTodo && qtDetailTodo.status) ? qtDetailTodo.status : 'not-started';
            sel.value = prev;
            qtPendingStatusChange = { status: newStatus, previous: prev };
            vscode.postMessage({ type: 'qtConfirmStatusUpdate', status: newStatus });
            return;
        }
        // A group's members row shows once the status is `group`.
        var membersRow = document.getElementById('qt-d-members-row');
        if (membersRow && newStatus === 'group') { membersRow.style.display = ''; qtOpenSection('deps'); }
        // Any non-terminal status clears completion metadata
        if (cdInput) cdInput.value = '';
        if (cbInput) cbInput.value = '';
        if (qtDetailTodo) qtDetailTodo.status = newStatus;
        qtAutoSave();
        qtUpdateArchiveButtons();
    });

    qtAttachTodoBadgeHandlers('blocked-by');
    qtAttachTodoBadgeHandlers('deps');
    qtAttachTodoBadgeHandlers('blocking');
    qtAttachTodoBadgeHandlers('comprised-of');
    qtAttachTodoBadgeHandlers('part-of');
    var memberToolbar = document.getElementById('qt-d-member-toolbar');
    if (memberToolbar) {
        memberToolbar.querySelectorAll('.qt-member-order-btn').forEach(function(btn) {
            btn.addEventListener('click', function() { qtPostMemberOrder(btn); });
        });
    }
    document.getElementById('qt-d-comprised-add').addEventListener('click', function() { qtShowTodoPicker('comprised-of'); });
    var groupQueueBtn = document.getElementById('qt-d-group-queue');
    if (groupQueueBtn) { groupQueueBtn.addEventListener('click', function() { qtPauseButton(groupQueueBtn); qtQueueTodoGroup(todo.id); }); }
    document.getElementById('qt-d-blocked-add').addEventListener('click', function() { qtShowTodoPicker('blocked-by'); });
    document.getElementById('qt-d-deps-add').addEventListener('click', function() { qtShowTodoPicker('deps'); });

    qtAttachTagRemoveHandlers();
    qtAttachSectionHandlers();
    qtAttachDecisionHandlers();
    qtAttachScopeFileHandlers();
    qtAttachRefHandlers();

    var pathsToCheck = [];
    (qtFormScope && qtFormScope.files ? qtFormScope.files : []).forEach(function(p) { pathsToCheck.push(p); });
    qtFormRefs.forEach(function(r) { if (r.path) pathsToCheck.push(r.path); });
    qtRequestPathExtAppAvailability(pathsToCheck);

    vscode.postMessage({ type: 'qtCheckExtApp', questId: qtCurrentQuestId, file: qtCurrentFile });
    if (todo._retired) qtMakeDetailReadOnly(todo);
    if (kept) { qtRestoreFormState(kept); }
}

/**
 * An archived or deleted todo's detail (vscimpb137): read-only, marked as such, with one action,
 * Restore. Every field and button of the form is disabled; links and the Markdown views still open.
 */
function qtMakeDetailReadOnly(todo) {
    var pane = document.getElementById('qt-detail-pane');
    var form = pane && pane.querySelector('.qt-detail-form');
    if (!form) return;
    form.classList.add('retired');
    form.querySelectorAll('input, textarea, select, button').forEach(function(el) {
        if (el.classList.contains('qt-md-btn') || el.closest('.qt-md-btns')) return;
        el.disabled = true;
    });
    var banner = document.createElement('div');
    banner.className = 'qt-retired-banner';
    banner.innerHTML = '<span class="codicon codicon-' + (todo._retired === 'archived' ? 'archive' : 'trash') + '"></span>' +
        '<span>' + (todo._retired === 'archived' ? 'Archived' : 'Deleted') + ' todo \u2014 read-only.</span>' +
        '<button type="button" class="qt-restore-btn" data-qt-restore="' + qtEsc(todo.id) + '" title="Restore: back into the live file it came from">↩️ Restore</button>';
    form.insertBefore(banner, form.firstChild);
    banner.querySelector('.qt-restore-btn').addEventListener('click', function() {
        // The detail's own todo: its quest and file, not the first row of the list with its id.
        if (qtScopeMulti && !qtTodoByKey(qtDetailKey())) {
            vscode.postMessage({ type: 'qtRestoreTodo', questId: qtDetailQuestId(), todoId: todo.id, sourceFile: todo._sourceFile || undefined });
            return;
        }
        qtRestoreTodo(qtScopeMulti ? qtDetailKey() : todo.id);
    });
}

// ── Todo badge rendering for blocked-by / dependencies ──
/**
 * The todo-id badge lists of the detail form, by category: the field they
 * edit, their wrapper and add button. `blocking` and `part-of` are read-only
 * (derived from the others' blocked_by / comprised_of); `comprised-of` (a
 * group's members) keeps its order and can be reordered (vscimpb126).
 */
var QT_BADGE_CATS = {
    'blocked-by': { field: 'blocked_by', wrap: 'qt-d-blocked-wrap', add: 'qt-d-blocked-add', addTitle: 'Add blocked-by', pickTitle: 'Blocked By' },
    'deps': { field: 'dependencies', wrap: 'qt-d-deps-wrap', add: 'qt-d-deps-add', addTitle: 'Add dependency', pickTitle: 'Dependencies' },
    'comprised-of': { field: 'comprised_of', wrap: 'qt-d-comprised-wrap', add: 'qt-d-comprised-add', addTitle: 'Add member', pickTitle: 'Members', ordered: true },
    'blocking': { wrap: 'qt-d-blocking-wrap', readOnly: true },
    'part-of': { wrap: 'qt-d-partof-wrap', readOnly: true },
};

/** A group member's title and status from the detail payload (`group_members`), for its badge. */
function qtMemberInfo(ref) {
    var members = qtDetailTodo && Array.isArray(qtDetailTodo.group_members) ? qtDetailTodo.group_members : [];
    for (var i = 0; i < members.length; i++) { if (members[i].ref === ref) return members[i]; }
    var local = qtTodos.filter(function(t) { return t.id === ref; })[0];
    return local ? { ref: ref, title: local.title, status: local.status, found: true } : null;
}

/** Badges of todo ids; read-only categories have no remove button, `comprised-of` badges carry ◀ ▶ to reorder. */
function qtRenderTodoBadges(ids, category) {
    var cat = QT_BADGE_CATS[category] || {};
    return ids.map(function(id, idx) {
        var info = category === 'comprised-of' ? qtMemberInfo(id) : null;
        var title = 'Navigate to ' + id + (info && info.title ? ' \u2014 ' + info.title : '') + (info && info.status ? ' (' + info.status + ')' : '');
        return '<span class="qt-todo-badge" data-qt-badge-cat="' + category + '" data-qt-badge-id="' + qtEsc(id) + '" title="' + qtEsc(title) + '">' +
            (info ? '<span class="qt-badge-status">' + qtStatusIcon(info.status) + '</span>' : '') +
            qtEsc(id) +
            (category === 'comprised-of' && qtDetailTodo ? qtMemberMoveButtons(qtDetailTodo, id) : '') +
            (cat.ordered && idx > 0 ? '<span class="qt-badge-move" data-qt-badge-cat="' + category + '" data-qt-badge-id="' + qtEsc(id) + '" data-qt-move-dir="-1" title="Move up">\u25c0</span>' : '') +
            (cat.ordered && idx < ids.length - 1 ? '<span class="qt-badge-move" data-qt-badge-cat="' + category + '" data-qt-badge-id="' + qtEsc(id) + '" data-qt-move-dir="1" title="Move down">\u25b6</span>' : '') +
            (cat.readOnly ? '' : '<span class="qt-badge-remove" data-qt-badge-cat="' + category + '" data-qt-badge-id="' + qtEsc(id) + '">\u00d7</span>') +
            '</span>';
    }).join('');
}

/** Render a category's badges and its add button again, with their handlers. */
function qtRefreshTodoBadges(category) {
    var cat = QT_BADGE_CATS[category];
    var wrap = cat ? document.getElementById(cat.wrap) : null;
    if (!wrap || !qtDetailTodo) return;
    var arr = qtDetailTodo[cat.field] || [];
    wrap.innerHTML = qtRenderTodoBadges(arr, category) +
        (cat.readOnly ? '' : '<button class="qt-edit-btn" id="' + cat.add + '" title="' + cat.addTitle + '">\u2795</button>');
    qtAttachTodoBadgeHandlers(category);
    if (!cat.readOnly) { document.getElementById(cat.add).addEventListener('click', function() { qtShowTodoPicker(category); }); }
}

function qtAttachTodoBadgeHandlers(category) {
    var cat = QT_BADGE_CATS[category];
    var wrap = cat ? document.getElementById(cat.wrap) : null;
    if (!wrap) return;
    wrap.querySelectorAll('.qt-todo-badge[data-qt-badge-cat="' + category + '"]').forEach(function(badge) {
        badge.addEventListener('click', function(e) {
            if (e.target.closest('.qt-badge-remove') || e.target.closest('.qt-badge-move') || e.target.closest('.qt-member-order-btn')) { return; }
            qtGoToTodoRef(badge.dataset.qtBadgeId || '');
        });
    });
    wrap.querySelectorAll('.qt-badge-remove[data-qt-badge-cat="' + category + '"]').forEach(function(rm) {
        rm.addEventListener('click', function(e) {
            e.stopPropagation();
            var arr = qtDetailTodo[cat.field] || [];
            var idx = arr.indexOf(rm.dataset.qtBadgeId);
            if (idx >= 0) arr.splice(idx, 1);
            qtDetailTodo[cat.field] = arr;
            qtRefreshTodoBadges(category);
            qtAutoSave();
        });
    });
    wrap.querySelectorAll('.qt-member-order-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            qtPostMemberOrder(btn);
        });
    });
    wrap.querySelectorAll('.qt-badge-move[data-qt-badge-cat="' + category + '"]').forEach(function(mv) {
        mv.addEventListener('click', function(e) {
            e.stopPropagation();
            var arr = (qtDetailTodo[cat.field] || []).slice();
            var idx = arr.indexOf(mv.dataset.qtBadgeId);
            var to = idx + Number(mv.dataset.qtMoveDir || 0);
            if (idx < 0 || to < 0 || to >= arr.length) return;
            arr.splice(to, 0, arr.splice(idx, 1)[0]);
            qtDetailTodo[cat.field] = arr;
            qtRefreshTodoBadges(category);
            qtAutoSave();
        });
    });
}

function qtShowTodoPicker(category) {
    qtClosePopup();
    window._qtTodoPickerCategory = category;
    qtShowPopup('<h4>Loading todos...</h4>');
    var currentQuest = qtCurrentQuestId;
    var pickerScope = 'local';
    if (!currentQuest || currentQuest === '__all_quests__' || currentQuest === '__all_workspace__') {
        pickerScope = 'workspace';
    }
    vscode.postMessage({ type: 'qtGetTodosForPicker', source: pickerScope, questId: currentQuest });
    qtTagPickerCallback = null; // reuse mechanism
}

function qtRenderTodoPickerPopup(allTodos, category) {
    var field = QT_BADGE_CATS[category].field;
    var current = (qtDetailTodo && qtDetailTodo[field]) || [];
    var currentSet = {};
    current.forEach(function(id) { currentSet[id] = true; });
    var filtered = allTodos.filter(function(t) {
        if (!qtDetailTodo) return true;
        var ownRefs = [qtDetailTodo.id, (qtCurrentQuestId ? (qtCurrentQuestId + '/' + qtDetailTodo.id) : '')];
        return ownRefs.indexOf(t.ref || t.id) === -1;
    });
    var questSel = document.getElementById('qt-quest-select');
    var questOptions = [];
    // If main quest select is hidden (session/workspace mode), use cached quest list
    if (questSel && questSel.style.display !== 'none') {
        questSel.querySelectorAll('option').forEach(function(o) {
            var v = o.value;
            if (!v || v.indexOf('__') === 0) return;
            questOptions.push('<option value="' + qtEsc(v) + '">' + qtEsc(v) + '</option>');
        });
    } else if (window._qtPickerQuestList) {
        window._qtPickerQuestList.forEach(function(q) {
            questOptions.push('<option value="' + qtEsc(q) + '">' + qtEsc(q) + '</option>');
        });
    }
    var html = '<h4>Select ' + QT_BADGE_CATS[category].pickTitle + '</h4>' +
        '<div class="qt-inline-row" style="margin-bottom:6px;">' +
        '<select id="qt-tp-source" style="flex:1;">' +
        '<option value="local">Local todos (current quest)</option>' +
        '<option value="quest">Quest todos (select quest)</option>' +
        '<option value="workspace">Workspace todos</option>' +
        '</select>' +
        '<select id="qt-tp-quest" style="flex:1;display:none;">' + questOptions.join('') + '</select>' +
        '</div>' +
        '<input id="qt-tp-filter" placeholder="Filter todos..." style="width:100%;margin-bottom:6px;">' +
        '<div class="qt-tag-picker-list" id="qt-todo-picker-list" style="max-height:250px;overflow-y:auto;">';
    filtered.forEach(function(t) {
        var refId = t.ref || t.id;
        var checked = currentSet[refId];
        html += '<div class="qt-tag-picker-item" data-qt-pick-tag="' + qtEsc(refId) + '">' +
            '<input type="checkbox"' + (checked ? ' checked' : '') + '> ' +
            '<span style="font-weight:600;">' + qtEsc(refId) + '</span> — ' + qtEsc(t.title || '') + '</div>';
    });
    html += '</div><div class="qt-popup-actions">' +
        '<button class="primary" id="qt-tp-ok">OK</button>' +
        '<button class="icon-btn" id="qt-tp-cancel">Cancel</button></div>';
    qtShowPopup(html);
    var sourceEl = document.getElementById('qt-tp-source');
    var questPickEl = document.getElementById('qt-tp-quest');
    var refreshPickerData = function() {
        var source = sourceEl ? sourceEl.value : 'local';
        var questId = source === 'quest' && questPickEl ? questPickEl.value : qtCurrentQuestId;
        if (questPickEl) questPickEl.style.display = source === 'quest' ? '' : 'none';
        vscode.postMessage({ type: 'qtGetTodosForPicker', source: source, questId: questId });
    };
    if (sourceEl) {
        // Default to 'local' for regular quests and session mode, 'workspace' for __all_workspace__/__all_quests__
        var isSessionOrReal = qtCurrentQuestId && (qtCurrentQuestId === '__session__' || qtCurrentQuestId.indexOf('__') !== 0);
        sourceEl.value = isSessionOrReal ? 'local' : 'workspace';
        sourceEl.addEventListener('change', refreshPickerData);
    }
    if (questPickEl) {
        if (qtCurrentQuestId && qtCurrentQuestId.indexOf('__') !== 0) questPickEl.value = qtCurrentQuestId;
        questPickEl.addEventListener('change', refreshPickerData);
    }
    // Filter
    document.getElementById('qt-tp-filter').addEventListener('input', function() {
        var q = this.value.toLowerCase();
        document.querySelectorAll('#qt-todo-picker-list .qt-tag-picker-item').forEach(function(item) {
            item.style.display = (item.dataset.qtPickTag || '').toLowerCase().indexOf(q) >= 0 || item.textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
        });
    });
    qtAttachTagPickerItemHandlers();
    document.getElementById('qt-tp-ok').addEventListener('click', function() {
        var selected = [];
        document.querySelectorAll('#qt-todo-picker-list .qt-tag-picker-item').forEach(function(item) {
            var cb = item.querySelector('input[type="checkbox"]');
            if (cb && cb.checked) selected.push(item.dataset.qtPickTag);
        });
        var merged = (qtDetailTodo && qtDetailTodo[field]) ? qtDetailTodo[field].slice() : [];
        selected.forEach(function(id) {
            if (merged.indexOf(id) < 0) merged.push(id);
        });
        if (qtDetailTodo) qtDetailTodo[field] = merged;
        qtClosePopup();
        window._qtTodoPickerCategory = null;
        // Re-render the badges
        qtRefreshTodoBadges(category);
        qtAutoSave();
    });
    document.getElementById('qt-tp-cancel').addEventListener('click', function() {
        window._qtTodoPickerCategory = null;
        qtClosePopup();
    });
}

function qtUpdateTodoPickerList(allTodos, category) {
    var list = document.getElementById('qt-todo-picker-list');
    if (!list) {
        qtRenderTodoPickerPopup(allTodos, category);
        return;
    }
    var field = QT_BADGE_CATS[category].field;
    var current = (qtDetailTodo && qtDetailTodo[field]) || [];
    var currentSet = {};
    current.forEach(function(id) { currentSet[id] = true; });
    var filtered = allTodos.filter(function(t) {
        if (!qtDetailTodo) return true;
        var ownRefs = [qtDetailTodo.id, (qtCurrentQuestId ? (qtCurrentQuestId + '/' + qtDetailTodo.id) : '')];
        return ownRefs.indexOf(t.ref || t.id) === -1;
    });
    list.innerHTML = filtered.map(function(t) {
        var refId = t.ref || t.id;
        var checked = currentSet[refId];
        return '<div class="qt-tag-picker-item" data-qt-pick-tag="' + qtEsc(refId) + '">' +
            '<input type="checkbox"' + (checked ? ' checked' : '') + '> ' +
            '<span style="font-weight:600;">' + qtEsc(refId) + '</span> — ' + qtEsc(t.title || '') + '</div>';
    }).join('');
    qtAttachTagPickerItemHandlers();
}

// ── Section renderers ──
/** The new-todo form's Scope section (the detail form's is part of Scope & resources). */
function qtRenderScopeSection(scope) {
    return '<div class="qt-section-header" data-qt-section="scope">' +
        '<span class="codicon codicon-chevron-down"></span> Scope ' +
        '<button class="qt-edit-btn" id="qt-scope-edit-btn" title="Edit scope">✏️</button></div>' +
        '<div class="qt-section-body" data-qt-section-body="scope">' + qtScopeBodyHtml(scope) + '</div>';
}

/** The scope's summary line and its file badges, in their own container (refreshed in place). */
function qtScopeBodyHtml(scope) {
    var files = scope && scope.files ? scope.files : [];
    var filesBody = files.length
        ? '<div id="qt-scope-files-wrap" style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-top:4px;">' + qtRenderScopeFilesBadges(files) + '</div>'
        : '';
    return '<div id="qt-scope-body"><div class="qt-scope-summary">' + qtEsc(qtBuildScopeSummary(scope)) + '</div>' + filesBody + '</div>';
}

function qtBuildScopeSummary(scope) {
    var summary = '(none)';
    if (scope) {
        var parts = [];
        if (scope.projects && scope.projects.length) parts.push('projects: ' + scope.projects.join(', '));
        if (scope.module) parts.push('module: ' + scope.module);
        if (scope.area) parts.push('area: ' + scope.area);
        if (scope.files && scope.files.length) parts.push(scope.files.length + ' file(s)');
        if (parts.length) summary = parts.join(', ');
    }
    return summary;
}

function qtRenderScopeFilesBadges(files) {
    return files.map(function(filePath) {
        var extBtn = qtPathExtAppAvailability[filePath] ? '<span class="qt-file-badge-ext" data-qt-file-ext="' + qtEsc(filePath) + '" title="Open in external app">🖥️</span>' : '';
        return '<span class="qt-file-badge" data-qt-file-path="' + qtEsc(filePath) + '" title="Open in editor">' +
            extBtn +
            '<span class="qt-file-badge-name">' + qtEsc(filePath) + '</span>' +
            '<span class="qt-file-badge-rm" data-qt-file-rm="' + qtEsc(filePath) + '" title="Remove">×</span>' +
            '</span>';
    }).join('');
}

function qtAttachScopeFileHandlers() {
    var wrap = document.getElementById('qt-scope-files-wrap');
    if (!wrap) return;
    wrap.querySelectorAll('.qt-file-badge').forEach(function(badge) {
        badge.addEventListener('click', function(e) {
            if (e.target.closest('.qt-file-badge-rm') || e.target.closest('.qt-file-badge-ext')) return;
            var p = badge.dataset.qtFilePath;
            if (p) vscode.postMessage({ type: 'qtOpenInEditor', path: p });
        });
    });
    wrap.querySelectorAll('.qt-file-badge-rm').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var p = btn.dataset.qtFileRm;
            if (!qtFormScope || !qtFormScope.files || !p) return;
            qtFormScope.files = qtFormScope.files.filter(function(f) { return f !== p; });
            if (!qtFormScope.files.length) delete qtFormScope.files;
            qtRefreshScopeBody();
            qtAutoSave();
        });
    });
    wrap.querySelectorAll('.qt-file-badge-ext').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var p = btn.dataset.qtFileExt;
            if (p) vscode.postMessage({ type: 'qtOpenRefExtApp', path: p });
        });
    });
}

function qtRefreshScopeBody(skipAvailabilityRefresh) {
    var body = document.getElementById('qt-scope-body');
    if (!body) return;
    var files = (qtFormScope && qtFormScope.files) ? qtFormScope.files : [];
    body.outerHTML = qtScopeBodyHtml(qtFormScope);
    qtAttachScopeFileHandlers();
    if (!skipAvailabilityRefresh) {
        qtRequestPathExtAppAvailability(files);
    }
}

/** The new-todo form's References section (the detail form's are part of Links). */
function qtRenderRefsSection(refs) {
    return '<div class="qt-section-header" data-qt-section="refs">' +
        '<span class="codicon codicon-chevron-down"></span> References ' +
        qtRefAddButton() + '</div>' +
        '<div class="qt-section-body" data-qt-section-body="refs">' + qtRefsBodyHtml(refs) + '</div>';
}

function qtRefAddButton() { return '<button class="qt-edit-btn" id="qt-ref-add-btn" title="Add reference">➕</button>'; }

/** The references with their buttons, in their own container (refreshed in place). */
function qtRefsBodyHtml(refs) {
    var list = '<div class="qt-scope-summary">(none)</div>';
    if (refs && refs.length) {
        list = '<div class="qt-ref-list">' + refs.map(function(r, i) {
            var pathText = r.path || '';
            if (pathText && r.lines) pathText += ' [' + r.lines + ']';
            var urlText = r.url || '';
            var descLine = r.description ? '<div style="font-size:11px;font-weight:600;">' + qtEsc(r.description) + '</div>' : '';
            var pathLine = pathText ? '<div style="font-size:11px;opacity:0.7;">Path: ' + qtEsc(pathText) + '</div>' : '';
            var urlLine = urlText ? '<div style="font-size:11px;opacity:0.7;">URL: ' + qtEsc(urlText) + '</div>' : '';
            var targetLine = (pathLine || urlLine) ? (pathLine + urlLine) : '<div style="font-size:11px;opacity:0.7;">(ref)</div>';
            var openInEditorBtn = '<button class="qt-edit-btn qt-ref-open-btn" data-qt-ref-idx="' + i + '" title="Open in editor">📄</button>';
            var openInExtBtn = (r.path && qtPathExtAppAvailability[r.path]) ? '<button class="qt-edit-btn qt-ref-ext-btn" data-qt-ref-idx="' + i + '" title="Open in external app">🖥️</button>' : '';
            return '<div class="qt-ref-item">' +
                '<span class="qt-ref-text">' + (descLine || '<div style="font-size:11px;font-weight:600;">(no description)</div>') + targetLine + '</span>' +
                openInEditorBtn + openInExtBtn +
                '<button class="qt-edit-btn qt-ref-edit-btn" data-qt-ref-idx="' + i + '" title="Edit">✏️</button>' +
                '<button class="qt-edit-btn qt-ref-rm-btn" data-qt-ref-idx="' + i + '" title="Remove">🗑️</button></div>';
        }).join('') + '</div>';
    }
    return '<div id="qt-refs-body">' + list + '</div>';
}

// ── Decisions section ──
// One collapsible row per decision: collapsed shows only the summary, expanded
// shows all three fields. The user scans the list by summary, so a row without
// one would be unidentifiable — hence the `(unnamed decision)` placeholder.
function qtDecisionRowHtml(d, i) {
    var open = qtDecisionOpen[i] === true;
    var resolved = !!(d.decision && d.decision.trim());
    var summary = (d.summary && d.summary.trim()) ? d.summary : '(unnamed decision)';
    return '<div class="qt-decision-item">' +
        '<div class="qt-decision-header' + (open ? '' : ' collapsed') + '" data-qt-decision-idx="' + i + '">' +
        '<span class="codicon codicon-chevron-down"></span>' +
        '<span class="qt-decision-mark" title="' + (resolved ? 'Decided' : 'Waiting on you') + '">' + (resolved ? '\u2705' : '\u2753') + '</span>' +
        '<span class="qt-decision-summary" data-qt-decision-label="' + i + '" title="' + qtEsc(summary) + '">' + qtEsc(summary) + '</span>' +
        '<button class="qt-edit-btn qt-decision-rm-btn" data-qt-decision-idx="' + i + '" title="Remove decision">\uD83D\uDDD1\uFE0F</button></div>' +
        '<div class="qt-decision-body' + (open ? '' : ' hidden') + '" data-qt-decision-body="' + i + '">' +
        qtFormRow('Summary', '<input class="qt-decision-field" data-qt-decision-idx="' + i + '" data-qt-decision-field="summary" value="' + qtEsc(d.summary || '') + '">') +
        qtFormRow('Decision needed' + qtMdButtons('decision_needed:' + i, 'Decision needed'), '<textarea class="qt-decision-field" data-qt-decision-idx="' + i + '" data-qt-decision-field="decision_needed" data-completion="on">' + qtEsc(d.decision_needed || '') + '</textarea>') +
        qtFormRow('Decision' + qtMdButtons('decision:' + i, 'Decision'), '<textarea class="qt-decision-field" data-qt-decision-idx="' + i + '" data-qt-decision-field="decision" data-completion="on">' + qtEsc(d.decision || '') + '</textarea>') +
        '</div></div>';
}

function qtDecisionsBodyHtml() {
    if (!qtFormDecisions.length) { return '<div id="qt-decisions-body"><div class="qt-scope-summary">(none)</div></div>'; }
    return '<div id="qt-decisions-body"><div class="qt-decision-list">' + qtFormDecisions.map(qtDecisionRowHtml).join('') + '</div></div>';
}

function qtRefreshDecisionsBody() {
    var body = document.getElementById('qt-decisions-body');
    if (!body) return;
    body.outerHTML = qtDecisionsBodyHtml();
    qtAttachDecisionHandlers();
}

function qtAttachDecisionHandlers() {
    var addBtn = document.getElementById('qt-decision-add-btn');
    if (addBtn && !addBtn.dataset.qtWired) {
        addBtn.dataset.qtWired = '1';
        addBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            qtFormDecisions.push({ summary: '' });
            // A new row has nothing to show collapsed, so open it to be filled in.
            qtDecisionOpen.push(true);
            qtRefreshDecisionsBody();
            qtAutoSave();
        });
    }
    document.querySelectorAll('.qt-decision-header').forEach(function(hdr) {
        hdr.addEventListener('click', function(e) {
            if (e.target.closest('.qt-edit-btn')) return;
            var i = parseInt(hdr.dataset.qtDecisionIdx, 10);
            qtDecisionOpen[i] = !qtDecisionOpen[i];
            hdr.classList.toggle('collapsed');
            var body = document.querySelector('[data-qt-decision-body="' + i + '"]');
            if (body) body.classList.toggle('hidden');
        });
    });
    document.querySelectorAll('.qt-decision-rm-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var i = parseInt(btn.dataset.qtDecisionIdx, 10);
            qtFormDecisions.splice(i, 1);
            qtDecisionOpen.splice(i, 1);
            qtRefreshDecisionsBody();
            qtAutoSave();
        });
    });
    document.querySelectorAll('.qt-decision-field').forEach(function(el) {
        el.addEventListener('input', function() {
            var i = parseInt(el.dataset.qtDecisionIdx, 10);
            var d = qtFormDecisions[i];
            if (!d) return;
            d[el.dataset.qtDecisionField] = el.value;
            if (el.dataset.qtDecisionField === 'summary') {
                // Keep the collapsed label honest while it is being typed.
                var label = document.querySelector('[data-qt-decision-label="' + i + '"]');
                if (label) {
                    label.textContent = el.value.trim() || '(unnamed decision)';
                    label.title = label.textContent;
                }
            }
            qtAutoSave();
        });
    });
}

function qtRenderDatesSection(todo) {
    return qtSection('dates', 'Dates', todo, { body: qtDatesBody(todo) });
}

/** Created, Updated, Due, Completed, By, the estimate (an ISO-8601 duration), the author (read-only), the agent answer. */
function qtDatesBody(todo) {
    return '<div class="qt-inline-row">' +
        qtFormRow('Created', '<input type="date" id="qt-d-created-date" value="' + qtEsc(todo.created || '') + '">') +
        qtFormRow('Updated', '<input type="date" value="' + qtEsc(todo.updated || '') + '" readonly class="qt-readonly">') +
        '</div>' +
        // The target completion date (vscimpb152aa): past it, an open todo is overdue; on it, one reminder.
        '<div class="qt-inline-row">' +
        qtFormRow('Due', '<input type="date" id="qt-d-due-date" value="' + qtEsc(todo.due || '') + '"' +
            (todo.overdue === true ? ' class="qt-overdue-input" title="Overdue"' : '') + '>') +
        qtFormRow('Estimate', '<input id="qt-d-estimate" placeholder="PT2H" value="' + qtEsc(todo.estimate || '') + '" title="The effort estimate as an ISO-8601 duration: PT2H, PT1H30M, P1D">' +
            '<div class="qt-field-error" id="qt-d-estimate-error"></div>') +
        '</div>' +
        '<div class="qt-inline-row">' +
        qtFormRow('Completed', '<input type="date" id="qt-d-completed-date" value="' + qtEsc(todo.completed_date || '') + '">') +
        qtFormRow('By', '<input id="qt-d-completed-by" value="' + qtEsc(todo.completed_by || '') + '">') +
        '</div>' +
        (todo.author ? qtReadOnlyRow('Author', todo.author, 'Who created the todo; read-only') : '') +
        qtAnswerRow(todo);
}

/**
 * The agent answer of a saved todo, whatever its status: the two markdown
 * preview buttons. The host finds the newest answer in the quest's session
 * trails that reported the todo (TODO=<ref>, a chat send or a queue run),
 * else the stored `last_answer` of a todo walk. Never editable.
 */
function qtAnswerRow(todo) {
    if (!todo) return '';
    return '<div class="qt-inline-row qt-answer-row">' +
        qtFormRow('Agent answer', qtMdButtons('answer', 'the newest agent answer that reported this todo')) +
        '</div>';
}

/**
 * The two markdown preview buttons of a field (`desc`, `notes`, `answer`, the After done section's
 * `od-instructions` and `od-notify`, a decision's `decision_needed:<i>` and `decision:<i>`): show
 * it rendered in the overlay over the whole panel (media/shared/mdOverlay.js),
 * or open it in the markdown preview editor. One delegated click handler
 * (qtHandleMdButtonClick) serves every form, so re-rendering needs no wiring.
 */
function qtMdButtons(field, what) {
    return '<span class="qt-md-btns">' +
        '<button class="icon-btn qt-md-btn" type="button" data-qt-md-field="' + field + '" data-qt-md-mode="overlay" title="Show ' + qtEsc(what) + ' as markdown over the panel">' +
            '<span class="codicon codicon-eye"></span></button>' +
        '<button class="icon-btn qt-md-btn" type="button" data-qt-md-field="' + field + '" data-qt-md-mode="editor" title="Open ' + qtEsc(what) + ' in the markdown preview editor">' +
            '<span class="codicon codicon-open-preview"></span></button>' +
        '</span>';
}

var QT_MD_FIELD_LABELS = { desc: 'Description', notes: 'Notes', 'od-instructions': 'After done \u2014 Instructions', 'od-notify': 'After done \u2014 Notify prompt' };
var QT_MD_FIELD_IDS = { desc: 'qt-d-desc', notes: 'qt-d-notes', 'od-instructions': 'qt-od-instructions', 'od-notify': 'qt-od-notify' };

/** A decision field's key (`decision_needed:<i>`, `decision:<i>`): its field and index; undefined for the others. */
function qtMdDecisionField(field) {
    var m = /^(decision_needed|decision):(\d+)$/.exec(String(field || ''));
    return m ? { name: m[1], idx: m[2] } : undefined;
}

/** The field's text as it is now: the form's value, unsaved edits included. */
function qtMdFieldText(field) {
    var dec = qtMdDecisionField(field);
    var el = dec
        ? document.querySelector('.qt-decision-field[data-qt-decision-idx="' + dec.idx + '"][data-qt-decision-field="' + dec.name + '"]')
        : document.getElementById(QT_MD_FIELD_IDS[field] || 'qt-d-notes');
    return el ? el.value : '';
}

/** The title of the rendered field: its label; a decision's names the decision by its summary. */
function qtMdFieldLabel(field) {
    var dec = qtMdDecisionField(field);
    if (!dec) return QT_MD_FIELD_LABELS[field] || field;
    var summaryEl = document.querySelector('.qt-decision-field[data-qt-decision-idx="' + dec.idx + '"][data-qt-decision-field="summary"]');
    var summary = summaryEl && summaryEl.value.trim() ? summaryEl.value.trim() : 'Decision ' + (Number(dec.idx) + 1);
    return summary + ' \u2014 ' + (dec.name === 'decision' ? 'Decision' : 'Decision needed');
}

function qtHandleMdButtonClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.qt-md-btn') : null;
    if (!btn) return;
    e.preventDefault();
    var field = btn.getAttribute('data-qt-md-field');
    var mode = btn.getAttribute('data-qt-md-mode') === 'editor' ? 'editor' : 'overlay';
    if (field === 'answer') {
        // The host looks the answer up in the trails; the stored one is the fallback.
        if (!qtDetailTodo) return;
        vscode.postMessage({
            type: 'qtShowAgentAnswer',
            mode: mode,
            questId: qtCurrentQuestId,
            todoId: qtDetailTodo.id,
            sourceFile: qtDetailTodo._sourceFile || undefined,
            fallback: qtDetailTodo.last_answer || '',
        });
        return;
    }
    var isNew = !!document.getElementById('qt-btn-create');
    var owner = isNew ? 'New todo' : ((qtDetailTodo && qtDetailTodo.id) || 'Todo');
    vscode.postMessage({
        type: btn.getAttribute('data-qt-md-mode') === 'editor' ? 'qtOpenMarkdownPreview' : 'qtRenderMarkdown',
        title: owner + ' \u2014 ' + qtMdFieldLabel(field),
        markdown: qtMdFieldText(field),
    });
}
document.addEventListener('click', qtHandleMdButtonClick);

// Wire autosave on date fields (called after section rendered)
function qtAttachDateAutoSave() {
    var crEl = document.getElementById('qt-d-created-date');
    var dueEl = document.getElementById('qt-d-due-date');
    if (dueEl) dueEl.addEventListener('change', qtAutoSave);
    var cdEl = document.getElementById('qt-d-completed-date');
    var cbEl = document.getElementById('qt-d-completed-by');
    if (crEl) crEl.addEventListener('change', qtAutoSave);
    if (cdEl) cdEl.addEventListener('change', qtAutoSave);
    if (cbEl) cbEl.addEventListener('input', qtAutoSave);
}

// ── Tag helpers ──
function qtRenderTagChipsHtml(tags) {
    return tags.map(function(t) {
        return '<span class="qt-tag-chip">' + qtEsc(t) +
            '<span class="qt-remove-tag" data-qt-tag="' + qtEsc(t) + '">×</span></span>';
    }).join('');
}

function qtRefreshTagChips() {
    var c = document.getElementById('qt-d-tags');
    if (!c) return;
    c.innerHTML = qtRenderTagChipsHtml(qtFormTags);
    qtAttachTagRemoveHandlers();
}

function qtAttachTagRemoveHandlers() {
    document.querySelectorAll('#qt-d-tags .qt-remove-tag').forEach(function(el) {
        el.addEventListener('click', function() {
            var idx = qtFormTags.indexOf(el.dataset.qtTag);
            if (idx >= 0) qtFormTags.splice(idx, 1);
            qtRefreshTagChips();
            qtAutoSave();
        });
    });
}

// ── Collapsible section + scope/ref event wiring ──
function qtAttachSectionHandlers() {
    document.querySelectorAll('.qt-section-header').forEach(function(hdr) {
        // A header's add / edit button opens its section, so what it adds shows; caught on the way down, since the
        // buttons stop their click from bubbling.
        hdr.addEventListener('click', function(e) {
            if (e.target.closest('.qt-edit-btn')) { qtOpenSection(hdr.dataset.qtSection); }
        }, true);
        hdr.addEventListener('click', function(e) {
            var key = hdr.dataset.qtSection;
            if (e.target.closest('.qt-edit-btn')) { return; }
            hdr.classList.toggle('collapsed');
            var body = document.querySelector('[data-qt-section-body="' + key + '"]');
            if (body) body.classList.toggle('hidden');
            // Closed, it shows its summary: of the form as it is now.
            if (hdr.classList.contains('collapsed')) qtRefreshSectionSummary(key);
        });
    });
    var scopeBtn = document.getElementById('qt-scope-edit-btn');
    if (scopeBtn) scopeBtn.addEventListener('click', function(e) { e.stopPropagation(); qtShowScopePopup(); });
}

function qtAttachRefHandlers() {
    var addBtn = document.getElementById('qt-ref-add-btn');
    if (addBtn) addBtn.addEventListener('click', function(e) { e.stopPropagation(); qtShowRefPopup(-1); });
    document.querySelectorAll('.qt-ref-edit-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) { e.stopPropagation(); qtShowRefPopup(parseInt(btn.dataset.qtRefIdx)); });
    });
    document.querySelectorAll('.qt-ref-rm-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            qtFormRefs.splice(parseInt(btn.dataset.qtRefIdx), 1);
            qtRefreshRefsBody();
            qtAutoSave();
        });
    });
    document.querySelectorAll('.qt-ref-open-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var ref = qtFormRefs[parseInt(btn.dataset.qtRefIdx)];
            if (ref && (ref.path || ref.url)) {
                vscode.postMessage({ type: 'qtOpenInEditor', path: ref.path, url: ref.url, lines: ref.lines });
            }
        });
    });
    document.querySelectorAll('.qt-ref-ext-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var ref = qtFormRefs[parseInt(btn.dataset.qtRefIdx)];
            if (ref && ref.path) vscode.postMessage({ type: 'qtOpenRefExtApp', path: ref.path });
        });
    });
    qtAttachDateAutoSave();
}

function qtRefreshRefsBody(skipAvailabilityRefresh) {
    var body = document.getElementById('qt-refs-body');
    if (!body) return;
    body.outerHTML = qtRefsBodyHtml(qtFormRefs);
    if (!skipAvailabilityRefresh) {
        var refPaths = qtFormRefs.filter(function(r) { return !!r.path; }).map(function(r) { return r.path; });
        qtRequestPathExtAppAvailability(refPaths);
    }
    qtAttachRefHandlers();
}

function qtRequestPathExtAppAvailability(paths) {
    var uniq = [];
    var seen = {};
    (paths || []).forEach(function(p) {
        if (!p || seen[p]) return;
        seen[p] = true;
        uniq.push(p);
    });
    if (uniq.length) {
        vscode.postMessage({ type: 'qtCheckPathExtApps', paths: uniq });
    }
}

// ── Popup infrastructure ──
function qtShowPopup(html) {
    var ov = document.getElementById('qt-popup-overlay');
    var ct = document.getElementById('qt-popup-content');
    if (!ov || !ct) return;
    ct.innerHTML = html;
    ov.classList.add('visible');
    if (!window._qtPopupOverlayCloseBound) {
        window._qtPopupOverlayCloseBound = true;
        ov.addEventListener('click', function(e) {
            if (e.target === ov) {
                window._qtTodoPickerCategory = null;
                qtClosePopup();
            }
        });
    }
}
function qtClosePopup() {
    var ov = document.getElementById('qt-popup-overlay');
    var ct = document.getElementById('qt-popup-content');
    if (ov) ov.classList.remove('visible');
    if (ct) ct.innerHTML = '';
}

function qtShowScopePopup() {
    var s = qtFormScope || {};
    window._qtScopePopupProjects = (s.projects || []).slice();
    window._qtScopePopupFiles = (s.files || []).slice();

    var html = '<h4>Edit Scope</h4>' +
        qtFormRow('Projects', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">' +
            '<div id="qt-p-scope-projects" style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;flex:1;"></div>' +
            '<button class="qt-edit-btn" id="qt-p-scope-projects-pick" title="Pick the packages this todo touches">📦 Pick...</button></div>' +
            '<div id="qt-p-scope-project-picker" class="qt-project-picker hidden">' +
            '<input id="qt-p-scope-project-filter" placeholder="Filter by name, path or language">' +
            '<div id="qt-p-scope-project-list" class="qt-project-picker-list"><span class="qt-scope-summary">Loading the project listing\u2026</span></div></div>') +
        qtFormRow('Module', '<input id="qt-p-scope-module" list="qt-dl-modules" value="' + qtEsc(s.module || '') + '" placeholder="Select or type...">' +
            '<datalist id="qt-dl-modules"></datalist>') +
        qtFormRow('Area', '<input id="qt-p-scope-area" list="qt-dl-areas" value="' + qtEsc(s.area || '') + '" placeholder="Select or type...">' +
            '<datalist id="qt-dl-areas"></datalist>') +
        qtFormRow('Files', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">' +
            '<div id="qt-p-scope-files-badges" style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;flex:1;"></div>' +
            '<button class="qt-edit-btn" id="qt-p-scope-files-browse" title="Browse workspace files">📂 Browse...</button></div>') +
        '<div class="qt-popup-actions">' +
        '<button class="primary" id="qt-p-scope-ok">OK</button>' +
        '<button class="icon-btn" id="qt-p-scope-cancel">Cancel</button></div>';
    qtShowPopup(html);

    var renderProjects = function() {
        var el = document.getElementById('qt-p-scope-projects');
        if (!el) return;
        var arr = window._qtScopePopupProjects || [];
        if (!arr.length) {
            el.innerHTML = '<span class="qt-scope-summary">(none)</span>';
            return;
        }
        el.innerHTML = arr.map(function(p) {
            var note = qtProjectNameNote(p);
            return '<span class="qt-tag-chip' + (note ? ' qt-proj-flagged' : '') + '" data-qt-scope-proj="' + qtEsc(p) + '"' +
                (note ? ' title="' + qtEsc(note) + '"' : '') + '>' + qtEsc(p) + (note ? ' \u26A0' : '') +
                '<span class="qt-remove-tag" data-qt-scope-proj-rm="' + qtEsc(p) + '">×</span></span>';
        }).join('');
        el.querySelectorAll('[data-qt-scope-proj-rm]').forEach(function(btn) {
            btn.addEventListener('click', function(e) {
                e.stopPropagation();
                var p = btn.dataset.qtScopeProjRm;
                window._qtScopePopupProjects = (window._qtScopePopupProjects || []).filter(function(v) { return v !== p; });
                renderProjects();
                qtRenderProjectPickerList();
            });
        });
    };

    var renderFiles = function() {
        var el = document.getElementById('qt-p-scope-files-badges');
        if (!el) return;
        var arr = window._qtScopePopupFiles || [];
        if (!arr.length) {
            el.innerHTML = '<span class="qt-scope-summary">(none)</span>';
            return;
        }
        el.innerHTML = arr.map(function(p) {
            var extBtn = qtPathExtAppAvailability[p] ? '<span class="qt-file-badge-ext" data-qt-scope-file-ext="' + qtEsc(p) + '" title="Open in external app">🖥️</span>' : '';
            return '<span class="qt-file-badge" data-qt-scope-file="' + qtEsc(p) + '">' +
                extBtn +
                '<span class="qt-file-badge-name">' + qtEsc(p) + '</span>' +
                '<span class="qt-file-badge-rm" data-qt-scope-file-rm="' + qtEsc(p) + '" title="Remove">×</span></span>';
        }).join('');
        el.querySelectorAll('[data-qt-scope-file]').forEach(function(badge) {
            badge.addEventListener('click', function(e) {
                if (e.target.closest('[data-qt-scope-file-rm]') || e.target.closest('[data-qt-scope-file-ext]')) return;
                var p = badge.dataset.qtScopeFile;
                if (p) vscode.postMessage({ type: 'qtOpenInEditor', path: p });
            });
        });
        el.querySelectorAll('[data-qt-scope-file-rm]').forEach(function(btn) {
            btn.addEventListener('click', function(e) {
                e.stopPropagation();
                var p = btn.dataset.qtScopeFileRm;
                window._qtScopePopupFiles = (window._qtScopePopupFiles || []).filter(function(v) { return v !== p; });
                renderFiles();
            });
        });
        el.querySelectorAll('[data-qt-scope-file-ext]').forEach(function(btn) {
            btn.addEventListener('click', function(e) {
                e.stopPropagation();
                var p = btn.dataset.qtScopeFileExt;
                if (p) vscode.postMessage({ type: 'qtOpenRefExtApp', path: p });
            });
        });
        qtRequestPathExtAppAvailability(arr);
    };

    window._qtRenderScopePopupProjects = renderProjects;
    window._qtRenderScopePopupFiles = renderFiles;
    renderProjects();
    renderFiles();

    vscode.postMessage({ type: 'qtGetScopeData' });
    qtRequestProjectChoices(qtDetailQuestId());
    document.getElementById('qt-p-scope-projects-pick').addEventListener('click', function() {
        var picker = document.getElementById('qt-p-scope-project-picker');
        if (picker) picker.classList.toggle('hidden');
        qtRenderProjectPickerList();
    });
    document.getElementById('qt-p-scope-project-filter').addEventListener('input', function() { qtRenderProjectPickerList(); });
    document.getElementById('qt-p-scope-files-browse').addEventListener('click', function() {
        vscode.postMessage({ type: 'qtBrowseFile', purpose: 'scope-files' });
    });
    document.getElementById('qt-p-scope-ok').addEventListener('click', function() {
        var projList = (window._qtScopePopupProjects || []).slice();
        var mod = document.getElementById('qt-p-scope-module').value.trim();
        var area = document.getElementById('qt-p-scope-area').value.trim();
        var files = (window._qtScopePopupFiles || []).slice();
        if (!projList.length && !mod && !area && !files.length) {
            qtFormScope = null;
        } else {
            qtFormScope = {};
            if (projList.length) qtFormScope.projects = projList;
            if (mod) qtFormScope.module = mod;
            if (area) qtFormScope.area = area;
            if (files.length) qtFormScope.files = files;
        }
        qtClosePopup();
        qtRefreshScopeBody();
        qtAutoSave();
    });
    document.getElementById('qt-p-scope-cancel').addEventListener('click', function() {
        qtClosePopup();
    });
}

function qtShowRefPopup(editIdx) {
    var r = editIdx >= 0 ? (qtFormRefs[editIdx] || {}) : {};
    var title = editIdx >= 0 ? 'Edit Reference' : 'Add Reference';
    var html = '<h4>' + title + '</h4>' +
        qtFormRow('Path', '<div style="display:flex;gap:4px;align-items:center;"><input id="qt-p-ref-path" value="' + qtEsc(r.path || '') + '" placeholder="Relative file path" style="flex:1;">' +
            '<button class="qt-edit-btn" id="qt-p-ref-browse" title="Browse...">📂</button></div>') +
        qtFormRow('URL', '<input id="qt-p-ref-url" value="' + qtEsc(r.url || '') + '" placeholder="https://...">') +
        qtFormRow('Description', '<input id="qt-p-ref-desc" value="' + qtEsc(r.description || '') + '">') +
        qtFormRow('Lines', '<input id="qt-p-ref-lines" value="' + qtEsc(r.lines || '') + '" placeholder="e.g. 10-20">') +
        '<div class="qt-popup-actions">' +
        '<button class="primary" id="qt-p-ref-ok">OK</button>' +
        '<button class="icon-btn" id="qt-p-ref-cancel">Cancel</button></div>';
    qtShowPopup(html);
    document.getElementById('qt-p-ref-browse').addEventListener('click', function() {
        vscode.postMessage({ type: 'qtBrowseFile', purpose: 'ref-path' });
    });
    document.getElementById('qt-p-ref-ok').addEventListener('click', function() {
        var ref = {};
        var p = document.getElementById('qt-p-ref-path').value.trim();
        var u = document.getElementById('qt-p-ref-url').value.trim();
        var d = document.getElementById('qt-p-ref-desc').value.trim();
        var l = document.getElementById('qt-p-ref-lines').value.trim();
        if (p) ref.path = p;
        if (u) ref.url = u;
        if (d) ref.description = d;
        if (l) ref.lines = l;
        if (!p && !u && !d) { qtClosePopup(); return; }
        if (editIdx >= 0) { qtFormRefs[editIdx] = ref; } else { qtFormRefs.push(ref); }
        qtClosePopup();
        qtRefreshRefsBody();
        qtAutoSave();
    });
    document.getElementById('qt-p-ref-cancel').addEventListener('click', qtClosePopup);
}

function qtShowTagPicker() {
    qtTagPickerCallback = function(allTags) {
        var currentSet = {};
        qtFormTags.forEach(function(t) { currentSet[t] = true; });
        var selectedQuest = qtTagPickerScope === 'quest' ? ' selected' : '';
        var selectedAll = qtTagPickerScope === 'all' ? ' selected' : '';
        var html = '<h4>Select Tags</h4>' +
            '<div class="qt-inline-row" style="margin-bottom:6px;">' +
            '<select id="qt-p-tag-scope" style="flex:1;">' +
            '<option value="quest"' + selectedQuest + '>Only this quest</option>' +
            '<option value="all"' + selectedAll + '>All quests in workspace</option></select></div>' +
            '<input id="qt-p-tag-filter" placeholder="Filter tags..." style="width:100%;margin-bottom:6px;">' +
            '<div class="qt-tag-picker-list" id="qt-tag-picker-list">' +
            qtBuildTagPickerItems(allTags, currentSet) +
            '</div>' +
            '<input id="qt-p-new-tag" placeholder="New tag...">' +
            '<div class="qt-popup-actions">' +
            '<button class="primary" id="qt-p-tag-ok">OK</button>' +
            '<button class="icon-btn" id="qt-p-tag-cancel">Cancel</button></div>';
        qtShowPopup(html);
        qtAttachTagPickerItemHandlers();
        document.getElementById('qt-p-tag-scope').addEventListener('change', function() {
            var scope = this.value;
            qtTagPickerScope = (scope === 'quest') ? 'quest' : 'all';
            qtPersistState();
            var questId = scope === 'quest' ? qtCurrentQuestId : '';
            vscode.postMessage({ type: 'qtGetAllTags', questId: questId });
        });
        document.getElementById('qt-p-tag-filter').addEventListener('input', function() {
            var q = this.value.toLowerCase();
            document.querySelectorAll('.qt-tag-picker-item').forEach(function(item) {
                item.style.display = (item.dataset.qtPickTag || '').toLowerCase().indexOf(q) >= 0 ? '' : 'none';
            });
        });
        document.getElementById('qt-p-tag-ok').addEventListener('click', function() {
            var selected = [];
            document.querySelectorAll('.qt-tag-picker-item').forEach(function(item) {
                var cb = item.querySelector('input[type="checkbox"]');
                if (cb && cb.checked) selected.push(item.dataset.qtPickTag);
            });
            var newTag = document.getElementById('qt-p-new-tag').value.trim();
            if (newTag && selected.indexOf(newTag) < 0) selected.push(newTag);
            qtFormTags = selected;
            qtClosePopup();
            qtRefreshTagChips();
            qtAutoSave();
        });
        document.getElementById('qt-p-tag-cancel').addEventListener('click', qtClosePopup);
    };
    vscode.postMessage({ type: 'qtGetAllTags', questId: qtTagPickerScope === 'quest' ? qtCurrentQuestId : '' });
}

function qtBuildTagPickerItems(tags, currentSet) {
    return tags.map(function(t) {
        var sel = currentSet[t] ? ' selected' : '';
        return '<div class="qt-tag-picker-item' + sel + '" data-qt-pick-tag="' + qtEsc(t) + '">' +
            '<input type="checkbox"' + (currentSet[t] ? ' checked' : '') + '> ' + qtEsc(t) + '</div>';
    }).join('');
}

function qtAttachTagPickerItemHandlers() {
    document.querySelectorAll('.qt-tag-picker-item').forEach(function(item) {
        item.addEventListener('click', function(e) {
            var cb = item.querySelector('input[type="checkbox"]');
            if (cb && e.target !== cb) cb.checked = !cb.checked;
            item.classList.toggle('selected', cb ? cb.checked : false);
        });
    });
}

/**
 * A list field of the form as the save sends it. The detail form (an existing todo, qtDetailTodo) sends an emptied
 * list as [], so the host removes the field: undefined means "leave it as it is" there, and the last entry removed
 * would stay in the file. The new-todo form (no qtDetailTodo) writes nothing for an empty list.
 */
function qtFormList(list) {
    if (list.length) { return list; }
    return qtDetailTodo ? [] : undefined;
}

function qtCollectFormData() {
    var tags = qtFormTags.slice();
    // Collect blocked-by and deps from badges in the detail todo
    var deps = qtDetailTodo && qtDetailTodo.dependencies ? qtDetailTodo.dependencies.slice() : [];
    var blockedBy = qtDetailTodo && qtDetailTodo.blocked_by ? qtDetailTodo.blocked_by.slice() : [];
    // Fallback: collect from input fields if present (new todo form)
    var depsEl = document.getElementById('qt-d-deps');
    if (depsEl) {
        var depsVal = depsEl.value.trim();
        deps = depsVal ? depsVal.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : [];
    }
    var blockedByEl = document.getElementById('qt-d-blocked-by');
    if (blockedByEl) {
        var blockedByVal = blockedByEl.value.trim();
        blockedBy = blockedByVal ? blockedByVal.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : [];
    }
    var completedDate = document.getElementById('qt-d-completed-date');
    var completedBy = document.getElementById('qt-d-completed-by');
    var completedDateValue = completedDate ? completedDate.value.trim() : '';
    var completedByValue = completedBy ? completedBy.value.trim() : '';
    if (completedDateValue && !completedByValue && qtUserName) {
        completedByValue = qtUserName;
        if (completedBy) completedBy.value = completedByValue;
    }
    // The new form's members: given, the todo is a group (qtnewform1); the detail form edits qtDetailTodo's.
    var membersEl = document.getElementById('qt-d-members');
    var newMembers = membersEl ? membersEl.value.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : null;
    var statusEl = document.getElementById('qt-d-status');
    var createdEl = document.getElementById('qt-d-created-date') || document.getElementById('qt-d-created');
    var createdValue = createdEl ? createdEl.value.trim() : '';
    var dueEl = document.getElementById('qt-d-due-date');
    return Object.assign({
        title: document.getElementById('qt-d-title') ? qtOneLine(document.getElementById('qt-d-title').value) : '',
        status: newMembers && newMembers.length ? 'group' : (statusEl ? statusEl.value : ''),
        priority: document.getElementById('qt-d-priority') ? document.getElementById('qt-d-priority').value || undefined : undefined,
        // The role the todo runs in; '' (Default role) clears it on an existing todo, writes nothing on a new one.
        role: document.getElementById('qt-d-role') ? document.getElementById('qt-d-role').value : undefined,
        // The profile it is done with (vscimpb174); '' ((run default)) clears it on an existing todo.
        profile: document.getElementById('qt-d-profile') ? document.getElementById('qt-d-profile').value : undefined,
        // Its chat variables; null clears them, undefined (no section) leaves them.
        chat_variables: qtReadChatVarsForm(),
        description: document.getElementById('qt-d-desc') ? document.getElementById('qt-d-desc').value : '',
        tags: qtFormList(tags),
        dependencies: qtFormList(deps),
        blocked_by: qtFormList(blockedBy),
        // A group's members, in order; [] clears them. Absent when the todo has none and is no group.
        comprised_of: newMembers
            ? (newMembers.length ? newMembers : undefined)
            : (qtDetailTodo && (Array.isArray(qtDetailTodo.comprised_of) || qtDetailTodo.status === 'group')
                ? (qtDetailTodo.comprised_of || []).slice() : undefined),
        notes: document.getElementById('qt-d-notes') ? document.getElementById('qt-d-notes').value || undefined : undefined,
        // null removes a scope the todo had and the form emptied; one it never had is not written.
        scope: qtFormScope || (qtDetailTodo && qtDetailTodo.scope ? null : undefined),
        references: qtFormList(qtFormRefs),
        decisions: qtFormList(qtFormDecisions),
        created: createdValue || undefined,
        // '' clears the date (the host removes it); absent when the form has no Due field.
        due: dueEl ? dueEl.value.trim() : undefined,
        completed_date: completedDateValue || undefined,
        completed_by: completedByValue || undefined,
        // Absent on the new-todo form (undefined: nothing to write); false
        // clears the mark on an existing todo.
        user_action: document.getElementById('qt-d-user-action') ? document.getElementById('qt-d-user-action').checked : undefined,
        // null clears a rule; absent (no Repeat section) leaves it as it is.
        repeat: qtReadRepeatForm(),
        // The same for the reminder schedule and the one-shot reminders.
        remind: qtReadRemindForm(),
        reminders: qtReadRemindersForm(),
        // null removes it; absent (no After done group: the new-todo form) leaves it.
        on_done: qtReadOnDoneForm(),
        // The release model's fields (tom_todo_model 7); absent where the form has no such field.
        work_analysis: document.getElementById('qt-d-work-analysis') ? document.getElementById('qt-d-work-analysis').value : undefined,
    }, qtReadReleaseForm(), qtReadNewDetailFields());
}

function qtShowNewTodoForm(id) {
    qtSelectedTodoId = '';
    // The new form edits a record of its own: nothing of the todo shown before (its members, dependencies,
    // blocked-by, scope, ...) may reach the new todo through qtCollectFormData (qtnewform1).
    qtDetailTodo = null;
    qtFormTags = [];
    qtFormScope = null;
    qtFormRefs = [];
    qtFormDecisions = [];
    qtDecisionOpen = [];
    qtRenderList();
    var pane = document.getElementById('qt-detail-pane');
    if (!pane) return;
    var today = new Date().toISOString().slice(0, 10);
    pane.innerHTML = '<div class="qt-detail-form">' +
        qtFormRow('ID', '<input id="qt-d-id" value="' + qtEsc(id) + '">') +
        qtFormRow('Created', '<div style="display:flex;gap:4px;align-items:center;">' +
            '<input type="date" id="qt-d-created" value="' + qtEsc(today) + '" style="flex:1;">' +
            '<button class="icon-btn" id="qt-d-created-pick" title="Select date"><span class="codicon codicon-calendar"></span></button></div>') +
        qtFormRow('Title', qtTitleField('')) +
        qtFormRow('Description' + qtMdButtons('desc', 'Description'), '<textarea id="qt-d-desc" data-completion="on"></textarea>') +
        '<div class="qt-inline-row">' +
        qtFormRow('Status', '<select id="qt-d-status">' + qtStatusOptions('not-started') + '</select>') +
        qtFormRow('Priority', '<select id="qt-d-priority">' + qtPriorityOptions('medium') + '</select>') +
        qtFormRow('Role', '<select id="qt-d-role" title="' + qtEsc(QT_ROLE_TITLE) + '">' + qtRoleOptions('') + '</select>') +
        qtFormRow('Profile', '<select id="qt-d-profile" title="' + qtEsc(QT_PROFILE_TITLE) + '">' + qtProfileOptions('') + '</select>') +
        '</div>' +
        qtChatVarsSection(null) +
        qtUserActionRow(false) +
        qtFormRow('Tags', '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">' +
            '<div class="qt-tag-chips" id="qt-d-tags"></div>' +
            '<input class="qt-tag-input" id="qt-d-tag-input" placeholder="Add tag...">' +
            '<button class="qt-edit-btn" id="qt-d-tag-picker-btn" title="Pick from existing tags">🏷️</button></div>') +
        qtFormRow('Dependencies', '<input id="qt-d-deps" placeholder="Comma-separated IDs">') +
        qtFormRow('Blocked By', '<input id="qt-d-blocked-by" placeholder="Comma-separated: todoId or questId/todoId">') +
        qtFormRow('Members', '<input id="qt-d-members" placeholder="Comma-separated member ids: makes the todo a group" title="A group todo\'s members (comprised_of), in order; given, the todo is created as a group">') +
        qtFormRow('Notes' + qtMdButtons('notes', 'Notes'), '<textarea id="qt-d-notes" data-completion="on"></textarea>') +
        qtRenderScopeSection(null) +
        qtRenderRefsSection([]) +
        '<div class="qt-form-actions">' +
        '<button class="primary" id="qt-btn-create"><span class="codicon codicon-add"></span> Create</button>' +
        '<button class="qt-btn-secondary" id="qt-btn-cancel-create">Cancel</button>' +
        '</div></div>';
    qtWireTitleField();

    document.getElementById('qt-d-tag-input').addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && this.value.trim()) {
            qtFormTags.push(this.value.trim());
            this.value = '';
            qtRefreshTagChips();
        }
    });
    document.getElementById('qt-d-tag-picker-btn').addEventListener('click', function() { qtShowTagPicker(); });
    var createdPickBtn = document.getElementById('qt-d-created-pick');
    if (createdPickBtn) createdPickBtn.addEventListener('click', function(e) {
        e.preventDefault();
        var createdEl = document.getElementById('qt-d-created');
        if (!createdEl) return;
        if (typeof createdEl.showPicker === 'function') createdEl.showPicker();
        else createdEl.focus();
    });
    qtAttachSectionHandlers();
    qtAttachRefHandlers();
    qtWireChatVars(null);
    document.getElementById('qt-btn-create').addEventListener('click', function() {
        var data = qtCollectFormData();
        data.id = document.getElementById('qt-d-id') ? document.getElementById('qt-d-id').value.trim() : '';
        var missing = [];
        if (!data.id) missing.push('ID');
        if (!data.description) missing.push('Description');
        if (missing.length) {
            vscode.postMessage({ type: 'qtShowError', message: 'Please enter: ' + missing.join(', ') });
            return;
        }
        // The host asks the id and where the todo goes (addtodo1); Create waits for its answer, a cancel keeps the form.
        var createBtn = document.getElementById('qt-btn-create');
        if (createBtn.disabled) { return; }
        createBtn.disabled = true;
        vscode.postMessage({ type: 'qtCreateTodo', questId: qtCurrentQuestId, todo: data, file: qtCurrentFile });
    });
    document.getElementById('qt-btn-cancel-create').addEventListener('click', function() {
        var pane = document.getElementById('qt-detail-pane');
        if (pane) pane.innerHTML = '<div class="qt-empty-detail">Select a todo to view details</div>';
    });
}

/**
 * The ID field's edit button (quest todos only): asks the host for the new id
 * (VS Code's input box), which renames the todo and every reference to it in
 * the quest (questTodoManager.renameQuestTodo).
 */
function qtIdEditButton(todo) {
    var mode = (typeof qtViewConfig !== 'undefined' && qtViewConfig && qtViewConfig.mode) || '';
    if (mode === 'session' || mode === 'workspace-file' || !qtCurrentQuestId || qtCurrentQuestId.indexOf('__') === 0) return '';
    return '<button type="button" class="icon-btn qt-id-edit-btn" id="qt-d-id-edit" data-qt-rename="' + qtEsc(todo.id) + '"' +
        ' data-qt-rename-file="' + qtEsc(todo._sourceFile || todo.sourceFile || '') + '"' +
        ' title="Rename this todo: a new id, references in the quest follow"><span class="codicon codicon-edit"></span></button>';
}

/**
 * The title field of the detail and new-todo forms: three lines high, so a long title can be read whole. A title is
 * one line all the same: the text wraps, Enter adds no line break, and a line break pasted in becomes a space.
 * @param {string} title
 * @returns {string}
 */
function qtTitleField(title) {
    return '<textarea id="qt-d-title" class="qt-title-field" rows="3" spellcheck="true">' + qtEsc(title) + '</textarea>';
}

/**
 * A title as one line: line breaks become spaces.
 * @param {string} text
 * @returns {string}
 */
function qtOneLine(text) {
    return String(text || '').replace(/\s*[\r\n]+\s*/g, ' ');
}

/** The title field keeps one line: no Enter, pasted line breaks flattened. */
function qtWireTitleField() {
    var el = /** @type {HTMLTextAreaElement | null} */ (document.getElementById('qt-d-title'));
    if (!el) { return; }
    var field = el;
    field.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); } });
    field.addEventListener('input', function() {
        var flat = qtOneLine(field.value);
        if (flat !== field.value) {
            var at = field.selectionStart;
            field.value = flat;
            field.selectionStart = field.selectionEnd = Math.min(at, flat.length);
        }
    });
}

function qtFormRow(label, input) { return '<div class="qt-form-row"><label>' + label + '</label>' + input + '</div>'; }

/**
 * The "Your to do" checkbox (`user_action`), the same in the new-todo and the
 * detail form. On a saved todo (`withGuide`) two buttons follow it: Guide me
 * through the todo in the chat, or via the prompt queue, both with the Status
 * Page's Todo buttons template for user-action todos (default "Guide me through
 * a user action", qtGuideUserAction).
 */
// ── After done: the todo's on_done, and filed_by read-only ──
var QT_OD_ACTIONS = [
    ['unblock', 'unblock', 'When this todo is completed, set the targets free: a group todo to group, any other to not-started (decision-needed while it has an open decision), without looking at their other conditions. A todo that must wait for its conditions names this one in its own Blocked By instead.'],
    ['notify', 'notify filed-by', 'Send the done notification to the quest and run that filed this todo (Filed by) instead of the run that queued it'],
];

/**
 * The After done group: the targets (`<quest>/<id>` for a todo of another
 * quest) and the actions (unblock, notify filed-by); the instructions with the
 * quest and run they are sent to (`(current quest)` / `(current run)`: unset,
 * the todo's own quest and the run it is completed in); the notify prompt (sent
 * to the run that queued the todo, or with notify filed-by to the filed-by
 * quest and run) and where the result is reported. Every prompt is queued next
 * in its run. Saved as `on_done` (replaced as a whole); `filed_by` is shown
 * below it, read-only.
 */
function qtOnDoneSection(todo) {
    var od = (todo && todo.on_done) || {};
    var acts = od.action || [];
    var quests = qtQuestList.filter(function(q) { return q && q.indexOf('__') !== 0; });
    if (od.quest && quests.indexOf(od.quest) < 0) quests = quests.concat([od.quest]);
    var questOpts = '<option value="">(current quest)</option>' + quests.map(function(q) {
        return '<option value="' + qtEsc(q) + '"' + (q === od.quest ? ' selected' : '') + '>' + qtEsc(q) + '</option>';
    }).join('');
    var runOpts = '<option value="">(current run)</option>' +
        (od.run ? '<option value="' + qtEsc(od.run) + '" selected>' + qtEsc(od.run) + '</option>' : '');
    var fb = (todo && todo.filed_by) || null;
    var filedBy = fb
        ? [fb.quest ? 'quest ' + fb.quest : '', fb.run ? 'run ' + fb.run : '', fb.session ? 'session ' + fb.session : '', fb.todo ? 'todo ' + fb.todo : '', fb.at ? fb.at.replace('T', ' ') : '']
            .filter(Boolean).join(' · ')
        : '';
    return qtSection('ondone', 'After done', todo || {}, { bodyId: 'qt-od', body:
        qtFormRow('Targets', '<input id="qt-od-todos" placeholder="todo ids, comma-separated; <quest>/<id> for a todo of another quest" title="The todos unblock sets free: a bare id in this todo\'s quest, <quest>/<id> in another" value="' + qtEsc((od.todos || []).join(', ')) + '">') +
        qtFormRow('Actions', '<span class="qt-od-actions">' + QT_OD_ACTIONS.map(function(a) {
            return '<label title="' + qtEsc(a[2]) + '"><input type="checkbox" data-od-action="' + a[0] + '"' + (acts.indexOf(a[0]) >= 0 ? ' checked' : '') + '>' + a[1] + '</label>';
        }).join('') + '</span>') +
        qtFormRow('Instructions' + qtMdButtons('od-instructions', 'Instructions'), '<textarea id="qt-od-instructions" placeholder="Sent as a prompt when the todo is completed, next in the queue of the quest and run below">' + qtEsc(od.instructions || '') + '</textarea>') +
        '<div class="qt-inline-row">' +
        qtFormRow('Quest', '<select id="qt-od-quest" title="The quest the instructions are sent to; (current quest): this todo\'s quest">' + questOpts + '</select>') +
        qtFormRow('Run', '<select id="qt-od-run" title="The run the instructions are sent to; (current run): the run the todo is completed in (in another quest: its default run)">' + runOpts + '</select>') +
        '</div>' +
        qtFormRow('Finished prompt', '<textarea id="qt-od-finished" placeholder="Always queued in the same quest and run, directly after the todo; for a group the group-finished prompt">' + qtEsc(od.finished_prompt || '') + '</textarea>') +
        qtFormRow('Notify prompt' + qtMdButtons('od-notify', 'Notify prompt'), '<textarea id="qt-od-notify" placeholder="The done notification, sent next in the run that queued the todo (notify filed-by: the filed-by quest and run). Empty: the Todo — Done Notification template when the queuing panel\'s bell was on, or with notify filed-by">' + qtEsc(od.notify_prompt || '') + '</textarea>') +
        qtFormRow('Report to', '<input id="qt-od-report" placeholder="path#section" value="' + qtEsc(od.report_to || '') + '">') +
        qtFormRow('Filed by', '<input id="qt-od-filed-by" readonly class="qt-readonly" value="' + qtEsc(filedBy || '(not recorded)') + '" title="Written when the todo was filed; not editable">') });
}

/** The After done group as `on_done`: null when it holds nothing, undefined when the form has no such group. */
function qtReadOnDoneForm() {
    var root = document.getElementById('qt-od');
    if (!root) return undefined;
    var val = function(id) { var el = document.getElementById(id); return el ? el.value : ''; };
    var od = {};
    if (val('qt-od-quest').trim()) od.quest = val('qt-od-quest').trim();
    if (val('qt-od-run').trim()) od.run = val('qt-od-run').trim();
    var todos = val('qt-od-todos').split(',').map(function(t) { return t.trim(); }).filter(Boolean);
    if (todos.length) od.todos = todos;
    var acts = [];
    root.querySelectorAll('input[data-od-action]').forEach(function(cb) { if (cb.checked) acts.push(cb.dataset.odAction); });
    if (acts.length) od.action = acts;
    if (val('qt-od-instructions').trim()) od.instructions = val('qt-od-instructions');
    if (val('qt-od-finished').trim()) od.finished_prompt = val('qt-od-finished');
    if (val('qt-od-notify').trim()) od.notify_prompt = val('qt-od-notify');
    if (val('qt-od-report').trim()) od.report_to = val('qt-od-report').trim();
    return Object.keys(od).length ? od : null;
}

/** Ask the host for the process runs of the quest the instructions are sent to. */
function qtRequestOnDoneRuns() {
    var q = document.getElementById('qt-od-quest');
    var quest = (q && q.value) || (qtDetailTodo && qtDetailTodo._resolvedQuestId) || qtCurrentQuestId;
    if (quest && quest.indexOf('__') !== 0) vscode.postMessage({ type: 'qtGetRuns', questId: quest });
}

/** The Run select: (current run), then the runs of the instructions' quest; a stored run not among them stays. */
function qtFillOnDoneRuns(questId, runs) {
    var sel = document.getElementById('qt-od-run');
    if (!sel) return;
    var current = sel.value;
    var list = runs.slice();
    if (current && list.indexOf(current) < 0) list.push(current);
    sel.innerHTML = '<option value="">(current run)</option>' + list.map(function(r) {
        return '<option value="' + qtEsc(r) + '"' + (r === current ? ' selected' : '') + '>' + qtEsc(r) + '</option>';
    }).join('');
    sel.value = current;
}

function qtAttachOnDoneHandlers() {
    var root = document.getElementById('qt-od');
    if (!root) return;
    // Saved on change (leaving a field), not per keystroke: a target id is checked when it is written.
    root.querySelectorAll('input, textarea, select').forEach(function(el) {
        if (el.readOnly) return;
        el.addEventListener('change', qtAutoSave);
    });
    var q = document.getElementById('qt-od-quest');
    if (q) q.addEventListener('change', function() {
        // Another quest: its runs; the run goes back to (current run) unless that quest has it.
        qtRequestOnDoneRuns();
    });
    qtRequestOnDoneRuns();
}

// ── Repeated todos: the Repeat section of the detail form ──
var QT_RP_WEEKDAYS = [['mon','Mo'],['tue','Tu'],['wed','We'],['thu','Th'],['fri','Fr'],['sat','Sa'],['sun','Su']];
var QT_RP_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

/**
 * The Repeat section: the rule (none, by hand, after N days / weeks / months,
 * daily, weekly on weekdays, monthly or yearly on a day, the last day, the nth
 * weekday or the first / last working day), the time, and an end (until a
 * date, or after N repetitions). Done, a repeated todo waits for its next
 * repetition instead of completing (the next moment is computed by the host).
 */
/**
 * The next moment the todo acts (remindrun1, `next_action` from the host, utils/todoSchedule.ts): it comes back
 * (`repeat`), or its due date, `remind` schedule or a `reminders` entry rings. The quest window's todo check does it
 * by itself; the row is shown only when there is one.
 */
function qtNextActionRow(todo) {
    var a = todo && todo.next_action;
    if (!a || !a.text) { return ''; }
    return qtFormRow('Next action', '<span id="qt-d-next-action" title="When the quest window\'s todo check acts on this todo next (it runs by itself, the timer on or off)">' + qtEsc(a.text) + '</span>');
}

function qtRepeatSection(todo) {
    var info = '';
    if (todo && todo.repeat) {
        // All of its state: how often it was done, whether it waits for its repetition, and when that comes.
        info = 'Done ' + (todo.repeat_count || 0) + ' time' + (todo.repeat_count === 1 ? '' : 's') + '. ' +
            (todo.status === 'waiting-for-repeat'
                ? (todo.next_repeat ? 'Waiting for its repetition: next ' + String(todo.next_repeat).replace('T', ' ') + '.' : 'Waits to be repeated by hand.')
                : (todo.next_repeat ? 'Next: ' + String(todo.next_repeat).replace('T', ' ') + '.' : 'Open now; done, it waits for its next repetition.'));
    }
    return qtRuleSection('rp', 'Rule', (todo && todo.repeat) || null, info);
}

/**
 * The Remind section (🔔): the same rule editor without "by hand" — while the
 * todo is open it rings at each moment the rule names; `after` counts from the
 * reminder before. The host keeps `next_remind` and `remind_count`.
 */
function qtRemindSection(todo) {
    var info = '';
    if (todo && todo.remind) {
        info = 'Sent ' + (todo.remind_count || 0) + ' reminder' + (todo.remind_count === 1 ? '' : 's') + '. ' +
            (todo.next_remind ? 'Next: ' + String(todo.next_remind).replace('T', ' ') : 'The schedule has ended.');
    }
    return qtRuleSection('rm', '🔔 Schedule', (todo && todo.remind) || null, info);
}

/** A rule editor (`rp` the repeat rule, `rm` the reminder schedule), its fields' ids `qt-<k>-…`. */
function qtRuleSection(k, label, r, infoText) {
    var rule = r ? r.rule : '';
    var opt = function(v, text, cur) { return '<option value="' + v + '"' + (String(cur) === String(v) ? ' selected' : '') + '>' + text + '</option>'; };
    var dayMode = !r ? 'day' : r.day === 'last' ? 'last' : r.nth !== undefined ? 'nth' : r.working_day === 'first' ? 'first-working' : r.working_day === 'last' ? 'last-working' : 'day';
    var wds = (r && r.weekdays) || [];
    var id = function(name) { return 'qt-' + k + '-' + name; };
    var remind = k === 'rm';
    return qtFormRow(label, '<div class="qt-repeat-form" id="qt-' + k + '" data-rule-kind="' + k + '">' +
        '<select id="' + id('rule') + '" title="' + (remind
            ? 'While the todo is open it rings at each moment the rule names'
            : 'Done, a repeated todo waits for its next repetition instead of completing') + '">' +
            opt('', remind ? '(no reminders)' : '(not repeated)', rule) + (remind ? '' : opt('manual', 'by hand', rule)) +
            opt('after', remind ? 'after the reminder before' : 'after it is done', rule) +
            opt('daily', 'daily', rule) + opt('weekly', 'weekly', rule) + opt('monthly', 'monthly', rule) + opt('yearly', 'yearly', rule) +
        '</select>' +
        '<span data-rp="every"> every <input type="number" id="' + id('every') + '" min="1" value="' + qtEsc(String((r && r.every) || 1)) + '" style="width:48px"></span>' +
        '<select id="' + id('unit') + '" data-rp="unit">' + ['days','weeks','months','years'].map(function(u) { return opt(u, u, (r && r.unit) || 'days'); }).join('') + '</select>' +
        '<span data-rp="weekdays" class="qt-rp-weekdays">' + QT_RP_WEEKDAYS.map(function(w) {
            return '<label><input type="checkbox" data-rp-wd="' + w[0] + '"' + (wds.indexOf(w[0]) >= 0 ? ' checked' : '') + '>' + w[1] + '</label>';
        }).join('') + '</span>' +
        '<span data-rp="month"> in <select id="' + id('month') + '">' + QT_RP_MONTHS.map(function(m, i) { return opt(i + 1, m, (r && r.month) || 1); }).join('') + '</select></span>' +
        '<span data-rp="daymode"> on <select id="' + id('daymode') + '">' +
            opt('day', 'day', dayMode) + opt('last', 'the last day', dayMode) + opt('nth', 'the nth weekday', dayMode) +
            opt('first-working', 'the first working day', dayMode) + opt('last-working', 'the last working day', dayMode) +
        '</select></span>' +
        '<input type="number" id="' + id('day') + '" data-rp="day" min="1" max="31" value="' + qtEsc(String(r && typeof r.day === 'number' ? r.day : 1)) + '" style="width:48px">' +
        '<span data-rp="nth"><select id="' + id('nth') + '">' + opt(1, 'first', r && r.nth) + opt(2, 'second', r && r.nth) + opt(3, 'third', r && r.nth) + opt(4, 'fourth', r && r.nth) + opt(5, 'fifth', r && r.nth) + opt('last', 'last', r && r.nth) + '</select>' +
            '<select id="' + id('weekday') + '">' + QT_RP_WEEKDAYS.map(function(w) { return opt(w[0], w[1], (r && r.weekday) || 'mon'); }).join('') + '</select></span>' +
        '<span data-rp="time"> at <input type="time" id="' + id('time') + '" value="' + qtEsc((r && r.time) || '') + '"></span>' +
        '<span data-rp="end"> until <input type="date" id="' + id('until') + '" value="' + qtEsc((r && r.until) || '') + '"> or <input type="number" id="' + id('count') + '" min="1" placeholder="∞" value="' + qtEsc(r && r.count ? String(r.count) : '') + '" style="width:48px"> times</span>' +
        (infoText ? '<div class="qt-rp-info">' + qtEsc(infoText) + '</div>' : '') +
        '</div>');
}

/** Show the fields the chosen rule takes (both rule editors, or the one `k` names). */
function qtRepeatFormSync(k) {
    (k ? [k] : ['rp', 'rm']).forEach(function(kind) {
        var form = document.getElementById('qt-' + kind);
        if (!form) return;
        var rule = document.getElementById('qt-' + kind + '-rule').value;
        var dm = document.getElementById('qt-' + kind + '-daymode').value;
        var show = {
            every: rule === 'after' || rule === 'daily' || rule === 'weekly' || rule === 'monthly' || rule === 'yearly',
            unit: rule === 'after',
            weekdays: rule === 'weekly',
            month: rule === 'yearly',
            daymode: rule === 'monthly' || rule === 'yearly',
            day: (rule === 'monthly' || rule === 'yearly') && dm === 'day',
            nth: (rule === 'monthly' || rule === 'yearly') && dm === 'nth',
            time: !!rule && rule !== 'manual',
            end: !!rule,
        };
        form.querySelectorAll('[data-rp]').forEach(function(el) { el.style.display = show[el.dataset.rp] ? '' : 'none'; });
    });
}

/**
 * The rule the Repeat section holds: a `repeat` map, null for "not repeated"
 * (clears an existing rule), undefined when the form has no Repeat section.
 */
function qtReadRepeatForm() { return qtReadRuleForm('rp'); }

/** The rule the Remind section holds: a `remind` map, null for "no reminders", undefined without the section. */
function qtReadRemindForm() { return qtReadRuleForm('rm'); }

function qtReadRuleForm(k) {
    var ruleEl = document.getElementById('qt-' + k + '-rule');
    if (!ruleEl) return undefined;
    var el = function(name) { return document.getElementById('qt-' + k + '-' + name); };
    var rule = ruleEl.value;
    if (!rule) return null;
    var r = { rule: rule };
    var num = function(name) { var v = parseInt(el(name).value, 10); return isNaN(v) ? undefined : v; };
    var every = num('every');
    if (rule !== 'manual' && every && every > 1) r.every = every;
    if (rule === 'after') r.unit = el('unit').value;
    if (rule === 'weekly') {
        r.weekdays = Array.prototype.map.call(document.querySelectorAll('#qt-' + k + ' [data-rp-wd]:checked'), function(b) { return b.dataset.rpWd; });
    }
    if (rule === 'yearly') r.month = num('month');
    if (rule === 'monthly' || rule === 'yearly') {
        var dm = el('daymode').value;
        if (dm === 'day') r.day = num('day') || 1;
        if (dm === 'last') r.day = 'last';
        if (dm === 'nth') {
            var nth = el('nth').value;
            r.nth = nth === 'last' ? 'last' : parseInt(nth, 10);
            r.weekday = el('weekday').value;
        }
        if (dm === 'first-working') r.working_day = 'first';
        if (dm === 'last-working') r.working_day = 'last';
    }
    var time = el('time').value;
    if (time && rule !== 'manual') r.time = time;
    var until = el('until').value;
    if (until) r.until = until;
    var count = num('count');
    if (count && count > 0) r.count = count;
    return r;
}
document.addEventListener('change', function(e) {
    var form = e.target && e.target.closest && e.target.closest('[data-rule-kind]');
    if (form) qtRepeatFormSync(form.dataset.ruleKind);
});

// ── One-shot reminders: the Reminders section of the detail form ──

/** The `reminders` list the form edits (a copy of the todo's), or null without the section. */
var qtFormReminders = null;

/** A one-shot reminder in words (as the host's describeReminderEntry). */
function qtReminderEntryText(e) {
    if (e.at) return 'at ' + String(e.at).replace('T', ' ');
    var m = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(e.before || '');
    var names = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second'];
    var parts = [];
    if (m) { names.forEach(function(n, i) { var v = m[i + 1] ? parseInt(m[i + 1], 10) : 0; if (v) parts.push(v + ' ' + n + (v === 1 ? '' : 's')); }); }
    return (parts.join(' ') || (e.before || '?')) + ' before the due date' + (e.time ? ' at ' + e.time : '');
}

/** The local offset of `date` as ±HH:MM. */
function qtOffsetOf(date) {
    var off = -date.getTimezoneOffset();
    var p = function(n) { return String(Math.abs(n)).padStart(2, '0'); };
    return (off >= 0 ? '+' : '-') + p(Math.trunc(off / 60)) + ':' + p(off % 60);
}

/**
 * The Reminders section: the one-shot reminders, each ringing once — at an
 * instant, or a span before the due date (at a time of day) — with the ones
 * that rang marked; add one, remove one.
 */
function qtRemindersSection(todo) {
    qtFormReminders = ((todo && todo.reminders) || []).map(function(e) { return Object.assign({}, e); });
    return qtFormRow('One-shot', '<div class="qt-reminders" id="qt-rmd">' + qtRemindersListHtml() +
        '<div class="qt-rmd-add">' +
            '<select id="qt-rmd-kind"><option value="at">at</option><option value="before">before the due date</option></select>' +
            '<span data-rmd="at"> <input type="datetime-local" id="qt-rmd-at"></span>' +
            '<span data-rmd="before" style="display:none"> <input type="number" id="qt-rmd-n" min="1" value="1" style="width:48px">' +
                '<select id="qt-rmd-unit"><option value="M">minutes</option><option value="H" selected>hours</option><option value="D">days</option><option value="W">weeks</option></select>' +
                ' before, counted from <input type="time" id="qt-rmd-time" title="The time of day on the due date (empty: its start)"></span>' +
            ' <button class="qt-edit-btn" type="button" id="qt-rmd-add" title="Add this reminder">➕</button>' +
        '</div></div>');
}

function qtRemindersListHtml() {
    return '<div id="qt-rmd-list">' + (qtFormReminders || []).map(function(e, i) {
        var rang = e.acknowledged ? ' <span class="qt-rmd-rang" title="Rang or dismissed ' + qtEsc(String(e.acknowledged)) + '">✓ rang</span>' : '';
        var snoozed = e.snoozed_until ? ' <span title="Snoozed">💤 ' + qtEsc(String(e.snoozed_until).replace('T', ' ')) + '</span>' : '';
        return '<div class="qt-rmd-row">' + qtEsc(qtReminderEntryText(e)) + rang + snoozed +
            ' <button class="qt-edit-btn" type="button" data-rmd-remove="' + i + '" title="Remove this reminder">🗑️</button></div>';
    }).join('') + '</div>';
}

/** The entry the add row describes, or null when it is incomplete. */
function qtReadReminderAddRow() {
    var kind = document.getElementById('qt-rmd-kind').value;
    if (kind === 'at') {
        var v = document.getElementById('qt-rmd-at').value; // YYYY-MM-DDTHH:MM, local
        if (!v) return null;
        var d = new Date(v);
        if (isNaN(d.getTime())) return null;
        return { at: v.slice(0, 16) + qtOffsetOf(d) };
    }
    var n = parseInt(document.getElementById('qt-rmd-n').value, 10);
    if (!n || n < 1) return null;
    var unit = document.getElementById('qt-rmd-unit').value;
    var entry = { before: (unit === 'H' || unit === 'M') ? 'PT' + n + unit : 'P' + n + unit };
    var time = document.getElementById('qt-rmd-time').value;
    if (time) entry.time = time;
    return entry;
}

/** The list the Reminders section holds (null: none), undefined without the section. */
function qtReadRemindersForm() {
    if (!document.getElementById('qt-rmd') || qtFormReminders === null) return undefined;
    return qtFormReminders.length ? qtFormReminders : null;
}

/** Wire the Reminders section: kind switch, add, remove (each change saves). */
function qtAttachRemindersHandlers() {
    var box = document.getElementById('qt-rmd');
    if (!box) return;
    document.getElementById('qt-rmd-kind').addEventListener('change', function() {
        var before = this.value === 'before';
        box.querySelector('[data-rmd="at"]').style.display = before ? 'none' : '';
        box.querySelector('[data-rmd="before"]').style.display = before ? '' : 'none';
    });
    document.getElementById('qt-rmd-add').addEventListener('click', function() {
        var entry = qtReadReminderAddRow();
        if (!entry) return;
        qtFormReminders.push(entry);
        document.getElementById('qt-rmd-list').outerHTML = qtRemindersListHtml();
        qtAutoSave();
    });
    box.addEventListener('click', function(e) {
        var btn = e.target && e.target.closest && e.target.closest('[data-rmd-remove]');
        if (!btn) return;
        qtFormReminders.splice(parseInt(btn.dataset.rmdRemove, 10), 1);
        document.getElementById('qt-rmd-list').outerHTML = qtRemindersListHtml();
        qtAutoSave();
    });
}

function qtUserActionRow(checked, withGuide) {
    var guide = withGuide
        ? '<span class="qt-guide-btns">' +
            '<button class="icon-btn qt-guide-btn" type="button" data-qt-guide="chat" title="Guide me through this todo in the chat — the panel\'s session and run, the ANTHROPIC/LLM panel\'s profile, the Todo buttons template for user-action todos">' +
                '<span class="codicon codicon-comment-discussion"></span></button>' +
            '<button class="icon-btn qt-guide-btn" type="button" data-qt-guide="queue" title="Add this todo to the prompt queue in the panel\'s session and run, with the Todo buttons template for user-action todos (staged)">' +
                '<span class="codicon codicon-list-ordered"></span></button>' +
          '</span>'
        : '';
    return qtFormRow('Your to do', '<div class="qt-user-action-line"><label title="A prefix* queue walk passes this todo and goes on with the next one">' +
        '<input type="checkbox" id="qt-d-user-action"' + (checked ? ' checked' : '') + '> 👤 user action</label>' + guide + '</div>');
}

/**
 * The Send and Queue buttons of a saved todo (qtTodoButton): Send runs the todo
 * now in a free session the host asks for, Queue adds it to a prompt queue the
 * host asks for (quest → run → free session → next / end, vscimpb139), both on
 * Anthropic whatever the queue's transport, with the template the Status Page's
 * Todo buttons setting names for the todo — the user-action one for a 👤
 * user-action todo, the other one for the rest.
 */
function qtTodoButtonsRow(todo) {
    var which = todo && todo.user_action === true ? 'user-action' : 'other';
    var isGroup = !!(todo && (todo.status === 'group' || (Array.isArray(todo.comprised_of) && todo.comprised_of.length)));
    // The Next and Fresh toggles lead (they hold for every button of the row and of the bar), then the default
    // queue button (the default run, default@default), then the ones that ask where; a group todo ends with its
    // two GROUP item buttons.
    return qtFormRow('Run', '<div class="qt-todo-buttons">' +
        qtQueueToggleButtonsHtml() +
        '<button class="icon-btn qt-todo-btn" type="button" data-qt-todo-btn="queueDefault" title="Queue this todo in the default run (default@default) (Anthropic), at the end, the top or next as the queue-place switch says, with the Todo buttons template for ' + which + ' todos (Status Page)">' +
            '<span class="codicon codicon-add"></span><span class="codicon codicon-list-ordered"></span></button>' +
        '<button class="icon-btn qt-todo-btn" type="button" data-qt-todo-btn="chat" title="Send this todo now in a free session of this window (asked for), with the ANTHROPIC/LLM panel\'s profile and the Todo buttons template for ' + which + ' todos (Status Page)">' +
            '<span class="codicon codicon-send"></span></button>' +
        '<button class="icon-btn qt-todo-btn" type="button" data-qt-todo-btn="queue" title="Add this todo to a prompt queue (Anthropic): asks the quest, run and free session (at the end, the top or next as the queue-place switch says); with the Todo buttons template for ' + which + ' todos (Status Page)">' +
            '<span class="codicon codicon-account"></span><span class="codicon codicon-list-ordered"></span></button>' +
        '<button class="icon-btn qt-queue-item-detail-btn" type="button"' + (isGroup ? ' data-qt-as-todo="1"' : '') + ' title="Queue as todo item: ' +
            (isGroup ? 'the group todo itself as a TODO item (its members are not walked) — the queue claims it when it is sent (group \u2192 in-progress) and puts it back to group when it is not completed' : 'a TODO item — the queue claims the todo when it is sent and checks it is completed') +
            '; asks the quest, run and free session (at the end, the top or next as the queue-place switch says)">' +
            '<span class="codicon codicon-run-all"></span></button>' +
        '<button class="icon-btn qt-start-process-btn" type="button" title="Start process\u2026: start a process on this todo \u2014 pick the process, then the lane its queue items go to and the variables it declares; nothing is queued (Proceed in the PROCESS view runs it)">' +
            '<span class="codicon codicon-play-circle"></span></button>' +
        (isGroup
            ? '<button class="icon-btn qt-group-item-btn" type="button" data-qt-group-item="default" title="Queue as group in the default run (default@default): a GROUP item that walks the group\'s members in order, without asking; at the end, the top or next as the queue-place switch says">' +
                '<span class="codicon codicon-add"></span><span class="codicon codicon-layers"></span></button>' +
              '<button class="icon-btn qt-group-item-btn" type="button" data-qt-group-item="ask" title="Queue as group with options: a GROUP item that walks the group\'s members in order; asks the quest, run and free session (at the end, the top or next as the queue-place switch says)">' +
                '<span class="codicon codicon-account"></span><span class="codicon codicon-layers"></span></button>'
            : '') +
        '</div>');
}

/**
 * The queue-place switch (vscimpb181) and the Fresh toggle, kept by the host (qtQueueToggles): one state in the bar
 * and in every Run row. The switch: `end` → `top` → `next` → `end`, its icon the place it queues at.
 */
var qtQueuePlace = 'end';
var qtFresh = false;

/**
 * A queue place (vscimpb181): its icon, used for it everywhere (the chat panels, the queue editor), and its words. A
 * function, not a table: the toggles are drawn while the script is still loading (initQuestTodoSection).
 */
function qtQueuePlaceInfo(p) {
    if (p === 'top') { return { icon: 'codicon-arrow-up', label: 'top', what: 'at the top of its run\u2019s queue, behind the item running (which finishes its iterations first)' }; }
    if (p === 'next') { return { icon: 'codicon-debug-step-out', label: 'next', what: 'next: sent after the item or iteration that is running \u2014 between the iterations of a running loop' }; }
    return { icon: 'codicon-list-ordered', label: 'end', what: 'at the end of its run\u2019s queue' };
}

/** The switch's place now (`end` until the host told the stored one, also while the script loads). */
function qtCurrentPlace() {
    return qtQueuePlace === 'top' || qtQueuePlace === 'next' ? qtQueuePlace : 'end';
}

/** The place after `p` on a click: end → top → next → end. */
function qtNextQueuePlace(p) {
    return p === 'end' ? 'top' : p === 'top' ? 'next' : 'end';
}

/** The two toggles as buttons; qtApplyQueueToggles gives every copy its icon, state and tooltip. */
function qtQueueToggleButtonsHtml() {
    var place = qtQueuePlaceInfo(qtCurrentPlace());
    return '<button type="button" class="icon-btn qt-toggle-btn qt-next-toggle' + (qtCurrentPlace() !== 'end' ? ' pressed' : '') + '" data-qt-queue-toggle="place" data-qt-place="' + qtCurrentPlace() + '" aria-pressed="' + (qtCurrentPlace() !== 'end' ? 'true' : 'false') + '" aria-label="Queue place: ' + place.label + '" title="' + qtEsc(qtQueuePlaceTitle()) + '">' +
            '<span class="codicon ' + place.icon + '"></span></button>' +
        '<button type="button" class="icon-btn qt-toggle-btn qt-fresh-toggle' + (qtFresh ? ' pressed' : '') + '" data-qt-queue-toggle="fresh" aria-pressed="' + (qtFresh ? 'true' : 'false') + '" aria-label="Fresh session" title="' + qtFreshTitle() + '">' +
            '<span class="codicon codicon-sparkle"></span></button>';
}

function qtQueuePlaceTitle() {
    var place = qtQueuePlaceInfo(qtCurrentPlace());
    var after = qtQueuePlaceInfo(qtNextQueuePlace(qtCurrentPlace()));
    return 'Queue place: ' + place.label + ' — every queue button of the todo panel puts its item ' + place.what + '. ' +
        'Click to switch to ' + after.label + ' (' + after.what + '); the switch goes end → top → next → end. ' +
        'It holds for the queue buttons of this bar and of a todo’s Run row, in every todo panel of this window; a direct Send has no place in the queue.';
}

function qtFreshTitle() {
    return 'Fresh: ' + (qtFresh ? 'on' : 'off') + ' — when on, a todo this panel queues or sends runs in a fresh session: a new one-prompt session based on the session picked ' +
        '(the default session of the run for the default buttons). It starts from that session’s conversation, changes nothing in it and is removed when the prompt is done. ' +
        'It holds for the buttons of this bar and of a todo’s Run row, in every todo panel of this window.';
}

/** Show the toggles' state on every copy (the bar's and an open Run row's). */
function qtApplyQueueToggles() {
    var all = document.querySelectorAll('[data-qt-queue-toggle]');
    var place = qtQueuePlaceInfo(qtCurrentPlace());
    for (var i = 0; i < all.length; i++) {
        var btn = all[i];
        var isPlace = btn.getAttribute('data-qt-queue-toggle') === 'place';
        // The switch: its icon is the place; pressed for top and next (end is the default). Fresh: a pressed toggle.
        var on = isPlace ? qtCurrentPlace() !== 'end' : qtFresh;
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.classList.toggle('pressed', on);
        btn.title = isPlace ? qtQueuePlaceTitle() : qtFreshTitle();
        if (isPlace) {
            btn.setAttribute('data-qt-place', qtCurrentPlace());
            btn.setAttribute('aria-label', 'Queue place: ' + place.label);
            var icon = btn.querySelector('.codicon');
            if (icon) { icon.className = 'codicon ' + place.icon; }
        }
    }
}

document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-qt-queue-toggle]') : null;
    if (!btn) { return; }
    e.preventDefault();
    if (btn.getAttribute('data-qt-queue-toggle') === 'place') {
        qtQueuePlace = qtNextQueuePlace(qtCurrentPlace());
        qtApplyQueueToggles();
        vscode.postMessage({ type: 'qtSetQueueToggle', which: 'place', place: qtQueuePlace });
        return;
    }
    qtFresh = btn.getAttribute('aria-pressed') !== 'true';
    qtApplyQueueToggles();
    vscode.postMessage({ type: 'qtSetQueueToggle', which: 'fresh', on: qtFresh });
});

/** A group todo's GROUP item buttons: in the default run without asking, or with the queue-target flow. */
document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.qt-group-item-btn') : null;
    if (!btn || !qtDetailTodo || btn.disabled) { return; }
    e.preventDefault();
    qtPauseButton(btn);
    vscode.postMessage(Object.assign({ type: 'qtQueueTodoGroup', questId: qtDetailQuestId(), todoId: qtDetailTodo.id, sourceFile: qtDetailTodo._sourceFile || undefined },
        btn.getAttribute('data-qt-group-item') === 'default' ? { defaultTarget: true } : {}));
});

/**
 * The double-click guard of the todo buttons (Send / Queue, Guide me): the
 * clicked button is paused for 2 s; the host also ignores the same todo sent
 * the same way within 3 s.
 */
function qtPauseButton(btn) {
    btn.disabled = true;
    setTimeout(function() { btn.disabled = false; }, 2000);
}

/**
 * Start process\u2026 (02b_rcy1c): the button asks the host for the processes; the overlay shows them through the shared
 * two-level picker (media/shared/processPicker.js, window.TomProcessPicker); a pick asks the host to start it, which
 * asks the lane and the declared variables and calls tomAi_startProcess's service.
 */
var qtStartProcessTarget = null;

/** The overlay with the processes to start, as the host sent them (qtStartProcessChoices). */
function qtShowStartProcessPicker(msg) {
    qtStartProcessTarget = { questId: msg.questId, todoId: msg.todoId };
    var old = document.getElementById('qt-start-process');
    if (old) { old.remove(); }
    var picker = window.TomProcessPicker;
    var row = function(p) {
        return '<li><button type="button" class="qt-sp-row" data-qt-sp-process="' + qtEsc(p.id) + '"' + (p.started ? ' disabled title="started on this todo already"' : '') + '>' +
            '<span class="qt-sp-name">' + qtEsc(p.name || p.id) + '</span> <code>' + qtEsc(p.id) + '</code>' +
            (p.kind === 'flow' ? ' <span class="qt-sp-kind">state-only</span>' : '') + '</button></li>';
    };
    var list = picker ? picker.html(picker.tree(msg.processes || []), row, { empty: 'No processes under _ai/processes/.' })
        : (msg.processes || []).map(row).join('');
    var box = document.createElement('div');
    box.id = 'qt-start-process';
    box.className = 'qt-start-process';
    box.innerHTML = '<div class="qt-sp-head"><span class="codicon codicon-play-circle"></span> Start a process on ' + qtEsc(msg.todoId) +
        '<span class="qt-sp-spacer"></span><button type="button" class="icon-btn qt-sp-close" title="Close"><span class="codicon codicon-close"></span></button></div>' +
        '<ul class="qt-sp-list">' + list + '</ul>';
    document.body.appendChild(box);
}

// Open process (02b_rcy3): a process badge or the editor's button — the PROCESS view, pinned to that todo process.
document.addEventListener('click', function(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-qt-open-process]') : null;
    if (!t) { return; }
    e.preventDefault();
    e.stopPropagation();
    vscode.postMessage({ type: 'qtOpenProcess', todoId: t.getAttribute('data-qt-open-process'), process: t.getAttribute('data-qt-process-id') || undefined, owner: t.getAttribute('data-qt-process-owner') || '' });
}, true);

document.addEventListener('click', function(e) {
    var t = e.target && e.target.closest ? e.target : null;
    if (!t) { return; }
    var open = t.closest('.qt-start-process-btn');
    if (open && qtDetailTodo && !open.disabled) {
        e.preventDefault();
        vscode.postMessage({ type: 'qtGetStartProcesses', questId: qtDetailQuestId(), todoId: qtDetailTodo.id });
        return;
    }
    if (t.closest('.qt-sp-close')) {
        var box = document.getElementById('qt-start-process');
        if (box) { box.remove(); }
        return;
    }
    var pick = t.closest('.qt-sp-row');
    if (pick && !pick.disabled && qtStartProcessTarget) {
        e.preventDefault();
        vscode.postMessage({ type: 'qtStartProcess', questId: qtStartProcessTarget.questId, todoId: qtStartProcessTarget.todoId, process: pick.getAttribute('data-qt-sp-process') });
        var b = document.getElementById('qt-start-process');
        if (b) { b.remove(); }
    }
});

/** The Send and Queue buttons (qtTodoButtonsRow): one delegated handler. */
function qtHandleTodoButtonClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.qt-todo-btn') : null;
    if (!btn || !qtDetailTodo || btn.disabled) { return; }
    e.preventDefault();
    qtPauseButton(btn);
    var which = btn.getAttribute('data-qt-todo-btn');
    vscode.postMessage(Object.assign({
        type: 'qtTodoButton',
        target: which === 'queue' || which === 'queueDefault' ? 'queue' : 'chat',
        questId: qtDetailQuestId(),
        todoId: qtDetailTodo.id,
        sourceFile: qtDetailTodo._sourceFile || undefined,
    }, which === 'queueDefault' ? { defaultTarget: true } : {}));
}
document.addEventListener('click', qtHandleTodoButtonClick);

/** The detail view's "Queue as todo item" button (vscimpb127). */
document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.qt-queue-item-detail-btn') : null;
    if (!btn || !qtDetailTodo || btn.disabled) { return; }
    e.preventDefault();
    qtPauseButton(btn);
    var asTodo = btn.getAttribute('data-qt-as-todo') === '1';
    vscode.postMessage(Object.assign({ type: 'qtQueueAsTodoItem', questId: qtDetailQuestId(), todoId: qtDetailTodo.id, sourceFile: qtDetailTodo._sourceFile || qtSourceFileForId(qtDetailKey()) || undefined }, asTodo ? { asTodo: true } : {}));
});

/** The Guide me buttons (qtUserActionRow): one delegated handler. */
function qtHandleGuideButtonClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.qt-guide-btn') : null;
    if (!btn || !qtDetailTodo || btn.disabled) { return; }
    e.preventDefault();
    qtPauseButton(btn);
    vscode.postMessage({
        type: 'qtGuideUserAction',
        target: btn.getAttribute('data-qt-guide') === 'queue' ? 'queue' : 'chat',
        questId: qtDetailQuestId(),
        todoId: qtDetailTodo.id,
        sourceFile: qtDetailTodo._sourceFile || undefined,
    });
}
document.addEventListener('click', qtHandleGuideButtonClick);

/** The ID field's edit button (qtIdEditButton): the host asks for the new id and renames. */
function qtHandleIdEditClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.qt-id-edit-btn') : null;
    if (!btn) return;
    e.preventDefault();
    vscode.postMessage({
        type: 'qtRenameTodo',
        questId: qtDetailQuestId(),
        todoId: btn.getAttribute('data-qt-rename') || '',
        sourceFile: btn.getAttribute('data-qt-rename-file') || undefined,
    });
}
document.addEventListener('click', qtHandleIdEditClick);

function qtShowMassAddOverlay() {
    var overlay = document.getElementById('qt-mass-overlay');
    var panel = document.getElementById('qt-mass-panel');
    if (!overlay || !panel) return;
    var count = 15;
    var html = '<h3>Mass Add Todos</h3>';
    for (var i = 0; i < count; i++) {
        var num = i + 1;
        var defId = 'todo-' + Date.now().toString(36) + '-' + num;
        html += '<div class="qt-mass-row" data-qt-mass-idx="' + i + '">' +
            '<div class="qt-mass-r1">' +
            '<span class="qt-mass-row-num">' + num + '</span>' +
            '<input name="id" placeholder="ID" value="' + defId + '">' +
            '<input name="title" placeholder="Title (required)">' +
            '<select name="priority"><option value="low">low</option><option value="medium" selected>medium</option><option value="high">high</option><option value="critical">critical</option></select>' +
            '</div>' +
            '<div class="qt-mass-r2"><textarea name="description" placeholder="Description (optional)" data-completion="on"></textarea></div>' +
            '</div>';
    }
    html += '<div class="qt-mass-footer">' +
        '<button class="secondary" id="qt-mass-cancel">Cancel</button>' +
        '<button class="primary" id="qt-mass-create">Create Todos</button>' +
        '</div>';
    panel.innerHTML = html;
    overlay.classList.add('visible');
    document.getElementById('qt-mass-cancel').addEventListener('click', function() {
        overlay.classList.remove('visible');
    });
    document.getElementById('qt-mass-create').addEventListener('click', function() {
        var rows = panel.querySelectorAll('.qt-mass-row');
        var todos = [];
        for (var j = 0; j < rows.length; j++) {
            var row = rows[j];
            var idVal = row.querySelector('input[name="id"]').value.trim();
            var titleVal = row.querySelector('input[name="title"]').value.trim();
            var priVal = row.querySelector('select[name="priority"]').value;
            var descVal = row.querySelector('textarea[name="description"]').value.trim();
            if (!idVal || !titleVal) continue;
            todos.push({ id: idVal, title: titleVal, priority: priVal, description: descVal || titleVal, status: 'not-started' });
        }
        if (!todos.length) {
            vscode.postMessage({ type: 'qtShowError', message: 'Fill in at least one row (ID + Title required).' });
            return;
        }
        // The host asks where they go (and an id that is taken); the overlay stays until they are created (addtodo1).
        var massCreate = document.getElementById('qt-mass-create');
        if (massCreate.disabled) { return; }
        massCreate.disabled = true;
        vscode.postMessage({ type: 'qtMassCreate', questId: qtCurrentQuestId, file: qtCurrentFile, todos: todos });
    });
    // Close overlay on background click
    overlay.addEventListener('click', function(e) {
        if (e.target === overlay) overlay.classList.remove('visible');
    });
}
function qtEsc(s) { if (!s) return ''; return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function qtStatusOptions(cur) {
    var opts = ['not-started','in-progress','blocked','decision-needed','failed','waiting-for-repeat','group','completed','cancelled'];
    return opts.map(function(o) { return '<option value="' + o + '"' + (o === cur ? ' selected' : '') + '>' + o + '</option>'; }).join('');
}
/** The Role select's hover help (gsel3). */
var QT_ROLE_TITLE = 'The role the todo runs in: a queued prompt for it runs as this role (its tools, ${role}, the role text), before the queue item\'s, the process step\'s, the run\'s default and the chat variable role. Default role: none of its own.';

/** The Role select's options: Default role (none), the roles under _ai/roles, and a stored role that is not among them. */
function qtRoleOptions(cur) {
    var current = cur || '';
    var roles = qtRoles.slice();
    if (current && roles.indexOf(current) < 0) { roles.push(current); }
    return '<option value=""' + (current ? '' : ' selected') + '>Default role</option>' + roles.map(function(r) {
        var unknown = qtRoles.indexOf(r) < 0;
        return '<option value="' + qtEsc(r) + '"' + (r === current ? ' selected' : '') + '>' + qtEsc(r) + (unknown ? ' (not in _ai/roles)' : '') + '</option>';
    }).join('');
}

/** The Profile select's hover help (vscimpb174). */
var QT_PROFILE_TITLE = 'The Anthropic profile the todo is done with: a prefix* walk, a GROUP or TODO item and this panel\'s Send, Guide me and Queue run every prompt of the todo with it, before the queue item\'s profile and the run\'s default. (run default): none of its own.';

/** A profile as the field and the chip name it: its name, else its id. */
function qtProfileLabel(id) {
    var p = qtProfiles.filter(function(x) { return x.id === id; })[0];
    return p ? (p.name || p.id) : id;
}

/** The Profile select's options: (run default), the window's profiles with their model, and a stored profile it does not have. */
function qtProfileOptions(cur) {
    var current = cur || '';
    var known = qtProfiles.some(function(p) { return p.id === current; });
    return '<option value=""' + (current ? '' : ' selected') + '>(run default)</option>' +
        qtProfiles.map(function(p) {
            return '<option value="' + qtEsc(p.id) + '"' + (p.id === current ? ' selected' : '') + '>' + qtEsc((p.name || p.id) + (p.model ? ' \u2014 ' + p.model : '')) + '</option>';
        }).join('') +
        (current && !known ? '<option value="' + qtEsc(current) + '" selected>' + qtEsc(current) + ' (not in this window\'s configuration)</option>' : '');
}

/** A row's profile chip (vscimpb174): the short name of the profile the todo names; red when this window has none of it. */
function qtProfileChip(t) {
    if (!t || !t.profile) return '';
    var p = qtProfiles.filter(function(x) { return x.id === t.profile; })[0];
    var name = qtProfileLabel(t.profile);
    var shortName = name.length > 14 ? name.slice(0, 13) + '\u2026' : name;
    var missing = qtProfiles.length > 0 && !p;
    var title = missing
        ? 'Profile ' + t.profile + ': this window\'s configuration has no such profile \u2014 sending or queuing the todo is refused until it does'
        : 'Done with profile ' + name + (p && p.model ? ' (' + p.model + ')' : '') + ': its prompts run with it';
    return '<span class="qt-profile-chip' + (missing ? ' missing' : '') + '" title="' + qtEsc(title) + '"><span class="codicon codicon-hubot"></span>' + qtEsc(shortName) + '</span>';
}

/** The Chat variables rows of the form being edited (vscimpb174): [[name, value], ...] and the restore flag. */
var qtFormChatVars = [];
var qtFormChatVarsRestore = true;

/** The Chat variables section: name = value rows, an add button, and "Put them back after the todo". */
function qtChatVarsSection(todo) {
    var cv = todo && todo.chat_variables;
    qtFormChatVars = cv && cv.values ? Object.keys(cv.values).map(function(k) { return [k, String(cv.values[k])]; }) : [];
    qtFormChatVarsRestore = !(cv && cv.restore === false);
    return qtFormRow('Chat variables', '<div id="qt-d-chatvars" class="qt-chatvars" title="Chat variables set in the todo\'s run while it runs; the chat variable todo holds <quest>/<id> either way">' + qtChatVarsRowsHtml() + '</div>' +
        '<div class="qt-chatvars-bar"><button class="qt-edit-btn" id="qt-d-chatvar-add" title="Add a chat variable">\u2795</button>' +
        '<label class="qt-chatvars-restore" title="When the todo\'s iteration ends, put each variable back to its value before (or remove it when it had none); unticked, they stay as set">' +
        '<input type="checkbox" id="qt-d-chatvar-restore"' + (qtFormChatVarsRestore ? ' checked' : '') + '> Put them back after the todo</label></div>');
}

function qtChatVarsRowsHtml() {
    return qtFormChatVars.map(function(row, i) {
        return '<div class="qt-chatvar-row" data-qt-cv="' + i + '">' +
            '<input class="qt-cv-name" placeholder="name" value="' + qtEsc(row[0]) + '">' +
            '<span class="qt-cv-eq">=</span>' +
            '<input class="qt-cv-value" placeholder="value" value="' + qtEsc(row[1]) + '">' +
            '<button class="qt-edit-btn qt-cv-remove" title="Remove this variable">\u00d7</button></div>';
    }).join('');
}

/** The chat variables as the form sends them: null clears them; undefined when the form has no such section. */
function qtReadChatVarsForm() {
    if (!document.getElementById('qt-d-chatvars')) return undefined;
    var values = {};
    var any = false;
    qtFormChatVars.forEach(function(row) {
        var name = String(row[0] || '').trim();
        if (!name) return;
        values[name] = String(row[1] || '');
        any = true;
    });
    if (!any && qtFormChatVarsRestore) return null;
    return qtFormChatVarsRestore ? { values: values } : { values: values, restore: false };
}

/** Wire the Chat variables section; `save` runs after a change (the detail form's auto-save; nothing on the new-todo form). */
function qtWireChatVars(save) {
    var box = document.getElementById('qt-d-chatvars');
    if (!box) return;
    var redraw = function() { box.innerHTML = qtChatVarsRowsHtml(); };
    box.addEventListener('input', function(e) {
        var row = e.target && e.target.closest ? e.target.closest('[data-qt-cv]') : null;
        if (!row) return;
        var i = Number(row.getAttribute('data-qt-cv'));
        qtFormChatVars[i] = [row.querySelector('.qt-cv-name').value, row.querySelector('.qt-cv-value').value];
    });
    box.addEventListener('change', function() { if (save) save(); });
    box.addEventListener('click', function(e) {
        var btn = e.target && e.target.closest ? e.target.closest('.qt-cv-remove') : null;
        if (!btn) return;
        qtFormChatVars.splice(Number(btn.closest('[data-qt-cv]').getAttribute('data-qt-cv')), 1);
        redraw();
        if (save) save();
    });
    document.getElementById('qt-d-chatvar-add').addEventListener('click', function(e) {
        e.preventDefault();
        qtFormChatVars.push(['', '']);
        redraw();
        var inputs = box.querySelectorAll('.qt-cv-name');
        if (inputs.length) inputs[inputs.length - 1].focus();
    });
    document.getElementById('qt-d-chatvar-restore').addEventListener('change', function() {
        qtFormChatVarsRestore = this.checked;
        if (save) save();
    });
}

function qtPriorityOptions(cur) {
    var opts = ['','low','medium','high','critical'];
    return '<option value="">(none)</option>' + opts.filter(Boolean).map(function(o) { return '<option value="' + o + '"' + (o === cur ? ' selected' : '') + '>' + o + '</option>'; }).join('');
}

// ── Quest TODO Message listener (handled via accordion message routing) ──
function qtHandleMessage(msg) {
    switch(msg.type) {
        case 'qtStartProcessChoices':
            qtShowStartProcessPicker(msg);
            break;
        case 'qtQuests':
            qtQuestList = (msg.quests || []).slice();
            var sel = document.getElementById('qt-quest-select');
            if (sel) {
                sel.innerHTML = msg.quests.map(function(q) { return '<option value="' + q + '"' + (q === msg.activeQuest ? ' selected' : '') + '>' + q + '</option>'; }).join('') +
                    '<option disabled>──────────</option>' +
                    '<option value="__all_quests__">All quests</option>' +
                    '<option value="__all_workspace__">All workspace todos</option>';
                if (msg.activeQuest) { qtCurrentQuestId = msg.activeQuest; qtWindowQuestId = msg.activeQuest; }
                else if (msg.quests.length) qtCurrentQuestId = msg.quests[0];
            }
            // Pre-select the default file if the backend specifies one
            if (msg.defaultFile) {
                qtCurrentFile = msg.defaultFile;
                var dfsel = document.getElementById('qt-file-select');
                if (dfsel) dfsel.value = msg.defaultFile;
            }
            break;
        case 'qtFiles':
            var fsel = document.getElementById('qt-file-select');
            if (fsel) {
                var curFile = qtCurrentFile;
                fsel.innerHTML = '<option value="all">All files</option>' +
                    msg.files.map(function(f) { return '<option value="' + qtEsc(f) + '"' + (f === curFile ? ' selected' : '') + '>' + qtEsc(f) + '</option>'; }).join('');
                // Explicitly set value after innerHTML rebuild to ensure selection sticks
                if (curFile && curFile !== 'all') fsel.value = curFile;
            }
            break;
        case 'qtDependencyCleanupDone':
            // The cleanup wrote the todo files: load the list shown again.
            vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
            break;
        case 'qtQueueChanged':
            // Queued todos changed: load the list shown again, with its marks.
            vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
            break;
        case 'qtTodos':
            qtTodos = msg.todos || [];
            if (msg.questId === '__session__') qtRenderSessionSwitch(msg.sessionSwitch);
            // The selection as this list keys it (a bare id in a list of several quests, a key in a list of one).
            if (qtSelectedTodoId) { qtSelectedTodoId = qtNormalizeKey(qtSelectedTodoId); }
            qtRenderList();
            // If the previously-selected todo is gone (file emptied, switched,
            // or the entry removed externally), revert the detail pane to the
            // empty "pick a todo" state instead of stranding a stale edit form
            // for an entry that no longer exists (Bug 2).
            // A form the user is working in stays (todoedit1): a list read while the file was being rewritten can
            // briefly lack the todo, and clearing the form would lose the typed text.
            if (qtSelectedTodoId && !qtTodoByKey(qtSelectedTodoId) && !qtDetailFormBusy()) {
                qtSelectedTodoId = '';
                var dpStale = document.getElementById('qt-detail-pane');
                if (dpStale) dpStale.innerHTML = '<div class="qt-empty-detail">Select a todo to view details</div>';
            }
            if (qtPendingSelectTodoId) {
                // A reveal names the todo by id and quest; a bare id in a list of several quests is the window's quest's.
                var pendingRow = qtTodoByKey(qtKeyFor(qtPendingSelectQuestId, qtPendingSelectTodoId));
                if (pendingRow) {
                    qtSelectedTodoId = qtKeyOf(pendingRow);
                    qtNavPush(qtSelectedTodoId);
                    qtExpandGroupForTodo(qtSelectedTodoId);
                    qtRenderList();
                    qtRequestTodoDetail(qtSelectedTodoId);
                    qtPendingSelectTodoId = '';
                    qtPendingSelectQuestId = '';
                    vscode.postMessage({ type: 'qtConsumePendingSelect' });
                }
            }
            break;
        case 'qtVersionCheckDone': {
            var buStatus = document.getElementById('qt-bu-status');
            if (buStatus) { buStatus.textContent = String(msg.text || ''); }
            document.querySelectorAll('[data-qt-bu-check]').forEach(function(b) { b.disabled = false; });
            break;
        }
        case 'qtBlockedUntilVerdicts':
            qtApplyBlockedUntilVerdicts(msg);
            break;
        case 'qtTodoDetail':
            if (msg.todo) qtRenderDetail(msg.todo);
            break;
        case 'qtSaved':
            qtSaveAcknowledged(!!msg.success);
            if (msg.success) {
                qtRenderList();
                // A group todo saved (members added, removed, reordered): its section in the list and the
                // members' Part of chips come from the host, so the list is loaded again.
                if (qtDetailTodo && String(qtDetailTodo.id) === String(msg.todoId) && (!msg.questId || qtDetailQuestId() === msg.questId || !qtScopeMulti)
                    && (qtDetailTodo.status === 'group' || Array.isArray(qtDetailTodo.comprised_of))) {
                    vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
                }
            }
            break;
        case 'qtRuns':
            qtFillOnDoneRuns(msg.questId, msg.runs || []);
            break;
        case 'qtGroupRenamed':
            // A group renamed by its separator's button: keep the selection under its new id, load the list again.
            (msg.renames || []).forEach(function(r) {
                if (!r || r.from !== qtIdOfKey(qtSelectedTodoId)) return;
                if (qtScopeMulti && msg.questId && qtSelectedTodoId !== qtKeyFor(msg.questId, r.from)) return;
                qtSelectedTodoId = qtScopeMulti ? qtKeyFor(msg.questId || (qtTodoByKey(qtSelectedTodoId) ? qtQuestKey(qtTodoByKey(qtSelectedTodoId)) : ''), r.to) : r.to;
            });
            vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
            break;
        case 'qtGroupOrderChanged':
            // A group's members were reordered or removed (rmcfollow22): its detail again when it is the one shown.
            if (qtDetailTodo && String(qtDetailTodo.id) === String(msg.groupId || '') && (!msg.questId || qtDetailQuestId() === msg.questId)) {
                vscode.postMessage({ type: 'qtGetTodo', questId: msg.questId || qtCurrentQuestId, todoId: String(qtDetailTodo.id), sourceFile: qtSourceFileForId(qtSelectedTodoId) || undefined });
            }
            break;
        case 'qtRenamed':
            // Renamed by the ID edit button: select it under its new id and load the list again.
            qtSelectedTodoId = msg.todoId ? qtKeyFor(msg.questId || qtDetailQuestId(), msg.todoId) : '';
            vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
            break;
        case 'qtCreated':
            // Cancelled in a picker or refused: the form stays as it is, Create usable again.
            if (!msg.success) {
                var againBtn = document.getElementById('qt-btn-create');
                if (againBtn) { againBtn.disabled = false; }
            }
            if (msg.success) {
                qtSelectedTodoId = msg.todo && msg.todo.id ? qtKeyFor(msg.questId || (qtCurrentQuestId.indexOf('__') === 0 ? '' : qtCurrentQuestId), msg.todo.id) : '';
                // Auto-refresh list from backend to pick up new todo
                vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
                if (msg.todo) qtRenderDetail(msg.todo);
            }
            break;
        case 'qtDeleted':
            if (msg.success) {
                qtSelectedTodoId = '';
                var dp = document.getElementById('qt-detail-pane');
                if (dp) dp.innerHTML = '<div class="qt-empty-detail">Select a todo to view details</div>';
                // Remove deleted item client-side and re-render immediately
                // Only the deleted todo's row: in a list of several quests another quest's todo may share its id.
                qtTodos = qtTodos.filter(function(t) { return t.id !== msg.todoId || (qtScopeMulti && msg.questId && qtQuestKey(t) !== msg.questId); });
                qtRenderList();
            }
            break;
        case 'qtArchiveResult':
            // Archive/delete-to-file completed (TRA02): refresh the list from
            // the backend; the qtTodos handler clears a now-missing selection.
            if (msg.success) {
                vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
                if (qtCurrentQuestId && qtCurrentQuestId.indexOf('__') !== 0) {
                    // The -archived/-deleted sibling may have just been created.
                    vscode.postMessage({ type: 'qtGetFiles', questId: qtCurrentQuestId });
                }
                // Members moved into (or out of) a group todo: the open detail shows them at once.
                if (msg.refreshDetail && qtSelectedTodoId) { qtRequestTodoDetail(qtSelectedTodoId); }
            }
            break;
        case 'qtQueueOpen':
            // The remote: the quests with an open window; the Queue button follows them.
            qtQueueOpenQuests = Array.isArray(msg.quests) ? msg.quests.slice() : [];
            qtRefreshRemoteQueue();
            break;
        case 'qtDecisionBack':
            // A decision answer the host refused: the field shows the stored text again.
            if (qtDetailTodo && qtDetailTodo.id === msg.todoId && qtSelectedTodoId) { qtRequestTodoDetail(qtSelectedTodoId); }
            break;
        case 'qtStatusResult':
            // Complete/cancel/reopen set status in place: refresh the list from
            // the backend and clear the stack after a stack operation. Also
            // re-fetch the open detail so the details pane reflects the new
            // status (fix b) — a single-todo change leaves the selection intact.
            // A refused write because the status changed meanwhile (`stale`) reloads them too.
            if (msg.success || msg.stale) {
                if (msg.wasStack) qtClearStack();
                vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
                if (!msg.wasStack && qtSelectedTodoId) qtRequestTodoDetail(qtSelectedTodoId);
            }
            break;
        case 'qtStatusConfirmResult':
            if (!qtPendingStatusChange) break;
            var pending = qtPendingStatusChange;
            qtPendingStatusChange = null;
            if (!msg.confirmed) break;
            var statusSel = document.getElementById('qt-d-status');
            if (statusSel) statusSel.value = pending.status;
            var today = new Date().toISOString().slice(0, 10);
            var cdInput = document.getElementById('qt-d-completed-date');
            var cbInput = document.getElementById('qt-d-completed-by');
            if (cdInput) cdInput.value = today;
            if (cbInput) cbInput.value = qtUserName || cbInput.value || '';
            if (qtDetailTodo) qtDetailTodo.status = pending.status;
            qtAutoSave();
            qtUpdateArchiveButtons();
            break;
        case 'qtMarkdownHtml':
            tomMdOverlayShow(msg.title, msg.html);
            break;
        case 'qtState':
            if (msg.state) {
                var st = msg.state;
                if (st.sortFields && st.sortFields.length) {
                    qtSortFields = st.sortFields;
                }
                if (st.grouped === false) { qtGroupByPrefix = false; }
                qtGroupsByStem = st.groupsByStem === true;
                qtHideGroupMembers = st.hideGroupMembers === true;
                qtUpdateGroupMembersButton();
                qtHideGenerated = st.hideGenerated !== false;
                qtUpdateHideGeneratedButton();
                qtShowCandidates = st.showCandidates === true;
                qtUpdateShowCandidatesButton();
                qtUpdateSortIndicator();
                if (st.tagScope === 'quest' || st.tagScope === 'all') {
                    qtTagPickerScope = st.tagScope;
                }
                if (st.filterState) {
                    var fs = st.filterState;
                    qtFilterState = {
                        status: fs.status || [],
                        priority: fs.priority || [],
                        tags: fs.tags || [],
                        userAction: fs.userAction || [],
                        blocking: fs.blocking || [],
                        overdue: fs.overdue || [],
                        createdFrom: fs.createdFrom || '',
                        createdTo: fs.createdTo || '',
                        updatedFrom: fs.updatedFrom || '',
                        updatedTo: fs.updatedTo || '',
                        completedFrom: fs.completedFrom || '',
                        completedTo: fs.completedTo || ''
                    };
                    qtUpdateFilterIndicator();
                }
            }
            break;
        case 'qtProjectChoices':
            qtProjectChoices = { questId: msg.questId || '', root: msg.root || '', projects: Array.isArray(msg.projects) ? msg.projects : [], error: msg.error || '' };
            if (window._qtRenderScopePopupProjects) window._qtRenderScopePopupProjects();
            qtRenderProjectPickerList();
            break;
        case 'qtPathExtAppAvailability':
            if (msg.paths) {
                Object.keys(msg.paths).forEach(function(p) { qtPathExtAppAvailability[p] = !!msg.paths[p]; });
                qtRefreshRefsBody(true);
                qtRefreshScopeBody(true);
            }
            break;
        case 'qtAllTags':
            if (msg.tags) {
                if (qtTagPickerCallback) {
                    qtTagPickerCallback(msg.tags);
                    qtTagPickerCallback = null;
                } else {
                    // Scope changed — refresh list in-place preserving checked state
                    var list = document.getElementById('qt-tag-picker-list');
                    if (list) {
                        var checked = {};
                        list.querySelectorAll('.qt-tag-picker-item').forEach(function(it) {
                            var cb = it.querySelector('input[type="checkbox"]');
                            if (cb && cb.checked) checked[it.dataset.qtPickTag] = true;
                        });
                        qtFormTags.forEach(function(t) { checked[t] = true; });
                        list.innerHTML = qtBuildTagPickerItems(msg.tags, checked);
                        qtAttachTagPickerItemHandlers();
                    }
                }
            }
            break;
        case 'qtScopeData':
            // Populate datalists in scope popup
            var dlProj = document.getElementById('qt-dl-projects');
            var dlMod = document.getElementById('qt-dl-modules');
            var dlArea = document.getElementById('qt-dl-areas');
            if (dlProj && msg.projects) dlProj.innerHTML = msg.projects.map(function(p) { return '<option value="' + qtEsc(p) + '">'; }).join('');
            if (dlMod && msg.modules) dlMod.innerHTML = msg.modules.map(function(m) { return '<option value="' + qtEsc(m) + '">'; }).join('');
            if (dlArea && msg.areas) dlArea.innerHTML = msg.areas.map(function(a) { return '<option value="' + qtEsc(a) + '">'; }).join('');
            break;
        case 'qtBrowsedFile':
            if (msg.purpose === 'scope-files') {
                if (!window._qtScopePopupFiles) window._qtScopePopupFiles = [];
                if (window._qtScopePopupFiles.indexOf(msg.path) < 0) {
                    window._qtScopePopupFiles.push(msg.path);
                }
                if (window._qtRenderScopePopupFiles) {
                    window._qtRenderScopePopupFiles();
                } else {
                    var ta = document.getElementById('qt-p-scope-files');
                    if (ta) { ta.value = ta.value ? ta.value + '\\n' + msg.path : msg.path; }
                }
            } else if (msg.purpose === 'ref-path') {
                var inp = document.getElementById('qt-p-ref-path');
                if (inp) inp.value = msg.path;
            }
            break;
        case 'qtUserNameResult':
            if (msg.userName) qtUserName = msg.userName;
            break;
        case 'qtAspects':
            qtAspects = msg.aspects && typeof msg.aspects === 'object' ? msg.aspects : null;
            qtAspectRun = msg.runGuidelines || undefined;
            qtAspectRunRole = msg.runDefaultRole || '';
            qtRefreshTodoAspectRow();
            if (typeof qtRenderList === 'function') { qtRenderList(); }
            break;
        case 'qtAspectChanged':
            if (qtDetailTodo && qtDetailTodo.id === msg.todoId && (!qtScopeMulti || !msg.questId || qtDetailQuestId() === msg.questId)) {
                if (msg.guidelines) { qtDetailTodo.guidelines = msg.guidelines; } else { delete qtDetailTodo.guidelines; }
                qtRefreshTodoAspectRow();
            }
            break;
        case 'qtReleaseChoices': {
            qtReleaseChoices = { questId: msg.questId || '', products: Array.isArray(msg.products) ? msg.products : [], processes: Array.isArray(msg.processes) ? msg.processes : [] };
            qtRefreshReleaseSelects();
            break;
        }
        case 'qtProfiles': {
            qtProfiles = Array.isArray(msg.profiles) ? msg.profiles.filter(function(p) { return p && p.id; }) : [];
            // A form already open gets the choices it was drawn without; the rows their chips.
            var profileSel = document.getElementById('qt-d-profile');
            if (profileSel) { profileSel.innerHTML = qtProfileOptions(profileSel.value); }
            if (typeof qtRenderList === 'function' && qtTodos.length) { qtRenderList(); }
            break;
        }
        case 'qtRoles': {
            qtRoles = Array.isArray(msg.roles) ? msg.roles.slice() : [];
            // A form already open gets the choices it was drawn without.
            var roleSel = document.getElementById('qt-d-role');
            if (roleSel) { roleSel.innerHTML = qtRoleOptions(roleSel.value); }
            break;
        }
        case 'qtExtAppAvailable':
            var extBtn = document.getElementById('qt-btn-open-ext');
            if (extBtn) extBtn.style.display = msg.available ? '' : 'none';
            break;
        case 'qtTodosForPicker':
            if (msg.questIds) { window._qtPickerQuestList = msg.questIds; }
            if (msg.todos && window._qtTodoPickerCategory) {
                qtUpdateTodoPickerList(msg.todos, window._qtTodoPickerCategory);
                // Update quest dropdown if it was empty and we now have quest list
                var tpQuest = document.getElementById('qt-tp-quest');
                if (tpQuest && tpQuest.options.length === 0 && window._qtPickerQuestList) {
                    window._qtPickerQuestList.forEach(function(q) {
                        var opt = document.createElement('option');
                        opt.value = q;
                        opt.textContent = q;
                        tpQuest.appendChild(opt);
                    });
                }
            }
            break;
        case 'qtQueueToggles':
            // The queue-place switch and the Fresh toggle, kept by the host for every todo panel of the window.
            qtQueuePlace = msg.place === 'top' || msg.place === 'next' ? msg.place : 'end';
            qtFresh = msg.fresh === true;
            qtApplyQueueToggles();
            break;
        case 'qtDoneNotification':
            // The Done notification toggle, kept per quest by the host (unset: off; disabled without a template).
            qtSetDoneNotificationLook(msg.on === true, msg.available !== false);
            break;
        case 'qtScope':
            qtApplyScope(msg);
            break;
        case 'qtRefreshRequest':
            // A todo file changed: load again what the panel shows.
            qtReloadView();
            break;
        case 'qtTemplatePicked': {
            // The template picker's choice: set as the select's change did, and shown on the button.
            var pickedSel = document.getElementById('qt-template-select');
            var offered = pickedSel && typeof msg.id === 'string'
                && Array.prototype.some.call(pickedSel.options, function(o) { return o.value === msg.id; });
            if (offered) {
                pickedSel.value = msg.id;
                pickedSel.dispatchEvent(new Event('change'));
            }
            break;
        }
        case 'qtTemplates': {
            var templateSel = document.getElementById('qt-template-select');
            if (templateSel) {
                var available = msg.templates || [];
                // Preserve the user's current pick across refreshes when it is
                // still an offered option; otherwise use the computed default.
                // A transport switch changes the options, so a now-invalid pick
                // correctly falls back to the new transport's default (Bug 3).
                var prev = templateSel.value;
                // The placeholder (None) before the first list is no pick: the host's default applies then.
                var stillValid = qtTemplatesLoaded && available.some(function(t) { return t.id === prev; });
                qtTemplatesLoaded = true;
                var selected = stillValid ? prev : (msg.selected || '__none__');
                templateSel.innerHTML = available.map(function(t) {
                    return '<option value="' + qtEsc(t.id) + '">' + qtEsc(t.label) + '</option>';
                }).join('');
                templateSel.value = selected;
                if (templateSel.value !== selected) templateSel.value = '__none__';
                qtCurrentTemplate = templateSel.value || '__none__';
                qtRenderTemplateButton();
            }
            break;
        }
        case 'qtMassCreated': {
            // Created: the overlay closes; cancelled or refused before anything was written: it keeps its rows.
            var massBtn = document.getElementById('qt-mass-create');
            if (massBtn) { massBtn.disabled = false; }
            if (msg.success) {
                var massOverlay = document.getElementById('qt-mass-overlay');
                if (massOverlay) { massOverlay.classList.remove('visible'); }
                vscode.postMessage({ type: 'qtGetTodos', questId: qtCurrentQuestId, file: qtCurrentFile });
            }
            break;
        }
        case 'qtShowCandidates': {
            // A reveal of a todo the default filter hides (08a_rcy5): the toggle on.
            qtSetShowCandidates(msg.on !== false);
            break;
        }
        case 'qtPendingSelect': {
            var st = msg.state || {};
            var todoId = st.todoId || '';
            var targetFile = st.file || '';
            var targetQuestId = st.questId || '';
            if (todoId) {
                qtPendingSelectTodoId = todoId;
                qtPendingSelectQuestId = targetQuestId;
                // Switch quest if specified and different — a list of several quests keeps its scope (the host switched
                // it to the todo's quest when the quest is outside it) and selects the todo by quest and id.
                if (targetQuestId && targetQuestId !== qtCurrentQuestId && !qtScopeMulti) {
                    qtCurrentQuestId = targetQuestId;
                    var qsel0 = document.getElementById('qt-quest-select');
                    if (qsel0) qsel0.value = targetQuestId;
                    // Request updated file list for the new quest
                    vscode.postMessage({ type: 'qtGetFiles', questId: targetQuestId });
                }
                if (targetFile) {
                    qtCurrentFile = targetFile;
                    var fsel0 = document.getElementById('qt-file-select');
                    if (fsel0) fsel0.value = targetFile;
                }
                // Always request a refresh so the pending select gets consumed
                vscode.postMessage({ type: 'qtGetTodos', questId: qtScopeMulti ? qtCurrentQuestId : (targetQuestId || qtCurrentQuestId), file: qtScopeMulti ? 'all' : (targetFile || qtCurrentFile || 'all') });
            }
            break;
        }
    }
}

// ── The release model's fields (tom_todo_model 7, collab_execution 01a_cex6) ──

/** The Product and Work type choices of the quest the detail shows (the host answers qtReleaseChoices). */
var qtReleaseChoices = { questId: '', products: [], processes: [] };
var QT_REVIEW_VALUES = ['review', 'no_review', 'default'];
var QT_REVISIONING_MODES = ['main', 'releasebranch-strict', 'releasebranch-free'];

/** Ask for the Product and Work type choices of `questId` when they are not those of that quest yet. */
function qtRequestReleaseChoices(questId) {
    if (!questId || questId.indexOf('__') === 0 || qtReleaseChoices.questId === questId) return;
    vscode.postMessage({ type: 'qtGetReleaseChoices', questId: questId });
}

/**
 * The project picker's choices (01a_cex8): the listing of the workspace folder the todo's quest is bound to, from the
 * host's qtProjectChoices — `{name, path, language, duplicate}` each; `loaded` once the host answered for the quest.
 */
var qtProjectChoices = { questId: null, root: '', projects: [], error: '' };

/** Ask for the project choices of `questId` when they are not those of that quest yet. */
function qtRequestProjectChoices(questId) {
    var qid = questId || '';
    if (qtProjectChoices.questId === qid) return;
    vscode.postMessage({ type: 'qtGetProjectChoices', questId: qid });
}

/** Why a scope project name needs a look: not in the listing, or in it more than once; '' when fine or not loaded. */
function qtProjectNameNote(name) {
    if (qtProjectChoices.questId === null || qtProjectChoices.error) return '';
    var matches = qtProjectChoices.projects.filter(function(c) { return c.name === name; });
    if (!matches.length) return 'Not in the project listing of ' + (qtProjectChoices.root || 'this quest\'s workspace folder');
    if (matches.length > 1) return 'Names ' + matches.length + ' projects: ' + matches.map(function(c) { return c.path; }).join(', ');
    return '';
}

/** One choice's label: the name, its language, and its path (always shown for a duplicate name). */
function qtProjectChoiceLabel(c) {
    return c.name + ' \u2014 ' + c.language + (c.duplicate ? ' \u2014 ' + c.path : '');
}

/** The checkbox list of `scope.projects`, filtered by the picker's filter text. */
function qtRenderProjectPickerList() {
    var list = document.getElementById('qt-p-scope-project-list');
    if (!list) return;
    if (qtProjectChoices.error) { list.innerHTML = '<span class="qt-scope-summary">' + qtEsc(qtProjectChoices.error) + '</span>'; return; }
    if (qtProjectChoices.questId === null) return;
    var filterEl = document.getElementById('qt-p-scope-project-filter');
    var f = filterEl ? filterEl.value.trim().toLowerCase() : '';
    var selected = window._qtScopePopupProjects || [];
    var shown = qtProjectChoices.projects.filter(function(c) {
        return !f || c.name.toLowerCase().indexOf(f) >= 0 || c.path.toLowerCase().indexOf(f) >= 0 || c.language.toLowerCase().indexOf(f) >= 0;
    });
    if (!shown.length) { list.innerHTML = '<span class="qt-scope-summary">(no project matches)</span>'; return; }
    list.innerHTML = shown.map(function(c) {
        return '<label class="qt-project-choice" title="' + qtEsc(c.path) + '">' +
            '<input type="checkbox" data-qt-project-choice="' + qtEsc(c.name) + '"' + (selected.indexOf(c.name) >= 0 ? ' checked' : '') + '> ' +
            '<span class="qt-project-choice-name">' + qtEsc(c.name) + '</span> ' +
            '<span class="qt-project-choice-lang">' + qtEsc(c.language) + '</span> ' +
            '<span class="qt-project-choice-path' + (c.duplicate ? ' qt-project-choice-dup' : '') + '">' + qtEsc(c.path) + '</span></label>';
    }).join('');
    list.querySelectorAll('[data-qt-project-choice]').forEach(function(box) {
        box.addEventListener('change', function() {
            var name = box.dataset.qtProjectChoice;
            var arr = (window._qtScopePopupProjects || []).filter(function(v) { return v !== name; });
            if (box.checked) arr.push(name);
            window._qtScopePopupProjects = arr;
            if (window._qtRenderScopePopupProjects) window._qtRenderScopePopupProjects();
            // A duplicate name checks every project of that name: the todo claims them all.
            qtRenderProjectPickerList();
        });
    });
}

/** A select's options: an empty first option, the values, and a stored value not among them, marked. */
function qtValueOptions(values, current, emptyLabel, labelOf) {
    var list = values.slice();
    var html = '<option value="">' + qtEsc(emptyLabel) + '</option>';
    if (current && list.indexOf(current) < 0) list.push(current);
    list.forEach(function(v) {
        var known = values.indexOf(v) >= 0;
        html += '<option value="' + qtEsc(v) + '"' + (v === current ? ' selected' : '') + '>' + qtEsc(labelOf ? labelOf(v) : v) + (known ? '' : ' (unknown)') + '</option>';
    });
    return html;
}

function qtProductOptions(current) {
    var ids = qtReleaseChoices.products.map(function(p) { return p.id; });
    return qtValueOptions(ids, current, '(the quest’s own)', function(id) {
        var p = qtReleaseChoices.products.filter(function(x) { return x.id === id; })[0];
        return p && p.name ? id + ' — ' + p.name : id;
    });
}

function qtWorkTypeOptions(current) {
    return qtValueOptions(qtReleaseChoices.processes.concat(['none']), current, '(the run’s work type)');
}

/** The choices arrived: the selects rebuilt with their value kept. */
function qtRefreshReleaseSelects() {
    var product = document.getElementById('qt-d-product');
    if (product) { var pv = product.value; product.innerHTML = qtProductOptions(pv); product.value = pv; }
    var wt = document.getElementById('qt-d-work-type');
    if (wt) { var wv = wt.value; wt.innerHTML = qtWorkTypeOptions(wv); wt.value = wv; }
}

/** `phases` as text: a line per phase, its members comma-separated. */
function qtPhasesText(phases) {
    return (phases || []).map(function(p) { return (p || []).join(', '); }).join('\n');
}

/**
 * The Release section of the detail form: Product, Work type, Review, Revisioning mode, and what the release-todo,
 * planning and review tools write, read-only (group kind, release, release phase, change item, review and rework
 * round). Guidelines text, Resources and Phases are in Guidelines & variables, Scope & resources and Dependencies.
 */
function qtReleaseSection(todo) {
    var readOnly = [];
    if (todo.group_kind) readOnly.push(['Group kind', todo.group_kind]);
    if (todo.release) readOnly.push(['Release', todo.release]);
    if (todo.release_phase) readOnly.push(['Release phase', todo.release_phase]);
    if (todo.change_item) readOnly.push(['Change item', todo.change_item]);
    if (todo.review_round) readOnly.push(['Review round', String(todo.review_round)]);
    if (todo.rework_round) readOnly.push(['Rework round', String(todo.rework_round)]);
    return qtSection('release', 'Release', todo, { bodyId: 'qt-release', body:
        '<div class="qt-inline-row">' +
        qtFormRow('Product', '<select id="qt-d-product" title="The product the todo belongs to: a product of the quest (its quest.yaml); empty: the quest’s own">' + qtProductOptions(todo.product || '') + '</select>') +
        qtFormRow('Work type', '<select id="qt-d-work-type" title="On a group: the process that runs it when it is queued, or none; empty: the queuing run’s work type">' + qtWorkTypeOptions(todo.work_type || '') + '</select>') +
        '</div><div class="qt-inline-row">' +
        qtFormRow('Review', '<select id="qt-d-review" title="Whether the work is reviewed; the most specific value that is not default wins">' + qtValueOptions(QT_REVIEW_VALUES, todo.review || '', '(not set)') + '</select>') +
        qtFormRow('Revisioning mode', '<select id="qt-d-revisioning" title="How the unit queued at this level is revisioned; empty: the quest’s setting">' + qtValueOptions(QT_REVISIONING_MODES, todo.revisioning_mode || '', '(the quest’s)') + '</select>') +
        '</div>' +
        readOnly.map(function(r) {
            return qtFormRow(r[0], '<input readonly class="qt-readonly qt-release-readonly" value="' + qtEsc(r[1]) + '" title="Written by the release-todo, planning and review tools">');
        }).join('') });
}

/** The resource notation, as far as the form checks it before saving (the host checks it in full). */
function qtResourceError(line) {
    if (/^(git|git-release|named):\/\//.test(line)) {
        if (/[*?[\]{}]/.test(line)) return '"' + line + '": a path is plain (no globs; a folder ends in /)';
        return '';
    }
    if (/^[a-z][a-z+.-]*:\/\//i.test(line)) return '"' + line + '": the types are git://, git-release:// and named://';
    // Older forms are mapped by the host: <owner>/<repository>[#glob], github/…, ai:…, infra:…
    if (/^(github\/)?[^\/:#\s]+\/[^\/:#@\s]+(#.*)?$/.test(line) || /^(ai|infra):/.test(line)) return '';
    return '"' + line + '": a short form — write git://<server>/<owner>/<repository>, git-release://… or named://…';
}

function qtWireReleaseSection() {
    ['qt-d-product', 'qt-d-work-type', 'qt-d-review', 'qt-d-revisioning'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('change', qtAutoSave);
    });
    ['qt-d-guidelines-text', 'qt-d-phases'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('change', qtAutoSave);
    });
    var res = document.getElementById('qt-d-resources');
    if (res) res.addEventListener('change', function() {
        var bad = res.value.split('\n').map(function(l) { return l.trim(); }).filter(Boolean).map(qtResourceError).filter(Boolean);
        var err = document.getElementById('qt-d-resources-error');
        if (err) err.textContent = bad.join('; ');
        if (!bad.length) qtAutoSave();
    });
}

/**
 * The release fields of the form as updates: a field the todo had and the form emptied is cleared (null / ''); one
 * it never had and the form leaves empty is not written. Absent when the form has no Release section.
 */
function qtReadReleaseForm() {
    if (!document.getElementById('qt-release')) return {};
    var t = qtDetailTodo || {};
    var val = function(id) { var el = document.getElementById(id); return el ? el.value : undefined; };
    var str = function(id, key) {
        var v = val(id);
        if (v === undefined) return undefined;
        if (v.trim()) return v;
        return t[key] ? '' : undefined;
    };
    var lines = function(id) { var v = val(id); return v === undefined ? undefined : v.split('\n').map(function(l) { return l.trim(); }).filter(Boolean); };
    var out = {
        product: str('qt-d-product', 'product'),
        work_type: str('qt-d-work-type', 'work_type'),
        review: str('qt-d-review', 'review'),
        revisioning_mode: str('qt-d-revisioning', 'revisioning_mode'),
        guidelines_text: str('qt-d-guidelines-text', 'guidelines_text'),
    };
    var resources = lines('qt-d-resources');
    if (resources !== undefined) out.resources = resources.length ? resources : (Array.isArray(t.resources) && t.resources.length ? null : undefined);
    var phaseLines = lines('qt-d-phases');
    if (phaseLines !== undefined) {
        var phases = phaseLines.map(function(l) { return l.split(',').map(function(m) { return m.trim(); }).filter(Boolean); }).filter(function(p) { return p.length; });
        out.phases = phases.length ? phases : (Array.isArray(t.phases) && t.phases.length ? null : undefined);
    }
    return out;
}

/** The Processes section: each process of the todo with its position or status, its lane and its history; read-only. */
function qtProcessesSection(todo) {
    var list = Array.isArray(todo.processes) ? todo.processes : [];
    var rows = list.map(function(p, i) {
        var name = p.owner ? p.process + '@' + p.owner : p.process;
        var where = qtProcessPosition(p.position);
        var history = (p.history || []).slice().reverse().map(function(h) {
            return '<li>' + qtEsc((h.status || qtProcessPosition(h.position) || '?') + ' — ' + String(h.at || '').replace('T', ' ') + (h.by ? ' (' + h.by + ')' : '')) + '</li>';
        }).join('');
        return '<div class="qt-process-entry" data-qt-process="' + i + '">' +
            '<div class="qt-process-line"><span class="codicon codicon-workflow"></span> <b>' + qtEsc(name) + '</b>' +
            (where ? ' <span class="qt-process-position" title="Its position: phase › step">' + qtEsc(where) + '</span>' : '') +
            (p.status ? ' <span class="qt-process-status" title="Its flow status">' + qtEsc(p.status) + '</span>' : '') +
            (p.run ? ' <span class="qt-process-run" title="The lane it runs in">run ' + qtEsc(p.run) + '</span>' : '') +
            (p.position && qtDetailTodo ? ' <button type="button" class="icon-btn qt-open-process-btn" data-qt-open-process="' + qtEsc(qtDetailTodo.id) + '" data-qt-process-id="' + qtEsc(p.process) + '" data-qt-process-owner="' + qtEsc(p.owner || '') + '" title="Open process: the PROCESS view, pinned to this todo\'s ' + qtEsc(p.process) + '"><span class="codicon codicon-type-hierarchy"></span></button>' : '') + '</div>' +
            (history ? '<ul class="qt-process-history" title="Its history, newest first">' + history + '</ul>' : '') +
            '</div>';
    }).join('');
    return qtSection('processes', 'Processes', todo, { bodyId: 'qt-processes', body: rows,
        bodyTitle: 'Moved through the process tools (tomAi_startProcess, tomAi_setProcessState, tomAi_setFlowStatus); read-only here' });
}

/** A process position as `phase › step[ › sub-step]`: the top level of a stack, or a `phase/step` text. */
function qtProcessPosition(pos) {
    if (!pos) return '';
    if (typeof pos === 'string') return pos.split('/').filter(Boolean).join(' › ');
    var levels = Array.isArray(pos.levels) ? pos.levels : [pos];
    var top = levels[levels.length - 1] || {};
    return [top.phase, top.step, top.substep].filter(function(x) { return typeof x === 'string' && x; }).join(' › ');
}

/** The body by its type (the host prepares `_bodyView`): Markdown, text, a TomSpecs fragment's readable rendition. */
function qtBodySection(todo) {
    var v = todo._bodyView;
    var label = v ? ({ markdown: 'Markdown', text: 'text', readable: 'readable rendition', yaml: 'YAML (no readable rendition yet)', json: 'JSON' }[v.kind] || v.kind) : '';
    return qtSection('body', 'Body', todo, { bodyId: 'qt-body', body: v
        ? '<div class="qt-body-type" title="body_type">' + qtEsc(todo.body_type || '') + ' — ' + qtEsc(label) + '</div>' +
            '<pre class="qt-body qt-body-' + qtEsc(v.kind) + '">' + qtEsc(v.text) + '</pre>'
        : '' });
}

/** The phase (0-based) of a group's member `ref`, or -1 (no phases, or not in one). */
function qtPhaseOfMember(group, ref) {
    var phases = group && Array.isArray(group.phases) ? group.phases : [];
    for (var i = 0; i < phases.length; i++) { if ((phases[i] || []).indexOf(ref) >= 0) return i; }
    return -1;
}

/** A reference entry's chip in its row: the record's quest, and a deleted / archived / stale / missing record. */
function qtPointerChip(t) {
    if (!t || !t.ref) return '';
    var state = t.ref_state ? ' ' + t.ref_state : '';
    var title = 'A reference entry: the todo ' + t.ref + ' of quest ' + (t.record_quest || t.ref.split('/')[0]) +
        (t.ref_state ? ' — its record is ' + t.ref_state : '') + '. Its fields are the record’s; edit it there.';
    return '<span class="qt-pointer-chip' + state + '" title="' + qtEsc(title) + '"><span class="codicon codicon-link"></span>' +
        qtEsc(t.record_quest || t.ref.split('/')[0]) + (t.ref_state ? ' · ' + qtEsc(t.ref_state) : '') + '</span>';
}

/**
 * What lies inside release todos (10_cex3): their release phase todos, the groups in them and those groups' members,
 * down the `group_members` of the rows the list holds; keys `<quest>/<id>` (another quest's member by its ref).
 */
function qtReleaseInsideKeys(releaseRows) {
    var inside = {};
    var byKey = {};
    qtTodos.forEach(function(t) { byKey[qtQuestKey(t) + '/' + t.id] = t; });
    var stack = releaseRows.slice();
    while (stack.length) {
        var g = stack.pop();
        var quest = qtQuestKey(g);
        (g.group_members || []).forEach(function(m) {
            var key = (m.quest || quest) + '/' + m.id;
            if (inside[key]) { return; }
            inside[key] = true;
            if (byKey[key]) { stack.push(byKey[key]); }
        });
    }
    return inside;
}

/** The progress of a release todo: its release phase todos completed of all (from its `group_members`). */
function qtReleaseProgress(t) {
    var phases = t.group_members || [];
    var done = phases.filter(function(m) { return m.status === 'completed'; }).length;
    return { done: done, total: phases.length };
}

/**
 * The release todo's one row (10_cex3): title, release, process position and light, the progress of its release phase
 * todos; on the second line its id and the effective revisioning mode with its source; links into the RELEASE
 * EXPLORER and RELEASE PLANNING. A click on the row opens the RELEASE TODOS editor.
 */
function qtRenderReleaseTodoRow(t) {
    var key = qtKeyOf(t);
    var light = t.status === 'completed' ? 'green' : t.status === 'failed' || t.status === 'blocked' ? 'red' : t.status === 'decision-needed' ? 'yellow' : 'blue';
    var progress = qtReleaseProgress(t);
    var mode = t.release_mode ? t.release_mode.mode + ' (' + t.release_mode.source + (t.release_mode.from ? ' ' + t.release_mode.from : '') + ')' : '';
    return '<div class="qt-todo-item qt-release-row status-' + qtEsc(t.status || 'group') + (key === qtSelectedTodoId ? ' selected' : '') + '" data-qt-id="' + qtEsc(key) + '" title="The release todo of ' + qtEsc(t.release || '') + ': click to open the RELEASE TODOS editor (its release phase todos and their members)">' +
        '<div class="qt-todo-item-row1">' +
        '<span class="qt-release-light ' + light + '" title="' + qtEsc(t.status || '') + '">●</span>' +
        '<span class="codicon codicon-rocket"></span>' +
        '<span class="ttitle">' + qtEsc(t.title || '') + '</span>' +
        (t.release ? '<span class="qt-release-chip">' + qtEsc(t.release) + '</span>' : '') +
        (t.process_lines && t.process_lines.length ? '<span class="qt-release-process">' + qtEsc(t.process_lines[0]) + '</span>' : '') +
        (progress.total ? '<span class="qt-release-progress" title="Release phase todos completed">' + progress.done + '/' + progress.total + ' phases</span>' : '') +
        qtProcessBadges(t) +
        '<span class="qt-release-links">' +
        '<button class="qt-release-link" data-qt-release-open="explorer" title="Open in RELEASE EXPLORER"><span class="codicon codicon-telescope"></span></button>' +
        '<button class="qt-release-link" data-qt-release-open="planning" title="Open in RELEASE PLANNING"><span class="codicon codicon-project"></span></button>' +
        '</span></div><div class="qt-todo-item-row2"><span class="tid">' + qtEsc(t.id) + '</span>' +
        (mode ? '<span class="qt-release-mode" title="The effective revisioning mode and where it is set">' + qtEsc(mode) + '</span>' : '') + '</div></div>';
}

/** A reference entry's detail: its record's fields, read-only, marked with the record's quest; only Remove. */
function qtRenderPointerDetail(todo) {
    var pane = document.getElementById('qt-detail-pane');
    var quest = todo._recordQuest || String(todo.ref || '').split('/')[0];
    var state = todo._refState ? '<span class="qt-pointer-state">' + qtEsc(todo._refState) + '</span>' : '';
    var fields = [['Title', todo.title], ['Status', todo.status], ['Priority', todo.priority], ['Product', todo.product], ['Description', todo.description], ['Notes', todo.notes]]
        .filter(function(f) { return f[1]; })
        .map(function(f) { return qtFormRow(f[0], f[0] === 'Description' || f[0] === 'Notes'
            ? '<textarea readonly class="qt-readonly">' + qtEsc(f[1]) + '</textarea>'
            : '<input readonly class="qt-readonly" value="' + qtEsc(f[1]) + '">'); }).join('');
    pane.innerHTML = '<div class="qt-detail-form qt-pointer-detail">' +
        '<div class="qt-pointer-banner"><span class="codicon codicon-link"></span><span>A reference entry to <b>' + qtEsc(todo.ref) +
        '</b> — the record lives in quest <b>' + qtEsc(quest) + '</b>. Read-only here: edit the record in its quest.</span>' + state + '</div>' +
        (todo._refFindings && todo._refFindings.length ? '<div class="qt-pointer-findings">' + todo._refFindings.map(qtEsc).join('<br>') + '</div>' : '') +
        qtFormRow('ID', '<input readonly class="qt-readonly" id="qt-d-id" value="' + qtEsc(todo.id) + '">') +
        fields + qtProcessesSection(todo) + qtBodySection(todo) +
        '<div class="qt-form-actions"><button class="icon-btn" id="qt-btn-remove-pointer" title="Remove this reference entry from this quest; the record stays">🗑️ Remove reference entry</button></div></div>';
    qtAttachSectionHandlers();
    document.getElementById('qt-btn-remove-pointer').addEventListener('click', function() {
        vscode.postMessage({ type: 'qtDeleteTodo', questId: todo._resolvedQuestId || qtCurrentQuestId, todoId: todo.id, sourceFile: todo._sourceFile });
    });
}

// ── The remote (the idea remote_control, part-todos) ──
// On a paired device the detail is read only: the three status buttons (the todo's own status greyed out), the decision answer fields with Answer done
// and Skip, the Queue button (a quest without an open window gets a note instead), the agent answer.

/** The quest a todo of the list belongs to. */
function qtTodoQuestOf(todo) {
    if (todo && todo._resolvedQuestId) { return todo._resolvedQuestId; }
    return qtCurrentQuestId && qtCurrentQuestId.indexOf('__') !== 0 ? qtCurrentQuestId : qtWindowQuestId;
}

/**
 * The status buttons of a todo of `status`: always Complete, Cancel and Not started, the one it is already `current`
 * (shown greyed out, not clickable), so the row keeps the same three buttons (rmcfollow3).
 */
function qtRemoteStatusActions(status) {
    return [
        { type: 'qtCompleteTodo', label: 'Complete', icon: 'check', current: status === 'completed' },
        { type: 'qtCancelTodo', label: 'Cancel', icon: 'circle-slash', current: status === 'cancelled' },
        { type: 'qtReopenSelectedTodo', label: 'Not started', icon: 'issue-reopened', current: status === 'not-started' },
    ];
}

/** The Queue button of a todo, or the note for a quest without an open window. */
function qtRemoteQueueHtml(todo, quest) {
    if (qtQueueOpenQuests && qtQueueOpenQuests.indexOf(quest) === -1) {
        return '<div class="qt-remote-queue-note">open a window of ' + qtEsc(quest) + ' to queue</div>';
    }
    var group = todo.status === 'group' || (Array.isArray(todo.comprised_of) && todo.comprised_of.length > 0);
    return '<button type="button" class="qt-remote-btn" id="qt-remote-queue-btn" data-qt-group="' + (group ? '1' : '') + '"><span class="codicon codicon-list-ordered"></span> ' + (group ? 'Queue group' : 'Queue') + '</button>';
}

/** A text section: open by default for the Description, folded for the others. */
function qtRemoteTextSection(title, text, open) {
    if (!text || !String(text).trim()) { return ''; }
    return '<details class="qt-remote-section"' + (open ? ' open' : '') + '><summary>' + qtEsc(title) + '</summary><div class="qt-remote-text">' + qtEsc(String(text)) + '</div></details>';
}

/** The decisions: each with its question and an answer field (read only while the todo is in progress or closed). */
function qtRemoteDecisionsHtml(todo) {
    var list = Array.isArray(todo.decisions) ? todo.decisions : [];
    if (!list.length) { return ''; }
    var locked = ['in-progress', 'completed', 'cancelled'].indexOf(todo.status) !== -1;
    var rows = list.map(function(d, i) {
        d = d || {};
        return '<div class="qt-remote-decision">' +
            '<div class="qt-remote-decision-summary">' + qtEsc(d.summary || '(unnamed decision)') + '</div>' +
            (d.decision_needed ? '<div class="qt-remote-text">' + qtEsc(String(d.decision_needed)) + '</div>' : '') +
            '<textarea class="qt-remote-decision-answer" rows="3" data-qt-decision-index="' + i + '"' + (locked ? ' readonly' : '') + ' placeholder="Your answer">' + qtEsc(d.decision || '') + '</textarea>' +
            '</div>';
    }).join('');
    var buttons = todo.status === 'decision-needed'
        ? '<div class="qt-remote-row"><button type="button" class="qt-remote-btn" id="qt-remote-answer-done">Answer done</button><button type="button" class="qt-remote-btn" id="qt-remote-skip">Skip</button></div>'
        : '';
    return '<details class="qt-remote-section" open><summary>Decisions</summary>' + rows + buttons + '</details>';
}

/** The references: a file opens on its remote page (a Markdown file) or is the desk's. */
function qtRemoteRefsHtml(todo) {
    var refs = Array.isArray(todo.references) ? todo.references : [];
    if (!refs.length) { return ''; }
    var items = refs.map(function(r, i) {
        r = r || {};
        var label = r.path || r.url || r.description || '';
        var link = r.path || r.url ? '<a href="#" class="qt-remote-ref" data-qt-ref-index="' + i + '">' + qtEsc(label) + '</a>' : qtEsc(label);
        return '<li>' + link + (r.description && (r.path || r.url) ? ' — ' + qtEsc(r.description) : '') + '</li>';
    }).join('');
    return '<details class="qt-remote-section"><summary>References</summary><ul class="qt-remote-refs">' + items + '</ul></details>';
}

/** The remote's detail of `todo` (none: the empty pane). */
function qtRenderRemoteDetail(todo) {
    qtDetailTodo = todo;
    var pane = document.getElementById('qt-detail-pane');
    if (!pane) { return; }
    if (!todo) {
        pane.innerHTML = '<div class="qt-empty-detail">Select a todo to view details</div>';
        document.body.classList.remove('qt-remote-detail-open');
        return;
    }
    document.body.classList.add('qt-remote-detail-open');
    var quest = qtTodoQuestOf(todo);
    var status = todo.status || 'not-started';
    var statusButtons = qtRemoteStatusActions(status).map(function(a) {
        var current = a.current ? ' disabled title="' + qtEsc('It is ' + status + ' already') + '"' : '';
        return '<button type="button" class="qt-remote-btn qt-remote-status-btn' + (a.current ? ' qt-remote-status-current' : '') + '" data-qt-status-type="' + a.type + '"' + current + '><span class="codicon codicon-' + a.icon + '"></span> ' + a.label + '</button>';
    }).join('');
    pane.innerHTML = '<div class="qt-remote-detail">' +
        '<button type="button" class="qt-remote-btn qt-remote-back" id="qt-remote-back"><span class="codicon codicon-arrow-left"></span> Back</button>' +
        '<div class="qt-remote-head"><span class="qt-remote-id">' + qtEsc(todo.id) + '</span> <span class="qt-remote-status">' + qtEsc(status) + '</span>' +
        (todo.priority ? ' <span class="qt-remote-priority">' + qtEsc(todo.priority) + '</span>' : '') + '</div>' +
        '<h3 class="qt-remote-title">' + qtEsc(todo.title || '') + '</h3>' +
        '<div class="qt-remote-row qt-remote-status-row">' + statusButtons + '</div>' +
        '<div class="qt-remote-row" id="qt-remote-queue">' + qtRemoteQueueHtml(todo, quest) + '</div>' +
        qtRemoteDecisionsHtml(todo) +
        qtRemoteBlockedUntilHtml(todo) +
        qtRemoteMembersHtml(todo) +
        qtRemoteTextSection('Description', todo.description, true) +
        qtRemoteTextSection('Notes', todo.notes, false) +
        qtRemoteRefsHtml(todo) +
        '<div class="qt-remote-row"><button type="button" class="qt-remote-btn" id="qt-remote-agent-answer"><span class="codicon codicon-comment-discussion"></span> Agent answer</button></div>' +
        '</div>';
    qtBindRemoteDetail(todo, quest);
}

/** The phone's lines of a todo's `blocked_until` conditions, each with its version and the time of its check (verblock1). */
function qtRemoteBlockedUntilLines(todo) {
    return qtList(todo && todo.blocked_until).map(function(c) {
        var st = qtBlockedUntilStatuses[c];
        return '<div class="qt-remote-text qt-bu-line">' + qtEsc(st ? qtVersionBlockText(st) : 'blocked until ' + c + ' \u2014 checking\u2026') + '</div>';
    }).join('');
}

/** The phone's Blocked until section: each condition with its version and check time, and Check now (verblock1). */
function qtRemoteBlockedUntilHtml(todo) {
    if (!qtList(todo.blocked_until).length) { return ''; }
    return '<details class="qt-remote-section" open><summary>Blocked until</summary><div id="qt-remote-blocked-until">' + qtRemoteBlockedUntilLines(todo) + '</div>' +
        '<div class="qt-remote-row">' + qtVersionCheckButton(todo) + '</div></details>';
}

/**
 * The phone's Members section of a group todo (rmcfollow22): the members in order with their status, Sort by
 * priority and Remove completed on top, each open member's up buttons (Move to top, also after the blocking members).
 */
function qtRemoteMembersHtml(todo) {
    var members = Array.isArray(todo.group_members) ? todo.group_members : [];
    if (!members.length) { return ''; }
    var done = members.filter(function(m) { return !m.found || m.status === 'completed' || m.status === 'cancelled'; }).length;
    var lines = members.map(function(m) {
        return '<li class="qt-remote-member"><span class="status-icon">' + (m.found ? qtStatusIcon(m.status) : '\u2753') + '</span> ' +
            '<span class="tid">' + qtEsc(m.ref) + '</span> <span class="ttitle">' + qtEsc(m.title || '') + '</span>' + qtMemberMoveButtons(todo, m.ref) + '</li>';
    }).join('');
    return '<details class="qt-remote-section" id="qt-remote-members" open><summary>Members (' + done + '/' + members.length + ' done)</summary>' +
        qtMemberToolbar(todo, members.filter(function(m) { return m.found && m.status === 'completed'; }).length) +
        '<ul class="qt-remote-members">' + lines + '</ul></details>';
}

/** The Queue block again (the open windows changed), the rest of the detail as it is. */
function qtRefreshRemoteQueue() {
    if (!qtViewConfig.remote || !qtDetailTodo) { return; }
    var box = document.getElementById('qt-remote-queue');
    if (!box) { return; }
    var quest = qtTodoQuestOf(qtDetailTodo);
    box.innerHTML = qtRemoteQueueHtml(qtDetailTodo, quest);
    qtBindRemoteQueue(qtDetailTodo, quest);
}

function qtBindRemoteQueue(todo, quest) {
    var btn = document.getElementById('qt-remote-queue-btn');
    if (!btn) { return; }
    btn.addEventListener('click', function() {
        var type = btn.getAttribute('data-qt-group') ? 'qtQueueTodoGroup' : 'qtQueueAsTodoItem';
        vscode.postMessage({ type: type, questId: quest, todoId: todo.id, sourceFile: qtSourceFileForId(qtSelectedTodoId) || undefined });
    });
}

/** The pending decision answers, sent after a pause in typing. */
var qtRemoteDecisionTimers = {};

function qtBindRemoteDetail(todo, quest) {
    var pane = document.getElementById('qt-detail-pane');
    var sourceFile = qtSourceFileForId(qtSelectedTodoId) || undefined;
    var back = document.getElementById('qt-remote-back');
    if (back) { back.addEventListener('click', function() { document.body.classList.remove('qt-remote-detail-open'); }); }
    pane.querySelectorAll('.qt-member-order-btn').forEach(function(b) {
        b.addEventListener('click', function() { qtPostMemberOrder(b); });
    });
    pane.querySelectorAll('.qt-remote-status-btn').forEach(function(b) {
        b.addEventListener('click', function() {
            if (b.disabled) { return; }
            vscode.postMessage({
                type: b.getAttribute('data-qt-status-type'), questId: qtCurrentQuestId, file: qtCurrentFile,
                todoId: todo.id, sourceFile: sourceFile, expectStatus: todo.status || 'not-started', completedBy: qtUserName || undefined,
            });
        });
    });
    qtBindRemoteQueue(todo, quest);
    pane.querySelectorAll('.qt-remote-decision-answer').forEach(function(area) {
        area.addEventListener('input', function() {
            var index = Number(area.getAttribute('data-qt-decision-index'));
            if (qtRemoteDecisionTimers[index]) { clearTimeout(qtRemoteDecisionTimers[index]); }
            qtRemoteDecisionTimers[index] = setTimeout(function() {
                delete qtRemoteDecisionTimers[index];
                vscode.postMessage({ type: 'qtWriteDecision', questId: quest, todoId: todo.id, sourceFile: sourceFile, index: index, text: area.value });
            }, 600);
        });
    });
    var done = document.getElementById('qt-remote-answer-done');
    if (done) { done.addEventListener('click', function() { vscode.postMessage({ type: 'qtReleaseDecisions', questId: quest, todoId: todo.id, sourceFile: sourceFile }); }); }
    var skip = document.getElementById('qt-remote-skip');
    if (skip) { skip.addEventListener('click', function() { vscode.postMessage({ type: 'qtSkipDecisions', questId: quest, todoId: todo.id, sourceFile: sourceFile }); }); }
    pane.querySelectorAll('.qt-remote-ref').forEach(function(a) {
        a.addEventListener('click', function(e) {
            e.preventDefault();
            var r = (todo.references || [])[Number(a.getAttribute('data-qt-ref-index'))] || {};
            vscode.postMessage(r.path ? { type: 'qtOpenInEditor', path: r.path } : { type: 'qtOpenInEditor', url: r.url });
        });
    });
    var answer = document.getElementById('qt-remote-agent-answer');
    if (answer) {
        answer.addEventListener('click', function() {
            vscode.postMessage({ type: 'qtShowAgentAnswer', questId: quest, todoId: todo.id, sourceFile: sourceFile, fallback: todo.last_answer || '' });
        });
    }
}
