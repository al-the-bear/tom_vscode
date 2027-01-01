// @ts-nocheck
/* The statuses a person may set an item's status from (src/utils/queueStatusChange.ts queueStatusChoices), and those
   in which a turn runs or holds (changing them stops it first). */
var QUEUE_MANUAL_STATUS_FROM = ['staged', 'pending', 'sent', 'error', 'waiting', 'retry', 'sending', 'interrupted', 'todo-blocked', 'decision-needed'];
var QUEUE_ACTIVE_STATUSES = ['sending', 'interrupted', 'todo-blocked', 'decision-needed'];
/* The statuses an item may move to another run or session from (canRelocateQueueItem): everything not sent. */
var QUEUE_RELOCATABLE_STATUSES = ['staged', 'pending', 'error', 'waiting', 'retry', 'sending', 'interrupted', 'todo-blocked', 'decision-needed'];
/* eslint-disable no-undef */
// queueEntryRenderFunctions — extracted verbatim from queueEntryRenderFunctions() in src/handlers/queueEntryComponent.ts (Phase B.13 webview
// restructuring). This is a host-scope mixin: its functions reference page
// globals (currentItems, vscode, detailsExpanded, editorMode,
// render, …) declared by the host page's main.js (media/queueEditor), so no-undef is disabled.
// The Prompt Queue editor loads this file as a <script src> from media/shared/ (loader {{sharedUri}}); USER
// NOTIFICATIONS loads it for the items' asks.
function formatRepeatLabel(repeatCountRaw, repeatIndex, resolvedRepeatCount) {
  // Returns e.g. "1/3 (batchCount)" or "1/3 (3)" or "" if no repeat
  // repeatIndex is already 1-based after dispatch (0 = not yet sent, 1 = sent once, etc.)
  // resolvedRepeatCount: optional cached numeric value when repeatCountRaw is a variable name
  var isVar = typeof repeatCountRaw === 'string' && isNaN(parseInt(repeatCountRaw, 10));
  var resolved = resolvedRepeatCount ? Math.max(0, parseInt(String(resolvedRepeatCount), 10) || 0) : 0;
  var repeatCount = resolved > 0 ? resolved : (isVar ? 0 : Math.max(0, parseInt(String(repeatCountRaw || 0), 10) || 0));
  var idx = Math.max(0, parseInt(String(repeatIndex || 0), 10) || 0);
  if (repeatCount <= 1 && !isVar) return '';
  var current = Math.max(1, idx);
  if (isVar && repeatCount > 0) {
    return current + '/' + repeatCount + ' (' + String(repeatCountRaw) + ')';
  }
  if (isVar) {
    return current + '/? (' + String(repeatCountRaw) + ')';
  }
  return current + '/' + repeatCount + ' (' + repeatCount + ')';
}

/**
 * Whether the item has a running turn (rmcfollow7): a sending item, or a chat send whose turn runs in this window
 * (`runningTurn`, set by the host). Its turn's controls — interrupt, the waits and their choices, the messages, the
 * asks, the interruption's label — are drawn for both; the controls of the queue's own sending stay on `sending`.
 */
function itemHasRunningTurn(item) {
  return !!item && (item.status === 'sending' || (item.status === 'chat' && item.runningTurn === true));
}

/**
 * One queue item. `ends` (optional, queueMoveEndsFn): whether it is the first / last of its run's pending and held
 * items, so its Move up / Move to top or Move down are left out; without it every control is drawn.
 */
function renderEntry(item, idx, ends) {
  var safeId = escapeJsSingleQuoted(item.id);
  var safeStatus = normalizeQueueStatus(item.status);
  // A chat send (status `chat` while it runs, `chat-sent` after; src/utils/chatQueueItems.ts): drawn like
  // every other item, with its own headline colour (`chat-kind`). The queue never sends it, so only the
  // controls that read it stay (the session and run chips, the live trail, the YAML file, Delete).
  var isChat = safeStatus === 'chat' || safeStatus === 'chat-sent';
  var isChatRunning = safeStatus === 'chat';
  // A control item (vscimpb187; src/utils/queueControlItems.ts): never sent to a model, so it has no transport,
  // profile, session, role, guidelines, pre-prompts, follow-ups or done notification — its kind label and colour.
  var isControl = !!item.controlLabel;
  var queuePos = idx + 1;
  var typeIconClass = item.type === 'timed' ? 'codicon-watch' : 'codicon-comment';
  var cls = [safeStatus];
  if (isChat) cls.push('chat-item');
  if (isControl) cls.push('control-item');
  // Yellow left border for items carrying an interruption warning
  // (rate limit / quota / overloaded / cancelled / interrupted).
  if ((item.warning && item.warning.kind) || (Array.isArray(item.apiKeyWarnings) && item.apiKeyWarnings.length > 0)) cls.push('warned');
  // Its running prompt waits for the user (a question or an approval is open): a colour of its own.
  // (An ended chat send waits for nothing.)
  var waitingForUser = Array.isArray(item.waitingForUser) && item.waitingForUser.length > 0 && safeStatus !== 'chat-sent';
  if (waitingForUser) cls.push('waiting-for-user');
  var time = item.createdAt ? new Date(item.createdAt).toLocaleTimeString() : '';
  var sentTime = item.sentAt ? new Date(item.sentAt).toLocaleTimeString() : '';
  var isPending = safeStatus === 'pending';
  var isStaged = safeStatus === 'staged';
  // The item's effective session (its own, else the queue default), with its base and lifetime:
  // from the session file, or — for a session not created yet — from the item's spec.
  var chipSessionName = item.session || (typeof queueDefaultSessionLabel !== 'undefined' ? queueDefaultSessionLabel : 'default');
  var knownSessions = typeof sessionInfo !== 'undefined' && sessionInfo ? sessionInfo : {};
  var chipSpecPending = !!(item.session && item.sessionCreate && !knownSessions[item.session]);
  var chipSession = describeQueueSession(chipSessionName, chipSpecPending ? item.sessionCreate : knownSessions[chipSessionName], chipSpecPending);
  var isSending = safeStatus === 'sending';
  var hasRunningTurn = itemHasRunningTurn(item);
  var isSent = safeStatus === 'sent';
  var isError = safeStatus === 'error';
  var isWaiting = safeStatus === 'waiting';
  var isRetry = safeStatus === 'retry';
  var isInterrupted = safeStatus === 'interrupted';
  var isTodoBlocked = safeStatus === 'todo-blocked';
  var isDecisionNeeded = safeStatus === 'decision-needed';
  // Held at its todo; it moves with the pending items of its run (rmcfollow17).
  var isHeld = isTodoBlocked || isDecisionNeeded;
  var isMovable = isPending || isHeld;
  var pauseAfter = item.pauseAfter === true;
  var isEditable = isStaged && !isControl;
  // A pending item's text opened for editing in the queue editor (queueTextEdits,
  // its draft by item id): the queue waits for it until it is saved or cancelled.
  var textEditDraft = (isPending && typeof queueTextEdits !== 'undefined' && queueTextEdits && Object.prototype.hasOwnProperty.call(queueTextEdits, item.id))
    ? queueTextEdits[item.id] : undefined;
  var isMainPromptActive = safeStatus === 'sending' && !!item.requestId && (item.followUpIndex || 0) === 0;
  var statusBarCls = isChat ? 'chat-kind' + (isChatRunning ? ' running' : '') : safeStatus + (isControl ? ' control-kind' : '');
  // The label: status and kind in one (vscimpb128: PENDING TODO, SENDING GROUP, STAGED PROMPT, …;
  // queueStatusKindLabel in queueEntryUtils.js), then what holds or delays it (`stateDetail`).
  var stateWord = safeStatus;
  var stateDetail = '';
  var stateDetailHtml = '';
  // Paused sending item — only meaningful in the queue editor (the template
  // editor doesn't define `autoSend`). Distinguish two cases so the user can
  // tell whether the current iteration is still running or already done:
  //   • awaitingAnswer → a prompt is still in flight → "SENDING TODO (PAUSED)" (green)
  //   • else           → iteration done, idle, waiting to resume → "PAUSED TODO" (amber)
  // Clicking auto-send resumes from the persisted counter.
  if (isSending && typeof autoSend !== 'undefined' && autoSend === false) {
    if (item.awaitingAnswer) { stateDetail = '(PAUSED)'; } else { stateWord = 'paused'; }
  }
  // A direct send inside its retry loop: rate limited until the reset the API
  // stated, or backing off after an overload / 5xx (sendWait, set by the
  // manager while the wait lasts), e.g. "SENDING TODO — RATE LIMITED, RETRY 2 AT 14:32:05".
  if (isSending && item.sendWait && item.sendWait.until) {
    var swd = new Date(item.sendWait.until);
    var swTime = isNaN(swd.getTime()) ? '' : swd.toLocaleTimeString();
    var swWhat = item.sendWait.kind === 'rate_limit' ? 'RATE LIMITED' : 'API BUSY';
    stateWord = 'sending';
    stateDetail = '\u2014 ' + swWhat + ', RETRY ' + (parseInt(String(item.sendWait.attempt || 0), 10) || 0)
      + (swTime ? ' AT ' + swTime.toUpperCase() : '');
  }
  // Rate-limit parked item: show the human-friendly reset time from the
  // "resets <time> (<tz>)" clause, or the reset a direct send was told by
  // the API. The manager persists the stated reset label (waitingResetLabel);
  // the item auto-retries 5 min after a "resets" clause, at once after an API reset.
  if (isWaiting) {
    stateDetail = 'FOR ' + (item.waitingResetLabel ? String(item.waitingResetLabel).toUpperCase() : 'RESET');
  }
  // Retry-parked item: show attempt count + the next-retry clock time so the
  // user can see the backoff progress (e.g. "RETRYING TODO 2/7 — NEXT 11:05:30").
  if (isRetry) {
    var retryAttemptNum = Math.max(0, parseInt(String(item.retryAttempt || 0), 10) || 0);
    var retryNextTime = '';
    if (item.retryUntil) {
      var rd = new Date(item.retryUntil);
      if (!isNaN(rd.getTime())) { retryNextTime = rd.toLocaleTimeString(); }
    }
    stateWord = 'retrying';
    stateDetail = retryAttemptNum + '/7' + (retryNextTime ? ' \u2014 NEXT ' + retryNextTime.toUpperCase() : '');
  }

  // Interrupt-for-continuation: held on purpose; the label says what will
  // happen so the user knows re-arming auto-send is all it takes.
  if (isInterrupted) {
    stateDetail = '\u2014 RESENDS ON RESUME';
  }
  // Interrupt for continuation, soft (vscimpb112), and what else holds a running turn: a state of its own each,
  // after the label ("SENDING TODO — ❓ ANSWER NEEDED").
  var softLabel = hasRunningTurn ? softInterruptRowLabel(item) : '';
  if (softLabel) { if (!isChat) { stateWord = 'sending'; } stateDetail = ''; stateDetailHtml = '\u2014 ' + softLabel; }
  var statusKind = queueStatusKindLabel(stateWord, queueItemKindOf(item));
  // The status set by hand (the queue editor): error, waiting and retry back to pending or staged, or sent when the
  // work was done; a running or held item stopped first (src/utils/queueStatusChange.ts, the host's pickItemStatus).
  var statusChangeable = editorMode === 'queue' && !isChat && QUEUE_MANUAL_STATUS_FROM.indexOf(safeStatus) >= 0;
  var statusLabel = '<span class="' + statusKind.cls + (statusChangeable ? ' status-pick' : '') + '"'
    + (statusChangeable ? ' role="button" style="cursor:pointer;" onclick="event.stopPropagation();pickItemStatus(\'' + safeId + '\')"' : '')
    + ' title="' + (isChat
      ? (isChatRunning ? 'A chat send, running' : 'A chat send, ended') + ' \u2014 shown here, never sent by the queue'
      : 'Status and kind of the item' + (statusChangeable ? ' \u2014 click to set it: pending, staged or sent' + (QUEUE_ACTIVE_STATUSES.indexOf(safeStatus) >= 0 ? ' (the running or held turn is stopped first)' : '') : '')) + '">' + escapeHtml(statusKind.text) + '</span>' +
    (stateDetail ? ' ' + escapeHtml(stateDetail) : '') + (stateDetailHtml ? ' ' + stateDetailHtml : '');

  // Green→amber header for the head-of-queue item. The queue is "active" while
  // it will proceed on its own (auto-send on) OR a prompt is genuinely in
  // flight (some sending item is awaiting an answer). When neither holds the
  // queue is idle/paused, so the currently-sending item (between iterations)
  // and the next pending item turn amber — a stopped queue is visually
  // distinct from a running one, and the amber says "waiting to be started".
  var queueActive = (typeof autoSend !== 'undefined' && autoSend === true)
    || (typeof currentItems !== 'undefined' && Array.isArray(currentItems)
        && currentItems.some(function(it) { return it && it.status === 'sending' && it.awaitingAnswer; }));
  if (!queueActive && (isSending || isPending)) {
    statusBarCls += ' idle';
  }

  var followUps = Array.isArray(item.followUps) ? item.followUps : [];
  var sentFollowUps = item.followUpIndex || 0;
  // repeatCount can be a number or a string (variable name)
  var repeatCountRaw = item.repeatCount;
  var repeatCountIsVar = typeof repeatCountRaw === 'string' && isNaN(parseInt(repeatCountRaw, 10));
  var repeatCount = repeatCountIsVar ? 0 : Math.max(0, parseInt(String(repeatCountRaw || 0), 10) || 0);
  var repeatCountDisplay = repeatCountIsVar ? String(repeatCountRaw) : String(Math.max(1, repeatCount));
  var repeatIndex = Math.max(0, parseInt(String(item.repeatIndex || 0), 10) || 0);
  var currentRepeatNumber = repeatCount > 0 ? Math.min(repeatIndex + 1, repeatCount) : 0;

  // Main prompt repeat progress: "MP 1/3 (varName)" with input + skip button when sending/staged.
  // For staged/pending, also expose the start-rep-number as an input so the
  // user can skip ahead (or replay) a specific rep without round-tripping
  // through a tools call. Value is 1-based to match the displayed format
  // (currentRepeatNumber = repeatIndex + 1); the JS wrapper translates back
  // to the 0-based repeatIndex.
  var mainRepeatLabel = formatRepeatLabel(repeatCountRaw, item.repeatIndex, item.resolvedRepeatCount);
  var repeatProgress = '';
  var mpStartNumber = Math.max(1, repeatIndex + 1);
  // A todo walk — `<prefix>*`, a GROUP item (`group:<quest>/<id>`) or a TODO item (`todo:<quest>/<id>`) — is driven
  // by the quest todos' status, not by a counter: its header shows what it walks instead of the repeat counters
  // (`todos wwremind*`, `todo group <id>`, `todo <id>`), the todo being worked on beside it.
  var walkInfo = todoWalkInfo(repeatCountRaw);
  if (walkInfo) {
    // The group todo or the todo it runs links to the @TOM TODO panel (pefix6).
    var walkLabelHtml = walkInfo.id
      ? escapeHtml(walkInfo.kind === 'group' ? 'todo group ' : 'todo ') + queueTodoLink(walkInfo.id, walkInfo.quest)
      : escapeHtml(walkInfo.label);
    repeatProgress = '  <span class="walk-info" title="' + escapeHtml(walkInfo.title) + '">' + walkLabelHtml + '</span>'
      + (isSending ? ' <span class="codicon codicon-debug-step-over" style="cursor:pointer;font-size:11px;" onclick="event.stopPropagation();continueSending(\'' + safeId + '\')" title="Skip to next todo"></span>' : '');
    // The todo being worked on — not while the member list under the header marks it → being sent (rmcfollow18).
    var listedAsSending = Array.isArray(item.groupMembers) && item.groupMembers.some(function(m) { return m.marker === 'sending' && m.id === item.repeatTodoId; });
    if (item.repeatTodoId && walkInfo.kind !== 'todo' && !listedAsSending) {
      repeatProgress += '  <span style="background:#6f42c1;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="Quest todo this main prompt is working on">['
        + queueTodoLink(String(item.repeatTodoId), walkInfo.quest || '') + ']</span>';
    }
    // The walk's stage in flight (walkstages1): its group start, a todo's finished prompt, its group end, a review.
    var stageInFlight = activeWalkStage(item);
    if (isSending && stageInFlight && !stageInFlight.answeredAt) {
      repeatProgress += '  <span class="walk-stage-badge" style="background:#1f6feb;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="The stage of this walk being sent: it runs inside the item, so nothing else of its lane gets between">stage: '
        + escapeHtml(walkStageChipLabel(stageInFlight)) + '</span>';
    }
  } else if (mainRepeatLabel || isSending || isStaged || isPending) {
    if (isStaged || isPending) {
      // Replace the static "current rep number" portion of the label with
      // an editable input. The label was only synthesised above for the
      // non-editable path, so we re-render the count-side manually here.
      repeatProgress = '  [MP <input type="text" value="' + mpStartNumber
        + '" style="width:28px" title="Main-prompt start rep number — 1-based; the next dispatch will fire this rep" placeholder="1"'
        + ' onclick="event.stopPropagation()" onkeydown="submitRepeatStartIndexFromStatus(event, \'' + safeId + '\', this)">/'
        + '<input type="text" value="' + escapeHtml(repeatCountDisplay)
        + '" style="width:38px" title="Update main prompt repeat count (Enter)" placeholder="1 or var" onclick="event.stopPropagation()"'
        + ' onkeydown="submitRepeatCountFromStatus(event, \'' + safeId + '\', ' + repeatIndex + ', this)">';
    } else if (isSending) {
      // Sending: expose the current rep index (1-based, editable) alongside
      // the count so the running loop can be steered — the change applies on
      // the next repetition. Mirrors the staged/pending "index/count" pair.
      repeatProgress = '  [MP <input type="text" value="' + mpStartNumber
        + '" style="width:28px" title="Current main-prompt rep number — 1-based; takes effect on the next repetition" placeholder="1"'
        + ' onclick="event.stopPropagation()" onkeydown="submitRepeatStartIndexFromStatus(event, \'' + safeId + '\', this)">/'
        + '<input type="text" value="' + escapeHtml(repeatCountDisplay)
        + '" style="width:38px" title="Update main prompt repeat count (Enter)" placeholder="1 or var" onclick="event.stopPropagation()"'
        + ' onkeydown="submitRepeatCountFromStatus(event, \'' + safeId + '\', ' + repeatIndex + ', this)">';
    } else {
      if (mainRepeatLabel) {
        repeatProgress = '  [MP ' + mainRepeatLabel;
      } else {
        repeatProgress = '  [MP ';
      }
    }
    if (isSending && mainRepeatLabel) {
      repeatProgress += ' <span class="codicon codicon-debug-step-over" style="cursor:pointer;font-size:11px;" onclick="event.stopPropagation();continueSending(\'' + safeId + '\')" title="Skip to next iteration"></span>';
    }
    repeatProgress += ']';
  }

  // Template repeat progress: "T 0/1" with editable input field
  var tplRepeatCountRaw = item.templateRepeatCount;
  var tplRepeatIsVar = typeof tplRepeatCountRaw === 'string' && isNaN(parseInt(tplRepeatCountRaw, 10));
  var tplRepeatCount = tplRepeatIsVar ? 0 : Math.max(0, parseInt(String(tplRepeatCountRaw || 0), 10) || 0);
  var tplRepeatIndex = Math.max(0, parseInt(String(item.templateRepeatIndex || 0), 10) || 0);
  var tplRepeatCountDisplay = tplRepeatIsVar ? String(tplRepeatCountRaw) : String(Math.max(1, tplRepeatCount));
  var tplRepeatProgress = '';
  var tplCurrent = Math.max(0, tplRepeatIndex);
  var tplTotal = tplRepeatIsVar ? '?' : String(Math.max(1, tplRepeatCount));
  if (isStaged || isPending) {
    // Expose the template start index as an editable input. The
    // display convention for templateRepeatIndex is 0-based — the
    // user sees "0/3" for "next iteration is #1 of 3", "1/3" for
    // "iteration 1 done, next is #2". Keep the input on the same
    // 0-based axis to match what is already on screen.
    tplRepeatProgress = '  [T <input type="text" value="' + tplCurrent
      + '" style="width:28px" title="Template start iteration index — 0-based; next iteration to dispatch" placeholder="0"'
      + ' onclick="event.stopPropagation()" onkeydown="submitTemplateStartIndexFromStatus(event, \'' + safeId + '\', this)">/'
      + '<input type="text" value="' + escapeHtml(tplRepeatCountDisplay) + '" style="width:38px" title="Update template repeat total (Enter)" placeholder="1 or var" onclick="event.stopPropagation()" onkeydown="submitTemplateRepeatFromStatus(event, \'' + safeId + '\', this)">'
      + ']';
  } else if (isSending) {
    // Sending: expose the current template iteration index (0-based, editable)
    // alongside the total so the running template loop can be steered — the
    // change applies on the next iteration. Mirrors the staged/pending pair.
    tplRepeatProgress = '  [T <input type="text" value="' + tplCurrent
      + '" style="width:28px" title="Current template iteration index — 0-based; takes effect on the next iteration" placeholder="0"'
      + ' onclick="event.stopPropagation()" onkeydown="submitTemplateStartIndexFromStatus(event, \'' + safeId + '\', this)">/'
      + '<input type="text" value="' + escapeHtml(tplRepeatCountDisplay) + '" style="width:38px" title="Update template repeat total (Enter)" placeholder="1 or var" onclick="event.stopPropagation()" onkeydown="submitTemplateRepeatFromStatus(event, \'' + safeId + '\', this)">'
      + ((tplRepeatCount > 1 || tplRepeatIsVar) ? ' <span class="codicon codicon-debug-step-over" style="cursor:pointer;font-size:11px;" onclick="event.stopPropagation();continueSending(\'' + safeId + '\')" title="Skip to next template iteration"></span>' : '')
      + ']';
  } else if (tplRepeatCount > 1 || tplRepeatIsVar) {
    tplRepeatProgress = '  [T ' + tplCurrent + '/' + tplTotal + ' (' + escapeHtml(tplRepeatCountDisplay) + ')]';
  }
  // A todo walk shows no counters: the template counter only when the item really repeats its template.
  if (walkInfo && !(tplRepeatCount > 1 || tplRepeatIsVar)) { tplRepeatProgress = ''; }
  // A process item runs its process's prompts (no repeat count; its tree shows its prompts): no counters (rmcfollow18).
  if (item.process) { repeatProgress = ''; tplRepeatProgress = ''; }

  var expanded = detailsExpanded[item.id] !== false;

  /* --- Template picker row --- */
  var templateRow = '';
  if (isEditable) {
    var repeatPrefix = (typeof item.repeatPrefix === 'string') ? item.repeatPrefix : '';
    var repeatSuffix = (typeof item.repeatSuffix === 'string') ? item.repeatSuffix : '';
    var templateRepeatCountRaw = item.templateRepeatCount;
    var templateRepeatCountDisplay = templateRepeatCountRaw ? String(templateRepeatCountRaw) : '1';
    // The template dropdown lists the user-message templates.
    var mpTplOptions = promptTemplateOptionsHtml(item.template);
    var templateSelectHtml =
      '<label style="font-size:0.85em;font-weight:600;" title="' + escapeHtml(PROMPT_TEMPLATE_TITLE) + '">Prompt template:</label>' +
      '<select onchange="updateItemTemplate(\'' + safeId + '\', this.value)" title="' + escapeHtml(PROMPT_TEMPLATE_TITLE) + '">' +
        runDefaultTemplateOption(item, item.template) +
        '<option value=""' + (!item.template || item.template === '(None)' ? ' selected' : '') + '>(None)</option>' +
        mpTplOptions +
      '</select>';
    templateRow = '<div class="template-row">' +
      templateSelectHtml +
      '<span style="font-size:0.8em;opacity:0.85;margin-left:8px;">Queue Repeats:</span>' +
      '<input type="text" value="' + escapeHtml(repeatCountDisplay) + '" style="width:50px" placeholder="1 or var" title="Number or variable name (e.g. batchCount)" onchange="updateItemRepeat(\'' + safeId + '\', { repeatCount: this.value })">' +
    '</div>' +
    '<div class="repeat-affix-row">' +
      '<label style="font-size:0.8em;opacity:0.9;">Repeat Prefix (supports ${repeatNumber}, ${repeatIndex}, ${repeatCount})</label>' +
      '<textarea onchange="updateItemRepeat(\'' + safeId + '\', { repeatPrefix: this.value })">' + escapeHtml(repeatPrefix) + '</textarea>' +
      '<label style="font-size:0.8em;opacity:0.9;">Repeat Suffix (supports ${repeatNumber}, ${repeatIndex}, ${repeatCount})</label>' +
      '<textarea onchange="updateItemRepeat(\'' + safeId + '\', { repeatSuffix: this.value })">' + escapeHtml(repeatSuffix) + '</textarea>' +
      '<label style="font-size:0.8em;opacity:0.9;margin-top:8px;">Template Repeat Count (repeat entire template)</label>' +
      '<input type="text" value="' + escapeHtml(templateRepeatCountDisplay) + '" style="width:50px" placeholder="1" title="How many times to repeat the entire template" onchange="updateItemRepeat(\'' + safeId + '\', { templateRepeatCount: this.value })">' +
    '</div>';
  }

  /* --- Status bar (queue mode) or simple header (template mode) --- */
  var headerHtml = '';
  /* The profile the item runs with (src/utils/queueItemProfile.ts): its own as a
   * clickable name, else an icon button — it runs with the session's profile or
   * the queue default, named in the tooltip. A click opens the profile picker
   * (every profile, whatever its transport) until the item has finished.
   */
  var transportBadge = isControl ? '' : renderItemProfile(item, safeId);
  /* Process position: the step the item belongs to (a Proceed prompt, what it
   * queued, or the process-move marker that moves the process on after them). */
  // A tomAi_askUser question the turn waits in: since when, and a button that opens it
  // (the question stays pending when its tab is closed).
  var pendingQuestionBadge = item.pendingQuestionSince
    ? '  <span class="waiting-user-badge" title="The running prompt waits for your answer to a question. Open question shows it again, also when its tab was closed.">[\u23f3 waiting for your answer ' + escapeHtml(String(item.pendingQuestionSince)) + ']</span>'
      + ' <button class="open-question-btn" onclick="event.stopPropagation();openPendingQuestion(\'' + safeId + '\')" title="Open the question this item\'s turn waits for">Open question</button>'
    : '';
  var userWaitBadge = pendingQuestionBadge ? pendingQuestionBadge : waitingForUser ? waitingForUserBadge(item, safeId) : '';
  // A walk iteration still unfinished after its continuations: the item stopped (auto-send off).
  // Held because the todo it is about waits for one that is not completed (blockedOn names both).
  var blockedBadge = item.status === 'todo-blocked'
    ? '  <span class="todo-blocked-badge" title="' + escapeHtml('Held: ' + String(item.blockedOn || 'its todo is blocked') + '. It goes back to pending once the blocker is completed; resume the run then.') + '">[\u26d4 ' + blockedHeaderHtml(item) + ']</span>'
    : '';
  // Leases (06_cex5): waiting for them (with the user's Proceed anyway), or what runs without one.
  var leaseWork = item.leaseWork || null;
  var leaseNotes = [];
  // What a held item gave back (heldlease1): claimed again before it is sent.
  if (leaseWork && leaseWork.givenBack && leaseWork.givenBack.resources && leaseWork.givenBack.resources.length) {
    leaseNotes.push('gave back while held (' + leaseWork.givenBack.reason + '): ' + leaseWork.givenBack.resources.join(', ') + ' — claimed again before it is sent');
  }
  if (leaseWork && leaseWork.notProtected && leaseWork.notProtected.length) { leaseNotes.push('not protected: ' + leaseWork.notProtected.join(', ')); }
  if (leaseWork && leaseWork.notCoordinated && leaseWork.notCoordinated.length) { leaseNotes.push('not coordinated: ' + leaseWork.notCoordinated.join(', ')); }
  if (leaseWork && leaseWork.unknownPackages && leaseWork.unknownPackages.length) { leaseNotes.push('package(s) ' + leaseWork.unknownPackages.join(', ') + ' not found: not claimed'); }
  var leaseBadge = (leaseWork && leaseWork.wait && item.status === 'todo-blocked'
    ? ' <button class="lease-proceed-btn" onclick="event.stopPropagation();proceedAnywayLeases(\'' + safeId + '\')" title="' + escapeHtml('Send it without the leases another run holds: it claims what is free and works on the rest unprotected (logged). ' + String(leaseWork.wait.text)) + '">Proceed anyway</button>'
    : '')
    // A failed item of a release phase todo (08_cex13): Retry, Cancel group, Abort release todo.
    + (item.status === 'error' && item.releaseFailure
      ? ['retry', 'cancel-group', 'abort'].map(function (a) {
        var label = a === 'retry' ? 'Retry' : a === 'cancel-group' ? 'Cancel group' : 'Abort release todo';
        var tip = a === 'retry' ? 'Send the failed item again.'
          : a === 'cancel-group' ? 'Count ' + (item.releaseFailure.member || 'the running member') + ' as finished (cancelled) and go on.'
            : 'Stop every queued release phase todo of ' + item.releaseFailure.releaseTodo + ': unsent items removed, set back to group; completed work stays.';
        return ' <button class="lease-proceed-btn" onclick="event.stopPropagation();releaseItemAction(\'' + safeId + '\',\'' + a + '\')" title="' + escapeHtml(tip) + '">' + label + '</button>';
      }).join('')
      : '')
    // Held at a todo that waits for a published version (verblock1): Check now fetches the versions fresh and
    // releases what is met; the item goes on by itself once its todo is released.
    + (item.status === 'todo-blocked' && /blocked until /.test(String(item.blockedOn || '')) && typeof checkVersionBlocks === 'function'
      ? ' <button class="lease-proceed-btn" onclick="event.stopPropagation();checkVersionBlocks(\'' + safeId + '\')" title="' + escapeHtml('Check the versions on pub.dev now (bypassing the cache) and release every todo whose conditions are met. ' + String(item.blockedOn)) + '">Check now</button>'
      : '')
    // A process item at its release phase todo's phase hold (08_cex12): Proceed anyway passes it (a hand change).
    + (item.status === 'todo-blocked' && /^phase-hold: /.test(String(item.blockedOn || ''))
      ? ' <button class="lease-proceed-btn" onclick="event.stopPropagation();proceedAnywayPhaseHold(\'' + safeId + '\')" title="' + escapeHtml('Start the next phase without waiting for the earlier members (recorded as a hand change in the release phase todo\'s notes). ' + String(item.blockedOn)) + '">Proceed anyway</button>'
      : '')
    + (leaseNotes.length ? '  <span class="lease-note-badge" title="' + escapeHtml(leaseNotes.join('\n')) + '">[\u26a0 ' + escapeHtml(leaseNotes[0]) + (leaseNotes.length > 1 ? ' …' : '') + ']</span>' : '');
  var attentionBadge = item.needsAttention
    ? '  <span class="needs-attention-badge" title="' + escapeHtml(String(item.needsAttention)) + '">[\u26a0 needs attention]</span>'
    : '';
  var processBadge = userWaitBadge + blockedBadge + leaseBadge + attentionBadge + (item.sendBetween
    ? '  <span class="send-between-badge" style="background:#b5179e;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="Sent after the running loop\'s current iteration, before its next one"><span class="codicon codicon-debug-step-out" style="font-size:10px;"></span> between iterations</span>'
    : '')
    // "Let the next item go first" armed (vscimpb60e): shown until it yields.
    + (item.yieldAfterIteration
      ? '  <span class="yield-badge" style="background:#0e7c86;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="After its running iteration this item steps back and the next item of its lane goes first; the walk resumes after it. Click the step-over button again to keep iterating.">[yields after this iteration]</span>'
      : '');
  // A chat send runs in the session this item runs in: it waits and goes once that send ended.
  if (item.sendGate) {
    processBadge += '  <span class="waiting-session-badge" style="background:#3794ff;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="Its session is based on the informed session default@quest-keeper: it goes once that session is ready">[' + escapeHtml(String(item.sendGate)) + ']</span>';
  }
  if (item.waitingForSession) {
    processBadge += '  <span class="waiting-session-badge" style="background:#3794ff;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="A chat send runs in this session: the item goes once it has ended (two prompts never share a conversation)">[waiting for session ' + escapeHtml(String(item.waitingForSession)) + ']</span>';
  }
  // The process run the item belongs to (vscimpb45): a chip like the todo chip beside it (runChip, in the header's
  // right part). A staged or pending item's chip opens the run picker: the item moves into that run's queue.
  var itemRunName = item.run || (item.processRun && item.processRun.run) || 'default';
  // The run and session chips of an item not sent (staged, pending, parked after a failure, running or held) start
  // the move flow (the host's relocateItem: run, session, place); an item of a Proceed run keeps its run.
  var relocatable = editorMode === 'queue' && !isChat && QUEUE_RELOCATABLE_STATUSES.indexOf(safeStatus) >= 0 && !item.processMove;
  var runMovable = relocatable && !item.processRun;
  var runChip = '<span class="queue-from-chip chip-ellipsis queue-run-chip' + (runMovable ? ' movable' : '') + '" data-run="' + escapeHtml(itemRunName) + '" data-qid="' + escapeHtml(String(item.id)) + '"'
    + (runMovable ? ' onclick="event.stopPropagation();relocateItem(\'' + safeId + '\')"' : '')
    + ' title="' + escapeHtml('The process run ' + itemRunName + ' of the quest this item belongs to' + (itemRunName === 'default' ? ' (the quest\'s own position)' : '')
      + (runMovable ? '. Click to move it: the run, its session there (or a new one), and its place — at the end, at the top, or next between iterations'
        + (QUEUE_ACTIVE_STATUSES.indexOf(safeStatus) >= 0 ? ' (its running or held turn is stopped; it goes on as pending)' : '') + '.'
        : relocatable ? '. It belongs to a Proceed run, so it stays in this run.' : '')) + '">'
    + (runMovable ? '<span class="codicon codicon-arrow-swap"></span>' : '') + escapeHtml(queueChipText('run ' + itemRunName, runMovable ? 2 : 0)) + '</span>';
  if (isControl && !item.processMove) {
    // Both cut to a chip's room (ctrlstuck1): the header never pushes its buttons out of view; the tooltip says it all.
    processBadge += '  <span class="control-badge chip-ellipsis control-' + escapeHtml(String(item.controlKind || '')) + '" title="' + escapeHtml('[' + String(item.controlLabel) + '] A control item: never sent to a model. When its lane reaches it, with every earlier item of its run sent, it does what it says; it ends sent with a one-line result, or as an error with the reason (resettable).') + '">' + escapeHtml(queueChipText('[' + String(item.controlLabel) + ']')) + '</span>';
    if (item.controlWait) {
      processBadge += '  <span class="control-wait chip-ellipsis" title="' + escapeHtml('What it waits for: ' + String(item.controlWait) + (Array.isArray(item.controlProgress) && item.controlProgress.length ? '\n' + item.controlProgress.map(function(r) { return r.label + ': ' + controlProgressMark(r.state).text; }).join('\n') : '')) + '">' + escapeHtml(queueChipText(String(item.controlWait))) + '</span>';
    }
    // A checkpoint (wait-user, vscimpb188) waiting for you: Continue lets its run go on.
    if (item.controlKind === 'wait-user' && safeStatus === 'sending') {
      processBadge += '  <button type="button" class="control-continue" onclick="continueCheckpoint(\'' + safeId + '\')" title="Pass the checkpoint: this run goes on">Continue</button>';
    }
  }
  if (item.processMove) {
    processBadge += '  <span class="process-badge process-move" style="background:#8a63d2;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;" title="Process-move marker: never sent to a model. When the queue reaches it with the step\'s items done, it moves the process (' +
      escapeHtml(item.processPosition || '') + ' → ' + escapeHtml(item.processMove.to) + ').">[⏭ process move]</span>';
  } else if (item.processState) {
    // The process the item belongs to (02b_rcy3): its todo, its position text and its light, kept current as it moves.
    // A process item's tree under the header names them already (rmcfollow18): only Open process then.
    var ps = item.processState;
    processBadge += (hasProcessTreeHeader(item) ? '' : '  <span class="process-badge process-state light-' + escapeHtml(String(ps.light || '')) + '" style="border:1px solid #8a63d2;padding:0 4px;border-radius:3px;font-size:10px;" title="' +
      escapeHtml('The process ' + ps.process + ' on todo ' + ps.todoId + ': ' + ps.text + (ps.detail ? ' — ' + ps.detail : '')) + '">[⚙ ' + escapeHtml(ps.todoId + ': ' + ps.text) + ']</span>') +
      '  <button type="button" class="process-open" onclick="openItemProcess(\'' + safeId + '\')" title="Open process: the PROCESS view, pinned to ' + escapeHtml(ps.todoId) + '">Open process</button>';
  } else if (item.processPosition) {
    processBadge += '  <span class="process-badge" style="border:1px solid #8a63d2;padding:0 4px;border-radius:3px;font-size:10px;" title="Runs as this process position">[⚙ ' + escapeHtml(item.processPosition) + ']</span>';
  }
  // The prompt process it runs through (09_cex9) and, once filed, what its turn filed: the candidates and their
  // candidates group, the groups, the release todo — each a link that opens the todo.
  if (item.itemProcessView && item.itemProcessView.line) {
    var ipv = item.itemProcessView;
    var ipf = ipv.filed || {};
    var ipLinks = function(ids) { return (ids || []).map(function(id) { return queueTodoLink(id, ipv.quest, id); }).join(', '); };
    var ipParts = [];
    if (ipf.candidates && ipf.candidates.length) { ipParts.push('candidates ' + ipLinks(ipf.candidates) + (ipf.candidatesGroup ? ' in ' + queueTodoLink(ipf.candidatesGroup, ipv.quest, ipf.candidatesGroup) : '')); }
    if (ipf.groups && ipf.groups.length) { ipParts.push('groups ' + ipLinks(ipf.groups)); }
    if (ipf.releaseTodo) { ipParts.push('release todo ' + queueTodoLink(ipf.releaseTodo, ipv.quest, ipf.releaseTodo)); }
    var ipHead = escapeHtml(ipv.line.split(' \u00b7 ')[0]);
    processBadge += '  <span class="process-badge item-process" style="border:1px solid #8a63d2;padding:0 4px;border-radius:3px;font-size:10px;" title="'
      + escapeHtml('The prompt process this item runs through, and what its turn filed') + '">[\u2699 ' + ipHead + (ipParts.length ? ' \u00b7 ' + ipParts.join(' \u00b7 ') : '') + ']</span>';
  }
  // Until it starts (05_cex3): the work type it gets, `work type: X (source)`; a staged or pending item's chip pins it.
  if (item.workTypeLine) {
    var wtEditable = safeStatus === 'staged' || safeStatus === 'pending';
    processBadge += '  <span class="process-badge work-type-badge" style="border:1px dotted #8a63d2;padding:0 4px;border-radius:3px;font-size:10px;' + (wtEditable ? 'cursor:pointer;' : '') + '"'
      + (wtEditable ? ' onclick="event.stopPropagation();editItemWorkType(\'' + safeId + '\')"' : '')
      + ' title="' + escapeHtml('The process it runs through when it starts' + (wtEditable ? ' — click to pin another (a process, none, or no pin)' : '')) + '">[\u2692 ' + escapeHtml(item.workTypeLine) + ']</span>';
  }
  // A GROUP or TODO item's review setting and where it comes from (07_cex9): `review: on, from the release todo`.
  if (item.reviewLine) {
    processBadge += '  <span class="process-badge review-line" style="border:1px dotted #8a63d2;padding:0 4px;border-radius:3px;font-size:10px;" title="' + escapeHtml('Whether its work is reviewed (a review todo at the group\'s end, a review item after a single todo), and the level that decides') + '">[' + escapeHtml(item.reviewLine) + ']</span>';
  }
  // What the guideline levels noted for its todos (07_cex6): a package the listing does not know, package types that meet.
  if (Array.isArray(item.guidelineNotes) && item.guidelineNotes.length) {
    processBadge += '  <span class="process-badge guideline-notes" style="border:1px dotted #c09000;padding:0 4px;border-radius:3px;font-size:10px;" title="' + escapeHtml(item.guidelineNotes.join('\n')) + '">[\u26a0 guidelines: ' + item.guidelineNotes.length + ']</span>';
  }
  // A process item (vscimpb97): the work of a process step; its walk's todos send one what-changed prompt at its end.
  if (item.processItem && !item.processMove) {
    processBadge += '  <span class="process-badge process-item" style="border:1px dashed #8a63d2;padding:0 4px;border-radius:3px;font-size:10px;" title="A process item: the work of a process step. The todos its walk completes reach the quest keeper as one what-changed prompt at its end.">[process item]</span>';
  }
  // The tokens the item's stages used in this run (summed by the host), so a
  // cache miss on a walk shows while it runs.
  if (item.sendUsageLine) {
    processBadge += '  <span class="usage-badge" style="border:1px solid #6a737d;padding:0 4px;border-radius:3px;font-size:10px;" title="Tokens this run of the item used, summed over its stages">[Σ ' + escapeHtml(item.sendUsageLine) + ']</span>';
  }
  if (editorMode === 'queue') {
    headerHtml = '<div class="item-header">' +
      '<div class="status-bar ' + statusBarCls + '">' +
        '<span class="status-left">' +
          '<span class="codicon ' + (expanded ? 'codicon-chevron-down' : 'codicon-chevron-right') + '" style="cursor:pointer;color:#000;" onclick="toggleDetails(\'' + safeId + '\')" title="Toggle details"></span>' +
          statusLabel + repeatProgress + tplRepeatProgress + transportBadge + processBadge +
          (!isChat && item.template && item.template !== '(None)' ? '  [' + escapeHtml(item.template) + ']' : '') +
          (isChat ? chatSourceChip(item) : '') +
          '<span class="status-icons">' +
          (isChat ? '' : '<span class="codicon codicon-eye" style="cursor:pointer;color:#000;" onclick="previewItem(\'' + safeId + '\')" title="Preview"></span>') +
          (isStaged ? '<span class="codicon codicon-arrow-right" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'pending\')" title="Set to Pending"></span>' : '') +
          (isPending ? '<span class="codicon codicon-arrow-left" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'staged\')" title="Move back to Staged"></span>' : '') +
          (isSending ? '<span class="codicon codicon-arrow-left" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'staged\')" title="Interrupt and move to Staged"></span>' : '') +
          // Interrupt for continuation — the disconnect icon: stop now, but hold
          // this exact rep and resend it when auto-send is re-enabled.
          (hasRunningTurn ? '<span class="codicon ' + interruptButtonIcon(item) + '" style="cursor:pointer;color:#000;" onclick="interruptForContinuation(\'' + safeId + '\')" title="' + escapeHtml(interruptButtonTitle(item)) + '"></span>' : '') +
          (isInterrupted ? '<span class="codicon codicon-arrow-left" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'staged\')" title="Abandon the continuation and move back to Staged"></span>' : '') +
          // Held at a blocked todo: Stop (back to staged, e.g. to renumber the todos and restart it), Continue past
          // the todo (a walk or GROUP item) and Run anyway (the blocking information may be out of date).
          (isTodoBlocked ? '<span class="codicon codicon-debug-stop" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'staged\')" title="Stop: move back to Staged (rearrange the todos, then set it to Pending to restart it)"></span>' : '') +
          // Held at a decision-needed todo: Stop (back to staged; answer the decisions, take the todo out of decision-needed, then Pending restarts it at that todo).
          (isDecisionNeeded ? '<span class="codicon codicon-debug-stop" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'staged\')" title="Stop: move back to Staged (answer the todo\'s decisions and take it out of decision-needed — Answer done or another status —, then set the item to Pending to restart it). The item is released only once its todo has left decision-needed."></span>' : '') +
          (isTodoBlocked && item.blockedActions && item.blockedActions.canSkip ? '<span class="codicon codicon-debug-step-over" style="cursor:pointer;color:#000;" onclick="skipBlockedTodo(\'' + safeId + '\')" title="Continue: skip the blocked todo and go on with the next one"></span>' : '') +
          (isTodoBlocked && item.blockedActions && item.blockedActions.canRunAnyway ? '<span class="codicon codicon-run-all" style="cursor:pointer;color:#000;" onclick="runBlockedTodoAnyway(\'' + safeId + '\')" title="Run anyway: run the blocked todo now without waiting for its blockers"></span>' : '') +
          // Held at its end with open members (groupopen1): the one way on by hand, after a confirmation naming them.
          (isTodoBlocked && item.blockedActions && item.blockedActions.canAcceptOpen ? '<span class="codicon codicon-check-all qe-accept-open" style="cursor:pointer;color:#000;" onclick="acceptGroupOpen(\'' + safeId + '\')" title="Accept with open members: finish the walk although members are open (asks first, naming them); they are written into the group\'s notes and the group stays open"></span>' : '') +
          (isSent ? '<span class="codicon codicon-arrow-left" style="cursor:pointer;color:#000;" onclick="setItemStatus(\'' + safeId + '\', \'staged\')" title="Stage again"></span>' : '') +
          ((isPending || isStaged) ? '<span class="codicon codicon-play" style="cursor:pointer;color:#000;" onclick="sendNow(\'' + safeId + '\')" title="Send Now"></span>' : '') +
          // A sent item can be sent again: the whole item runs once more from its first prompt.
          (isSent ? '<span class="codicon codicon-play" style="cursor:pointer;color:#000;" onclick="sendNow(\'' + safeId + '\')" title="Send Now again (runs the whole item once more from its first prompt)"></span>' : '') +
          (isSending ? '<span class="codicon codicon-play" style="cursor:pointer;color:#000;" onclick="continueSending(\'' + safeId + '\')" title="Continue (asks first: answer the question, resend this stage, or skip)"></span>' : '') +
          // Resend the running stage: its turn is ended and the same prompt sent again (the agent is told).
          (isSending && item.lastDispatched ? '<span class="codicon codicon-refresh" style="cursor:pointer;color:#000;" onclick="resendSendingStage(\'' + safeId + '\')" title="Resend this stage (end the running turn and send the same prompt again)"></span>' : '') +
          // Error items get a "Set to Pending" button instead of a
          // resend control. The error transition flipped auto-send
          // off, so the user has explicitly opted out of further
          // sends — a direct resend would contradict that. This
          // button just flips the item back to pending and never
          // sends, even when auto-send is later re-enabled by the
          // user via the queue toggle. The codicon-history icon
          // reads as 'back in line / waiting' and is deliberately
          // distinct from the refresh icon used for the non-error
          // Resend button below.
          (isError
            ? '<span class="codicon codicon-history" style="cursor:pointer;color:#000;" onclick="resetToPending(\'' + safeId + '\')" title="Set to Pending (does not send — re-enable auto-send to resume the queue)"></span>'
            : '') +
          // Waiting (rate-limit parked) items get a "retry now" control that
          // cuts the reset countdown short and sends immediately. The
          // codicon-debug-restart icon reads as 'try again now'.
          (isWaiting
            ? '<span class="codicon codicon-debug-restart" style="cursor:pointer;color:#000;" onclick="retryWaitingNow(\'' + safeId + '\')" title="Retry now (skip the rate-limit reset wait and send immediately)"></span>'
              // Retry all waiting (rmcfollow9): every item parked in this run — and of this item's profile, when it names one.
              + '<span class="codicon codicon-run-all" data-retry-all-waiting="run" style="cursor:pointer;color:#000;" onclick="retryAllWaiting(\'' + escapeJsSingleQuoted(item.run || 'default') + '\', \'\')" title="Retry all waiting of run ' + escapeHtml(item.run || 'default') + ' (every item parked for a limit there, sent again in its order)"></span>'
              + (item.waitingProfileId
                ? '<span class="codicon codicon-account" data-retry-all-waiting="profile" style="cursor:pointer;color:#000;" onclick="retryAllWaiting(\'\', \'' + escapeJsSingleQuoted(item.waitingProfileId) + '\')" title="Retry all waiting of profile ' + escapeHtml(item.waitingProfileId) + ' (every item parked for its limit, in every run, sent again in its order)"></span>'
                : '')
            : '') +
          // Retry (backoff-parked) items get a "retry now" control that cuts
          // the backoff countdown short and sends immediately, plus a "stop
          // retrying" control that gives up (→ error) and pauses the queue.
          (isRetry
            ? '<span class="codicon codicon-debug-restart" style="cursor:pointer;color:#000;" onclick="retryRetryingNow(\'' + safeId + '\')" title="Retry now (skip the backoff wait and send immediately)"></span>'
              + '<span class="codicon codicon-stop-circle" style="cursor:pointer;color:#000;" onclick="stopRetrying(\'' + safeId + '\')" title="Stop retrying (give up — mark as error and pause the queue)"></span>'
            : '') +
          // Resend last dispatch — available once there is a recorded
          // lastDispatched (i.e. at least one stage has been sent) and
          // the item isn't currently in-flight or errored. Re-sends
          // the exact expanded text byte-for-byte; repetition
          // counters are not touched, so the queue continues from
          // where it was.
          (item.lastDispatched && !isChat && !isSending && !isError && !isRetry
            ? '<span class="codicon codicon-refresh" style="cursor:pointer;color:#000;" onclick="resendLastPrompt(\'' + safeId + '\')" title="Resend last prompt (keeps repetition counters)"></span>'
            : '') +
          // Edit the prompt of a pending item in place (the queue waits while it is open).
          (isPending && textEditDraft === undefined
            ? '<span class="codicon codicon-edit" style="cursor:pointer;color:#000;" onclick="startTextEdit(\'' + safeId + '\')" title="Edit the prompt (the item keeps its place; the queue waits until you save or cancel)"></span>'
            : '') +
          // One place up or down within the run's pending and held items: chevrons (the arrow up is the queue's
          // top, vscimpb181); none up at the first of them (after the item sending), none down at the last (rmcfollow17).
          (isMovable && !(ends && ends.first) ? '<span class="codicon codicon-chevron-up" style="cursor:pointer;color:#000;" onclick="moveUp(\'' + safeId + '\')" title="Move up (closer to queue top — sent sooner)"></span>' : '') +
          // A held item (todo-blocked, decision-needed) moved down: the pending item now in front of it is sent meanwhile;
          // it keeps its hold and walk position and checks its todo again once it is the head (pefix2a).
          (isMovable && !(ends && ends.last)
            ? (isHeld
              ? '<span class="codicon codicon-chevron-down held-let-ahead" style="cursor:pointer;color:#000;" onclick="moveDown(\'' + safeId + '\')" title="Move down. Let the next pending item go first: it is sent in front of this held item, which checks its todo again when it becomes the head"></span>'
              : '<span class="codicon codicon-chevron-down" style="cursor:pointer;color:#000;" onclick="moveDown(\'' + safeId + '\')" title="Move down (closer to queue end — sent later)"></span>')
            : '') +
          // The queue places (vscimpb181): next — between two of a running loop's iterations, directly under it (the
          // host flags it: canSendBetween) — with the next icon; otherwise to the top (the front of the pending queue)
          // with the arrow up, also for a held item (it holds the run there again).
          (isPending && (item.canSendBetween || item.sendBetween)
            ? '<span class="codicon codicon-debug-step-out send-between-btn" style="cursor:pointer;color:' + (item.sendBetween ? '#b5179e' : '#000') + ';" onclick="toggleSendBetween(\'' + safeId + '\')" title="' +
              (item.sendBetween ? 'Marked: sent after the running loop\'s current iteration, before its next one. Click to unmark.' : 'Send between iterations: after the running loop\'s current iteration, before its next one') + '"></span>'
            : (isMovable && !(ends && ends.first) ? '<span class="codicon codicon-arrow-up move-to-top-btn" style="cursor:pointer;color:#000;" onclick="moveToFront(\'' + safeId + '\')" title="' + (isHeld ? 'Move to the top: this held item becomes the head of its run again, after the item running, and holds it' : 'Move to the top: the front of the pending queue, sent after the item running') + '"></span>' : '')) +
          // Let the next item go first (vscimpb60e; the next icon, vscimpb181): an iteration item, pending or sending. Disabled (with the
          // reason) when no pending item follows it in its lane; armed (inverted) until it yields.
          ((isPending || isSending) && (item.canLetNextGoFirst !== undefined || item.yieldAfterIteration)
            ? (item.yieldAfterIteration
              ? '<span class="codicon codicon-debug-step-out yield-btn armed" style="cursor:pointer;color:#fff;background:#0e7c86;border-radius:3px;padding:1px 3px;" onclick="letNextGoFirst(\'' + safeId + '\')" title="Yields after this iteration — click to keep iterating instead"></span>'
              : item.canLetNextGoFirst
                ? '<span class="codicon codicon-debug-step-out yield-btn" style="cursor:pointer;color:#000;" onclick="letNextGoFirst(\'' + safeId + '\')" title="' + (isSending ? 'Let the next item go first: this iteration finishes, then the next item of its lane is sent; the walk resumes after it' : 'Let the next item go first: this item moves behind the next item of its lane') + '"></span>'
                : '<span class="codicon codicon-debug-step-out yield-btn disabled" aria-disabled="true" style="color:#999;cursor:not-allowed;" title="Let the next item go first — not now: ' + escapeHtml(String(item.letNextGoFirstUnavailable || '')) + '"></span>')
            : '') +
          // Pause after this — let the item finish its repeat loop, then hold
          // the queue instead of starting the next item. Shown wherever the
          // item can still run, plus on any item that carries the flag so a
          // leftover one is never invisible. Armed state renders inverted
          // (white on black) because a plain colour change is too subtle to
          // read against the status bar's own colour.
          (isStaged || isPending || isSending || pauseAfter
            ? '<span class="codicon codicon-debug-pause" style="cursor:pointer;'
              + (pauseAfter
                ? 'color:#fff;background:#000;border-radius:3px;padding:1px 3px;'
                : 'color:#000;')
              + '" onclick="setPauseAfter(\'' + safeId + '\', ' + !pauseAfter + ')" title="'
              + (pauseAfter
                ? 'Pause after this is ON — this item finishes its repeats, then the queue stops. Click to turn off.'
                : 'Pause after this — let this item finish, then hold the queue instead of sending the next item')
              + '"></span>'
            : '') +
          // Adopt queue settings — copies the queue-level default
          // transport + profile (the dropdowns above the queue) onto this
          // item. Shown in every status (including a repeating item): for
          // a sending item the next repetition uses the new transport/
          // profile. Distinct from the staged-only gear below, which opens
          // the full transport picker.
          (isChat || isControl ? '' : '<span class="codicon codicon-arrow-circle-down" style="cursor:pointer;color:#000;" onclick="applyQueueDefaultTransport(\'' + safeId + '\')" title="Set the profile to the default of its run. Works while repeating — the next repetition uses it."></span>') +
          // Staged-only: once an item is pending or sending, the
          // manager rejects profile updates (isEditableStatus). Hide
          // the gear so users don't click a no-op.
          (isStaged && !isControl ? '<span class="codicon codicon-settings" style="cursor:pointer;color:#000;" onclick="editItemTransport(\'' + safeId + '\')" title="Change its profile and configuration"></span>' : '') +
          // The item's session: its name (the queue default when unset);
          // staged / pending items can change it.
          (isControl ? '' : '<span class="queue-session-chip" style="' + (relocatable ? 'cursor:pointer;' : '') + 'color:#000;display:inline-flex;align-items:center;gap:2px;"'
              + (relocatable ? ' onclick="event.stopPropagation();relocateItem(\'' + safeId + '\')"' : '')
              + ' title="' + escapeHtml(chipSession.tooltip) + (item.session ? '' : ' (queue default)') + (relocatable ? ' — click to change its run, session and place' : '') + '">'
              + '<span class="codicon codicon-comment-discussion"></span><span style="font-size:0.85em;">'
              + escapeHtml(chipSessionName) + (chipSession.marked ? '*' : '') + '</span></span>') +
          // The role the item runs as (gsel3, gsel11): its todo's, its own, its process step's or its
          // run's default, with where it comes from; a staged or pending item can set, change or clear its own.
          (!isChat && !isControl ? queueRoleChip(item, safeId, isStaged || isPending) : '') +
          // The item's own guideline choices (gsel5): an indicator only, the details on hover;
          // the button is in the item's details (queueItemAspectRow).
          (!isChat && !isControl && typeof queueItemAspectIndicator === 'function' ? queueItemAspectIndicator(item) : '') +
          '<span class="codicon codicon-go-to-file" style="cursor:pointer;color:#000;" onclick="openEntryFile(\'' + safeId + '\')" title="Open YAML file"></span>' +
          // A chat send is always removable: a send still running is stopped with its entry; a stale one is only removed.
          '<span class="codicon codicon-trash" style="cursor:pointer;color:#000;" onclick="remove(\'' + safeId + '\')" title="' + (isChat
            ? (isChatRunning && item.chatActive ? 'Stop this chat send and remove it from the list' : 'Remove from the list')
            : 'Delete') + '"></span>' +
          '</span>' +
        '</span>' +
        '<span class="status-right">' +
          // Sent by another quest's window (tomAi_sendItemToQuest), and the notification of which item.
          (item.from && item.from.quest
            ? '<span class="queue-from-chip chip-ellipsis" title="' + escapeHtml('Sent by the quest ' + item.from.quest + (item.from.sentAt ? ' at ' + item.from.sentAt : '')) + '">' + escapeHtml(queueChipText('from ' + item.from.quest)) + '</span>'
            : '') +
          (item.notificationOf
            ? '<span class="queue-from-chip chip-ellipsis" title="' + escapeHtml('The done-notification of item ' + item.notificationOf) + '"><span class="codicon codicon-bell"></span> notification of ' + escapeHtml(String(item.notificationOf).slice(0, 8)) + '</span>'
            : '') +
          // Its done notification went to another quest and waits there for a window (vscimpb71).
          (item.doneNotificationPosted && item.doneNotificationPosted.waiting
            ? '<span class="queue-from-chip chip-ellipsis" title="' + escapeHtml('The done notification was posted to ' + item.doneNotificationPosted.quest + ' (run ' + item.doneNotificationPosted.run + '); no window of that quest is running, so it waits in its inbox until one starts') + '"><span class="codicon codicon-watch"></span> ' + escapeHtml(queueChipText('notification waits in ' + item.doneNotificationPosted.quest, 2)) + '</span>'
            : '') +
          runChip +
          // The Status Page's "Send prompt after reload" (vscimpb109): queued at the front when the window started.
          (item.reloadPrompt
            ? '<span class="queue-from-chip chip-ellipsis queue-reload-chip" title="' + escapeHtml('Send prompt after reload: queued at the front of this run\'s queue when the window started, and sent as Continue sends it') + '"><span class="codicon codicon-debug-restart"></span> after reload</span>'
            : '') +
          // The todos it runs (todoIdPattern), short (queueTodoChipHtml): none on a todo walk or a process item whose body
          // names them.
          queueTodoChipHtml(item, walkInfo) +
          '<span class="status-pos">' +
          '#' + queuePos + '  ' + time + (sentTime ? ' \u2192 ' + sentTime : '') +
          // The speech bubble: on a running prompt that takes a message it opens the message box (with Open live
          // trail in it); otherwise it opens the live trail of the item's session.
          (hasRunningTurn && item.canMessageRunning
            ? ' <button class="icon-btn queue-live-trail-btn queue-message-btn" type="button" onclick="event.stopPropagation(); toggleRunningMessage(\'' + safeId + '\')"'
              + ' title="' + escapeHtml('Write to the running prompt (session ' + chipSessionName + '): your message goes into the running conversation and the agent answers it in the same turn') + '">'
            : ' <button class="icon-btn queue-live-trail-btn" type="button" onclick="event.stopPropagation(); openItemLiveTrail(\'' + safeId + '\')"'
              + ' title="' + escapeHtml('Open the live trail of session ' + chipSessionName + ' (the session this prompt runs in)'
                + (item.runningMessageUnavailable ? '. No message can go into this prompt: ' + item.runningMessageUnavailable + '.' : '')) + '">')
            + '<span class="codicon ' + typeIconClass + '" style="color:#000;"></span></button>' +
          '</span>' +
        '</span>' +
      '</div>' +
    '</div>';
  } else {
    /* Template mode: simple collapsible header without status controls */
    headerHtml = '<div class="item-header">' +
      '<div class="status-bar template-mode">' +
        '<span>' +
          (item.template && item.template !== '(None)' ? '[' + escapeHtml(item.template) + ']' : '') +
        '</span>' +
      '</div>' +
    '</div>';
  }


  var answerBlock = renderAnswerBlock(item, safeId);

  return '<div class="queue-item ' + cls.join(' ') + '" data-qid="' + escapeHtml(String(item.id)) + '">' +
    headerHtml +
    // A GROUP item's or a walk's members, under the header (vscimpb129): the list while the item is expanded, one
    // summary line while it is collapsed — the triangle and Collapse all fold walks too (pefix4).
    renderGroupMembers(item, safeId, expanded) +
    // A control item's windows (ctrlstuck1): each window it asked, checked off as it answers.
    renderControlProgress(item, expanded) +
    // A process item's nested display (04_cex5): its header, and the tree while expanded, the current path while folded.
    renderProcessTree(item, safeId, expanded) +
    // Waiting for its background work: always visible, with the ? list and the three choices.
    renderBackgroundWait(item, safeId) +
    renderWaitFor(item, safeId) +
    // A soft interrupt waits for its hold point (or holds): what it waits for, Hard interrupt now, Cancel interruption.
    renderSoftInterruptPanel(item, safeId) +
    // The speech bubble's message box: a message into the running prompt.
    renderRunningMessageBox(item, safeId) +
    // What the user wrote to the turn (a wait, the running prompt), with the answers, while no wait panel shows (vscimpb173).
    renderWaitMessagesAlone(item) +
    // What the turn asks, answered right here (vscimpb173).
    renderItemAsks(item, safeId) +
    '<div class="' + (expanded ? '' : 'details-hidden') + '">' +
    // The chips come first, under the header: they say why the item will
    // not be sent, or why its last send did not complete — easy to miss below
    // the prompt, its stages and its answer.
    // A stage stopped for a too-low credit balance: continue on a profile, or resend.
    renderOutOfBudget(item, safeId) +
    renderSubscriptionLimit(item, safeId) +
    // A stage on a direct-API profile whose key is not in this VS Code's environment: every send would fail.
    (Array.isArray(item.apiKeyWarnings) && item.apiKeyWarnings.length > 0
      ? item.apiKeyWarnings.map(function(line) {
          return '<div class="warning-chip api-key-warning">'
            + '<span class="codicon codicon-key"></span>'
            + '<span><strong>No API key:</strong> ' + escapeHtml(line) + '</span>'
            + '</div>';
        }).join('')
      : '') +
    // Yellow interruption chip — explains why the send didn't complete.
    (item.warning && item.warning.kind
      ? '<div class="warning-chip" title="' + escapeHtml(item.warning.at || '') + '">'
        + '<span class="codicon codicon-warning"></span>'
        + '<span><strong>' + escapeHtml(warningKindLabel(item.warning.kind)) + ':</strong> '
        + escapeHtml(item.warning.message || '')
        + '</span></div>'
      : '') +
    // A process item has no prompt text of its own: its prompts come from the process (the tree above).
    (item.process ? '' : textEditDraft !== undefined
      ? '<div class="qe-text-edit-box">'
        + '<textarea id="qe-edit-' + safeId + '" class="qe-text-edit" oninput="textEditInput(\'' + safeId + '\', this.value)">' + escapeHtml(textEditDraft) + '</textarea>'
        + '<div class="qe-text-edit-bar" style="display:flex;align-items:center;gap:6px;margin:2px 0 4px;">'
        + '<button type="button" onclick="saveTextEdit(\'' + safeId + '\')" title="Save the prompt; the queue goes on">Save</button>'
        + '<button type="button" onclick="cancelTextEdit(\'' + safeId + '\')" title="Discard the changes; the queue goes on">Cancel</button>'
        + (item.textEditing ? '<span style="font-size:0.8em;opacity:0.8;">The queue waits for this edit when it is this item&#39;s turn.</span>' : '')
        + '</div></div>'
      : isEditable
      ? '<textarea onchange="updateText(\'' + safeId + '\', this.value)">' + escapeHtml(item.originalText) + '</textarea>'
      : '<div class="mainprompt-content' + (isMainPromptActive ? ' is-active' : '') + '" style="margin:4px 0; white-space:pre-wrap;">' + escapeHtml(item.originalText) + '</div>') +
    (isControl ? '' : templateRow) +
    // The item editor's guideline button and choices (gsel5; queue editor only).
    (!isChat && !isControl && typeof queueItemAspectRow === 'function' ? queueItemAspectRow(item) : '') +
    (isChat || isControl ? '' : renderDoneNotification(item, safeId, safeStatus)) +
    (isControl ? '' : renderPrePrompts(item, safeStatus)) +
    (isControl ? '' : renderFollowUps(item, safeStatus)) +
    answerBlock +
    (item.error ? '<div style="color:var(--vscode-charts-red);font-size:0.8em;margin-top:4px;">Error: ' + escapeHtml(item.error) + '</div>' : '') +
    '</div>' +
  '</div>';
}

/*
 * The nested display of a process item (collab_execution 04_cex5; the model: src/utils/processTreeView.ts, built by
 * the host into item.processTree). Under the item's header: the process, its todo, its input, where it stands and
 * its hold; then the tree release todo → release phase todo → group → todo → steps → prompts — the current path
 * open, what is finished folded to one line, what is to come greyed; a hold member of another quest at its place
 * with its quest and status; a prompt's button opening its prompt and answer in the MD overlay; the items a prompt
 * queued, what ran between prompts, the judge, the decisions and the hold where they happened. Folded (the item
 * collapsed, or a narrow list): the header and the current path only.
 */
var PROCESS_TREE_KIND_LABELS = {
  'release': 'release', 'release-phase': 'release phase', 'group': 'group', 'todo': 'todo', 'hold-member': 'hold member', 'filed': 'filed',
};

function processTreeNodeLabel(node) {
  var html = '';
  if (PROCESS_TREE_KIND_LABELS[node.kind]) {
    html += '<span class="pt-kind">' + escapeHtml(PROCESS_TREE_KIND_LABELS[node.kind]) + '</span> ';
  }
  if (node.ref) {
    var slash = node.ref.indexOf('/');
    html += queueTodoLink(slash > 0 ? node.ref.substring(slash + 1) : node.ref, slash > 0 ? node.ref.substring(0, slash) : '', node.label);
  } else {
    html += escapeHtml(node.label);
  }
  if (node.status) { html += ' <span class="pt-status">' + escapeHtml(node.status) + '</span>'; }
  if (node.note) { html += ' <span class="pt-note">' + escapeHtml(node.note) + '</span>'; }
  if (node.promptKey) {
    html += ' <button type="button" class="icon-btn pt-prompt" data-prompt-key="' + escapeHtml(node.promptKey) + '"'
      + ' onclick="event.stopPropagation(); queueAnswerMarkdown(\'' + escapeJsSingleQuoted(node.promptKey) + '\', \'overlay\')"'
      + ' title="Show this prompt and its answer"><span class="codicon codicon-markdown"></span></button>';
  }
  return html;
}

function renderProcessTreeNode(node) {
  var cls = 'pt-node pt-' + node.state + ' pt-k-' + node.kind;
  var kids = Array.isArray(node.children) ? node.children : [];
  if (!kids.length || node.state === 'future') {
    return '<div class="' + cls + ' pt-leaf">' + processTreeNodeLabel(node) + '</div>';
  }
  var open = node.state === 'current' || node.state === 'hold';
  return '<details class="' + cls + '"' + (open ? ' open' : '') + '><summary>' + processTreeNodeLabel(node) + '</summary>'
    + '<div class="pt-children">' + kids.map(renderProcessTreeNode).join('') + '</div></details>';
}

function renderProcessTree(item, safeId, expanded) {
  var tree = item && item.processTree;
  if (!tree || !tree.header) { return ''; }
  // The prompts and answers the overlay shows (queueAnswerMarkdown reads them by key).
  window.__queueAnswers = window.__queueAnswers || {};
  Object.keys(tree.prompts || {}).forEach(function(k) {
    var p = tree.prompts[k];
    window.__queueAnswers[k] = { title: p.title, text: p.markdown };
  });
  var h = tree.header;
  var slash = h.todo.indexOf('/');
  var head = '<div class="pt-header">'
    + '<span class="codicon codicon-run-all"></span> <b>' + escapeHtml(h.processName) + '</b>'
    + ' on ' + queueTodoLink(slash > 0 ? h.todo.substring(slash + 1) : h.todo, slash > 0 ? h.todo.substring(0, slash) : '')
    + (h.input ? ' <span class="pt-input" title="Its input">\u201c' + escapeHtml(h.input) + '\u201d</span>' : '')
    + ' \u2014 <span class="pt-position">' + escapeHtml(h.position) + '</span>'
    + ' <span class="pt-count">(' + h.prompts + ' prompt' + (h.prompts === 1 ? '' : 's') + ')</span>'
    // Its process's settings, applied to its run while it runs (04_cex7).
    + (h.settings ? '<div class="pt-settings" title="Its process\'s settings, applied to its run while it runs and restored when it ends"><span class="codicon codicon-settings-gear"></span> settings: ' + escapeHtml(h.settings) + '</div>' : '')
    + (h.hold ? '<div class="pt-hold-line"><span class="codicon codicon-debug-pause"></span> ' + escapeHtml(h.hold) + '</div>' : '')
    + '</div>';
  if (expanded === false) {
    return '<div class="process-tree pt-collapsed">' + head
      + '<div class="pt-path" title="The current path; expand the item for the whole process">' + escapeHtml((tree.currentPath || []).join(' \u203a ')) + '</div></div>';
  }
  return '<div class="process-tree">' + head + (tree.nodes || []).map(renderProcessTreeNode).join('') + '</div>';
}

/** The most characters a header chip shows (rmcfollow18); a longer text is cut with … and kept whole in its tooltip. */
var QUEUE_CHIP_MAX_CHARS = 40;

/** A chip's text cut to {@link QUEUE_CHIP_MAX_CHARS}, less `reserve` characters (an icon beside it). */
function queueChipText(text, reserve) {
  var t = String(text);
  var max = QUEUE_CHIP_MAX_CHARS - (reserve || 0);
  return t.length > max ? t.slice(0, max - 1) + '\u2026' : t;
}

/** Whether a process item's tree is shown under its header (it names the process, its todo or group and position). */
function hasProcessTreeHeader(item) {
  return !!(item && item.processTree && item.processTree.header);
}

/**
 * The `todos` chip of an item's todoIdPattern (rmcfollow18), or '':
 * - none on a todo walk (its label names what it walks; a GROUP item lists its members under the header) and none on
 *   a process item whose process tree names its todo or group;
 * - a process item without its tree: `todo <id>` of the todo it runs, else `todos (N)`; the ids in the tooltip;
 * - a plain item: `todos x1,x2` while it fits {@link QUEUE_CHIP_MAX_CHARS}, else the first id and `+N more`.
 */
function queueTodoChipHtml(item, walkInfo) {
  var pattern = item && item.todoIdPattern ? String(item.todoIdPattern) : '';
  if (!pattern || walkInfo) { return ''; }
  var ids = pattern.split(',').map(function(p) { return p.trim(); }).filter(Boolean);
  var title = escapeHtml('Runs the todos ' + ids.join(', ') + ' (marked as queued in the todo panel)');
  var open = '<span class="queue-from-chip chip-ellipsis queue-todo-chip" title="' + title + '">';
  var link = function(ref, room) { return /\*$/.test(ref) ? escapeHtml(queueChipText(ref, QUEUE_CHIP_MAX_CHARS - room)) : queueTodoLink(ref, '', queueChipText(ref, QUEUE_CHIP_MAX_CHARS - room)); };
  if (item.process) {
    if (hasProcessTreeHeader(item)) { return ''; }
    var todo = item.process.todo ? String(item.process.todo) : '';
    if (todo) {
      var slash = todo.indexOf('/');
      var id = slash > 0 ? todo.substring(slash + 1) : todo;
      return open + 'todo ' + queueTodoLink(id, slash > 0 ? todo.substring(0, slash) : '', queueChipText(id, 5)) + '</span>';
    }
    return open + 'todos (' + ids.length + ')</span>';
  }
  if (('todos ' + pattern).length <= QUEUE_CHIP_MAX_CHARS) {
    return open + 'todos ' + pattern.split(/(,\s*)/).map(function(p) {
      var ref = p.trim();
      return ref && ref.charAt(0) !== ',' && !/\*$/.test(ref) ? queueTodoLink(ref, '') : escapeHtml(p);
    }).join('') + '</span>';
  }
  var more = ids.length > 1 ? ' +' + (ids.length - 1) + ' more' : '';
  return open + 'todos ' + link(ids[0], QUEUE_CHIP_MAX_CHARS - 6 - more.length) + escapeHtml(more) + '</span>';
}

/**
 * What a todo walk's repeat count walks, for the item header: `<prefix>*` → `todos <prefix>*`,
 * `group:<quest>/<id>` → `todo group <id>`, `todo:<quest>/<id>` → `todo <id>`; null for anything else.
 * @param {unknown} raw
 * @returns {{kind: string, label: string, title: string} | null}
 */
function todoWalkInfo(raw) {
  if (typeof raw !== 'string') { return null; }
  var v = raw.trim();
  var m = /^(group|todo):([^/]+)\/(.+)$/.exec(v);
  if (m) {
    return m[1] === 'group'
      ? { kind: 'group', label: 'todo group ' + m[3], title: 'Walks the members of the group todo ' + m[3] + ' (quest ' + m[2] + '), listed below', quest: m[2], id: m[3] }
      : { kind: 'todo', label: 'todo ' + m[3], title: 'Runs the todo ' + m[3] + ' (quest ' + m[2] + ')', quest: m[2], id: m[3] };
  }
  if (/\*$/.test(v) && v.length > 1) {
    return { kind: 'prefix', label: 'todos ' + v, title: 'Walks the todos ' + v + ', lowest number first, listed below' };
  }
  return null;
}

/**
 * A todo id as a link to the @TOM TODO panel (pefix6, media/shared/todoLinks.js); plain text where that script is
 * not loaded. `quest` '' = the window's quest.
 */
function queueTodoLink(id, quest, label) {
  return typeof todoLinkHtml === 'function' ? todoLinkHtml(id, quest, label) : escapeHtml(String(label != null && label !== '' ? label : id));
}

/** The blocked hint's text with each blocker linked to the @TOM TODO panel (`blocked by: <quest>/<id> (<status>), …`). */
function blockedHeaderHtml(item) {
  var label = blockedHeaderLabel(item.blockedOn);
  var head = 'blocked by: ';
  if (label.indexOf(head) !== 0 || typeof todoLinkRefsHtml !== 'function') { return escapeHtml(label); }
  return escapeHtml(head) + todoLinkRefsHtml(label.substring(head.length), queueWalkQuest(item));
}

/** The quest of an item's walk (`group:` / `todo:` name it), '' for a prefix walk (the window's quest). */
function queueWalkQuest(item) {
  var info = todoWalkInfo(item && item.repeatCount);
  return info && info.quest ? info.quest : '';
}

/*
 * A GROUP item's members (vscimpb129, src/utils/groupItemSelection.ts), in
 * comprised_of order: → the member being sent, ✓ with the outcome for those it
 * sent, a checkbox for the others — checked when the walk will send it. The
 * boxes start from the walk's rules; any member can be checked or unchecked
 * while the item is staged, pending or sending (or held because its walk had
 * nothing to send), with Select all and Reset to rules.
 */
/**
 * The marks of a member row (qmeminfo1), each with its meaning: the one legend of the member lists (the ⓘ in their
 * head) and the source of the marks' tooltips. The state marks of qmemicons1 / qmemicons2 join it.
 */
var GROUP_MEMBER_MARKS = [
  // The state marks first, before the id (qmemicons1): the todo panel's own marks for these statuses.
  { key: 'blocked', mark: '\u26d4', text: 'blocked: the tooltip and the links beside it name its open blockers' },
  { key: 'decision', mark: '\u2753', text: 'decision-needed: the tooltip names its open decisions' },
  { key: 'lease', mark: '\u23f3\ud83d\udd12', text: 'its item waits here for leases another run holds: the tooltip names the resources and who holds them' },
  { key: 'unprotected', mark: '\ud83d\udd13', text: 'its claim was made without protection (Proceed anyway): the tooltip names the resources it works on unprotected' },
  // Then, as in the todo panel (qmemicons2): what it holds up, and the user's own.
  { key: 'blocking', mark: '\u26d3\ufe0f', text: 'blocks open todos: the tooltip and the links beside it name them' },
  { key: 'user', mark: '\ud83d\udc64', text: 'your own todo (user_action): the walk passes it, it is not sent to a model; a click makes the walk pause there, for your review' },
  // The pause mark and the row's menu (qmemorder1).
  { key: 'pause', mark: '\u23f8', text: 'the run pauses when the walk reaches this member (its sending goes off): a click undoes it' },
  { key: 'more', mark: '\u22ef', text: 'the member\'s actions (a GROUP item\'s or group process\'s list): move to the top, answer its decisions, done, unblock check, remove from group, cancel, pause here' },
  { key: 'sending', mark: '\u2192', text: 'being sent now' },
  { key: 'sent', mark: '\u2713', text: 'sent by this item and completed; the tooltip is the first line of its answer and the time it took' },
  { key: 'attention', mark: '\u26a0', text: 'sent by this item, not completed: it needs attention' },
  { key: 'priority', mark: '\u25cf', text: 'its priority: red high (or critical), yellow medium, blue low' },
  { key: 'after', mark: '\u21b3', text: 'after an earlier member of the list it depends on (dependencies / blocked_by)' },
  { key: 'due', mark: '\ud83d\udcc5', text: 'its target date, red when it has passed' },
  { key: 'profile', mark: '\u2699', text: 'the profile or role it runs with, when it is not the item\'s own' },
];

/** The legend of the member marks: one line per mark (the ⓘ tooltip in the list's head). */
function groupMemberLegend() {
  return GROUP_MEMBER_MARKS.map(function(m) { return m.mark + '  ' + m.text; }).join('\n');
}

/** The first line of a walk's answer for `memberId` and the time it took (`3 min`), from the item's kept answers. */
function memberAnswerSummary(item, memberId) {
  var list = Array.isArray(item.repetitionAnswers) ? item.repetitionAnswers : [];
  var a = null;
  for (var i = 0; i < list.length; i++) { if (list[i] && String(list[i].key) === String(memberId)) { a = list[i]; } }
  if (!a || typeof a.text !== 'string') { return null; }
  var first = a.text.split('\n').map(function(l) { return l.trim(); }).filter(Boolean)[0] || '';
  if (first.length > 160) { first = first.slice(0, 159) + '\u2026'; }
  var took = '';
  var start = a.startedAt ? Date.parse(a.startedAt) : NaN;
  var end = a.at ? Date.parse(a.at) : NaN;
  if (!isNaN(start) && !isNaN(end) && end >= start) {
    var mins = Math.round((end - start) / 60000);
    took = mins < 1 ? '< 1 min' : mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min';
  }
  return { first: first, took: took };
}

/** The marks of a control item's windows (ctrlstuck1), by the state of the request to each. */
var CONTROL_PROGRESS_MARKS = {
  confirmed: { mark: '\u2713', text: 'confirmed' },
  refused: { mark: '\u2717', text: 'refused' },
  unknown: { mark: '?', text: 'answer unknown: its reply was lost in a reload of this window, or never came' },
  withdrawn: { mark: '\u2013', text: 'withdrawn: the item stopped before its window answered' },
  untaken: { mark: '\u23f3', text: 'not taken yet: the request waits for its window' },
  waiting: { mark: '\u2026', text: 'taken: waiting for its answer' },
};

/** The mark of a request's state in a control item's body. */
function controlProgressMark(state) {
  return CONTROL_PROGRESS_MARKS[state] || { mark: '\u00b7', text: String(state || '') };
}

/**
 * A control item's windows (ctrlstuck1), under its header: every window it asked, with ✓ confirmed, ✗ refused,
 * ? unknown, – withdrawn, ⏳ not taken yet, … waiting for its answer — kept once the item is done. Folded: one line.
 */
function renderControlProgress(item, expanded) {
  var rows = item.controlProgress;
  if (!Array.isArray(rows) || rows.length === 0) { return ''; }
  var counts = {};
  rows.forEach(function(r) { counts[r.state] = (counts[r.state] || 0) + 1; });
  var order = ['confirmed', 'refused', 'unknown', 'withdrawn', 'waiting', 'untaken'];
  var summary = order.filter(function(s) { return counts[s]; }).map(function(s) { return counts[s] + ' ' + (s === 'untaken' ? 'not taken' : s); }).join(', ');
  var head = 'Windows (' + rows.length + ')';
  if (expanded === false) {
    return '<div class="group-members control-progress gm-collapsed" title="Expand the item (its triangle) for the list"><span class="gm-head">' + head + ':</span> ' + escapeHtml(summary) + '</div>';
  }
  var legend = order.map(function(s) { return controlProgressMark(s).mark + '  ' + controlProgressMark(s).text; }).join('\n');
  var list = rows.map(function(r) {
    var m = controlProgressMark(r.state);
    var answered = r.window ? 'answered by window ' + r.window + (r.at ? ' at ' + String(r.at).slice(11, 16) : '') : '';
    var tip = [r.label, m.text, answered].filter(Boolean).join(' \u00b7 ');
    return '<div class="gm-row cp-row cp-' + escapeHtml(String(r.state)) + '" title="' + escapeHtml(tip) + '">'
      + '<span class="gm-mark cp-mark" title="' + escapeHtml(m.text) + '">' + m.mark + '</span>'
      + ' <span class="gm-id">' + escapeHtml(r.label) + '</span>'
      + (answered ? ' <span class="gm-status">' + escapeHtml(answered) + '</span>' : '')
      + '</div>';
  }).join('');
  return '<div class="group-members control-progress"><div class="gm-head"><span class="gm-head-label">' + head + ': ' + escapeHtml(summary) + '</span> <span class="gm-legend" title="' + escapeHtml(legend) + '">\u24d8</span></div>' + list + '</div>';
}

/** The mark of `key` in GROUP_MEMBER_MARKS (one legend for the marks and their tooltips). */
function groupMemberMark(key) {
  for (var i = 0; i < GROUP_MEMBER_MARKS.length; i++) { if (GROUP_MEMBER_MARKS[i].key === key) { return GROUP_MEMBER_MARKS[i]; } }
  return { key: key, mark: '', text: '' };
}

/**
 * A member row's state mark (qmemicons1), before the id in a fixed-width slot: ⛔ blocked (its open blockers and
 * blocked_until in the tooltip, each blocker linked beside it), ❓ decision-needed (its open decisions), ⏳🔒 the member
 * its item waits at for leases (the resources and who holds them), 🔓 the member working unprotected after Proceed
 * anyway. Only a member still to come is blocked or decision-needed here; a sent or sending one shows none of these.
 */
function memberStateMarks(m, item, safeId) {
  var state = '';
  var links = '';
  var tips = [];
  var status = String(m.status || '').toLowerCase();
  if (m.marker === 'todo' && status === 'blocked') {
    var blockers = Array.isArray(m.blockedBy) ? m.blockedBy : [];
    var until = Array.isArray(m.blockedUntil) ? m.blockedUntil : [];
    // With the version and the time of the last check where the host knows them (verblock1): `blocked until tom_x ≥
    // 1.121.0 — now 1.120.0 ✗ (checked 12:40)`.
    var untilText = Array.isArray(m.blockedUntilText) && m.blockedUntilText.length
      ? m.blockedUntilText.map(function(l) { return String(l).replace(/^blocked /, ''); }).join('; ')
      : until.length ? 'until ' + until.join(', ') : '';
    var why = (blockers.length ? 'Blocked by ' + blockers.join(', ') : 'Blocked') + (untilText ? (blockers.length ? '; ' : ': ') + untilText : '') + (blockers.length || untilText ? '' : ' (nothing names what it waits for)');
    state = '<span class="gm-state gm-blocked" title="' + escapeHtml(why) + '">' + groupMemberMark('blocked').mark + '</span>';
    if (blockers.length) {
      links = '<span class="gm-blockers" title="' + escapeHtml(why) + '">' + blockers.map(function(b) { return queueTodoLink(b, queueWalkQuest(item)); }).join(', ') + '</span>';
    }
    tips.push(why.charAt(0).toLowerCase() + why.slice(1));
  } else if (m.marker === 'todo' && status === 'decision-needed') {
    var decisions = Array.isArray(m.decisions) ? m.decisions : [];
    var open = decisions.length ? 'Open decisions: ' + decisions.join('; ') : 'Decision needed';
    state = '<span class="gm-state gm-decision" title="' + escapeHtml(open) + '">' + groupMemberMark('decision').mark + '</span>';
    tips.push(open.charAt(0).toLowerCase() + open.slice(1));
  }
  if (m.leaseWait) {
    var holders = Array.isArray(m.leaseWait.holders) ? m.leaseWait.holders : [];
    var held = holders.length
      ? holders.map(function(h) { return h.resource + ' held by ' + h.quest + '/' + h.run + (h.todo ? '/' + h.todo : '') + ' on ' + h.machine + (h.since ? ' since ' + h.since : '') + (h.stale ? ' (stale)' : ''); }).join('; ')
      : String(m.leaseWait.text || '');
    var leaseTip = 'Waits for leases: ' + held;
    state += '<span class="gm-state gm-lease" title="' + escapeHtml(leaseTip) + '">' + groupMemberMark('lease').mark + '</span>';
    tips.push(leaseTip.charAt(0).toLowerCase() + leaseTip.slice(1));
  } else if (Array.isArray(m.leaseUnprotected) && m.leaseUnprotected.length) {
    var unTip = 'Works unprotected (Proceed anyway): ' + m.leaseUnprotected.join(', ');
    state += '<span class="gm-state gm-unprotected" title="' + escapeHtml(unTip) + '">' + groupMemberMark('unprotected').mark + '</span>';
    tips.push(unTip.charAt(0).toLowerCase() + unTip.slice(1));
  }
  // Fixed order after the state marks (qmemicons2): ⛓️ the open todos it blocks, then 👤 the user's own.
  var blocking = Array.isArray(m.blocking) ? m.blocking : [];
  if (blocking.length) {
    var blocksTip = 'Blocks: ' + blocking.join(', ');
    state += '<span class="gm-state gm-blocking" title="' + escapeHtml(blocksTip) + '">' + groupMemberMark('blocking').mark + '</span>';
    links += '<span class="gm-blocks" title="' + escapeHtml(blocksTip) + '">\u26d3\ufe0f ' + blocking.map(function(b) { return queueTodoLink(b, queueWalkQuest(item)); }).join(', ') + '</span>';
    tips.push(blocksTip.charAt(0).toLowerCase() + blocksTip.slice(1));
  }
  if (m.userAction) {
    var userTip = memberUserActionText(m);
    // A click on 👤 makes the walk pause at it (qmemorder1): the iteration stops there for the user's review.
    var pausable = safeId && m.marker === 'todo';
    state += '<span class="gm-state gm-user' + (pausable ? ' gm-clickable' : '') + '" title="' + escapeHtml(userTip + (pausable ? (m.pause ? ' — the walk pauses here (click: not any more)' : ' — click: the walk pauses here, for your review') : '')) + '"'
      + (pausable ? ' onclick="groupMemberAction(\'' + safeId + '\', \'pause\', \'' + escapeHtml(escapeJsSingleQuoted(m.id)) + '\')"' : '') + '>' + groupMemberMark('user').mark + '</span>';
    tips.push(userTip.charAt(0).toLowerCase() + userTip.slice(1));
  }
  return { state: state, links: links, tips: tips };
}

/**
 * What a user-action member's 👤 and its checkbox say (one text, qmemicons2): the walk passes it, it is the user's
 * and not sent to a model — unless it was checked by hand, when the walk sends it.
 */
function memberUserActionText(m) {
  if (m.marker === 'todo' && m.chosen && m.checked) { return 'Your own todo (user_action), checked by hand: the walk sends it to a model'; }
  return 'Your own todo (user_action): the walk passes it, it is not sent to a model';
}

/**
 * The actions under a member's row (qmemorder1), shown by its ⋯ and gone at the next click anywhere: ⤒ Move to top,
 * ⤒⛓️ after the blocking members (the todo panel's), Answer decisions (decision-needed), Done (the user's own),
 * Unblock check (blocked), Remove from group, Cancel member, Pause here.
 */
function groupMemberMenu(item, safeId, m, memberJs) {
  var status = String(m.status || '').toLowerCase();
  var act = function(action, label, tip) {
    return '<button type="button" class="gm-act gm-act-' + action + '" onclick="groupMemberAction(\'' + safeId + '\', \'' + action + '\', \'' + memberJs + '\')" title="' + escapeHtml(tip) + '">' + label + '</button>';
  };
  var buttons = [
    act('top', '\u2912 Move to top', 'Right after the member being sent (or the start of the group)'),
    act('topAfterBlocking', '\u2912\u26d3\ufe0f Move to top after the blocking members', 'Past the open members that block another todo as well'),
  ];
  if (status === 'decision-needed') {
    buttons.push('<button type="button" class="gm-act gm-act-decisions" onclick="answerMemberDecisions(\'' + safeId + '\', \'' + memberJs + '\', \'' + escapeHtml(escapeJsSingleQuoted(queueWalkQuest(item))) + '\')" title="Its decisions in the Q&amp;A editor (on the phone its Q&amp;A page)">\u2753 Answer decisions</button>');
  }
  if (m.userAction) { buttons.push(act('done', '\u2714 Done', 'Your own todo: mark it completed (asks first); the walk goes on past it')); }
  if (status === 'blocked') { buttons.push(act('unblock', '\u26d4 Unblock check', 'Read its blockers again: free it when they are all done, else say what still blocks it')); }
  buttons.push(act('remove', 'Remove from group', 'It leaves the group; the todo stays in its file (asks first)'));
  buttons.push(act('cancel', 'Cancel member', 'Set it cancelled, with a reason for its notes (asks for it)'));
  buttons.push(act('pause', m.pause ? '\u23f8 Don\'t pause here' : '\u23f8 Pause here', m.pause ? 'The walk no longer pauses at it' : 'The run pauses when the walk reaches it (one member per item)'));
  return '<div class="gm-menu" data-member="' + escapeHtml(m.id) + '" hidden>' + buttons.join('') + '</div>';
}

/** A member row's detail marks (qmeminfo1): priority dot, "after X", due date, own profile or role. */
function memberDetailMarks(m) {
  var out = '';
  var tips = [];
  if (m.priority) {
    var p = String(m.priority).toLowerCase();
    var cls = p === 'high' || p === 'critical' ? 'gm-prio-high' : p === 'medium' ? 'gm-prio-medium' : p === 'low' ? 'gm-prio-low' : 'gm-prio-other';
    out += '<span class="gm-prio ' + cls + '" title="' + escapeHtml('Priority: ' + m.priority) + '">\u25cf</span>';
    tips.push('priority ' + m.priority);
  }
  if (Array.isArray(m.after) && m.after.length) {
    out += '<span class="gm-after" title="' + escapeHtml('Runs after ' + m.after.join(', ') + ', which it depends on') + '">\u21b3 ' + escapeHtml(m.after.join(', ')) + '</span>';
    tips.push('after ' + m.after.join(', '));
  }
  if (m.due) {
    out += '<span class="gm-due' + (m.overdue ? ' gm-overdue' : '') + '" title="' + escapeHtml((m.overdue ? 'Overdue: due ' : 'Due ') + m.due) + '">\ud83d\udcc5 ' + escapeHtml(m.due) + '</span>';
    tips.push((m.overdue ? 'overdue since ' : 'due ') + m.due);
  }
  var own = [];
  if (m.profile) { own.push('profile ' + m.profile); }
  if (m.role) { own.push('role ' + m.role); }
  if (own.length) {
    out += '<span class="gm-own" title="' + escapeHtml('Runs with its own ' + own.join(' and ') + ', not the item\'s') + '">\u2699 ' + escapeHtml(m.profile || m.role) + '</span>';
    tips.push('its own ' + own.join(', '));
  }
  return { html: out, tips: tips };
}

function renderGroupMembers(item, safeId, expanded) {
  var members = item.groupMembers;
  if (!Array.isArray(members) || members.length === 0) { return ''; }
  var listHead = typeof item.repeatCount === 'string' && /\*\s*$/.test(item.repeatCount) ? 'Todos' : 'Members';
  if (expanded === false) {
    var sent = members.filter(function(m) { return m.marker === 'sent'; }).length;
    var sending = members.filter(function(m) { return m.marker === 'sending'; }).map(function(m) { return m.id; });
    var toCome = members.filter(function(m) { return m.marker !== 'sent' && m.marker !== 'sending' && m.checked; }).length;
    var parts = [sent + ' sent'];
    if (sending.length) { parts.push('\u2192 ' + sending.join(', ')); }
    parts.push(toCome + ' to come');
    return '<div class="group-members gm-collapsed" title="Expand the item (its triangle) for the list">'
      + '<span class="gm-head">' + listHead + ' (' + members.length + '):</span> ' + escapeHtml(parts.join(', ')) + '</div>';
  }
  var editable = item.status === 'staged' || item.status === 'pending' || item.status === 'sending'
    || (item.status === 'error' && typeof item.error === 'string' && item.error.indexOf('Nothing to iterate over') === 0);
  // The group order and quick actions (qmemorder1): the host offers them for a GROUP item's or group process's group.
  var actions = !!item.groupActions && item.status !== 'sent';
  var processList = !!(item.process && typeof item.process === 'object');
  var rows = members.map(function(m) {
    var mark;
    if (m.marker === 'sending') {
      mark = '<span class="gm-mark gm-sending" title="Being sent now">\u2192</span>';
    } else if (m.marker === 'sent') {
      // The mark alone (✓ completed, ⚠ needs attention); the outcome, the answer's first line and the time it took are its tooltip.
      var attention = m.outcome === 'needs attention';
      var answer = memberAnswerSummary(item, m.id);
      var sentTip = 'Sent by this item' + (m.outcome ? ': ' + m.outcome : '') + (answer && answer.took ? ' (took ' + answer.took + ')' : '') + (answer && answer.first ? '\n' + answer.first : '');
      mark = '<span class="gm-mark gm-sent' + (attention ? ' gm-attention' : '') + '" title="' + escapeHtml(sentTip) + '">'
        + (attention ? '\u26a0' : '\u2713') + '</span>'
        + (answer && answer.took ? '<span class="gm-took" title="' + escapeHtml('The walk took ' + answer.took + ' for it') + '">' + escapeHtml(answer.took) + '</span>' : '');
    } else if (processList) {
      // A group process's loop decides which member it starts next (qmemorder1): no checkbox.
      mark = '<span class="gm-mark gm-loop" title="The process\'s loop starts it when it reaches it">\u00b7</span>';
    } else {
      var held = m.status === 'blocked' || m.status === 'decision-needed';
      var why = m.chosen ? (m.checked ? 'Checked by hand' : 'Unchecked by hand')
        : (m.checked ? (held ? 'The walk sends it once it is no longer ' + m.status + ' (it waits there, as a prefix walk does)' : 'The walk sends it (its rules)') : 'The walk passes it (its rules)');
      // A user-action member: the checkbox says what its 👤 says (qmemicons2).
      if (m.userAction) { why = (m.chosen && !m.checked ? 'Unchecked by hand. ' : '') + memberUserActionText(m); }
      mark = '<input type="checkbox" class="gm-box" data-member="' + escapeHtml(m.id) + '"' + (m.checked ? ' checked' : '') + (editable ? '' : ' disabled')
        + ' onchange="setGroupMember(\'' + safeId + '\', \'' + escapeHtml(m.id) + '\', this.checked)" title="' + escapeHtml(why) + '">';
    }
    // One line (the phone too): what does not fit is cut, and the row's tooltip says it all.
    var details = memberDetailMarks(m);
    var states = memberStateMarks(m, item, safeId);
    var memberJs = escapeHtml(escapeJsSingleQuoted(m.id));
    var open = m.marker === 'todo' && ['completed', 'cancelled'].indexOf(String(m.status || '').toLowerCase()) < 0;
    // ⏸ behind the id: the run pauses when the walk reaches it; a click undoes it (qmemorder1).
    var pauseMark = m.pause ? ' <button type="button" class="gm-pause-mark" onclick="groupMemberAction(\'' + safeId + '\', \'pause\', \'' + memberJs + '\')" title="' + escapeHtml(groupMemberMark('pause').text) + '">' + groupMemberMark('pause').mark + '</button>' : '';
    var more = actions && open ? ' <button type="button" class="gm-more" onclick="toggleGroupMemberMenu(this)" title="' + escapeHtml(groupMemberMark('more').text) + '">' + groupMemberMark('more').mark + '</button>' : '';
    var rowTip = [m.id, m.status, m.title].filter(Boolean).concat(states.tips, details.tips).join(' \u00b7 ');
    return '<div class="gm-row gm-' + escapeHtml(m.marker) + (m.chosen ? ' gm-chosen' : '') + '" data-member="' + escapeHtml(m.id) + '" title="' + escapeHtml(rowTip) + '">'
      + mark
      + '<span class="gm-states">' + states.state + '</span>'
      + ' <span class="gm-id">' + queueTodoLink(m.id, queueWalkQuest(item)) + '</span>'
      + pauseMark
      + states.links
      + details.html
      + ' <span class="gm-status">' + escapeHtml(m.status || '') + '</span>'
      + ' <span class="gm-title">' + escapeHtml(m.title || '') + '</span>'
      + more
      + '</div>'
      + (more ? groupMemberMenu(item, safeId, m, memberJs) : '');
  }).join('');
  // The todo panel's order actions on a GROUP item's or group process's list (qmemorder1); a prefix walk's order is its numbers.
  var orderButtons = actions
    ? '<button type="button" class="gm-sort" onclick="groupMemberAction(\'' + safeId + '\', \'sort\', \'\')" title="Blocking members first, then by priority, never before a member they wait for; the member being sent and the done ones keep their places (asks first)">Sort by priority</button>'
      + '<button type="button" class="gm-remove-completed" onclick="groupMemberAction(\'' + safeId + '\', \'removeCompleted\', \'\')" title="The completed members leave the group; their todos stay in their files (asks first)">Remove completed</button>'
    : '';
  var selectButtons = editable && !processList
    ? '<button type="button" class="gm-all" onclick="setGroupSelectAll(\'' + safeId + '\')" title="Check every member still to come">Select all</button>'
      + '<button type="button" class="gm-rules" onclick="resetGroupSelection(\'' + safeId + '\')" title="Back to what the walk\'s rules send: every open member — a blocked or decision-needed one too, the walk waits there — not the user\'s own">Reset to rules</button>'
    : '';
  var bar = selectButtons || orderButtons ? '<div class="gm-bar">' + selectButtons + orderButtons + '</div>' : '';
  // A `<prefix>*` walk lists its todos the same way (lowest number first).
  return '<div class="group-members"><div class="gm-head"><span class="gm-head-label">' + listHead + '</span> <span class="gm-legend" title="' + escapeHtml(groupMemberLegend()) + '">\u24d8</span></div>' + rows + bar + '</div>';
}

/*
 * The done-notification section under the item's prompt (src/utils/doneNotification.ts):
 * collapsed unless the item has a prompt; editable until the item is sent; the bell icon
 * switches it off (the prompt is kept but not queued) and on again.
 */
/* Anthropic answerText inline preview (spec §4.10). Displayed only
 * when the item produced direct text (anthropic transport). The
 * authoritative trail is the Anthropic trail file; this is the
 * practical at-a-glance view. Truncated to 600 chars by default
 * with a toggle to expand to full; the two markdown preview buttons show the
 * full answer. Used by renderEntry. */
/** A walk stage's name (walkstages1; utils/groupWalkStages.ts walkStageLabel). */
function walkStageChipLabel(stage) {
  switch (stage && stage.kind) {
    case 'group-start': return 'group start';
    case 'group-end': return 'group end';
    case 'todo-finished': return 'finished: ' + String(stage.todo);
    case 'review': return 'review: ' + String(stage.todo);
    default: return 'stage';
  }
}

/** The walk stage an item has in flight, or answered and not yet settled (walkStageActive); null when none. */
function activeWalkStage(item) {
  var runs = Array.isArray(item.walkStageRuns) ? item.walkStageRuns : [];
  return typeof item.walkStageActive === 'number' && runs[item.walkStageActive] ? runs[item.walkStageActive] : null;
}

/**
 * The answers of a walk item's stages (walkstages1) as chips among its todos' (`stage:<n>` keys), in the order they
 * were answered; a stage without an answer has none.
 */
function withWalkStageAnswers(item, reps) {
  var runs = Array.isArray(item.walkStageRuns) ? item.walkStageRuns : [];
  var stages = [];
  runs.forEach(function(s, i) {
    if (s && typeof s.answerText === 'string' && s.answerText.length) {
      stages.push({ key: 'stage:' + i, label: walkStageChipLabel(s), text: s.answerText, at: s.answeredAt || s.at, stage: true });
    }
  });
  if (!stages.length) { return reps; }
  return reps.concat(stages).map(function(r, i) { return { r: r, i: i }; }).sort(function(a, b) {
    var at = a.r.at ? String(a.r.at) : '';
    var bt = b.r.at ? String(b.r.at) : '';
    return (at && bt ? (at < bt ? -1 : at > bt ? 1 : 0) : 0) || a.i - b.i;
  }).map(function(x) { return x.r; });
}

/**
 * The answer chips of a repeated item (repetitionAnswers): one per repetition,
 * the todo id for a todo walk or the repetition number, and a walk's stages
 * (group start, finished: <todo>, group end); the one shown is
 * active. A click shows that answer (showRepetitionAnswer).
 */
function renderRepetitionChips(item, reps, shownKey) {
  if (!reps.length) return '';
  return '<div class="rep-answer-chips" title="The answer of each repetition: click one to show it">' +
    reps.map(function(r) {
      var active = r.key === shownKey;
      // Red: the repetition's turn ended with background work still running (the limit, or Stop waiting).
      return '<button type="button" class="rep-answer-chip' + (active ? ' active' : '') + (r.backgroundLeft ? ' bg-left' : '') + (r.stage ? ' stage-chip' : '') + '"' +
        ' data-qid="' + escapeHtml(String(item.id)) + '" data-rep-key="' + escapeHtml(String(r.key)) + '"' +
        ' title="' + escapeHtml('The answer of ' + (r.stage ? 'the stage ' + r.label : (/^[0-9]+$/.test(String(r.key)) ? 'repetition ' : 'todo ') + r.key) + (r.at ? ' (' + new Date(r.at).toLocaleString() + ')' : '')
          + (r.backgroundLeft ? ' \u2014 it ended with background work still running; the answer names it' : '')
          + (r.continuations ? ' \u2014 ' + continuationMark(r.continuations) + ': the todo was not completed after the turn' : '')
          + (r.profile ? ' \u2014 run with the todo\'s profile ' + r.profile : '')) + '">' +
        escapeHtml(String(r.stage ? r.label : r.key)) +
        // The todo's own profile (vscimpb174).
        (r.profile ? '<span class="rep-profile-mark">' + escapeHtml(String(r.profile)) + '</span>' : '') +
        (r.continuations ? '<span class="rep-cont-mark">' + escapeHtml(continuationMark(r.continuations)) + '</span>' : '') +
        '</button>';
    }).join('') +
  '</div>';
}

/** Show the answer of repetition `key` of item `id` (the editor redraws). */
function showRepetitionAnswer(id, key) {
  window.__queueRepSelected = window.__queueRepSelected || {};
  window.__queueRepSelected[id] = key;
  if (typeof render === 'function') { render(); }
}

/* The chips: one delegated listener (no inline handler). */
document.addEventListener('click', function(e) {
  var chip = e.target && e.target.closest ? e.target.closest('.rep-answer-chip') : null;
  if (!chip) return;
  e.preventDefault();
  showRepetitionAnswer(chip.getAttribute('data-qid'), chip.getAttribute('data-rep-key'));
});

/**
 * A sending item whose turn waits in tomAi_waitFor (waitForView, built by the
 * host; vscimpb82): the reason, until when and how long is left (kept current
 * by tickWaitForLines), and Interrupt the wait — the agent ends its turn with
 * a note and the item steps back behind the next item of its run.
 */
function renderWaitFor(item, safeId) {
  var view = item.waitForView;
  if (!view || !itemHasRunningTurn(item)) { return ''; }
  var tip = 'The turn waits on something outside it (tomAi_waitFor) since ' + String(view.since) + (view.details ? ': ' + String(view.details) : '');
  return '<div class="wait-for" data-qid="' + escapeHtml(String(item.id)) + '">'
    + '<span class="wait-for-badge" title="' + escapeHtml(tip) + '">\u23f3 Waiting: ' + escapeHtml(String(view.reason)) + ' \u2014 '
    + '<span class="wait-for-left" data-until="' + escapeHtml(String(view.until)) + '">' + escapeHtml(String(view.left)) + '</span></span>'
    + ' <button type="button" class="wait-for-btn" onclick="event.stopPropagation();interruptWaitFor(\'' + safeId + '\')" title="The agent is told you moved on and ends its turn with a note of what is still to do; the item steps back behind the next item of its run and goes on from that note when it runs again">Interrupt the wait and move on</button>'
    + renderWaitMessageBox(item, safeId)
    + renderWaitMessages(item)
    + '</div>';
}

/** `until 14:20 (1 h 5 min left)` for a wait ending at `untilIso`, as the host words it (utils/waitFor.ts). */
function waitForLeftLabel(untilIso, now) {
  var until = Date.parse(untilIso);
  if (!isFinite(until)) { return ''; }
  var d = new Date(until);
  var t = new Date(now);
  var two = function(n) { return n < 10 ? '0' + n : String(n); };
  var clock = two(d.getHours()) + ':' + two(d.getMinutes());
  if (d.toDateString() !== t.toDateString()) { clock = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + clock; }
  var minutes = Math.floor(Math.max(0, until - now) / 60000);
  var left = minutes < 1 ? 'under a minute' : minutes < 60 ? minutes + ' min'
    : (minutes % 60 === 0 ? Math.floor(minutes / 60) + ' h' : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min');
  return 'until ' + clock + ' (' + left + ' left)';
}

/** Keep every waiting line's time left current (called each 30 s by the editor). */
// eslint-disable-next-line no-unused-vars -- called by media/queueEditor/main.js
function tickWaitForLines(root, now) {
  var spans = (root || document).querySelectorAll('.wait-for-left[data-until]');
  for (var i = 0; i < spans.length; i++) {
    spans[i].textContent = waitForLeftLabel(spans[i].getAttribute('data-until'), now === undefined ? Date.now() : now);
  }
}

/**
 * A sending item whose turn waits for its background work (backgroundWaitView,
 * built by the host): the line (count, running time, limit), a ? that opens
 * the list of running tasks with their commands and output file / handle, and
 * the three choices — Wait without limit, Keep waiting up to <limit>, Stop
 * waiting. The open list is kept per item over redraws.
 */
function renderBackgroundWait(item, safeId) {
  var view = item.backgroundWaitView;
  if (!view || !itemHasRunningTurn(item)) { return ''; }
  window.__bgWaitOpen = window.__bgWaitOpen || {};
  var open = window.__bgWaitOpen[item.id] === true;
  var list = !open ? '' : '<div class="bg-wait-list">' + (view.items || []).map(function(t) {
    return '<div class="bg-wait-task">'
      + '<span class="bg-wait-task-name">' + escapeHtml(String(t.description || t.command || t.id)) + '</span>'
      + ' <span class="bg-wait-task-id">[' + escapeHtml(String(t.kind === 'command' ? 'handle ' + t.id : t.id)) + ']</span>'
      + (t.command && t.command !== t.description ? '<div class="bg-wait-task-cmd"><code>' + escapeHtml(String(t.command)) + '</code></div>' : '')
      + (t.outputFile ? '<div class="bg-wait-task-out">output: <code>' + escapeHtml(String(t.outputFile)) + '</code></div>' : '')
      + '</div>';
  }).join('') + '</div>';
  return '<div class="bg-wait" data-qid="' + escapeHtml(String(item.id)) + '">'
    + '<span class="bg-wait-badge" title="The turn ended while background work it started still runs: the queue waits for it">\u23f3 Waiting for background work \u2014 ' + escapeHtml(String(view.line)) + '</span>'
    + ' <button type="button" class="bg-wait-help" onclick="event.stopPropagation();toggleBackgroundTasks(\'' + safeId + '\')" title="The running tasks with their commands">?</button>'
    + ' <button type="button" class="bg-wait-btn" data-bg-action="waitWithoutLimit" onclick="event.stopPropagation();backgroundWaitAction(\'' + safeId + '\', \'waitWithoutLimit\')"' + (view.unlimited ? ' disabled' : '') + ' title="Wait until the work ends, however long">Wait without limit</button>'
    + ' <button type="button" class="bg-wait-btn" data-bg-action="keepWaiting" onclick="event.stopPropagation();backgroundWaitAction(\'' + safeId + '\', \'keepWaiting\')" title="Start the limit again from now">Keep waiting up to ' + escapeHtml(String(view.limit)) + '</button>'
    + ' <button type="button" class="bg-wait-btn stop" data-bg-action="stopWaiting" onclick="event.stopPropagation();backgroundWaitAction(\'' + safeId + '\', \'stopWaiting\')" title="End the turn now (its answer names what still runs); the queue goes on">Stop waiting</button>'
    + renderWaitMessageBox(item, safeId)
    + list
    + renderWaitMessages(item)
    + '</div>';
}

/* ---- Writing to a waiting turn from the item (vscimpb173) -------------------- */

/** A key of the per-item / per-ask state maps kept over redraws. */
function waitUiState(name) {
  window[name] = window[name] || {};
  return window[name];
}

/**
 * The Message button of a wait panel and, once clicked, the text area with
 * Send and Cancel right there in the item (canMessageWait, set by the host
 * while a message can reach the turn). The draft is kept over redraws.
 */
function renderWaitMessageBox(item, safeId) {
  if (!item.canMessageWait || !itemHasRunningTurn(item)) { return ''; }
  var open = waitUiState('__waitMsgOpen')[item.id] === true;
  var btn = ' <button type="button" class="wait-msg-btn" data-wait-msg="open" onclick="event.stopPropagation();toggleWaitMessage(\'' + safeId + '\')"'
    + ' title="Write to the waiting turn: the agent gets your message at once, answers, and goes on waiting">Message</button>';
  if (!open) { return btn; }
  var draft = waitUiState('__waitMsgDraft')[item.id] || '';
  return btn + '<div class="wait-msg-box" onclick="event.stopPropagation()">'
    + '<textarea id="waitMsg-' + escapeHtml(String(item.id)) + '" class="wait-msg-text keep-focus" rows="3" placeholder="Your message to the waiting turn (Ctrl/Cmd+Enter sends)"'
    + ' oninput="waitMessageDraft(\'' + safeId + '\', this.value)" onkeydown="waitMessageKey(event, \'' + safeId + '\')">' + escapeHtml(draft) + '</textarea>'
    + '<div class="wait-msg-bar">'
    + '<button type="button" class="wait-msg-btn primary" data-wait-msg="send" onclick="event.stopPropagation();sendWaitMessage(\'' + safeId + '\')" title="Send to this item\'s own turn (its session and run); the wait goes on after the agent has read it">Send</button>'
    + ' <button type="button" class="wait-msg-btn" data-wait-msg="cancel" onclick="event.stopPropagation();cancelWaitMessage(\'' + safeId + '\')">Cancel</button>'
    + '</div></div>';
}

/** The messages written to the item's waiting turn, each with what became of it. */
function renderWaitMessages(item) {
  var views = Array.isArray(item.waitMessagesView) ? item.waitMessagesView : [];
  if (!views.length) { return ''; }
  return '<div class="wait-msgs">' + views.map(function(m) {
    var d = new Date(m.at);
    var two = function(n) { return n < 10 ? '0' + n : String(n); };
    var when = isNaN(d.getTime()) ? '' : two(d.getHours()) + ':' + two(d.getMinutes());
    return '<div class="wait-msg">'
      + '<div class="wait-msg-head">You' + (when ? ', ' + when : '') + ' — <span class="wait-msg-state">' + escapeHtml(String(m.state)) + '</span></div>'
      + '<div class="wait-msg-body">' + escapeHtml(String(m.text)) + '</div>'
      + (m.answer ? '<div class="wait-msg-answer"><span class="wait-msg-answer-head">Answer:</span> ' + escapeHtml(String(m.answer)) + '</div>' : '')
      + '</div>';
  }).join('') + '</div>';
}

/** The messages on their own, while no wait panel shows: also once the item has ended, with their answers. */
function renderWaitMessagesAlone(item) {
  if (item.waitForView || item.backgroundWaitView) { return ''; }
  var list = renderWaitMessages(item);
  return list ? '<div class="wait-msgs-alone" data-qid="' + escapeHtml(String(item.id)) + '">' + list + '</div>' : '';
}

/**
 * The message box of the header's speech bubble (canMessageRunning): a text area, Send, Cancel and Open live
 * trail, right under the header. The draft is kept over redraws.
 */
function renderRunningMessageBox(item, safeId) {
  if (!item.canMessageRunning || !itemHasRunningTurn(item) || waitUiState('__runMsgOpen')[item.id] !== true) { return ''; }
  var draft = waitUiState('__runMsgDraft')[item.id] || '';
  return '<div class="wait-msg-box run-msg-box" data-qid="' + escapeHtml(String(item.id)) + '" onclick="event.stopPropagation()">'
    + '<textarea id="runMsg-' + escapeHtml(String(item.id)) + '" class="wait-msg-text keep-focus" rows="3" placeholder="Your message to the running prompt (Ctrl/Cmd+Enter sends)"'
    + ' oninput="runningMessageDraft(\'' + safeId + '\', this.value)" onkeydown="runningMessageKey(event, \'' + safeId + '\')">' + escapeHtml(draft) + '</textarea>'
    + '<div class="wait-msg-bar">'
    + '<button type="button" class="wait-msg-btn primary" data-run-msg="send" onclick="event.stopPropagation();sendRunningMessage(\'' + safeId + '\')" title="Send into this item\'s running conversation; the agent answers it in the same turn">Send</button>'
    + ' <button type="button" class="wait-msg-btn" data-run-msg="cancel" onclick="event.stopPropagation();cancelRunningMessage(\'' + safeId + '\')">Cancel</button>'
    + ' <button type="button" class="wait-msg-btn" data-run-msg="trail" onclick="event.stopPropagation();openItemLiveTrail(\'' + safeId + '\')" title="Open the live trail of the session this prompt runs in">Open live trail</button>'
    + '</div></div>';
}

// eslint-disable-next-line no-unused-vars -- called by the speech bubble's onclick
function toggleRunningMessage(id) {
  var open = waitUiState('__runMsgOpen');
  open[id] = !open[id];
  if (typeof render === 'function') { render(); }
  if (open[id]) {
    var ta = document.getElementById('runMsg-' + id);
    if (ta && ta.focus) { ta.focus(); }
  }
}

// eslint-disable-next-line no-unused-vars -- called by the message text area's oninput
function runningMessageDraft(id, text) { waitUiState('__runMsgDraft')[id] = text; }

// eslint-disable-next-line no-unused-vars -- called by the message text area's onkeydown
function runningMessageKey(e, id) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); sendRunningMessage(id); }
}

/** Send the speech bubble's message box: the item id and the text; an empty text sends nothing. */
function sendRunningMessage(id) {
  var ta = document.getElementById('runMsg-' + id);
  var text = ta ? ta.value : (waitUiState('__runMsgDraft')[id] || '');
  if (!String(text).trim()) { return; }
  waitUiState('__runMsgOpen')[id] = false;
  waitUiState('__runMsgDraft')[id] = '';
  if (typeof postRunningMessage === 'function') { postRunningMessage(id, text); }
  if (typeof render === 'function') { render(); }
}

// eslint-disable-next-line no-unused-vars -- called by Cancel's onclick (renderRunningMessageBox)
function cancelRunningMessage(id) {
  waitUiState('__runMsgOpen')[id] = false;
  waitUiState('__runMsgDraft')[id] = '';
  if (typeof render === 'function') { render(); }
}

// eslint-disable-next-line no-unused-vars -- called by the Message button's onclick (renderWaitMessageBox)
function toggleWaitMessage(id) {
  var open = waitUiState('__waitMsgOpen');
  open[id] = !open[id];
  if (typeof render === 'function') { render(); }
  if (open[id]) {
    var ta = document.getElementById('waitMsg-' + id);
    if (ta && ta.focus) { ta.focus(); }
  }
}

// eslint-disable-next-line no-unused-vars -- called by the message text area's oninput
function waitMessageDraft(id, text) { waitUiState('__waitMsgDraft')[id] = text; }

// eslint-disable-next-line no-unused-vars -- called by the message text area's onkeydown
function waitMessageKey(e, id) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); sendWaitMessage(id); }
}

/** Send the item's message box: the item id and the text; an empty text sends nothing. */
function sendWaitMessage(id) {
  var ta = document.getElementById('waitMsg-' + id);
  var text = ta ? ta.value : (waitUiState('__waitMsgDraft')[id] || '');
  if (!String(text).trim()) { return; }
  waitUiState('__waitMsgOpen')[id] = false;
  waitUiState('__waitMsgDraft')[id] = '';
  if (typeof postWaitMessage === 'function') { postWaitMessage(id, text); }
  if (typeof render === 'function') { render(); }
}

// eslint-disable-next-line no-unused-vars -- called by Cancel's onclick (renderWaitMessageBox)
function cancelWaitMessage(id) {
  waitUiState('__waitMsgOpen')[id] = false;
  waitUiState('__waitMsgDraft')[id] = '';
  if (typeof render === 'function') { render(); }
}

/* ---- The item's ask panel (vscimpb173) ---------------------------------------- */

/** The answer choice selected per question of ask `ask`: the user's, else the preselected ones. */
function askSelection(ask) {
  var all = waitUiState('__askSel');
  if (!all[ask.id]) {
    var sel = {};
    var choices = Array.isArray(ask.data.choices) ? ask.data.choices : [];
    var layout = Array.isArray(ask.data.layout) ? ask.data.layout : [];
    layout.forEach(function(place, qi) {
      var ids = [];
      (place && Array.isArray(place.segments) ? place.segments : []).forEach(function(s) { if (s.choiceId !== undefined) { ids.push(s.choiceId); } });
      (place && Array.isArray(place.below) ? place.below : []).forEach(function(id) { ids.push(id); });
      ids.forEach(function(id) {
        var c = choices.filter(function(x) { return x.id === id; })[0];
        if (c && c.kind === 'answer' && c.selected && sel[qi] === undefined) { sel[qi] = c.id; }
      });
    });
    all[ask.id] = sel;
  }
  return all[ask.id];
}

function askChoiceButton(ask, itemSafe, askSafe, id, qi) {
  var choices = Array.isArray(ask.data.choices) ? ask.data.choices : [];
  var c = choices.filter(function(x) { return x.id === id; })[0];
  if (!c) { return escapeHtml('{{choice:' + id + '}}'); }
  var cid = escapeJsSingleQuoted(String(c.id));
  if (c.kind === 'answer') {
    var on = askSelection(ask)[qi] === c.id;
    return '<button type="button" class="item-ask-choice answer' + (on ? ' selected' : '') + '" data-ask-choice="' + escapeHtml(String(c.id)) + '" data-question="' + qi + '" aria-pressed="' + (on ? 'true' : 'false') + '"'
      + ' onclick="event.stopPropagation();askToggleChoice(\'' + askSafe + '\', ' + qi + ', \'' + cid + '\')" title="Select this answer (click again to clear); sent with Send">' + escapeHtml(String(c.label)) + '</button>';
  }
  return '<button type="button" class="item-ask-choice act" data-ask-choice="' + escapeHtml(String(c.id)) + '" data-question="' + qi + '"'
    + ' onclick="event.stopPropagation();askChoiceAct(\'' + itemSafe + '\', \'' + askSafe + '\', \'' + cid + '\')" title="' + escapeHtml(c.kind === 'move' ? 'Moves the process to ' + c.target + ' when clicked' : String(c.label) + ' (acts when clicked)') + '">' + escapeHtml(String(c.label)) + '</button>';
}

function renderAskQuestion(ask, itemSafe, askSafe) {
  var questions = Array.isArray(ask.data.questions) ? ask.data.questions : [];
  var layout = Array.isArray(ask.data.layout) ? ask.data.layout : [];
  var list = questions.map(function(q, qi) {
    var place = layout[qi];
    var body;
    if (place && Array.isArray(place.segments)) {
      body = place.segments.map(function(seg) {
        return seg.choiceId !== undefined ? askChoiceButton(ask, itemSafe, askSafe, seg.choiceId, qi) : escapeHtml(String(seg.text));
      }).join('');
      if (Array.isArray(place.below) && place.below.length) {
        body += '<div class="item-ask-choice-row">' + place.below.map(function(id) { return askChoiceButton(ask, itemSafe, askSafe, id, qi); }).join(' ') + '</div>';
      }
    } else {
      body = escapeHtml(String(q));
    }
    return '<li>' + body + '</li>';
  }).join('');
  var draft = waitUiState('__askDraft')[ask.id] || '';
  return '<ol class="item-ask-questions">' + list + '</ol>'
    + '<textarea id="askText-' + escapeHtml(String(ask.id)) + '" class="item-ask-text keep-focus" rows="3" placeholder="Your answer (Ctrl/Cmd+Enter sends)"'
    + ' oninput="askDraft(\'' + askSafe + '\', this.value)" onkeydown="askKey(event, \'' + itemSafe + '\', \'' + askSafe + '\')">' + escapeHtml(draft) + '</textarea>'
    + '<div class="item-ask-bar"><button type="button" class="item-ask-btn primary" data-ask-action="send" onclick="event.stopPropagation();askSend(\'' + itemSafe + '\', \'' + askSafe + '\')"'
    + ' title="Answer the question from here; it closes everywhere (the user-input panel, Telegram)">Send</button>'
    + (Array.isArray(ask.data.prompts) ? ask.data.prompts : []).map(function(p, pi) {
      return ' <button type="button" class="item-ask-btn" data-ask-prompt="' + pi + '" onclick="event.stopPropagation();askSend(\'' + itemSafe + '\', \'' + askSafe + '\', ' + pi + ')"'
        + ' title="' + escapeHtml('Answer as Send does and queue this prompt after the turn: ' + String(p.text || '')) + '">' + escapeHtml(String(p.label || '')) + '</button>';
    }).join('')
    + ' <button type="button" class="item-ask-btn" data-ask-action="details" onclick="event.stopPropagation();askSend(\'' + itemSafe + '\', \'' + askSafe + '\', \'details\')"'
    + ' title="Answer with a request to explain the questions in full and ask them again (template ask-more-details)">Give me more details</button></div>';
}

function renderAskPicker(ask, itemSafe, askSafe) {
  var items = Array.isArray(ask.data.items) ? ask.data.items : [];
  var many = ask.data.canPickMany === true;
  var picked = waitUiState('__askPick')[ask.id] || {};
  var rows = items.map(function(it, idx) {
    return '<label class="item-ask-pick"><input type="' + (many ? 'checkbox' : 'radio') + '" name="askPick-' + escapeHtml(String(ask.id)) + '" data-ask-pick="' + idx + '"' + (picked[idx] ? ' checked' : '')
      + ' onclick="event.stopPropagation();askPickToggle(\'' + askSafe + '\', ' + idx + ', ' + (many ? 'true' : 'false') + ', this.checked)"> '
      + escapeHtml(String(it.label || '')) + (it.description ? ' — ' + escapeHtml(String(it.description)) : '') + '</label>';
  }).join('');
  var draft = waitUiState('__askDraft')[ask.id] || '';
  return (ask.data.prompt ? '<div class="item-ask-hint">' + escapeHtml(String(ask.data.prompt)) + '</div>' : '')
    + '<div class="item-ask-picks">' + rows + '</div>'
    + '<input type="text" id="askText-' + escapeHtml(String(ask.id)) + '" class="item-ask-other keep-focus" placeholder="Other… (your own answer)" value="' + escapeHtml(draft) + '" oninput="askDraft(\'' + askSafe + '\', this.value)">'
    + '<div class="item-ask-bar">'
    + '<button type="button" class="item-ask-btn primary" data-ask-action="choose" onclick="event.stopPropagation();askPickSend(\'' + itemSafe + '\', \'' + askSafe + '\', false)">Choose</button>'
    + ' <button type="button" class="item-ask-btn" data-ask-action="dismiss" onclick="event.stopPropagation();askPickSend(\'' + itemSafe + '\', \'' + askSafe + '\', true)" title="Close the picker without a choice">Dismiss</button>'
    + '</div>';
}

function renderAskMdBrowser(ask, itemSafe, askSafe) {
  var buttons = Array.isArray(ask.data.buttons) ? ask.data.buttons : [];
  return '<div class="item-ask-hint">' + escapeHtml(String(ask.data.file || '')) + '</div>'
    + '<div class="item-ask-bar">'
    + buttons.map(function(b) {
      return '<button type="button" class="item-ask-btn primary" data-ask-md="' + escapeHtml(String(b.id)) + '" onclick="event.stopPropagation();askMdButton(\'' + itemSafe + '\', \'' + askSafe + '\', \'' + escapeJsSingleQuoted(String(b.id)) + '\')"'
        + ' title="Answers the ask as this button in the MD Browser does">' + escapeHtml(String(b.label)) + '</button>';
    }).join(' ')
    + ' <button type="button" class="item-ask-btn" data-ask-action="show" onclick="event.stopPropagation();askShowDocument(\'' + itemSafe + '\', \'' + askSafe + '\')" title="Bring the document forward in the MD Browser">Show document</button>'
    + '</div>';
}

/**
 * What the item's turn asks (askViews, built by the host), always visible like
 * the wait panels: a question with its choices and a text area, a picker's
 * items, an MD Browser ask's buttons. Answering here answers the ask exactly
 * as the user-input panel, the picker or the MD Browser does. A tool approval
 * and a plan proposal are named; they are answered in the full panel.
 */
function renderItemAsks(item, safeId) {
  var asks = Array.isArray(item.askViews) ? item.askViews : [];
  if (!asks.length || !itemHasRunningTurn(item)) { return ''; }
  var known = waitUiState('__askViews');
  return asks.map(function(ask) {
    ask.data = ask.data || {};
    known[ask.id] = ask;
    var askSafe = escapeJsSingleQuoted(String(ask.id));
    var what = ask.kind === 'question' ? 'asks' : ask.kind === 'picker' ? 'asks you to pick' : ask.kind === 'mdBrowser' ? 'asks in the MD Browser' : ask.kind === 'plan' ? 'proposes a plan' : 'asks for approval';
    var body = ask.kind === 'question' ? renderAskQuestion(ask, safeId, askSafe)
      : ask.kind === 'picker' ? renderAskPicker(ask, safeId, askSafe)
        : ask.kind === 'mdBrowser' ? renderAskMdBrowser(ask, safeId, askSafe)
          : '<div class="item-ask-hint">Answered in the full panel.</div>';
    return '<div class="item-ask" data-qid="' + escapeHtml(String(item.id)) + '" data-ask="' + escapeHtml(String(ask.id)) + '" data-ask-kind="' + escapeHtml(String(ask.kind)) + '" onclick="event.stopPropagation()">'
      + '<div class="item-ask-head"><span class="item-ask-badge">❓ The turn ' + what + ': ' + escapeHtml(String(ask.title || '')) + '</span>'
      + ' <button type="button" class="item-ask-btn" data-ask-action="open" onclick="event.stopPropagation();openPendingQuestion(\'' + safeId + '\')" title="Open it in the full panel">Open question</button></div>'
      + body + '</div>';
  }).join('');
}

// eslint-disable-next-line no-unused-vars -- called by an answer choice's onclick
function askToggleChoice(askId, qi, choiceId) {
  var ask = waitUiState('__askViews')[askId];
  if (!ask) { return; }
  var sel = askSelection(ask);
  sel[qi] = sel[qi] === choiceId ? undefined : choiceId;
  if (typeof render === 'function') { render(); }
}

function askForget(askId) {
  delete waitUiState('__askSel')[askId];
  delete waitUiState('__askDraft')[askId];
  delete waitUiState('__askPick')[askId];
}

function askPost(itemId, askId, response) {
  askForget(askId);
  if (typeof postItemAsk === 'function') { postItemAsk(itemId, askId, response); }
}

// eslint-disable-next-line no-unused-vars -- called by a choice that acts at once (move, branch, subprocess)
function askChoiceAct(itemId, askId, choiceId) {
  askPost(itemId, askId, { type: 'choice', requestId: askId, choiceId: choiceId });
}

// eslint-disable-next-line no-unused-vars -- called by the ask's text field's oninput
function askDraft(askId, text) { waitUiState('__askDraft')[askId] = text; }

// eslint-disable-next-line no-unused-vars -- called by the ask's text area's onkeydown
function askKey(e, itemId, askId) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); askSend(itemId, askId); }
}

/**
 * Send a question's answer: with answer choices, every question's selected
 * choice and the text (the user-input panel's Send answers); without, the
 * text (its Submit). `how`: a number — the ask's prompt of that index, queued
 * after the turn with the answer (`promptIndex`); `'details'` — Give me more
 * details (`moreDetails`, the answers and text as the user's words).
 */
function askSend(itemId, askId, how) {
  var ask = waitUiState('__askViews')[askId];
  if (!ask) { return; }
  var field = document.getElementById('askText-' + askId);
  var text = field ? field.value : (waitUiState('__askDraft')[askId] || '');
  var choices = Array.isArray(ask.data.choices) ? ask.data.choices : [];
  var questions = Array.isArray(ask.data.questions) ? ask.data.questions : [];
  if (choices.some(function(c) { return c.kind === 'answer'; })) {
    var sel = askSelection(ask);
    var answers = questions.map(function(_q, qi) {
      var a = { text: '' };
      if (sel[qi] !== undefined) { a.choiceId = sel[qi]; }
      return a;
    });
    askPost(itemId, askId, askMessage(how, { type: 'answers', requestId: askId, answers: answers, text: text }));
    return;
  }
  askPost(itemId, askId, askMessage(how, { type: 'submit', requestId: askId, text: text }));
}

/** The message of an answer `how` it is sent: as it is, with a prompt (`promptIndex`), or as Give me more details. */
function askMessage(how, msg) {
  if (how === 'details') { msg.type = 'moreDetails'; return msg; }
  if (typeof how === 'number') { msg.promptIndex = how; }
  return msg;
}

// eslint-disable-next-line no-unused-vars -- called by a picker item's onclick
function askPickToggle(askId, idx, many, checked) {
  var all = waitUiState('__askPick');
  if (!many || !all[askId]) { all[askId] = many && all[askId] ? all[askId] : {}; }
  all[askId][idx] = checked;
}

// eslint-disable-next-line no-unused-vars -- called by Choose / Dismiss of a picker
function askPickSend(itemId, askId, dismissed) {
  var picked = waitUiState('__askPick')[askId] || {};
  var selected = Object.keys(picked).filter(function(k) { return picked[k]; }).map(Number).sort(function(a, b) { return a - b; });
  var field = document.getElementById('askText-' + askId);
  var other = field ? field.value : (waitUiState('__askDraft')[askId] || '');
  askPost(itemId, askId, { type: 'picker', id: askId, dismissed: dismissed, selected: selected, other: other });
}

// eslint-disable-next-line no-unused-vars -- called by an MD Browser ask's button
function askMdButton(itemId, askId, buttonId) {
  askPost(itemId, askId, { type: 'mdButton', id: askId, buttonId: buttonId });
}

// eslint-disable-next-line no-unused-vars -- called by Show document
function askShowDocument(itemId, askId) {
  if (typeof postItemAsk === 'function') { postItemAsk(itemId, askId, { type: 'reveal', id: askId }); }
}

/** `1 continuation`, `2 continuations` (utils/walkCompletionCheck.ts continuationMark). */
function continuationMark(n) {
  return n + ' continuation' + (n === 1 ? '' : 's');
}

/** The answers of a continued iteration's earlier turns, folded: they ended before the work was done. */
function renderEarlierAnswers(rep) {
  if (!rep || !Array.isArray(rep.earlier) || !rep.earlier.length) { return ''; }
  return '<details class="earlier-answers"><summary>' + escapeHtml(rep.earlier.length === 1 ? 'Earlier answer' : rep.earlier.length + ' earlier answers') +
    ' \u2014 ended before its work was done</summary>' +
    rep.earlier.map(function(t, i) {
      return '<div class="earlier-answer"><div class="earlier-answer-head">Turn ' + (i + 1) + '</div><div style="white-space:pre-wrap;">' + escapeHtml(String(t)) + '</div></div>';
    }).join('') +
  '</details>';
}

/** Open or close the ? list of an item's running tasks. */
// eslint-disable-next-line no-unused-vars -- called by the ? button's onclick (renderBackgroundWait)
function toggleBackgroundTasks(id) {
  window.__bgWaitOpen = window.__bgWaitOpen || {};
  window.__bgWaitOpen[id] = !window.__bgWaitOpen[id];
  if (typeof render === 'function') { render(); }
}

/**
 * The options of a Prompt template dropdown: the user-message templates, by
 * name where the page has them (`anthropicUserMessageTemplates`), else by id
 * (`promptTemplates`), `selected` marked.
 */
function promptTemplateOptionsHtml(selected) {
  var named = typeof anthropicUserMessageTemplates !== 'undefined' && Array.isArray(anthropicUserMessageTemplates) ? anthropicUserMessageTemplates : [];
  if (named.length) {
    return named.map(function(t) {
      return '<option value="' + escapeHtml(t.id) + '"' + ((selected || '') === t.id ? ' selected' : '') + '>' + escapeHtml(t.name || t.id) + '</option>';
    }).join('');
  }
  return (typeof promptTemplates !== 'undefined' && Array.isArray(promptTemplates) ? promptTemplates : []).map(function(name) {
    return '<option value="' + escapeHtml(name) + '"' + ((selected || '') === name ? ' selected' : '') + '>' + escapeHtml(formatPromptTemplateName(name)) + '</option>';
  }).join('');
}

/** The title of the Prompt template dropdowns. */
var PROMPT_TEMPLATE_TITLE = 'The prompt template that wraps this prompt (the template store the ANTHROPIC/LLM panel\'s User Prompt uses).';

/**
 * Plain answer text as HTML with the file names the host resolved linked (vscimpb207; `files` = the item's
 * `answerFiles`, name → path): each name, where it stands as a whole word of a path, becomes a `tomai-file:` link,
 * which the queue editor opens (*.md in the MD Browser, else the editor) as its answer overlay does. Without files
 * the text is only escaped.
 */
function answerPreviewHtml(text, files) {
  var source = String(text === null || text === undefined ? '' : text);
  var names = files && typeof files === 'object' ? Object.keys(files).filter(function(n) { return n && files[n]; }) : [];
  if (!names.length) { return escapeHtml(source); }
  names.sort(function(a, b) { return b.length - a.length; });
  var alternation = names.map(function(n) { return n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|');
  var re = new RegExp('(?<![\\p{L}\\p{N}_\\-./\\\\@])(' + alternation + ')(?![\\p{L}\\p{N}_\\-/\\\\@])(?!\\.[\\p{L}\\p{N}])', 'gu');
  var out = '';
  var at = 0;
  for (var m = re.exec(source); m; m = re.exec(source)) {
    var name = m[1];
    out += escapeHtml(source.slice(at, m.index))
      + '<a class="answer-file-link" href="tomai-file:' + escapeHtml(encodeURIComponent(files[name])) + '" title="' + escapeHtml('Open ' + files[name]) + '">' + escapeHtml(name) + '</a>';
    at = m.index + name.length;
  }
  return out + escapeHtml(source.slice(at));
}

function renderAnswerBlock(item, safeId) {
  var answerBlock = '';
  var reps = withWalkStageAnswers(item, Array.isArray(item.repetitionAnswers) ? item.repetitionAnswers.filter(function(r) { return r && typeof r.text === 'string'; }) : []);
  var selectedKey = window.__queueRepSelected ? window.__queueRepSelected[item.id] : undefined;
  var selected = reps.filter(function(r) { return r.key === selectedKey; })[0];
  // The answer shown: the chosen repetition's, else the latest (answerText, else the last repetition's).
  var shownText = selected ? selected.text
    : (typeof item.answerText === 'string' && item.answerText.length > 0 ? item.answerText : (reps.length ? reps[reps.length - 1].text : ''));
  var shownKey = selected ? selected.key
    : (reps.length && (reps[reps.length - 1].text === shownText) ? reps[reps.length - 1].key : undefined);
  // The answer shown ended with background work still running: red, with the hint in its text.
  var shownRep = reps.filter(function(r) { return r.key === shownKey; })[0];
  var bgLeft = shownRep ? shownRep.backgroundLeft === true : (!selected && item.answerBackgroundLeft === true);
  if (shownText.length > 0) {
    var ansId = 'ans-' + safeId;
    var fullText = shownText;
    var truncated = fullText.length > 600 ? fullText.slice(0, 600) + '…' : fullText;
    /* The full answer for the markdown preview buttons (queueAnswerMarkdown), by item id. */
    var promptLine = String(item.originalText || item.expandedText || '').split('\n')[0].trim();
    window.__queueAnswers = window.__queueAnswers || {};
    window.__queueAnswers[item.id] = { text: fullText, title: 'Answer \u2014 ' + (promptLine.length > 60 ? promptLine.slice(0, 60) + '…' : promptLine || item.id) };
    var mdBtns = '<span class="qe-md-btns">' +
      '<button class="icon-btn qe-md-btn" type="button" data-qe-md-mode="overlay" data-qid="' + escapeHtml(String(item.id)) + '" title="Show the answer as markdown over the queue"><span class="codicon codicon-eye"></span></button>' +
      '<button class="icon-btn qe-md-btn" type="button" data-qe-md-mode="editor" data-qid="' + escapeHtml(String(item.id)) + '" title="Open the answer in the markdown preview editor"><span class="codicon codicon-open-preview"></span></button>' +
      '</span>';
    var answerColor = bgLeft ? '#e5534b' : '#4a9eff';
    answerBlock = '<div class="answer-preview' + (bgLeft ? ' bg-left' : '') + '" style="margin-top:6px;padding:6px 8px;border-left:3px solid ' + answerColor + ';background:' + (bgLeft ? 'rgba(229,83,75,0.07)' : 'rgba(74,158,255,0.06)') + ';font-size:0.85em;">' +
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">' +
        '<strong style="color:' + answerColor + ';">Answer' + (shownKey !== undefined && reps.length > 1 ? ' \u2014 ' + escapeHtml(String(shownRep && shownRep.stage ? shownRep.label : shownKey)) : '') + '</strong>' +
        (bgLeft ? '<span class="bg-left-note" title="The turn ended with background work still running (the limit, or Stop waiting); the answer names it">background work still running</span>' : '') +
        '<span style="opacity:0.7;font-size:10px;">' + fullText.length + ' chars</span>' +
        mdBtns +
        (fullText.length > 600 ? '<span id="' + ansId + '-toggle" class="codicon codicon-chevron-down answer-toggle-icon" style="margin-left:auto;cursor:pointer;color:var(--fg);opacity:1;" onclick="toggleAnswerExpand(\'' + ansId + '\')" title="Expand / collapse"></span>' : '') +
      '</div>' +
      '<div id="' + ansId + '" data-full="' + escapeHtml(fullText) + '" data-truncated="' + escapeHtml(truncated) + '"'
        + ' data-full-html="' + escapeHtml(answerPreviewHtml(fullText, item.answerFiles)) + '" data-truncated-html="' + escapeHtml(answerPreviewHtml(truncated, item.answerFiles)) + '"'
        + ' data-expanded="false" style="white-space:pre-wrap;max-height:200px;overflow:auto;">' +
        answerPreviewHtml(truncated, item.answerFiles) +
      '</div>' +
      // The turns before the last of a continued iteration: folded under its final answer.
      renderEarlierAnswers(shownRep) +
      renderRepetitionChips(item, reps, shownKey) +
    '</div>';
  }

  return answerBlock;
}

/**
 * What a running item (or chat send) waits for the user for (vscimpb81): a
 * clickable badge — the user-input panel opens on the item's run tab, or its
 * MD Browser comes to the front.
 */
function waitingForUserBadge(item, safeId) {
  var kinds = Array.isArray(item.waitingForUser) ? item.waitingForUser : [];
  if (!kinds.length) { return ''; }
  var what = kinds.indexOf('question') !== -1 ? 'your reply'
    : kinds.indexOf('approval') !== -1 ? 'your approval'
      : kinds.indexOf('plan') !== -1 ? 'your decision on a plan'
        : kinds.indexOf('mdBrowser') !== -1 ? 'your answer in the MD Browser'
          : kinds.indexOf('attention') !== -1 ? 'your answer to its waiting item' : 'you';
  var where = kinds.length === 1 && kinds[0] === 'mdBrowser' ? 'Click to bring its MD Browser to the front'
    : kinds.length === 1 && kinds[0] === 'attention' ? 'Click to open the Q&A editor\'s Questions tab, where it waits'
      : 'Click to open it in the user-input panel (on this item\'s run tab)';
  return '  <span class="waiting-user-badge clickable" style="cursor:pointer;" onclick="event.stopPropagation();openPendingQuestion(\'' + safeId + '\')" title="The running prompt waits for ' + what + '. ' + where + '.">[\u23f3 waiting for ' + what + ']</span>';
}

/*
 * The role chip of a queue item (gsel3, gsel11). The host's `roleView`
 * (utils/promptRole.ts queueItemRoleView) names the role the item runs as and
 * where it comes from: its todo's (`· from its todo`), its own, its process
 * step's, its run's default — dimmed when not its own; the hover names the
 * order. Without a `roleView` (an entry another page shows) the item's own
 * role. A staged or pending item opens the role picker for its own role.
 */
function queueRoleChip(item, safeId, editable) {
  var rv = item.roleView || (item.role
    ? { role: item.role, from: 'item', note: '', title: 'Runs as role ' + item.role + ' (unless the todo it runs names its own); the chat variable role shows it while it sends' }
    : { role: '', from: 'none', note: '', title: 'No role of its own: the todo\'s, the process step\'s, the run\'s default or the chat variable role' });
  if (!rv.role && !editable) { return ''; }
  var opacity = !rv.role ? 'opacity:0.45;' : (rv.from === 'item' ? '' : 'opacity:0.7;');
  return '<span class="queue-role-chip" data-role-from="' + escapeHtml(rv.from) + '" style="' + (editable ? 'cursor:pointer;' : '') + 'color:#000;display:inline-flex;align-items:center;gap:2px;' + opacity + '"'
    + (editable ? ' onclick="editItemRole(\'' + safeId + '\')"' : '')
    + ' title="' + escapeHtml(rv.title + (editable ? ' — click to ' + (item.role ? 'change' : 'set') + ' its own role' : '')) + '">'
    + '<span class="codicon codicon-person"></span>'
    + (rv.role ? '<span class="queue-role-name" style="font-size:0.85em;">' + escapeHtml(rv.role) + '</span>' : '')
    + (rv.role && rv.note ? '<span class="queue-role-from" style="font-size:0.85em;font-style:italic;">' + escapeHtml(rv.note) + '</span>' : '')
    + '</span>';
}

/* A chat send's source (`panel`, `editor`, `todo panel`, …), beside its label. */
function chatSourceChip(item) {
  var source = item.chatSource ? String(item.chatSource) : 'chat';
  return '  <span class="chat-source-chip" title="Where the chat send came from">[' + escapeHtml(source) + ']</span>';
}

function renderDoneNotification(item, safeId, safeStatus) {
  var prompt = typeof item.doneNotificationPrompt === 'string' ? item.doneNotificationPrompt : '';
  var disabled = item.doneNotificationDisabled === true;
  var finished = safeStatus === 'sent';
  var toggle = prompt
    ? '<span class="codicon ' + (disabled ? 'codicon-bell-slash' : 'codicon-bell') + '" style="cursor:pointer;margin-left:6px;"'
      + (finished ? '' : ' onclick="event.preventDefault();setDoneNotificationDisabled(\'' + safeId + '\', ' + !disabled + ')"')
      + ' title="' + (disabled ? 'Off: the prompt is kept but not queued' + (finished ? '' : ' — click to switch on') : 'On: queued when the item is done or fails for good' + (finished ? '' : ' — click to switch off')) + '"></span>'
    : '';
  var body = finished
    ? '<div class="done-notification-text" style="white-space:pre-wrap;">' + escapeHtml(prompt) + '</div>'
    : '<textarea class="done-notification-input" placeholder="Queued after this item when it is done, or fails for good. ${itemOutcome}: done / error: <message>; ${itemAnswer}: its answer; ${itemTitle}: its prompt\'s first line; ${itemTodos}: the todos it ran." onchange="updateDoneNotification(\'' + safeId + '\', this.value)">' + escapeHtml(prompt) + '</textarea>';
  if (finished && !prompt) { return ''; }
  return '<details class="done-notification' + (disabled ? ' disabled' : '') + '"' + (prompt ? ' open' : '') + '>'
    + '<summary>Done notification' + toggle + '</summary>'
    + body
    + renderDoneNotificationTarget(item, safeId, finished)
    + '</details>';
}

/**
 * Where the done notification goes (vscimpb71): this queue, another run, or another quest's run; and, once posted to
 * another quest, whether it waits there for a window. The button opens the host's quest and run pickers.
 */
function renderDoneNotificationTarget(item, safeId, finished) {
  var quest = item.doneNotificationQuest || '';
  var itemRun = item.run || 'default';
  var run = item.doneNotificationRun || (quest ? 'default' : itemRun);
  var label = quest ? 'quest ' + quest + ', run ' + run : (run !== itemRun ? 'run ' + run + ' of this quest' : 'this queue');
  var posted = item.doneNotificationPosted;
  var postedText = posted
    ? '<span class="done-notification-posted' + (posted.waiting ? ' waiting' : '') + '" title="' + escapeHtml('Inbox file ' + (posted.file || '') + (posted.at ? ', ' + posted.at : '')) + '">'
      + (posted.waiting
        ? '<span class="codicon codicon-watch"></span> posted to ' + escapeHtml(posted.quest) + ' / ' + escapeHtml(posted.run) + ': no window of that quest is running, it waits in its inbox'
        : '<span class="codicon codicon-check"></span> posted to ' + escapeHtml(posted.quest) + ' / ' + escapeHtml(posted.run))
      + '</span>'
    : '';
  return '<div class="done-notification-target">'
    + '<span>Posted to: </span>'
    + (finished
      ? '<span>' + escapeHtml(label) + '</span>'
      : '<button class="icon-btn" type="button" onclick="pickDoneNotificationTarget(\'' + safeId + '\')" title="Choose the quest and run the notification is queued in">'
        + '<span class="codicon codicon-send"></span> ' + escapeHtml(label) + '</button>')
    + (postedText ? ' ' + postedText : '')
    + '</div>';
}

/**
 * An item header's profile: `item.profileView` from the host. Its own profile is a chip with the profile's
 * name; without one it is an icon button (the default it runs with in the tooltip). Both open the profile
 * picker while the item can still change (`canPick`).
 */
function renderItemProfile(item, safeId) {
  var view = item.profileView;
  // Without the host's view (a page that shows entries on its own): the item's own profile, by its id.
  if (!view && item.transport === 'anthropic' && item.anthropicProfileId) {
    view = { own: true, transport: 'anthropic', id: item.anthropicProfileId, name: item.anthropicProfileId, canPick: false };
  }
  if (!view) return '';
  var runsWith = (view.name || view.id || 'the default profile') + (view.detail ? ' (' + view.detail + ')' : '');
  var click = view.canPick ? ' onclick="event.stopPropagation();pickItemProfile(\'' + safeId + '\')"' : '';
  if (view.own) {
    return '<span class="queue-profile-chip' + (view.canPick ? ' pickable' : '') + '" data-profile="' + escapeHtml(String(view.id || '')) + '"' + click
      + ' title="' + escapeHtml('Profile of this item: ' + runsWith + (view.canPick ? '. Click to choose another profile.' : '')) + '">'
      + escapeHtml(String(view.name || view.id || '')) + '</span>';
  }
  if (!view.canPick) return '';
  return '<span class="codicon codicon-account queue-profile-btn"' + click
    + ' title="' + escapeHtml('No profile of its own: it runs with ' + runsWith + ' (the session\'s profile, else the queue default). Click to choose a profile for this item.') + '"></span>';
}

/**
 * The out-of-budget panel (src/utils/outOfBudget.ts): why the item stopped,
 * a picker of the other profiles (preset to the stopped profile's fallback)
 * and two buttons — continue there with the out-of-budget prompt, or resend
 * the last request as it was. The buttons carry data-oob-action; the editor
 * script handles them with one delegated listener.
 */
function renderOutOfBudget(item, safeId) {
  var mark = item.outOfBudget;
  if (!mark || !mark.profileId) return '';
  var profiles = (typeof anthropicProfiles !== 'undefined' && Array.isArray(anthropicProfiles)) ? anthropicProfiles : [];
  var others = profiles.filter(function(p) { return p && p.id !== mark.profileId; });
  var preset = others.some(function(p) { return p.id === mark.suggestedProfileId; }) ? mark.suggestedProfileId : (others[0] ? others[0].id : '');
  var options = others.map(function(p) {
    var label = (p.name ? (p.name + ' (' + p.id + ')') : p.id) + (p.noApiKey ? ' (no API key)' : '');
    return '<option value="' + escapeHtml(p.id) + '"' + (p.id === preset ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
  }).join('');
  return '<div class="warning-chip out-of-budget" title="' + escapeHtml(mark.at || '') + '">'
    + '<span class="codicon codicon-credit-card"></span>'
    + '<span><strong>Out of budget:</strong> profile "' + escapeHtml(mark.profileName || mark.profileId) + '" in session "' + escapeHtml(mark.session || 'default') + '" — '
    + escapeHtml(mark.message || '') + '</span>'
    + '<select data-oob-profile="' + safeId + '"' + (others.length === 0 ? ' disabled' : '') + '>' + options + '</select>'
    + '<button class="btn-secondary" data-oob-action="continue" data-oob-id="' + safeId + '"' + (others.length === 0 ? ' disabled' : '') + ' title="Send the stopped stage on the picked profile, with a note naming the stopped profile, its session and its live trail">Continue on profile</button>'
    + '<button class="btn-secondary" data-oob-action="resend" data-oob-id="' + safeId + '" title="Send the very last request again as it was (once there is credit again)">Resend</button>'
    + '</div>';
}

/**
 * The subscription-limit panel (rmcfollow9, src/utils/outOfBudget.ts): which profile hit which limit and when it
 * resets; a picker of the other profiles (preset to the profile's fallback) with Continue on profile, and Resume
 * at reset — the item resumes by itself at the reset plus the skew. Once Resume at reset was chosen, one line.
 * The buttons carry data-oob-action (the editor's one delegated listener).
 */
function renderSubscriptionLimit(item, safeId) {
  var mark = item.subscriptionLimit;
  if (!mark || !mark.profileId || item.status !== 'waiting') { return ''; }
  var what = mark.limitType === 'seven_day' ? 'weekly limit' : mark.limitType === 'seven_day_opus' ? 'weekly Opus limit'
    : mark.limitType === 'seven_day_sonnet' ? 'weekly Sonnet limit' : mark.limitType === 'five_hour' ? '5-hour limit' : String(mark.limitType).replace(/_/g, ' ') + ' limit';
  var head = '<span class="codicon codicon-watch"></span>'
    + '<span><strong>Subscription limit:</strong> profile "' + escapeHtml(mark.profileName || mark.profileId) + '" hit its ' + escapeHtml(what)
    + ' — resets ' + escapeHtml(mark.resetLabel || 'unknown') + '; resumes by itself after the reset</span>';
  if (mark.atReset) {
    return '<div class="warning-chip out-of-budget subscription-limit" title="' + escapeHtml(mark.message || '') + '">' + head + '</div>';
  }
  var profiles = (typeof anthropicProfiles !== 'undefined' && Array.isArray(anthropicProfiles)) ? anthropicProfiles : [];
  var others = profiles.filter(function(p) { return p && p.id !== mark.profileId; });
  var preset = others.some(function(p) { return p.id === mark.suggestedProfileId; }) ? mark.suggestedProfileId : (others[0] ? others[0].id : '');
  var options = others.map(function(p) {
    var label = (p.name ? (p.name + ' (' + p.id + ')') : p.id) + (p.noApiKey ? ' (no API key)' : '');
    return '<option value="' + escapeHtml(p.id) + '"' + (p.id === preset ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
  }).join('');
  return '<div class="warning-chip out-of-budget subscription-limit" title="' + escapeHtml(mark.message || '') + '">'
    + head
    + '<select data-oob-profile="' + safeId + '"' + (others.length === 0 ? ' disabled' : '') + '>' + options + '</select>'
    + '<button class="btn-secondary" data-oob-action="continue" data-oob-id="' + safeId + '"' + (others.length === 0 ? ' disabled' : '') + ' title="Send the stopped stage on the picked profile now, with a note naming the stopped profile, its session and its live trail; its later stages run there too">Continue on profile</button>'
    + '<button class="btn-secondary" data-oob-action="atReset" data-oob-id="' + safeId + '" title="Keep it parked: it resumes by itself after the reset, its stopped stage sent again in its session">Resume at reset</button>'
    + '</div>';
}

function warningKindLabel(kind) {
  switch (kind) {
    case 'rate_limit': return 'Rate limit';
    case 'quota_exceeded': return 'Quota exceeded';
    case 'overloaded': return 'Overloaded';
    case 'cancelled': return 'Cancelled';
    case 'interrupted': return 'Interrupted';
    default: return 'Warning';
  }
}

function renderPrePrompts(item, status) {
  var prePrompts = Array.isArray(item.prePrompts) ? item.prePrompts : [];
  var isEditable = status === 'staged';
  if (prePrompts.length === 0 && !isEditable) return '';

  var activePrePromptIndex = -1;
  if (status === 'sending' && !item.requestId && prePrompts.length > 0) {
    var sentPrePromptCount = prePrompts.filter(function(pp) { return pp.status === 'sent'; }).length;
    if (sentPrePromptCount > 0) {
      activePrePromptIndex = Math.min(sentPrePromptCount - 1, prePrompts.length - 1);
    }
  }

  var safeItemId = escapeJsSingleQuoted(item.id);
  var rows = prePrompts.map(function(pp, idx) {
    var ppStatus = pp.status || 'pending';
    var doneMark = ppStatus === 'sent' ? '\u2713 ' : ppStatus === 'error' ? '\u2717 ' : '';
    var templateLabel = formatPromptTemplateName(pp.template || '(None)');
    var isActive = idx === activePrePromptIndex;
    var ppRepeatCountRaw = pp.repeatCount;
    var ppRepeatCountDisplay = ppRepeatCountRaw ? String(ppRepeatCountRaw) : '1';
    var ppRepeatLabel = formatRepeatLabel(ppRepeatCountRaw, pp.repeatIndex, pp.resolvedRepeatCount);
    var ppSkipBtn = (isActive && ppRepeatLabel) ? ' <span class="codicon codicon-debug-step-over" style="cursor:pointer;font-size:11px;" onclick="event.stopPropagation();continueSending(\'' + safeItemId + '\')" title="Skip to next PP iteration"></span>' : '';
    return '<div class="preprompt-item' + (isActive ? ' is-active' : '') + '">' +
      '<div class="preprompt-item-head">' +
        '<span>' + doneMark + 'Pre-prompt #' + (idx + 1) + (pp.template ? ' [' + escapeHtml(templateLabel) + ']' : '') + (ppRepeatLabel ? ' [PP ' + ppRepeatLabel + ppSkipBtn + ']' : '') +
        (pp.transport === 'anthropic' ? ' <span style="background:#4a9eff;color:#fff;padding:1px 4px;border-radius:3px;font-size:9px;">[anthropic' + (pp.anthropicProfileId ? ':' + escapeHtml(pp.anthropicProfileId) : '') + ']</span>' : '') +
        '</span>' +
        '<span class="followup-tools">' +
          (isEditable ? '<span class="codicon codicon-settings" style="cursor:pointer;" onclick="editPrePromptTransport(\'' + safeItemId + '\', ' + idx + ')" title="Change its profile (stage override)"></span>' : '') +
          (isEditable ? '<span class="codicon codicon-trash" style="cursor:pointer;" onclick="removePrePrompt(\'' + safeItemId + '\', ' + idx + ')" title="Delete pre-prompt"></span>' : '') +
        '</span>' +
      '</div>' +
      (isEditable
        ? (function() {
            var ppTplHtml =
              '<label style="font-size:0.85em;font-weight:600;" title="' + escapeHtml(PROMPT_TEMPLATE_TITLE) + '">Prompt template:</label>' +
              '<select onchange="updatePrePromptField(\'' + safeItemId + '\', ' + idx + ', \'template\', this.value)" title="' + escapeHtml(PROMPT_TEMPLATE_TITLE) + '">' +
                runDefaultTemplateOption(item, pp.template) +
                '<option value=""' + (!pp.template || pp.template === '(None)' ? ' selected' : '') + '>(None)</option>' +
                promptTemplateOptionsHtml(pp.template) +
              '</select>';
            return '<textarea onchange="updatePrePromptField(\'' + safeItemId + '\', ' + idx + ', \'text\', this.value)">' + escapeHtml(pp.text || '') + '</textarea>' +
          '<div class="template-row">' +
            ppTplHtml +
            '<span style="font-size:0.8em;opacity:0.85;margin-left:8px;">Repeats:</span>' +
            '<input type="text" value="' + escapeHtml(ppRepeatCountDisplay) + '" style="width:40px" placeholder="1" title="Number or variable name" onchange="updatePrePromptField(\'' + safeItemId + '\', ' + idx + ', \'repeatCount\', this.value)">' +
          '</div>';
          })()
        : '<div class="preprompt-content" style="margin:4px 0; white-space:pre-wrap;">' + escapeHtml(pp.text || '') + '</div>') +
    '</div>';
  }).join('');

  return '<div class="preprompt-block indented">' +
    '<div style="font-size:0.85em;opacity:0.85;display:flex;align-items:center;gap:6px;">' +
      'Pre-Prompts (sent before main prompt)' +
      (isEditable ? '<button class="ctx-btn-icon" onclick="addPrePrompt(\'' + safeItemId + '\')" title="Add Pre-prompt"><span class="codicon codicon-add"></span></button>' : '') +
    '</div>' +
    '<div class="preprompt-list">' + rows + (prePrompts.length === 0 ? '<div style="opacity:0.75;font-size:0.8em;">No pre-prompts yet.</div>' : '') + '</div>' +
  '</div>';
}

function renderFollowUps(item, status) {
  var followUps = Array.isArray(item.followUps) ? item.followUps : [];
  var isEditable = status === 'staged';
  if (followUps.length === 0 && !isEditable) return '';
  var sentFollowUps = item.followUpIndex || 0;
  var activeFollowUpIndex = -1;
  if (status === 'sending' && item.requestId && sentFollowUps > 0 && sentFollowUps <= followUps.length) {
    activeFollowUpIndex = sentFollowUps - 1;
  }
  var safeItemId = escapeJsSingleQuoted(item.id);

  var rows = followUps.map(function(f, idx) {
    var safeFollowUpId = escapeJsSingleQuoted(f.id || '');
    var safeTemplate = escapeJsSingleQuoted(f.template || '');
    var doneMark = idx < sentFollowUps ? '\u2713 ' : '';
    var templateLabel = formatPromptTemplateName(f.template || '(None)');
    var isActive = idx === activeFollowUpIndex;
    var fuRepeatCountRaw = f.repeatCount;
    var fuRepeatCountDisplay = fuRepeatCountRaw ? String(fuRepeatCountRaw) : '1';
    var fuRepeatLabel = formatRepeatLabel(fuRepeatCountRaw, f.repeatIndex, f.resolvedRepeatCount);
    var fuSkipBtn = (isActive && fuRepeatLabel) ? ' <span class="codicon codicon-debug-step-over" style="cursor:pointer;font-size:11px;" onclick="event.stopPropagation();continueSending(\'' + safeItemId + '\')" title="Skip to next FU iteration"></span>' : '';
    return '<div class="followup-item' + (isActive ? ' is-active' : '') + '">' +
      '<div class="followup-item-head">' +
        '<span>' + doneMark + 'Follow-up #' + (idx + 1) + (f.template ? (' [' + escapeHtml(templateLabel) + ']') : '') + (fuRepeatLabel ? ' [FU ' + fuRepeatLabel + fuSkipBtn + ']' : '') +
        (f.transport === 'anthropic' ? ' <span style="background:#4a9eff;color:#fff;padding:1px 4px;border-radius:3px;font-size:9px;">[anthropic' + (f.anthropicProfileId ? ':' + escapeHtml(f.anthropicProfileId) : '') + ']</span>' : '') +
        '</span>' +
        '<span class="followup-tools">' +
          '<span class="codicon codicon-eye" style="cursor:pointer;" onclick="previewFollowUp(\'' + safeItemId + '\', \'' + safeFollowUpId + '\')" title="Preview follow-up"></span>' +
          (isEditable ? '<span class="codicon codicon-settings" style="cursor:pointer;" onclick="editFollowUpTransport(\'' + safeItemId + '\', \'' + safeFollowUpId + '\')" title="Change its profile (stage override)"></span>' : '') +
          (isEditable ? '<span class="codicon codicon-trash" style="cursor:pointer;" onclick="removeFollowUp(\'' + safeItemId + '\', \'' + safeFollowUpId + '\')" title="Delete follow-up"></span>' : '') +
        '</span>' +
      '</div>' +
      (isEditable
        ? (function() {
            var fuTplHtml =
              '<span style="font-size:0.8em;opacity:0.85;" title="' + escapeHtml(PROMPT_TEMPLATE_TITLE) + '">Prompt template:</span>' +
              '<select onchange="updateFollowUpTemplate(\'' + safeItemId + '\', \'' + safeFollowUpId + '\', this.value)" title="' + escapeHtml(PROMPT_TEMPLATE_TITLE) + '">' +
                runDefaultTemplateOption(item, f.template) +
                '<option value=""' + (!f.template || f.template === '(None)' ? ' selected' : '') + '>(None)</option>' +
                promptTemplateOptionsHtml(f.template) +
              '</select>';
            return '<textarea onchange="updateFollowUp(\'' + safeItemId + '\', \'' + safeFollowUpId + '\', this.value)">' + escapeHtml(f.originalText || '') + '</textarea>' +
          '<div class="followup-actions">' +
            '<div class="followup-row">' +
              fuTplHtml +
              '<span style="font-size:0.8em;opacity:0.85;margin-left:8px;">Repeats:</span>' +
              '<input type="text" value="' + escapeHtml(fuRepeatCountDisplay) + '" style="width:40px" placeholder="1" title="Number or variable name" onchange="updateFollowUpField(\'' + safeItemId + '\', \'' + safeFollowUpId + '\', \'repeatCount\', this.value)">' +
            '</div>' +
          '</div>';
          })()
        : '<div class="followup-content" style="margin:4px 0; white-space:pre-wrap;">' + escapeHtml(f.originalText || '') + '</div>') +
    '</div>';
  }).join('');

  return '<div class="followup-block indented">' +
    '<div style="font-size:0.85em;opacity:0.85;display:flex;align-items:center;gap:6px;">' +
      'Follow-up Prompts (all wrapped with Answer Wrapper)' +
      (isEditable ? '<button class="ctx-btn-icon" onclick="addEmptyFollowUp(\'' + safeItemId + '\')" title="Add Follow-up"><span class="codicon codicon-add"></span></button>' : '') +
    '</div>' +
    '<div class="followup-list">' + rows + (followUps.length === 0 ? '<div style="opacity:0.75;font-size:0.8em;">No follow-up prompts yet.</div>' : '') + '</div>' +
  '</div>';
}

/* ---- Interrupt for continuation, soft (vscimpb112) ----------------------- */

/** `14:05` of an epoch-ms time. */
function softClock(ms) {
  var d = new Date(ms);
  if (isNaN(d.getTime())) { return ''; }
  var p = function(n) { return (n < 10 ? '0' : '') + n; };
  return p(d.getHours()) + ':' + p(d.getMinutes());
}

/** `14:05:30` of an epoch-ms time. */
function softClockSeconds(ms) {
  var d = new Date(ms);
  if (isNaN(d.getTime())) { return ''; }
  var p = function(n) { return (n < 10 ? '0' : '') + n; };
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/** What a sending item's soft interrupt says: the request (seconds left) or the hold (since when, at what). */
function softInterruptText(view, now) {
  if (!view) { return ''; }
  if (view.phase === 'requested' && view.unlimited) {
    return 'Soft interrupt requested ' + softClock(view.requestedAt) + ': it waits without a limit for the next tool result to hold (or the answer); no hard interrupt by itself';
  }
  if (view.phase === 'requested') {
    var hardAt = view.requestedAt + (view.timeoutMs || 15000);
    var left = Math.max(0, Math.ceil((hardAt - (now === undefined ? Date.now() : now)) / 1000));
    return 'Soft interrupt requested: the next tool result is held; hard interrupt in ' + left + ' s (at ' + softClockSeconds(hardAt) + ') unless it is held';
  }
  var at = view.kind === 'question' ? 'while it waits for your answer'
    : view.kind === 'wait' ? (view.tool === 'background work' ? 'while it waits for its background work' : 'while it waits in tomAi_waitFor')
    : 'at the result of ' + (view.tool || 'a tool');
  return 'held since ' + softClock(view.heldAt) + ' ' + at;
}

/** The first line of the question a turn waits in, and since when. */
function questionText(item) {
  var q = item.questionView;
  if (!q) { return 'The running prompt waits for your answer'; }
  return 'Answer needed: ' + q.firstLine + ' (since ' + q.since + ')';
}

/** `reason, until 14:20 (1 h 5 min left), since 13:10` of a turn waiting in tomAi_waitFor. */
function waitForText(view) {
  if (!view) { return ''; }
  var since = view.since ? softClock(Date.parse(view.since)) : '';
  return view.reason + ', until ' + view.untilLabel + ' (' + String(view.left || '').replace(/^until [^(]*\(/, '').replace(/\)$/, '') + ')' + (since ? ', since ' + since : '');
}

/** The row's state label of a sending item a soft interrupt, a question or a wait holds; '' when none does. */
function softInterruptRowLabel(item) {
  var view = item.softInterruptView;
  if (view && view.phase === 'requested') {
    return '<span class="soft-interrupt-label" title="' + escapeHtml(softInterruptText(view)) + '"><span class="codicon codicon-loading codicon-modifier-spin"></span> INTERRUPTING' + (view.unlimited ? ' (NO LIMIT)' : '') + '</span>';
  }
  if (view && view.phase === 'held') {
    return '<span class="soft-interrupt-label held" title="' + escapeHtml(softInterruptText(view) + (item.status === 'chat' ? ' — Cancel interruption lets it go on' : ' — resume (auto-send on, or Continue → Resume) to go on')) + '"><span class="codicon codicon-debug-disconnect"></span> HELD</span>';
  }
  if (Array.isArray(item.waitingForUser) && item.waitingForUser.indexOf('question') >= 0) {
    return '<span class="answer-needed-label" title="' + escapeHtml(questionText(item)) + '"><span class="answer-needed-icon" style="color:#e51400;">\u2753</span> ANSWER NEEDED</span>';
  }
  if (item.waitForView) {
    return '<span class="wait-for-label" title="' + escapeHtml(waitForText(item.waitForView)) + '">\u23f3 WAITING UNTIL ' + escapeHtml(String(item.waitForView.untilLabel)).toUpperCase() + '</span>';
  }
  return '';
}

/** The Interrupt for continuation button's icon for `item`: the next press's — soft, wait without a limit, hard. */
function interruptButtonIcon(item) {
  var view = item && item.softInterruptView;
  if (!view) { return 'codicon-debug-disconnect'; }
  return view.phase === 'requested' && !view.unlimited ? 'codicon-watch' : 'codicon-debug-stop';
}

/**
 * The panel of a soft interrupt (vscimpb112): it waits for its hold point (15 s, or without a limit) or holds;
 * Hard interrupt now ends the turn at once, Cancel interruption lets it go on as before the press.
 */
function renderSoftInterruptPanel(item, safeId) {
  var view = item.softInterruptView;
  if (!view || !itemHasRunningTurn(item)) { return ''; }
  var waiting = view.phase === 'requested';
  // A chat send has no run to pause and is never resent: the hard interrupt stops it.
  var chat = item.status === 'chat';
  var line = waiting
    ? (view.unlimited ? 'Waiting for a moment to interrupt softly — no limit: the turn is held at its next tool result, however long its running tool call takes.'
      : 'Waiting for a moment to interrupt softly — up to 15 s, then the hard interrupt (click the interrupt button again to wait without a limit).')
    : 'Held for continuation: ' + softInterruptText(view) + '.';
  return '<div class="soft-interrupt-panel" data-qid="' + escapeHtml(String(item.id)) + '" onclick="event.stopPropagation()">'
    + '<span class="codicon ' + (waiting ? 'codicon-loading codicon-modifier-spin' : 'codicon-debug-disconnect') + '"></span> '
    + '<span class="soft-interrupt-line">' + escapeHtml(line) + '</span>'
    + '<span class="soft-interrupt-actions">'
    + '<button type="button" class="wait-msg-btn" data-soft="hard" onclick="event.stopPropagation();hardInterruptNow(\'' + safeId + '\')" title="' + (chat ? 'End the turn now: the chat send is stopped' : 'End the turn now: the item is interrupted and resent with a note when its run is resumed') + '">Hard interrupt now</button>'
    + ' <button type="button" class="wait-msg-btn" data-soft="cancel" onclick="event.stopPropagation();cancelSoftInterrupt(\'' + safeId + '\')" title="' + escapeHtml(chat ? (waiting ? 'Withdraw the interruption: the turn goes on' : 'Let the held turn go on') : waiting ? 'Withdraw the interruption: the turn goes on, and the run sends again if the press had paused it' : 'Let the held turn go on (as Resume), and the run sends again if the press had paused it') + '">Cancel interruption</button>'
    + '</span></div>';
}

/** The Interrupt for continuation button's tooltip for `item` (toolbar and row). */
function interruptButtonTitle(item) {
  var view = item && item.softInterruptView;
  if (view && view.phase === 'requested' && !view.unlimited) { return 'Soft interrupt requested (waits up to 15 s) — click again to wait for the hold point without a limit; a third click is the hard interrupt'; }
  if (view) { return (view.unlimited && view.phase === 'requested' ? 'Waiting without a limit for the hold point' : 'Held for continuation') + ' — click again for a hard interrupt now'; }
  if (item && item.status === 'chat') { return 'Interrupt this chat send: soft first — the next tool result is held and the turn goes on when you cancel the interruption; the send is stopped after 15 s without a hold point. A second click waits for the hold point without a limit, a third stops it'; }
  return 'Interrupt for continuation: soft first — the next tool result is held and the turn goes on where it stopped when auto-send is re-enabled; a hard interrupt after 15 s without a hold point. A second click waits for the hold point without a limit, a third is the hard interrupt';
}


/**
 * The "Run default" entry of a template select (utils/runDefaultChoice.ts): the item's text is built with its run's
 * default template when it is sent. Selected for a template stored as `(Run default)` / `__run_default__`. Its label
 * names the run's current default where the page knows it (the queue editor's `runDefaultTemplateOf`).
 * @param {any} item
 * @param {string | undefined} template
 * @returns {string}
 */
function runDefaultTemplateOption(item, template) {
  var isRunDefault = template === '(Run default)' || template === '__run_default__';
  // @ts-ignore -- defined by the queue editor only
  var known = typeof runDefaultTemplateOf === 'function' ? runDefaultTemplateOf(item) : null;
  var label = 'Run default' + (known === null ? '' : ' (' + (known || 'no template') + ')');
  return '<option value="__run_default__"' + (isRunDefault ? ' selected' : '') + ' title="The run\'s default template when the item is sent">' + escapeHtml(label) + '</option>';
}
