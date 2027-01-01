// @ts-nocheck
/* eslint-disable no-undef */
// queueEntryMessageHandlers — extracted verbatim from queueEntryMessageHandlers() in src/handlers/queueEntryComponent.ts (Phase B.13 webview
// restructuring). This is a host-scope mixin: its functions reference page
// globals (currentItems, vscode, detailsExpanded, editorMode,
// render, …) declared by the host page's main.js (media/queueEditor), so no-undef is disabled.
// The Prompt Queue editor loads this file as a <script src> from media/shared/ (loader {{sharedUri}}).
function updateText(id, text) { vscode.postMessage({ type: 'updateText', id: id, text: text }); }
function updateItemRepeat(id, patch) {
  var nextPatch = patch;
  if (patch === null || typeof patch !== 'object') {
    nextPatch = { repeatCount: patch };
  }
  var msg = {
    type: 'updateItemRepeat',
    id: id,
    repeatCount: undefined,
    repeatIndex: undefined,
    repeatPrefix: undefined,
    repeatSuffix: undefined,
    templateRepeatCount: undefined,
    templateRepeatIndex: undefined,
  };
  if (Object.prototype.hasOwnProperty.call(nextPatch, 'repeatCount')) {
    // Accept both number and string (variable name)
    var rcVal = String(nextPatch.repeatCount || '').trim();
    var rcNum = parseInt(rcVal, 10);
    msg.repeatCount = isNaN(rcNum) ? rcVal : Math.max(0, rcNum);
  }
  if (Object.prototype.hasOwnProperty.call(nextPatch, 'repeatIndex')) {
    // 0-based start index. Caller is responsible for any 1-based → 0-based
    // conversion (the MP status-bar input does that translation before
    // delegating here).
    var riVal = parseInt(String(nextPatch.repeatIndex || '0'), 10);
    msg.repeatIndex = isNaN(riVal) ? 0 : Math.max(0, riVal);
  }
  if (Object.prototype.hasOwnProperty.call(nextPatch, 'repeatPrefix')) {
    msg.repeatPrefix = String(nextPatch.repeatPrefix || '');
  }
  if (Object.prototype.hasOwnProperty.call(nextPatch, 'repeatSuffix')) {
    msg.repeatSuffix = String(nextPatch.repeatSuffix || '');
  }
  if (Object.prototype.hasOwnProperty.call(nextPatch, 'templateRepeatCount')) {
    var trcVal = String(nextPatch.templateRepeatCount || '').trim();
    var trcNum = parseInt(trcVal, 10);
    msg.templateRepeatCount = isNaN(trcNum) ? trcVal : Math.max(0, trcNum);
  }
  if (Object.prototype.hasOwnProperty.call(nextPatch, 'templateRepeatIndex')) {
    // 0-based start index, matching the displayed convention.
    var triVal = parseInt(String(nextPatch.templateRepeatIndex || '0'), 10);
    msg.templateRepeatIndex = isNaN(triVal) ? 0 : Math.max(0, triVal);
  }
  vscode.postMessage(msg);
}
function submitRepeatCountFromStatus(event, id, currentRepeatNumber, inputEl) {
  if (!event || event.key !== 'Enter') { return; }
  event.preventDefault();
  event.stopPropagation();
  var raw = String(inputEl && inputEl.value || '').trim();
  if (!raw) return;
  var isNum = /^[0-9]+$/.test(raw);
  var val = isNum ? Math.max(1, parseInt(raw, 10) || 1) : raw;
  if (inputEl) {
    inputEl.value = String(val);
    if (typeof inputEl.blur === 'function') { inputEl.blur(); }
  }
  updateItemRepeat(id, { repeatCount: val });
}
function submitTemplateRepeatFromStatus(event, id, inputEl) {
  if (!event || event.key !== 'Enter') { return; }
  event.preventDefault();
  event.stopPropagation();
  var raw = String(inputEl && inputEl.value || '').trim();
  if (!raw) return;
  var isNum = /^[0-9]+$/.test(raw);
  var val = isNum ? Math.max(1, parseInt(raw, 10) || 1) : raw;
  if (inputEl) {
    inputEl.value = String(val);
    if (typeof inputEl.blur === 'function') { inputEl.blur(); }
  }
  updateItemRepeat(id, { templateRepeatCount: val });
}
// Main-prompt start rep number — 1-based input matching the displayed
// format. Translate to 0-based repeatIndex before forwarding so the
// manager's storage stays internally consistent.
function submitRepeatStartIndexFromStatus(event, id, inputEl) {
  if (!event || event.key !== 'Enter') { return; }
  event.preventDefault();
  event.stopPropagation();
  var raw = String(inputEl && inputEl.value || '').trim();
  if (!raw) return;
  var num = parseInt(raw, 10);
  if (isNaN(num) || num < 1) num = 1;
  if (inputEl) {
    inputEl.value = String(num);
    if (typeof inputEl.blur === 'function') { inputEl.blur(); }
  }
  updateItemRepeat(id, { repeatIndex: num - 1 });
}
// Template start iteration — 0-based input (matches the displayed
// "T 0/3" convention). Forwarded verbatim.
function submitTemplateStartIndexFromStatus(event, id, inputEl) {
  if (!event || event.key !== 'Enter') { return; }
  event.preventDefault();
  event.stopPropagation();
  var raw = String(inputEl && inputEl.value || '').trim();
  if (!raw) return;
  var num = parseInt(raw, 10);
  if (isNaN(num) || num < 0) num = 0;
  if (inputEl) {
    inputEl.value = String(num);
    if (typeof inputEl.blur === 'function') { inputEl.blur(); }
  }
  updateItemRepeat(id, { templateRepeatIndex: num });
}
function updateItemTemplate(id, template) { vscode.postMessage({ type: 'updateItemTemplate', id: id, template: template || '' }); }
/* A checkpoint control item (wait-user, vscimpb188): the user passes it. */
function continueCheckpoint(id) { vscode.postMessage({ type: 'continueCheckpoint', id: id }); }
/** Open process (02b_rcy3): the PROCESS view, pinned to the todo process the item belongs to. */
// eslint-disable-next-line no-unused-vars -- called from the item's inline onclick (queueEntryRenderFunctions.js)
function openItemProcess(id) { vscode.postMessage({ type: 'openItemProcess', id: id }); }
function addEmptyFollowUp(id) { vscode.postMessage({ type: 'addEmptyFollowUp', id: id }); }
function updateFollowUp(id, followUpId, text) { vscode.postMessage({ type: 'updateFollowUp', id: id, followUpId: followUpId, text: text }); }
function updateFollowUpTemplate(id, followUpId, template) { vscode.postMessage({ type: 'updateFollowUp', id: id, followUpId: followUpId, template: template || '' }); }
function removeFollowUp(id, followUpId) { vscode.postMessage({ type: 'removeFollowUp', id: id, followUpId: followUpId }); }
function addPrePrompt(id) { vscode.postMessage({ type: 'addPrePrompt', id: id, text: '', template: '' }); }
function updatePrePrompt(id, index, text, template) {
  var msg = { type: 'updatePrePrompt', id: id, index: index };
  if (text !== null) msg.text = text;
  if (template !== null) msg.template = template;
  vscode.postMessage(msg);
}
function updatePrePromptField(id, index, field, value) {
  var msg = { type: 'updatePrePrompt', id: id, index: index };
  if (field === 'text') msg.text = value;
  if (field === 'template') msg.template = value || '';
  if (field === 'repeatCount') {
    var rcVal = String(value || '').trim();
    var rcNum = parseInt(rcVal, 10);
    msg.repeatCount = isNaN(rcNum) ? rcVal : Math.max(0, rcNum);
  }
  vscode.postMessage(msg);
}
function updateFollowUpField(id, followUpId, field, value) {
  var msg = { type: 'updateFollowUp', id: id, followUpId: followUpId };
  if (field === 'repeatCount') {
    var rcVal = String(value || '').trim();
    var rcNum = parseInt(rcVal, 10);
    msg.repeatCount = isNaN(rcNum) ? rcVal : Math.max(0, rcNum);
  }
  vscode.postMessage(msg);
}
function removePrePrompt(id, index) { vscode.postMessage({ type: 'removePrePrompt', id: id, index: index }); }
function previewItem(id) {
  var item = currentItems.find(function(i) { return i.id === id; });
  if (item) vscode.postMessage({
    type: 'previewItem',
    id: id,
    text: item.originalText,
    template: item.template || '',
  });
}
/* A GROUP item's member list (vscimpb129): one member's box, Select all, Reset to rules. */
function setGroupMember(id, member, checked) {
  vscode.postMessage({ type: 'setGroupSelection', id: id, member: member, checked: !!checked });
}
function setGroupSelectAll(id) {
  vscode.postMessage({ type: 'setGroupSelection', id: id, all: true });
}
function resetGroupSelection(id) {
  vscode.postMessage({ type: 'setGroupSelection', id: id, rules: true });
}
/* A walked group's member actions (qmemorder1): the order actions, the row's quick actions, Pause here. */
/* exported groupMemberAction, answerMemberDecisions, toggleGroupMemberMenu -- called from the rows' inline handlers */
function groupMemberAction(id, action, member) {
  closeGroupMemberMenus();
  vscode.postMessage({ type: 'groupMemberAction', id: id, action: action, member: member || '' });
}
function answerMemberDecisions(id, member, quest) {
  closeGroupMemberMenus();
  vscode.postMessage({ type: 'answerMemberDecisions', id: id, member: member, quest: quest || '' });
}
/* A member's ⋯: its actions below its row; any other click closes them. */
function toggleGroupMemberMenu(btn) {
  var row = btn.closest('.gm-row');
  var menu = row ? row.nextElementSibling : null;
  var wasHidden = !!(menu && menu.classList.contains('gm-menu') && menu.hidden);
  closeGroupMemberMenus();
  if (wasHidden) {
    menu.hidden = false;
    btn.classList.add('gm-more-open');
  }
}
function closeGroupMemberMenus() {
  document.querySelectorAll('.gm-menu').forEach(function(m) { m.hidden = true; });
  document.querySelectorAll('.gm-more-open').forEach(function(b) { b.classList.remove('gm-more-open'); });
}
document.addEventListener('click', function(e) {
  var t = e.target;
  if (t && t.closest && t.closest('.gm-more')) { return; }
  closeGroupMemberMenus();
});
function openEntryFile(id) {
  vscode.postMessage({ type: 'showEntryFile', id: id });
}
function editItemTransport(id) {
  // The per-item profile override: the host opens a QuickPick flow
  // (profile → configuration) and calls updateItemTransport when the
  // user confirms.
  vscode.postMessage({ type: 'editItemTransport', id: id });
}
function pickItemProfile(id) {
  // The click on an item header's profile: the host opens the profile picker
  // (every profile) and gives the item the one chosen.
  vscode.postMessage({ type: 'pickItemProfile', id: id });
}
function editItemRole(id) {
  // Pick the role the item runs as (the roles under _ai/roles, or none).
  vscode.postMessage({ type: 'editItemRole', id: id });
}
// eslint-disable-next-line no-unused-vars -- called by the item chip's onclick (queueEntryRenderFunctions.js)
function editItemWorkType(id) {
  // Pin the item's work type (05_cex3): a process, none, or no pin.
  vscode.postMessage({ type: 'editItemWorkType', id: id });
}
function editItemSession(id) {
  // Pick the item's Agent SDK session in VS Code's picker (existing, new,
  // based on another, or the queue default).
  vscode.postMessage({ type: 'editItemSession', id: id });
}
function applyQueueDefaultTransport(id) {
  // Header-bar "adopt queue settings" button. Copies the run's default
  // Anthropic profile onto this item. Works in any status; for a repeating
  // item the next repetition uses the new profile.
  vscode.postMessage({ type: 'applyQueueDefaultTransport', id: id });
}
function editPrePromptTransport(id, index) {
  // The per-stage profile override for a pre-prompt.
  vscode.postMessage({ type: 'editPrePromptTransport', id: id, index: index });
}
function editFollowUpTransport(id, followUpId) {
  // The per-stage profile override for a follow-up.
  vscode.postMessage({ type: 'editFollowUpTransport', id: id, followUpId: followUpId });
}
function queueAnswerMarkdown(id, mode) {
  // An item's full answer as markdown: in the overlay over the queue
  // (media/shared/mdOverlay.js, after the host's safe render), or in the
  // markdown preview editor. queueEntryRenderFunctions keeps the text by id.
  var entry = (window.__queueAnswers || {})[id];
  if (!entry) { return; }
  vscode.postMessage({ type: mode === 'editor' ? 'openMarkdownPreview' : 'renderMarkdown', title: entry.title, markdown: entry.text });
}
function toggleAnswerExpand(ansId) {
  // Spec §4.10 — expand/collapse the inline answerText preview.
  var el = document.getElementById(ansId);
  if (!el) { return; }
  var isExpanded = el.getAttribute('data-expanded') === 'true';
  // The text with its file names linked (vscimpb207) when the page wrote it; else the plain text.
  var html = el.getAttribute(isExpanded ? 'data-truncated-html' : 'data-full-html');
  if (html !== null) { el.innerHTML = html; } else { el.textContent = isExpanded ? el.getAttribute('data-truncated') : el.getAttribute('data-full'); }
  el.setAttribute('data-expanded', isExpanded ? 'false' : 'true');
  el.style.maxHeight = isExpanded ? '200px' : 'none';
  // Flip the toggle chevron so the icon mirrors the state.
  var toggle = document.getElementById(ansId + '-toggle');
  if (toggle) {
    toggle.classList.remove('codicon-chevron-down');
    toggle.classList.remove('codicon-chevron-up');
    toggle.classList.add(isExpanded ? 'codicon-chevron-down' : 'codicon-chevron-up');
  }
}
function previewFollowUp(id, followUpId) {
  var item = currentItems.find(function(i) { return i.id === id; });
  if (!item || !Array.isArray(item.followUps)) return;
  var follow = item.followUps.find(function(f) { return f.id === followUpId; });
  if (follow) vscode.postMessage({
    type: 'previewFollowUp',
    id: id,
    followUpId: followUpId,
    text: follow.originalText || '',
    template: follow.template || '',
  });
}
