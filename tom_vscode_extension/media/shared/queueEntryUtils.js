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
 * For each pending or held item of `items` (one run, in queue order): `{first, last}` — no pending or held item before
 * it up to the item running (it is never overtaken), none after it; Move up / Move to top and Move down are left out
 * there (rmcfollow17; the manager's rule: utils/queueMove.ts queueMoveTarget). Answers a lookup by item.
 */
/* exported queueMoveEndsFn -- used by media/queueEditor/main.js */
function queueMoveEndsFn(items) {
  var movable = function(s) { return s === 'pending' || s === 'todo-blocked' || s === 'decision-needed'; };
  var out = {};
  var seenSinceRunning = false;
  for (var i = 0; i < items.length; i++) {
    var s = items[i].status;
    if (s === 'sending' || s === 'chat') { seenSinceRunning = false; continue; }
    if (!movable(s)) { continue; }
    out[items[i].id] = { first: !seenSinceRunning, last: true };
    seenSinceRunning = true;
  }
  var later = false;
  for (var j = items.length - 1; j >= 0; j--) {
    if (!movable(items[j].status)) { continue; }
    out[items[j].id].last = !later;
    later = true;
  }
  return function(item) { return out[item.id]; };
}

/**
 * The call an inline handler makes (rmcfollow19), for the remote page, whose policy blocks inline handlers: `fn(args)`,
 * optionally after `event.stopPropagation();` / `event.preventDefault();`, the arguments literals — quoted strings,
 * numbers, true / false / null — or `this` / `event` (answered as `{ref: 'this'}` / `{ref: 'event'}`). Answers
 * `{name, args}`, or null for any other shape (it is not run).
 */
/* exported queueInlineCall -- used by media/queueEditor/main.js and the tests */
function queueInlineCall(code) {
  var s = String(code || '').trim().replace(/^(?:event\.(?:stopPropagation|preventDefault)\(\)\s*;\s*)+/, '');
  var m = /^([A-Za-z_$][\w$]*)\(([\s\S]*)\)\s*;?$/.exec(s);
  if (!m) { return null; }
  var rest = m[2].trim();
  var args = [];
  while (rest.length) {
    var lit;
    if ((lit = /^'((?:[^'\\]|\\.)*)'/.exec(rest)) || (lit = /^"((?:[^"\\]|\\.)*)"/.exec(rest))) {
      args.push(lit[1].replace(/\\(.)/g, '$1'));
    } else if ((lit = /^-?\d+(?:\.\d+)?(?![\w$])/.exec(rest))) {
      args.push(Number(lit[0]));
    } else if ((lit = /^(true|false|null|this|event)(?![\w$])/.exec(rest))) {
      args.push(lit[1] === 'true' ? true : lit[1] === 'false' ? false : lit[1] === 'null' ? null : { ref: lit[1] });
    } else {
      return null;
    }
    rest = rest.slice(lit[0].length).trim();
    if (!rest.length) { break; }
    if (rest.charAt(0) !== ',') { return null; }
    rest = rest.slice(1).trim();
    if (!rest.length) { return null; }
  }
  return { name: m[1], args: args };
}

/** The rank of a parked item (`waiting`, `retry`, `error`) in a run that sends: after the sending item, before pending. */
var PARKED_BEHIND_SENDING_RANK = 5.5;

/**
 * The rank each item is listed by in its run's list (rmcfollow13): statusSortRank, except that an item placed in front
 * of a held item runs first (-1, aheadOfHeldIds), that a pending item behind its run's first held item ranks with the
 * held items (0: the pending and held items are listed in their queue order, the order they run in; rmcfollow17) and
 * that the parked items of a run with a sending (or chat) item stand after it (PARKED_BEHIND_SENDING_RANK). `items` are the queue's (any runs); answers the rank function. The
 * extension's twin is utils/todoQueueMarks.ts `queueDisplayRank` (QM-9 holds them equal).
 */
function queueDisplayRankFn(items) {
  var runOf = function(i) { return (i.processRun && i.processRun.run) || i.run || 'default'; };
  var ahead = aheadOfHeldIds(items);
  var sendingRuns = {};
  var heldRuns = {};
  var behindHeld = {};
  for (var k = 0; k < items.length; k++) {
    var st = items[k].status;
    if (st === 'sending' || st === 'chat') { sendingRuns[runOf(items[k])] = true; }
    if (st === 'todo-blocked' || st === 'decision-needed') { heldRuns[runOf(items[k])] = true; }
    if (st === 'pending' && heldRuns[runOf(items[k])]) { behindHeld[items[k].id] = true; }
  }
  return function(item) {
    if (ahead[item.id]) { return -1; }
    if (behindHeld[item.id]) { return 0; }
    var status = item.status || 'staged';
    if ((status === 'waiting' || status === 'retry' || status === 'error') && sendingRuns[runOf(item)]) { return PARKED_BEHIND_SENDING_RANK; }
    return statusSortRank(status);
  };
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
  // The status rank an item is listed by in its run (queueDisplayRankFn applies it with the run's state):
  // `decision-needed` / `todo-blocked` lead — they hold their lane, as pickLaneStarts holds it, and say why nothing
  // of it sends; `decision-needed` cannot clear on its own. Then the parked states — an exhausted `error`, a
  // backoff-parked `retry`, a limit-parked `waiting` — at the head of a run that sends nothing, so a stopped run
  // stays visibly stopped. A parked item no longer halts its run (Retry now on one item, another profile, a parked
  // profile beside a free one): in a run with a sending (or chat) item it stands after that item, in queue order
  // (queueDisplayRankFn, PARKED_BEHIND_SENDING_RANK). An `interrupted` item (held for continuation) sits just above
  // the live run: the rep that resumes first when the queue is re-armed. Then pending, staged and the sent history.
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
