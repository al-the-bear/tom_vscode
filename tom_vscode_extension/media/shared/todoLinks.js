// @ts-nocheck
/* eslint-disable no-unused-vars */
/* global vscode -- the page's handle (a classic-script global of the queue editors) */
/*
 * Todo id links (pefix6): a todo id rendered as a link opens the todo in the @TOM TODO side panel. A click posts
 * `{type: 'revealTodo', quest, id}` through the page's `vscode` handle; the page's host runs the command
 * `tomAi.todo.reveal` (src/services/todoReveal.ts). `quest` empty: the window's quest.
 *
 * Loaded by every page that shows todo ids: the Prompt Queue editor, the Q and A editor, USER NOTIFICATIONS. Classic script: its functions are globals.
 */

/** Escape for HTML text and attributes. */
function todoLinkEsc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * A todo id as a link: `id` of `quest` ('' = the window's quest), shown as `label` (default the id). The id may be
 * written `<quest>/<id>`, which names its quest.
 */
function todoLinkHtml(id, quest, label) {
  var raw = String(id || '').trim();
  if (!raw) { return todoLinkEsc(label || ''); }
  var q = String(quest || '').trim();
  var slash = raw.indexOf('/');
  if (slash > 0) { q = raw.substring(0, slash); raw = raw.substring(slash + 1); }
  var shown = label != null && label !== '' ? String(label) : (String(id).trim());
  return '<a href="#" class="todo-id-link" data-todo-link="' + todoLinkEsc(raw) + '" data-todo-link-quest="' + todoLinkEsc(q) + '"'
    + ' title="' + todoLinkEsc('Open todo ' + (q ? q + '/' : '') + raw + ' in the @TOM TODO panel') + '">' + todoLinkEsc(shown) + '</a>';
}

/**
 * A list of todo references as text — `<quest>/<id> (<status>), <id> (<status>)` — with each reference linked.
 * A bare id is of `quest`.
 */
function todoLinkRefsHtml(text, quest) {
  var s = String(text || '');
  return s.split(/(,\s*)/).map(function(part) {
    var m = /^([A-Za-z0-9_äñößü.\-]+(?:\/[A-Za-z0-9_äñößü.\-]+)?)(\s*\(.*\))?$/.exec(part);
    if (!m || /^,/.test(part)) { return todoLinkEsc(part); }
    return todoLinkHtml(m[1], quest, m[1]) + todoLinkEsc(m[2] || '');
  }).join('');
}

/** A page that keeps its `vscode` handle in its own scope gives it to the links (acquireVsCodeApi runs once). */
function todoLinkApi(api) { window.__todoLinkApi = api; }

/** The click: post `revealTodo` to the host (one delegated handler for every link of the page). */
document.addEventListener('click', function(e) {
  var a = e.target && e.target.closest ? e.target.closest('[data-todo-link]') : null;
  if (!a) { return; }
  e.preventDefault();
  e.stopPropagation();
  // The page's handle: registered by a page that keeps it inside its own scope (todoLinkApi), else the global `vscode`.
  var api = window.__todoLinkApi || ((typeof vscode !== 'undefined' && vscode) ? vscode : null);
  if (!api || typeof api.postMessage !== 'function') { return; }
  api.postMessage({ type: 'revealTodo', quest: a.getAttribute('data-todo-link-quest') || '', id: a.getAttribute('data-todo-link') || '' });
}, true);
