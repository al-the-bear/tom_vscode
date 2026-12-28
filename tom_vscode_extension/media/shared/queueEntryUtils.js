// @ts-nocheck
/* eslint-disable no-undef */
// queueEntryUtils — extracted verbatim from queueEntryUtils() in src/handlers/queueEntryComponent.ts (Phase B.13 webview
// restructuring). This is a host-scope mixin: its functions reference page
// globals (currentItems, vscode, detailsExpanded, editorMode,
// render, …) declared by the host page's main.js (media/queueEditor), so no-undef is disabled.
// The Prompt Queue editor loads this file as a <script src> from media/shared/ (loader {{sharedUri}}); USER
// NOTIFICATIONS loads it for the items' asks.
function escapeHtml(s) {
  return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function escapeJsSingleQuoted(s) {
  var value = String(s || '');
  var backslash = String.fromCharCode(92);
  var singleQuote = String.fromCharCode(39);
  var out = '';
  for (var i = 0; i < value.length; i++) {
    var ch = value[i];
    if (ch === backslash) { out += backslash + backslash; }
    else if (ch === singleQuote) { out += backslash + singleQuote; }
    else { out += ch; }
  }
  return out;
}

// A template id's label: the user-message template's name (the one template
// store; `anthropicUserMessageTemplates` is the editor's global list).
function formatPromptTemplateName(name) {
  if (!name || name === '(None)') return '(None)';
  var list = typeof anthropicUserMessageTemplates !== 'undefined' ? anthropicUserMessageTemplates : [];
  var match = (list || []).find(function(t) { return t && t.id === name; });
  return match && match.name ? match.name : name;
}

// The queue statuses the webview knows how to render (QueuedPromptStatus in
// src/types). Anything else — an older persisted state, a typo, a status added
// host-side but not here — falls back to `staged`, the one state that is always
// safe to show and act on.
//
// ONE list, used by both the panel's normalizeState() and renderEntry(): they
// used to carry a copy each, and when `decision-needed` was added only one copy
// was updated. The normaliser then rewrote every blocked item to `staged`
// before render, so the "Decision needed" count read 0 and the blocked item
// sorted to the bottom of the list instead of the top.
var QUEUE_STATUSES = ['staged', 'pending', 'sending', 'sent', 'error', 'waiting', 'retry', 'decision-needed', 'todo-blocked', 'interrupted', 'chat', 'chat-sent'];

/**
 * How a session reads next to its name in the prompt queue: `info` is
 * `{basedOn?, mode?}` (from the host's `sessionInfo`, or an item's spec of a
 * session not created yet). `based` is the text after the name (" based on X",
 * plus " (per prompt)" / " (per iteration)" for a lifetime other than
 * continue), `marked` whether the name gets a `*` (it has a base), `tooltip`
 * one sentence for the title.
 */
function describeQueueSession(name, info, notCreated) {
  var i = info || {};
  var mode = i.mode === 'fork-from-base' ? 'per-prompt' : (i.mode || 'continue');
  var lifetime = mode === 'per-prompt' ? 'per prompt' : mode === 'per-iteration' ? 'per iteration' : '';
  var based = (i.basedOn ? ' based on ' + i.basedOn : '') + (lifetime ? ' (' + lifetime + ')' : '');
  var tooltip = 'Session ' + name
    + (i.basedOn ? ', based on ' + i.basedOn : '')
    + (lifetime === 'per prompt' ? ', started again for every prompt' : lifetime === 'per iteration' ? ', started again for every queue iteration' : '')
    + (notCreated ? ' — created when the item is sent' : '');
  return { based: based, marked: !!i.basedOn, tooltip: tooltip };
}

function normalizeQueueStatus(status) {
  return QUEUE_STATUSES.indexOf(status) >= 0 ? status : 'staged';
}

/**
 * The status label of a queue item (vscimpb128): its status and its kind in one
 * label, `PENDING TODO`, `SENT CHAT`, … with the class `status-kind kind-<kind>`.
 * The twin of queueStatusKindLabel in src/utils/queueStatusLabel.ts (QL-2 holds
 * them equal).
 */
function queueStatusKindLabel(status, kind) {
  var k = kind || 'prompt';
  var word = status === 'chat' ? 'SENDING' : status === 'chat-sent' ? 'SENT' : String(status || 'pending').toUpperCase();
  return { text: word + ' ' + String(k).toUpperCase(), cls: 'status-kind kind-' + k };
}

/**
 * An item's kind: its `itemKind` (vscimpb127), else derived from its fields as
 * deriveQueueItemKind (src/utils/queueItemKind.ts) does (QL-3 holds them equal).
 */
function queueItemKindOf(item) {
  if (item && typeof item.itemKind === 'string' && item.itemKind) { return item.itemKind; }
  if (!item) { return 'prompt'; }
  if (item.status === 'chat' || item.status === 'chat-sent' || item.chatSource) { return 'chat'; }
  var rc = item.repeatCount;
  if (typeof rc === 'string') {
    var t = rc.trim();
    if (/^(todo|group):[^/\s]+\/\S+$/.test(t)) { return t.indexOf('todo:') === 0 ? 'todo' : 'group'; }
    if (t.length > 1 && t.charAt(t.length - 1) === '*') { return 'prefix'; }
    if (t) {
      var n = Number(t);
      return isFinite(n) ? (n > 1 ? 'iteration' : 'prompt') : 'iteration';
    }
    return 'prompt';
  }
  if (typeof rc === 'number') { return rc > 1 ? 'iteration' : 'prompt'; }
  return 'prompt';
}

/**
 * The ids of the items placed in front of the first held item (todo-blocked, decision-needed) of their run: before
 * it in queue order, pending, sending or interrupted (utils/queueLanes.ts aheadOfHeldIds). They run first, so the editor
 * shows them above it (rank -1); the held item goes on after them.
 */
function aheadOfHeldIds(items) {
  var out = {};
  var runOf = function(i) { return (i.processRun && i.processRun.run) || i.run || 'default'; };
  // Only a lane's first held item: the lane waits there, so an item behind it is in front of nothing.
  var lanesHeld = {};
  for (var h = 0; h < items.length; h++) {
    var held = items[h];
    if (held.status !== 'todo-blocked' && held.status !== 'decision-needed') { continue; }
    if (lanesHeld[runOf(held)]) { continue; }
    lanesHeld[runOf(held)] = true;
    for (var a = 0; a < h; a++) {
      var it = items[a];
      if ((it.status === 'pending' || it.status === 'sending' || it.status === 'interrupted') && runOf(it) === runOf(held)) { out[it.id] = true; }
    }
  }
  return out;
}

/**
 * The header text of a held item's blocked badge from its `blockedOn` (pefix3): the todo is named in the header
 * already, so `todo <id> waits for <quest>/<id> (<status>), …` reads `blocked by: <quest>/<id> (<status>), …`;
 * another reason `todo <id> is blocked until …` reads `blocked until …`. A stored value in any other form keeps
 * `blocked: <text>`. The badge's tooltip keeps the long form.
 */
function blockedHeaderLabel(blockedOn) {
  var text = String(blockedOn || '').trim();
  if (!text) { return 'blocked: its todo is blocked'; }
  var waits = /^todo\s+\S+\s+waits for\s+(.+)$/.exec(text);
  if (waits) { return 'blocked by: ' + waits[1]; }
  var other = /^todo\s+\S+\s+is\s+(blocked\b.*)$/.exec(text);
  if (other) { return other[1]; }
  return 'blocked: ' + text;
}

function statusSortRank(status) {
  // The states that STOP the queue cluster at the very top so a halted queue
  // is immediately visible: a `decision-needed` block, an exhausted `error`, a
  // backoff-parked `retry`, and a rate-limit-parked `waiting` all keep their
  // place at the head rather than being demoted below the pending run. (In
  // practice only one of these coexists with the live run, since a blocked head
  // means nothing is sending.) `decision-needed` leads: it is the only one that
  // cannot clear on its own — it waits on the user answering a todo. An
  // `interrupted` item (held for continuation) sits just above the live run:
  // it is the rep that resumes first when the queue is re-armed.
  // `todo-blocked` (its todo waits for one not completed) stands with it.
  if (status === 'decision-needed' || status === 'todo-blocked') { return 0; }
  if (status === 'error') { return 1; }
  if (status === 'retry') { return 2; }
  if (status === 'waiting') { return 3; }
  if (status === 'interrupted') { return 4; }
  if (status === 'sending' || status === 'chat') { return 5; }
  if (status === 'pending') { return 6; }
  if (status === 'staged') { return 7; }
  if (status === 'sent' || status === 'chat-sent') { return 8; }
  return 9;
}
