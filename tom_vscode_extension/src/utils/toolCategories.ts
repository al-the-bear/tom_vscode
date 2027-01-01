/**
 * Tool categorisation for the profile-editor UI. Maps every entry of
 * AVAILABLE_LLM_TOOLS to a human-readable category so the editor can render
 * grouped checkboxes with per-group bulk-select buttons.
 *
 * Categories are intentionally narrower than `AnthropicProfile.toolsEnabled`
 * (read-only vs. all) so users can quickly toggle, say, "all Issues tools"
 * without ticking eight boxes. Tools missing from the map go into "Other".
 *
 * Update both this file and `utils/constants.ts::AVAILABLE_LLM_TOOLS` (and
 * `tools/tool-executors.ts::ALL_SHARED_TOOLS`) whenever a tool is added.
 */

/**
 * Category name → tool names (in display order; the editor re-sorts
 * alphabetically). Adding a new category here is the only step needed to
 * surface it in the profile editor.
 */
export const CATEGORY_MAP: Record<string, string[]> = {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a display name
    'Agent Collaboration': [
        'tomAi_getCollaborators',
        'tomAi_sendToAgent',
        'tomAi_placeMessage',
        'tomAi_answerAgent',
        'tomAi_closeExchange',
        'tomAi_getInbox',
        'tomAi_answerForUser',
        'tomAi_claimSupervisorRole',
        'tomAi_releaseSupervisorRole',
    ],
    'Chat Variables': [
        'tomAi_readChatVariable',
        'tomAi_writeChatVariable',
    ],
    'Processes': [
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
    ],
    'Diagnostics': [
        'tomAi_getErrors',
        'tomAi_getProblems',
        'tomAi_readOutputChannel',
    ],
    'CodeSpecs': [
        'tomAi_specCodeSpecsAreas',
        'tomAi_specCodeSpecsExtract',
        'tomAi_specCodeSpecsGate',
        'tomAi_specCodeSpecsGuide',
        'tomAi_specCodeSpecsPlanTodos',
        'tomAi_specCodeSpecsQueryExtracts',
        'tomAi_specCodeSpecsRouting',
        'tomAi_specCodeSpecsSetVerdict',
        'tomAi_specCodeSpecsStatus',
        'tomAi_specCodeSpecsStepContext',
        'tomAi_specCodeSpecsTrace',
        'tomAi_specCodeSpecsValidate',
        'tomAi_specCodeSpecsMap',
        'tomAi_specCodeSpecsVerdicts',
        'tomAi_specCodeSpecsWriteExtracts',
    ],
    'DocSpecs': [
        'tomAi_docspecsGetSection',
        'tomAi_docspecsOutline',
        'tomAi_docspecsReplaceSection',
        'tomAi_docspecsValidate',
    ],
    'Markdown Questions': [
        'tomAi_mdQuestions',
        'tomAi_mdSetAnswer',
        'tomAi_mdProposeAnswer',
        'tomAi_mdInsertQuestion',
    ],
    'Editor Context': [
        'tomAi_getActiveEditor',
        'tomAi_getOpenEditors',
        'tomAi_getWorkspaceInfo',
        'tomAi_listMdBrowserPanels',
        'tomAi_openInMdBrowser',
        'tomAi_closeMdBrowser',
    ],
    'Files (read)': [
        'tomAi_findFiles',
        'tomAi_findTextInFiles',
        'tomAi_listDirectory',
        'tomAi_readFile',
    ],
    'Files (write)': [
        'tomAi_createFile',
        'tomAi_deleteFile',
        'tomAi_editFile',
        'tomAi_moveFile',
        'tomAi_multiEditFile',
    ],
    'Git': [
        'tomAi_gitRead',
        'tomAi_gitShow',
        'tomAi_gitWrite',
        'tomAi_createBranch',
        'tomAi_listBranches',
        'tomAi_mergeBranch',
        'tomAi_removeBranch',
        'tomAi_claimLeases',
        'tomAi_releaseLeases',
        'tomAi_listLeases',
        'tomAi_claimReleaseLease',
    ],
    'Guidelines (global)': [
        'tomAi_getAspectGuidelines',
        'tomAi_listGlobalGuidelines',
        'tomAi_readGlobalGuideline',
        'tomAi_searchGlobalGuidelines',
    ],
    'Guidelines (project)': [
        'tomAi_listProjectGuidelines',
        'tomAi_readProjectGuideline',
        'tomAi_searchProjectGuidelines',
    ],
    'Ids': [
        'tomAi_generateIdPrefix',
    ],
    'Skills': [
        'tomAi_loadSkill',
    ],
    'Issues': [
        'tomAi_addIssueComment',
        'tomAi_createIssue',
        'tomAi_getIssue',
        'tomAi_listIssueComments',
        'tomAi_listIssueRepos',
        'tomAi_listIssues',
        'tomAi_setIssueStatus',
        'tomAi_acceptIssue',
        'tomAi_reviseIssueCandidate',
        'tomAi_issueClosingSteps',
        'tomAi_issueConfirmation',
        'tomAi_toggleIssueLabel',
    ],
    'Language Service': [
        'tomAi_applyCodeAction',
        'tomAi_findReferences',
        'tomAi_findSymbol',
        'tomAi_getCodeActions',
        'tomAi_getCodeActionsCached',
        'tomAi_gotoDefinition',
        'tomAi_rename',
    ],
    'Memory': [
        'tomAi_forgetMemory',
        'tomAi_listMemory',
        'tomAi_readMemory',
        'tomAi_saveMemory',
        'tomAi_updateMemory',
    ],
    'Notebook': [
        'tomAi_notebookEdit',
        'tomAi_notebookRun',
    ],
    'Past Calls & Prompts': [
        'tomAi_getPromptPair',
        'tomAi_getToolUseStats',
        'tomAi_listPastToolCalls',
        'tomAi_listPromptPairs',
        'tomAi_readPastToolResult',
        'tomAi_searchPastToolResults',
    ],
    'Planning': [
        'tomAi_enterPlanMode',
        'tomAi_exitPlanMode',
        'tomAi_spawnSubagent',
    ],
    'Process': [
        'tomAi_killCommand',
        'tomAi_readCommandOutput',
        'tomAi_runCommand',
        'tomAi_runCommandStream',
    ],
    'Prompt Templates': [
        'tomAi_createPromptTemplate',
        'tomAi_deletePromptTemplate',
        'tomAi_listPromptTemplates',
        'tomAi_updatePromptTemplate',
    ],
    'Queue & Timers (control)': [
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
        'tomAi_sendItemToQuest',
        'tomAi_addTimedRequest',
        'tomAi_updateTimedRequest',
        'tomAi_removeTimedRequest',
        'tomAi_setTimerEngineState',
    ],
    'Queue & Timers (read)': [
        'tomAi_listQueue',
        'tomAi_getQuestWindowStatus',
        'tomAi_listSessions',
        'tomAi_createSession',
        'tomAi_listTimedRequests',
    ],
    'Quests': [
        'tomAi_archiveQuestTodos',
        'tomAi_createQuestTodo',
        'tomAi_suggestTodo',
        'tomAi_listSuggestedTodos',
        'tomAi_dismissSuggestedTodo',
        'tomAi_deleteQuestTodo',
        'tomAi_deleteQuestTodos',
        'tomAi_getActiveQuest',
        'tomAi_getCombinedTodos',
        'tomAi_getQuestTodo',
        'tomAi_listDocuments',
        'tomAi_listProjects',
        'tomAi_listRepositories',
        'tomAi_listProducts',
        'tomAi_createProduct',
        'tomAi_updateProduct',
        'tomAi_moveProduct',
        'tomAi_moveToProduct',
        'tomAi_getDefaultResources',
        'tomAi_setDefaultResources',
        'tomAi_listQuests',
        'tomAi_listQuestTodos',
        'tomAi_listWorkspaceQuestTodos',
        'tomAi_moveQuestTodo',
        'tomAi_renameQuestTodo',
        'tomAi_renameTodoPrefix',
        'tomAi_transferTodos',
        'tomAi_updateQuestTodo',
    ],
    'Session Todos': [
        'tomAi_addSessionTodo',
        'tomAi_deleteSessionTodo',
        'tomAi_getAllSessionTodos',
        'tomAi_listSessionTodos',
        'tomAi_updateSessionTodo',
    ],
    'Tasks & Debug': [
        'tomAi_runDebugConfig',
        'tomAi_runTask',
    ],
    'Tests': [
        'tomAi_addTestComment',
        'tomAi_createTest',
        'tomAi_getTest',
        'tomAi_listTestComments',
        'tomAi_listTestRepos',
        'tomAi_listTests',
        'tomAi_setTestStatus',
        'tomAi_toggleTestLabel',
    ],
    'TomSpecs': [
        'tomAi_specGetSection',
        'tomAi_specListDocuments',
        'tomAi_specOutline',
        'tomAi_specReflect',
        'tomAi_specSearch',
        'tomAi_specSearchIterate',
        'tomAi_specValidate',
        'tomAi_specRender',
        'tomAi_specAnnotations',
        'tomAi_specReviewRoundStatus',
        'tomAi_specExtractAnswers',
        'tomAi_specRequiredFields',
        'tomAi_specFeatureRegister',
        'tomAi_specBlueprintCoverage',
        'tomAi_specStatus',
        'tomAi_specProjectIdeaCoverage',
        'tomAi_specAuthorizationCheck',
        'tomAi_specCoverage',
        'tomAi_specSyncReport',
        'tomAi_specLint',
        'tomAi_specTextReferences',
        'tomAi_specImpactWalk',
        'tomAi_specDiff',
        'tomAi_specTrace',
    ],
    // The release tools whose names are not spec tools' (tomAi_specDiff and tomAi_specRoundEnd sit with the spec tools).
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a category's display name
    'TomSpecs releases': [
        'tomAi_createReleaseFolder',
        'tomAi_releaseImpact',
        'tomAi_releaseReport',
    ],
    'TomSpecs (edit)': [
        'tomAi_specBackfill',
        'tomAi_specPrefill',
        'tomAi_specDeriveFields',
        'tomAi_specRenameId',
        'tomAi_specNormalize',
        'tomAi_specRoundEnd',
        'tomAi_specAddNode',
        'tomAi_specApplyEdits',
        'tomAi_specAssignCommentIds',
        'tomAi_specClearSection',
        'tomAi_specConvert',
        'tomAi_specCreateDocument',
        'tomAi_specDecideConflicts',
        'tomAi_specDecideMarks',
        'tomAi_specCommentChange',
        'tomAi_specEditMarkComment',
        'tomAi_specEditComment',
        'tomAi_specInsertComment',
        'tomAi_specInsertQuestion',
        'tomAi_specMergeReviews',
        'tomAi_specMoveListItem',
        'tomAi_specRemoveAllAnnotations',
        'tomAi_specRemoveListItem',
        'tomAi_specResolveAnnotation',
        'tomAi_specReviewRoundCreate',
        'tomAi_specSetAnswer',
        'tomAi_specSetCodeSpec',
        'tomAi_specSetContent',
        'tomAi_specSetFormField',
        'tomAi_specSetHeadline',
        'tomAi_specSetItemSectionId',
        'tomAi_specSetUnits',
        'tomAi_specWriteAnswers',
        'tomAi_specImportAnswers',
        'tomAi_specQuestionRegister',
        'tomAi_specFillFrem',
    ],
    'Tool Help': [
        'tomAi_describeTool',
    ],
    'User Interaction': [
        'tomAi_askUser',
        'tomAi_askUserPicker',
        'tomAi_askInMdBrowser',
        'tomAi_notifyUser',
        'tomAi_needsAttention',
        'tomAi_answerUser',
        'tomAi_waitFor',
        'tomAi_readyForReload',
    ],
    'VS Code Commands': [
        'tomAi_listCommands',
        'tomAi_openFile',
        'tomAi_closeEditor',
        'tomAi_runVscodeCommand',
        'tomAi_runVscodeCommandTyped',
    ],
    'Web': [
        'tomAi_fetchWebpage',
        'tomAi_webSearch',
    ],
    'Workspace Edit': [
        'tomAi_applyEdit',
    ],
};

/** A categorised, sorted view of the tool list for grouped multi-checkbox rendering. */
export interface ToolCategoryGroup {
    /** Display name; the editor sorts groups alphabetically by this. */
    category: string;
    /** Tools belonging to this group; pre-sorted alphabetically by `value`. */
    tools: Array<{ value: string; label: string; readOnly: boolean }>;
}

/**
 * Returns the categorised view of the given tool names. Categories are sorted
 * alphabetically, with "Other" pushed to the end (tools without a mapping land
 * there). Within each category, tools are sorted alphabetically by name.
 *
 * @param toolNames All tool names the picker should expose (typically
 *                  `AVAILABLE_LLM_TOOLS`).
 * @param readOnlyTools Optional set of tool names that are read-only. When
 *                  provided, each option carries a `readOnly` flag the
 *                  webview uses to drive the "Select Read-Only" button.
 */
export function categorizeTools(
    toolNames: readonly string[],
    readOnlyTools?: ReadonlySet<string>,
): ToolCategoryGroup[] {
    // Invert CATEGORY_MAP so we can look up by tool name.
    const nameToCategory = new Map<string, string>();
    for (const [cat, tools] of Object.entries(CATEGORY_MAP)) {
        for (const t of tools) { nameToCategory.set(t, cat); }
    }

    // Bucket tool names by category.
    const buckets = new Map<string, string[]>();
    for (const name of toolNames) {
        const cat = nameToCategory.get(name) ?? 'Other';
        const arr = buckets.get(cat) ?? [];
        arr.push(name);
        buckets.set(cat, arr);
    }

    // Sort categories alphabetically; pin "Other" to the bottom for sanity.
    const orderedCategories = [...buckets.keys()]
        .sort((a, b) => {
            if (a === 'Other' && b !== 'Other') { return 1; }
            if (b === 'Other' && a !== 'Other') { return -1; }
            return a.localeCompare(b);
        });

    return orderedCategories.map((category) => {
        const names = (buckets.get(category) ?? []).slice().sort((a, b) => a.localeCompare(b));
        return {
            category,
            tools: names.map((value) => ({
                value,
                label: value,
                readOnly: readOnlyTools ? readOnlyTools.has(value) : false,
            })),
        };
    });
}
