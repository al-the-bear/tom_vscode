export const BRIDGE_REQUEST_TIMEOUT = 30_000;
export const BRIDGE_RESTART_DELAY = 5_000;
export const BRIDGE_MAX_RESTARTS = 10;
export const TIMER_TICK_INTERVAL = 30_000;
export const TELEGRAM_POLL_INTERVAL = 300_000;
export const BRIDGE_AUTO_START_DELAY = 2_000;
export const CLI_SERVER_AUTO_START_DELAY = 1_000;
export const TELEGRAM_AUTO_START_DELAY = 2_000;

export const TRAIL_MAX_FILES_PER_FOLDER = 50;
export const TRAIL_MAX_VIEWER_EXCHANGES = 100;
export const TRAIL_DEFAULT_CLEANUP_DAYS = 2;

export const FILE_EXT_TODO = '.todo.yaml';
export const FILE_EXT_CHAT = '.chat.md';
export const FILE_EXT_PROMPT = '.prompt.md';
export const FILE_EXT_TRAIL_PROMPT = '.userprompt.md';
export const FILE_EXT_TRAIL_ANSWER = '.answer.json';
export const FILE_EXT_PROMPTS_MD = '.prompts.md';
export const FILE_EXT_ANSWERS_MD = '.answers.md';

export const GLOB_TODO = '**/*.todo.yaml';
export const GLOB_PROMPT = '**/*.prompt.md';
export const GLOB_CHAT = '**/*.chat.md';

/**
 * The option set every tool picker renders — status page, Anthropic profile
 * editor, the global template editors, and the MCP server card. A profile with
 * `toolsEnabled: false` gets exactly the tools its `enabledTools` allow-list
 * names, and that allow-list is built by ticking these boxes, so a tool absent
 * here is unreachable under such a profile no matter what `ALL_SHARED_TOOLS`
 * holds.
 *
 * It therefore mirrors ALL_SHARED_TOOLS in tool-executors.ts, minus the
 * deliberate exclusions listed in DELIBERATELY_UNSELECTABLE_TOOLS below. That
 * relationship is enforced — see tools/__tests__/tool-registry-parity.test.ts —
 * so a new tool must be added here (with a CATEGORY_MAP entry in
 * utils/toolCategories.ts) or excluded on purpose; it cannot be forgotten.
 */
export const AVAILABLE_LLM_TOOLS = [
    // Read-only file / workspace tools
    'tomAi_readFile',
    'tomAi_listDirectory',
    'tomAi_findFiles',
    'tomAi_findTextInFiles',
    'tomAi_fetchWebpage',
    'tomAi_webSearch',
    'tomAi_getErrors',
    // Guidelines — global + project
    // Write / mutating file tools
    'tomAi_createFile',
    'tomAi_editFile',
    'tomAi_multiEditFile',
    'tomAi_deleteFile',
    'tomAi_moveFile',
    // Shell / VS Code
    'tomAi_runCommand',
    'tomAi_runVscodeCommand',
    // Git (read-only, structured)
    'tomAi_gitRead',
    // Chat variables
    'tomAi_readChatVariable',
    'tomAi_writeChatVariable',
    // Processes (the quest's process and its state)
    'tomAi_listProcesses',
    'tomAi_getProcess',
    'tomAi_getProcessState',
    'tomAi_setProcessState',
    'tomAi_listProcessRuns',
    'tomAi_createProcessRun',
    'tomAi_deleteProcessRuns',
    'tomAi_resetProcess',
    'tomAi_getProcessStack',
    'tomAi_listSubprocessCandidates',
    'tomAi_suggestSubprocess',
    'tomAi_getSubprocessRuns',
    'tomAi_validateProcess',
    'tomAi_writeProcess',
    'tomAi_decideGate',
    'tomAi_chooseSubprocess',
    'tomAi_getReviewContext',
    'tomAi_recordReview',
    'tomAi_resolveReviewLimit',
    'tomAi_placePartnerMember',
    'tomAi_acceptPartnerMember',
    'tomAi_createReleaseTodo',
    'tomAi_updateReleaseTodo',
    'tomAi_getReleaseState',
    'tomAi_listReleases',
    'tomAi_startRelease',
    'tomAi_listIncomingRequests',
    'tomAi_checkDependencies',
    'tomAi_getReleaseMap',
    'tomAi_sectionHistory',
    'tomAi_proposeChangeItem',
    'tomAi_decideCandidate',
    'tomAi_planReleaseCandidates',
    'tomAi_planChangeSet',
    'tomAi_syncSpecTodos',
    'tomAi_takeIn',
    'tomAi_replay',
    'tomAi_addDependencyChange',
    'tomAi_fileDependencyChanges',
    'tomAi_syncDependencies',
    'tomAi_checkSyncPoints',
    'tomAi_consolidate',
    'tomAi_majorBaseline',
    'tomAi_specTrace',
    'tomAi_releaseNotes',
    'tomAi_releaseView',
    'tomAi_defectCheck',
    'tomAi_defectRedGreen',
    'tomAi_migrateSpecRoot',
    'tomAi_notify',
    'tomAi_listNotifications',
    'tomAi_queueReleaseTodo',
    'tomAi_pickProcess',
    'tomAi_releaseTodoAction',
    'tomAi_getTodoProcesses',
    'tomAi_startProcess',
    'tomAi_setFlowStatus',
    'tomAi_getWorkType',
    'tomAi_setWorkType',
    'tomAi_getRevisioningMode',
    'tomAi_setRevisioningMode',
    // Memory
    'tomAi_readMemory',
    'tomAi_listMemory',
    'tomAi_saveMemory',
    'tomAi_updateMemory',
    'tomAi_forgetMemory',
    // Editor / workspace context
    'tomAi_getWorkspaceInfo',
    'tomAi_getActiveEditor',
    'tomAi_getOpenEditors',
    'tomAi_listMdBrowserPanels',
    'tomAi_openInMdBrowser',
    'tomAi_closeMdBrowser',
    // Diagnostics
    'tomAi_getProblems',
    'tomAi_readOutputChannel',
    // Language service
    'tomAi_findSymbol',
    'tomAi_gotoDefinition',
    'tomAi_findReferences',
    'tomAi_getCodeActions',
    // Guidelines — global + project (scope applies at each tool)
    'tomAi_readGlobalGuideline',
    'tomAi_listGlobalGuidelines',
    'tomAi_searchGlobalGuidelines',
    'tomAi_readProjectGuideline',
    'tomAi_listProjectGuidelines',
    'tomAi_searchProjectGuidelines',
    // VS Code commands and navigation
    'tomAi_openFile',
    'tomAi_closeEditor',
    'tomAi_listCommands',
    'tomAi_runVscodeCommandTyped',
    // User interaction
    'tomAi_askUser',
    'tomAi_askUserPicker',
    'tomAi_askInMdBrowser',
    // Workspace-wide edit
    'tomAi_applyEdit',
    // Language service (cached code-action + rename)
    'tomAi_getCodeActionsCached',
    'tomAi_applyCodeAction',
    'tomAi_rename',
    // Tasks / debug
    'tomAi_runTask',
    'tomAi_runDebugConfig',
    // Streaming processes
    'tomAi_runCommandStream',
    'tomAi_readCommandOutput',
    'tomAi_killCommand',
    // Git (write + show)
    'tomAi_gitWrite',
    'tomAi_gitShow',
    'tomAi_createBranch',
    'tomAi_listBranches',
    'tomAi_mergeBranch',
    'tomAi_removeBranch',
    'tomAi_claimLeases',
    'tomAi_releaseLeases',
    'tomAi_listLeases',
    'tomAi_claimReleaseLease',
    // Agent collaboration (07_cex3)
    'tomAi_getCollaborators',
    'tomAi_sendToAgent',
    'tomAi_placeMessage',
    'tomAi_answerAgent',
    'tomAi_closeExchange',
    'tomAi_getInbox',
    'tomAi_answerForUser',
    'tomAi_claimSupervisorRole',
    'tomAi_releaseSupervisorRole',
    // Planning + delegation
    'tomAi_enterPlanMode',
    'tomAi_exitPlanMode',
    'tomAi_spawnSubagent',
    // Notebook
    'tomAi_notebookEdit',
    'tomAi_notebookRun',
    // Aspect guideline choices (read-only; the levels and the selection)
    'tomAi_getAspectGuidelines',
    // Quest todos
    'tomAi_listQuestTodos',
    'tomAi_getQuestTodo',
    'tomAi_createQuestTodo',
    // Suggested todos for another quest, reviewed by the user (sugtodos1)
    'tomAi_suggestTodo',
    'tomAi_listSuggestedTodos',
    'tomAi_dismissSuggestedTodo',
    'tomAi_updateQuestTodo',
    'tomAi_moveQuestTodo',
    'tomAi_transferTodos',
    'tomAi_renameTodoPrefix',
    'tomAi_renameQuestTodo',
    'tomAi_deleteQuestTodo',
    'tomAi_archiveQuestTodos',
    'tomAi_deleteQuestTodos',
    'tomAi_listWorkspaceQuestTodos',
    'tomAi_getCombinedTodos',
    'tomAi_listQuests',
    // Quest / workspace introspection
    'tomAi_getActiveQuest',
    'tomAi_listProjects',
    'tomAi_listRepositories',
    'tomAi_listDocuments',
    // A quest's products (01b_rcy3)
    'tomAi_listProducts',
    'tomAi_createProduct',
    'tomAi_updateProduct',
    'tomAi_moveProduct',
    'tomAi_moveToProduct',
    // A quest's default resources (02_cex7)
    'tomAi_getDefaultResources',
    'tomAi_setDefaultResources',
    // Session todos
    'tomAi_addSessionTodo',
    'tomAi_listSessionTodos',
    'tomAi_getAllSessionTodos',
    'tomAi_updateSessionTodo',
    'tomAi_deleteSessionTodo',
    // Notification
    'tomAi_notifyUser',
    // What the user must act on: the Q&A editor's Needs attention tab (needattn1)
    'tomAi_needsAttention',
    // An answer for the user, the turn going on (vscimpb171)
    'tomAi_answerUser',
    // Waiting on something outside the turn (vscimpb82)
    'tomAi_waitFor',
    // Parking a running prompt for a reload round (reloadready1)
    'tomAi_readyForReload',
    // Issues (bottom-panel WS tab — issue tracker)
    'tomAi_listIssueRepos',
    'tomAi_listIssues',
    'tomAi_getIssue',
    'tomAi_listIssueComments',
    'tomAi_createIssue',
    'tomAi_addIssueComment',
    'tomAi_setIssueStatus',
    'tomAi_acceptIssue',
    'tomAi_reviseIssueCandidate',
    'tomAi_issueClosingSteps',
    'tomAi_issueConfirmation',
    'tomAi_toggleIssueLabel',
    // Tests (bottom-panel WS tab — testkit)
    'tomAi_listTestRepos',
    'tomAi_listTests',
    'tomAi_getTest',
    'tomAi_listTestComments',
    'tomAi_createTest',
    'tomAi_addTestComment',
    'tomAi_setTestStatus',
    'tomAi_toggleTestLabel',
    // Prompt templates (split from manage-style)
    'tomAi_listPromptTemplates',
    'tomAi_createPromptTemplate',
    'tomAi_updatePromptTemplate',
    'tomAi_deletePromptTemplate',
    // Id generation
    'tomAi_generateIdPrefix',
    // Skills (.claude/skills)
    'tomAi_loadSkill',
    // TomSpecs (SOM) documents: read-only views and model reflection
    'tomAi_specListDocuments',
    'tomAi_specOutline',
    'tomAi_specGetSection',
    'tomAi_specReflect',
    'tomAi_specSearch',
    'tomAi_specSearchIterate',
    'tomAi_specValidate',
    'tomAi_specRender',
    'tomAi_specAnnotations',
    'tomAi_specExtractAnswers',
    // TomSpecs process checks (the bundled tomspecs)
    'tomAi_specRequiredFields',
    'tomAi_specQuestionRegister',
    'tomAi_specFeatureRegister',
    'tomAi_specBlueprintCoverage',
    'tomAi_specStatus',
    'tomAi_specProjectIdeaCoverage',
    'tomAi_specAuthorizationCheck',
    'tomAi_specCoverage',
    'tomAi_specImportAnswers',
    'tomAi_specFillFrem',
    // TomSpecs document set (the bundled tomspecs :spec-sync-report …)
    'tomAi_specSyncReport',
    'tomAi_specLint',
    'tomAi_specTextReferences',
    'tomAi_specBackfill',
    'tomAi_specPrefill',
    'tomAi_specDeriveFields',
    'tomAi_specRenameId',
    'tomAi_specNormalize',
    // TomSpecs change mode: the impact walk
    'tomAi_specImpactWalk',
    // TomSpecs releases (the bundled tomspecs release commands)
    'tomAi_createReleaseFolder',
    'tomAi_specRoundEnd',
    'tomAi_specDiff',
    'tomAi_releaseImpact',
    'tomAi_releaseReport',
    // CodeSpecs (Phase 4: spec → code-generation inputs)
    'tomAi_specCodeSpecsAreas',
    'tomAi_specCodeSpecsRouting',
    'tomAi_specCodeSpecsExtract',
    'tomAi_specCodeSpecsWriteExtracts',
    'tomAi_specCodeSpecsGate',
    'tomAi_specCodeSpecsVerdicts',
    'tomAi_specCodeSpecsSetVerdict',
    'tomAi_specCodeSpecsQueryExtracts',
    'tomAi_specCodeSpecsTrace',
    'tomAi_specCodeSpecsValidate',
    'tomAi_specCodeSpecsMap',
    'tomAi_specCodeSpecsStepContext',
    'tomAi_specCodeSpecsPlanTodos',
    'tomAi_specCodeSpecsStatus',
    'tomAi_specCodeSpecsGuide',
    // Plain DocSpecs Markdown (not SOM)
    'tomAi_docspecsValidate',
    'tomAi_docspecsOutline',
    'tomAi_docspecsGetSection',
    'tomAi_docspecsReplaceSection',
    // Questions in plain Markdown (the MD Browser's parser)
    'tomAi_mdQuestions',
    'tomAi_mdSetAnswer',
    'tomAi_mdProposeAnswer',
    'tomAi_mdInsertQuestion',
    // TomSpecs (SOM) edits — write tools, approval-gated
    'tomAi_specAddNode',
    'tomAi_specClearSection',
    'tomAi_specCreateDocument',
    'tomAi_specMoveListItem',
    'tomAi_specRemoveListItem',
    'tomAi_specSetCodeSpec',
    'tomAi_specSetContent',
    'tomAi_specSetFormField',
    'tomAi_specSetHeadline',
    'tomAi_specSetItemSectionId',
    'tomAi_specSetUnits',
    'tomAi_specApplyEdits',
    'tomAi_specConvert',
    // TomSpecs review annotations — write tools, approval-gated
    'tomAi_specInsertComment',
    'tomAi_specInsertQuestion',
    'tomAi_specSetAnswer',
    'tomAi_specEditComment',
    'tomAi_specAssignCommentIds',
    'tomAi_specResolveAnnotation',
    'tomAi_specDecideMarks',
    'tomAi_specCommentChange',
    'tomAi_specEditMarkComment',
    'tomAi_specRemoveAllAnnotations',
    'tomAi_specWriteAnswers',
    // TomSpecs team review rounds — status reads, the rest approval-gated
    'tomAi_specReviewRoundCreate',
    'tomAi_specReviewRoundStatus',
    'tomAi_specMergeReviews',
    'tomAi_specDecideConflicts',
    // Queue + timed requests — observation and sessions
    'tomAi_listQueue',
    // The windows on this machine, each quest's sessions and the profiles (before tomAi_sendItemToQuest).
    'tomAi_getQuestWindowStatus',
    'tomAi_listSessions',
    'tomAi_createSession',
    'tomAi_listTimedRequests',
    // Queue + timed requests — the control plane: enqueue, edit, dispatch,
    // re-send, and the timer engine. A step that plans its work queues its own
    // todo walks with these (_ai/processes/tom_specs/tom_specs.md § Orchestration).
    'tomAi_addQueueItem',
    'tomAi_updateQueueItem',
    'tomAi_removeQueueItem',
    'tomAi_setQueueItemStatus',
    'tomAi_addQueueFollowUp',
    'tomAi_updateQueueFollowUp',
    'tomAi_removeQueueFollowUp',
    'tomAi_addQueuePrePrompt',
    'tomAi_updateQueuePrePrompt',
    'tomAi_removeQueuePrePrompt',
    'tomAi_sendQueuedPrompt',
    'tomAi_resendQueueItem',
    // The queue of another quest's window (cross-quest work and its notification).
    'tomAi_sendItemToQuest',
    'tomAi_addTimedRequest',
    'tomAi_updateTimedRequest',
    'tomAi_removeTimedRequest',
    'tomAi_setTimerEngineState',
    // Past tool calls + prompt history (read-only trail access)
    'tomAi_listPastToolCalls',
    // Calls, durations and errors per tool (the TOOL USE view, peqa2)
    'tomAi_getToolUseStats',
    'tomAi_searchPastToolResults',
    'tomAi_readPastToolResult',
    'tomAi_listPromptPairs',
    'tomAi_getPromptPair',
    // A tool's full description and documentation
    'tomAi_describeTool',
] as const;

/**
 * Registered in ALL_SHARED_TOOLS but deliberately kept out of the pickers, so
 * they are reachable only under `toolsEnabled: true`. Empty: every registered
 * tool can be ticked in an allow-list profile. The queue and timer control
 * plane was held back here until 2026-10-20, when planning steps began queuing
 * their own todo walks. A name added here needs the reason beside it.
 */
export const DELIBERATELY_UNSELECTABLE_TOOLS: readonly string[] = [];
