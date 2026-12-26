// @ts-nocheck
// @TOM INFO › USER NOTIFICATIONS — everything directed at the user, from every
// window on this machine. Host: src/handlers/userNotifications-handler.ts posts
// {type: 'state', rows, open, thisWindow} whenever the shared log or the
// dismissed set changes. One row per event: what waits for the user first, then
// the rest, each newest first (utils/userNotifications.ts); the header bar stays
// at the top while the list scrolls (style.css, sticky). An open ask shows how
// long it waits. A click opens the details; Dismiss (row) and Dismiss answered
// (bar) post back; Answer (an open ask, a todo waiting for decisions) posts answer, Continue queue (an answered
// decision whose todo held a queue) posts continueQueue; a click on an open ask of this window posts openAsk; a click on
// an answer (tomAi_answerUser) posts openAnswer.
// Answered in the row (vscimpb182): an open question or picker (`row.ask`) shows the queue editor's ask panel
// (media/shared/queueEntryRenderFunctions.js renderItemAsks) in its details, and its Send / choices / Give me more
// details / prompts post answerInline {id, response} — the message the user-input panel posts. A todo's decisions
// (`row.decisions`, every one with its answer so far) show a field each (option letters as buttons) and the Q and A
// editor's buttons: Reset todo / Answer done posts decisionsDone {id, answers}, Save answerDecisions {id, answers},
// Skip skipDecisions {id}, Delete todo deleteDecisionTodo {id}.
// The shared renderers' onclick attributes do not run under the view's CSP: their buttons are handled here.
// The read marker (remote_control part-notifications): a row not seen before carries `unread` (marked new until the page
// leaves the front), the bar counts them. On the remote (`state.remote`, the phone) the rows are full width with
// touch-sized buttons, the row icon is plain (no window to bring to the front), the release explorer is left out, and
// `state.openRow` (`?row=<event id>`) opens that row unfolded once; Answer, the Q&A links and the todo links navigate to
// the remote pages (the bridge maps the messages).
/* global acquireVsCodeApi, windowFrontIconHtml, todoLinkApi, todoLinkHtml, renderItemAsks, escapeJsSingleQuoted, waitUiState, askToggleChoice, askChoiceAct, askSend, askPickSend, askDraft, askPickToggle -- media/shared/queueEntryUtils.js, queueEntryRenderFunctions.js */
(function () {
    var vscode = acquireVsCodeApi();
    // The entries' window-front icons post through this page's handle (media/shared/windowFront.js).
    window.windowFrontPost = function (m) { vscode.postMessage(m); };
    // Todo id links (media/shared/todoLinks.js) post through this page's handle.
    if (typeof todoLinkApi === 'function') { todoLinkApi(vscode); }
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var bar = document.getElementById('bar');
    var list = document.getElementById('list');
    /** Opened details, by row id, kept across refreshes. */
    var expanded = {};
    /** What the user typed into a row's decision fields: decDrafts[rowId][index], kept across refreshes. */
    var decDrafts = {};
    // The shared ask panel answers through these globals (askPost → postItemAsk; a selection → render).
    window.postItemAsk = function (rowId, _askId, response) { vscode.postMessage({ type: 'answerInline', id: rowId, response: response }); };
    window.render = function () { renderList(); };
    var state = null;
    /** The row the page's URL named, once unfolded. */
    var openedRow = null;

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function time(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) { return ''; }
        var pad = function (n) { return (n < 10 ? '0' : '') + n; };
        var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
        return d.toDateString() === new Date().toDateString() ? hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
    }
    function since(iso) {
        var ms = Date.now() - new Date(iso).getTime();
        var min = Math.max(0, Math.floor(ms / 60000));
        if (min < 60) { return min + ' min'; }
        var h = Math.floor(min / 60);
        if (h < 24) { return h + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : ''); }
        return Math.floor(h / 24) + ' d' + (h % 24 ? ' ' + (h % 24) + ' h' : '');
    }
    function stateBadge(r) {
        if (r.state === 'open') { return '<span class="state state-open" title="Waiting for your answer">open · ' + esc(since(r.at)) + '</span>'; }
        if (r.state === 'answered') { return '<span class="state state-answered" title="' + esc(r.outcome || 'answered') + '">' + (r.todo ? 'decided' : 'answered') + '</span>'; }
        return '';
    }

    function renderBar() {
        var answered = state.rows.filter(function (r) { return r.state !== 'open'; }).length;
        // The Q&A page's new entries of the window's quest: a link that opens the page on that tab.
        var qa = state.qa || {};
        var qaLink = function (tab, n, label) {
            return n ? '<a href="#" class="qa-new" data-qa="' + tab + '" title="Open the Q&A page">' + n + ' new ' + label + (n === 1 ? '' : 's') + '</a>' : '';
        };
        var qaLinks = qaLink('questions', qa.questions, 'question') + qaLink('answers', qa.answers, 'answer') + qaLink('decisions', qa.decisions, 'decision')
            + (qa.suggested ? '<a href="#" class="qa-new" data-qa="suggested" title="Open the Q&amp;A page on the suggested todos">' + qa.suggested + ' suggested todo' + (qa.suggested === 1 ? '' : 's') + '</a>' : '')
            + (qa.attention ? '<a href="#" class="qa-new" data-qa="attention" title="Open the Q&amp;A page on Needs attention">' + qa.attention + ' new item' + (qa.attention === 1 ? '' : 's') + ' needing you</a>' : '');
        bar.innerHTML = '<span class="summary">' + (state.open ? '<b>' + state.open + ' waiting for you</b>' : '<span class="muted">Nothing waits for you</span>') + '</span>'
            + (state.unread ? '<span class="unread-count" title="Not seen before on a notifications page in front">' + state.unread + ' new</span>' : '')
            + (qaLinks ? '<span class="qa">Q&amp;A: ' + qaLinks + '</span>' : '')
            + '<span class="grow"></span>'
            + (answered ? '<button class="icon" data-action="dismissAnswered" title="Dismiss every answered ask and every notice (they stay in NOTIFICATIONS)"><span class="codicon codicon-clear-all"></span></button>' : '');
    }

    function renderList() {
        if (!state.rows.length) {
            list.innerHTML = '<div class="muted">Nothing directed at you on this machine yet.</div>';
            return;
        }
        list.innerHTML = state.rows.map(function (r) {
            var mine = r.windowId === state.thisWindow;
            var details = expanded[r.id]
                ? '<div class="details"><div class="details-text">' + esc(r.details.join('\n')) + '</div>'
                    + (r.ask ? renderInlineAsk(r) : '')
                    + (r.decisions && r.decisions.length ? renderDecisions(r) : '')
                    + (r.state === 'open' && !mine && r.key && !r.ask ? '<div class="actions muted">From another window (' + esc(r.quest || r.windowId) + '): ' + (r.kind === 'mdBrowser' ? 'Answer brings that window and the document to the front.' : 'Answer shows it here.') + '</div>' : '')
                    + '</div>'
                : '';
            // Answer: an open ask (of any window) or a todo waiting for decisions; Continue: the queue an answered decision held.
            var canAnswer = r.state === 'open' && (r.key || r.todo);
            var answerBtn = canAnswer
                ? '<button class="row-action" data-answer="' + esc(r.id) + '" title="' + esc(r.todo
                    ? 'Answer the decisions of todo ' + r.todo.quest + '/' + r.todo.id + ' in the @TOM TODO panel (switched to its quest)'
                    : (mine ? 'Answer it (where it waits in this window)' : 'Answer it here: the ask is shown in this window, the answer goes to ' + (r.quest || r.windowId))) + '">Answer</button>'
                : '';
            var continueBtn = r.state !== 'open' && r.continueQueue
                ? '<button class="row-action" data-continue="' + esc(r.id) + '" title="' + esc('The decisions are answered: continue run ' + r.continueQueue.run + ' of ' + (r.quest || r.continueQueue.windowId) + ', whose queue waited for them') + '">Continue queue</button>'
                : '';
            // A checkpoint of the queue (a wait-user control item, vscimpb188): Continue lets its run go on.
            if (r.state === 'open' && r.continueCheckpoint) {
                continueBtn = '<button class="row-action" data-checkpoint="' + esc(r.id) + '" title="' + esc('Pass the checkpoint: run ' + r.run + ' of ' + (r.quest || r.continueCheckpoint.windowId) + ' goes on') + '">Continue</button>';
            }
            // On the remote the icon is plain: no window of the phone to bring to the front.
            var icon = state.remote
                ? '<span class="codicon codicon-' + esc(r.icon) + ' type-' + esc(r.type) + '"></span>'
                : windowFrontIconHtml({ icon: r.icon, iconClass: 'type-' + r.type, windowId: r.frontWindow || r.windowId, thisWindow: state.thisWindow, frontable: state.frontable || [], label: r.quest });
            return '<div class="row ' + esc(r.state) + (r.unread ? ' unread' : '') + '" data-id="' + esc(r.id) + '">'
                // The icon brings the row's window to the front (vscimpb172); the text opens the details.
                + '<div class="row-line">' + icon
                + '<span class="title" title="' + esc(r.title) + '">' + esc(r.title) + '</span>'
                + (r.unread ? '<span class="new-badge" title="Not seen before">new</span>' : '')
                + stateBadge(r)
                + answerBtn + continueBtn
                // A row about a release opens it in the RELEASE EXPLORER (10_cex4).
                + (r.release && !state.remote ? '<button class="row-action" data-release-explorer="' + esc(r.release.release) + '" data-release-quest="' + esc(r.release.quest) + '" title="Open ' + esc(r.release.release) + ' in the RELEASE EXPLORER">Release explorer</button>' : '')
                + '<button class="icon dismiss" data-dismiss="' + esc(r.id) + '" title="Dismiss (it stays in NOTIFICATIONS)"><span class="codicon codicon-close"></span></button></div>'
                + '<div class="row-meta"><span>' + esc(time(r.at)) + '</span><span>' + esc(r.quest || r.windowId) + (mine ? ' (this window)' : '') + '</span><span>run ' + esc(r.run) + '</span>'
                + (r.kind ? '<span>' + esc(r.kind) + '</span>' : '')
                // The todo the row is about links to the @TOM TODO panel (pefix6).
                + (r.todo && r.todo.id && typeof todoLinkHtml === 'function' ? '<span class="row-todo">todo ' + todoLinkHtml(r.todo.id, r.todo.quest || '', (r.todo.quest ? r.todo.quest + '/' : '') + r.todo.id) + '</span>' : '')
                + '</div>'
                + details
                + '</div>';
        }).join('');
    }

    /** An open question or picker, answered here: the queue editor's ask panel for the row. */
    function renderInlineAsk(r) {
        if (typeof renderItemAsks !== 'function') { return ''; }
        return '<div class="inline-ask">' + renderItemAsks({ id: r.id, status: 'sending', askViews: [r.ask] }, escapeJsSingleQuoted(String(r.id))) + '</div>';
    }

    /**
     * A todo's decisions, answered here as in the Q and A editor's Decisions tab: every decision with its question, its
     * option letters and a field holding the user's draft, else its answer so far; then that tab's buttons — Reset todo
     * / Answer done (the fields written, then the todo leaves decision-needed), Save (the fields written only), Skip,
     * Delete todo.
     */
    function renderDecisions(r) {
        var drafts = decDrafts[r.id] || {};
        // A draft the todo holds now is written: the field shows the todo's answer again.
        r.decisions.forEach(function (d) {
            if (drafts[d.index] !== undefined && String(drafts[d.index]).trim() === String(d.answer || '').trim()) { delete drafts[d.index]; }
        });
        return '<div class="inline-decisions" data-row="' + esc(r.id) + '">' + r.decisions.map(function (d) {
            return '<div class="decision" data-dec="' + d.index + '"><div class="dec-summary"><b>' + esc(d.summary) + '</b></div>'
                + (d.question && d.question !== d.summary ? '<div class="dec-question">' + esc(d.question) + '</div>' : '')
                + (d.options.length ? '<div class="dec-options">' + d.options.map(function (o) {
                    return '<button class="row-action" data-dec-option="' + esc(o) + '" data-dec-index="' + d.index + '">(' + esc(o) + ')</button>';
                }).join(' ') + '</div>' : '')
                + '<textarea class="dec-text" data-dec-index="' + d.index + '" rows="2" placeholder="Your decision">' + esc(drafts[d.index] !== undefined ? drafts[d.index] : (d.answer || '')) + '</textarea></div>';
        }).join('') + '<div class="dec-bar">'
            + '<button class="row-action primary" data-dec-done="' + esc(r.id) + '" title="Write the answers into the todo and take it out of decision-needed (not-started, a group: group), as the Q and A editor does">Reset todo / Answer done</button>'
            + '<button class="row-action" data-dec-send="' + esc(r.id) + '" title="Write the answers into the todo; it stays decision-needed">Save</button>'
            + '<button class="row-action" data-dec-skip="' + esc(r.id) + '" title="Leave the todo as it is and dismiss this row; the Q and A editor skips it too until the queue stops at it">Skip</button>'
            + '<button class="row-action" data-dec-delete="' + esc(r.id) + '" title="Delete the todo (asks first; it moves to the -deleted file, from where it can be restored)">Delete todo</button>'
            + '</div></div>';
    }

    /** The answers in a decision row's fields: index → text, the empty ones left out. */
    function fieldAnswers(rowEl) {
        var answers = {};
        Array.prototype.forEach.call(rowEl.querySelectorAll('.inline-decisions textarea.dec-text'), function (a) {
            if (String(a.value).trim()) { answers[a.getAttribute('data-dec-index')] = a.value; }
        });
        return answers;
    }

    /** A click inside a row's inline form (the shared ask panel's buttons, the decision buttons). Answers whether it was one. */
    function inlineClick(ev) {
        var rowEl = ev.target.closest('.row');
        var rowId = rowEl && rowEl.getAttribute('data-id');
        var askEl = ev.target.closest('.item-ask');
        if (askEl) {
            var askId = askEl.getAttribute('data-ask');
            var choice = ev.target.closest('[data-ask-choice]');
            if (choice) {
                var view = waitUiState('__askViews')[askId];
                var c = view && (view.data.choices || []).filter(function (x) { return x.id === choice.getAttribute('data-ask-choice'); })[0];
                if (c && c.kind === 'answer') { askToggleChoice(askId, Number(choice.getAttribute('data-question')), c.id); } else if (c) { askChoiceAct(rowId, askId, c.id); }
                return true;
            }
            var prompt = ev.target.closest('[data-ask-prompt]');
            if (prompt) { askSend(rowId, askId, Number(prompt.getAttribute('data-ask-prompt'))); return true; }
            var action = ev.target.closest('[data-ask-action]');
            if (action) {
                var what = action.getAttribute('data-ask-action');
                if (what === 'send') { askSend(rowId, askId); }
                else if (what === 'details') { askSend(rowId, askId, 'details'); }
                else if (what === 'choose' || what === 'dismiss') { askPickSend(rowId, askId, what === 'dismiss'); }
                else if (what === 'open') { vscode.postMessage({ type: 'answer', id: rowId }); }
                return true;
            }
            return !!ev.target.closest('input, textarea, label');
        }
        var opt = ev.target.closest('[data-dec-option]');
        if (opt) {
            var idx = opt.getAttribute('data-dec-index');
            var area = rowEl.querySelector('textarea[data-dec-index="' + idx + '"]');
            var rest = area.value.replace(/^\s*\([a-z]\)\s*/i, '');
            area.value = '(' + opt.getAttribute('data-dec-option') + ')' + (rest ? ' ' + rest : ' ');
            (decDrafts[rowId] = decDrafts[rowId] || {})[idx] = area.value;
            area.focus();
            return true;
        }
        var send = ev.target.closest('[data-dec-send], [data-dec-done]');
        if (send) {
            var answers = fieldAnswers(rowEl);
            var done = send.hasAttribute('data-dec-done');
            if (!done && !Object.keys(answers).length) { return true; }
            // The drafts stay until the todo holds them (a refresh before the write keeps what was typed).
            vscode.postMessage({ type: done ? 'decisionsDone' : 'answerDecisions', id: rowId, answers: answers });
            return true;
        }
        var skip = ev.target.closest('[data-dec-skip]');
        if (skip) { vscode.postMessage({ type: 'skipDecisions', id: rowId }); return true; }
        var del = ev.target.closest('[data-dec-delete]');
        if (del) { vscode.postMessage({ type: 'deleteDecisionTodo', id: rowId }); return true; }
        return !!ev.target.closest('.inline-decisions');
    }

    function render() {
        if (!state) { return; }
        renderBar();
        renderList();
    }

    bar.addEventListener('click', function (ev) {
        var qaLink = ev.target.closest('[data-qa]');
        if (qaLink) { ev.preventDefault(); vscode.postMessage({ type: 'openQa', tab: qaLink.getAttribute('data-qa') }); return; }
        var btn = ev.target.closest('button');
        if (btn && btn.getAttribute('data-action') === 'dismissAnswered') { vscode.postMessage({ type: 'dismissAnswered' }); }
    });

    list.addEventListener('click', function (ev) {
        var dismiss = ev.target.closest('[data-dismiss]');
        if (dismiss) { vscode.postMessage({ type: 'dismiss', id: dismiss.getAttribute('data-dismiss') }); return; }
        var explorer = ev.target.closest('[data-release-explorer]');
        if (explorer) { vscode.postMessage({ type: 'openReleaseExplorer', release: explorer.getAttribute('data-release-explorer'), quest: explorer.getAttribute('data-release-quest') }); return; }
        var answer = ev.target.closest('[data-answer]');
        if (answer) { vscode.postMessage({ type: 'answer', id: answer.getAttribute('data-answer') }); return; }
        var cont = ev.target.closest('[data-continue]');
        if (cont) { vscode.postMessage({ type: 'continueQueue', id: cont.getAttribute('data-continue') }); return; }
        var checkpoint = ev.target.closest('[data-checkpoint]');
        if (checkpoint) { vscode.postMessage({ type: 'continueCheckpoint', id: checkpoint.getAttribute('data-checkpoint') }); return; }
        if (inlineClick(ev)) { return; }
        // Text in the details (to copy) does not close them.
        if (ev.target.closest('.inline-ask, .inline-decisions')) { return; }
        var row = ev.target.closest('.row');
        if (!row) { return; }
        var id = row.getAttribute('data-id');
        expanded[id] = !expanded[id];
        renderList();
        // An open ask of this window opens where it is answered (the user-input panel, the MD Browser).
        var r = state.rows.filter(function (x) { return x.id === id; })[0];
        // One answered in the row (r.ask) stays here.
        if (r && expanded[id] && r.state === 'open' && r.key && !r.ask && r.windowId === state.thisWindow) { vscode.postMessage({ type: 'openAsk', id: id }); }
        // An answer opens in the Q&A page.
        if (r && expanded[id] && r.type === 'answer' && r.key) { vscode.postMessage({ type: 'openAnswer', id: id }); }
        // A suggested todo (sugtodos1) opens the Q&A page's Suggested todos tab.
        if (r && expanded[id] && r.type === 'todoSuggested') { vscode.postMessage({ type: 'openQa', tab: 'suggested' }); }
        // A Needs-attention item (needattn1) opens the Q&A page's Needs attention tab.
        // A waiting one (needattn4) is a question: it opens the Questions tab.
        if (r && expanded[id] && r.type === 'attention') { vscode.postMessage({ type: 'openQa', tab: r.kind === 'attention-wait' ? 'questions' : 'attention' }); }
    });

    // Typing in a row's inline form: the shared ask panel's drafts and the picker's toggles, the decision drafts.
    list.addEventListener('input', function (ev) {
        var t = ev.target;
        var askEl = t.closest('.item-ask');
        if (askEl && (t.classList.contains('item-ask-text') || t.classList.contains('item-ask-other'))) { askDraft(askEl.getAttribute('data-ask'), t.value); return; }
        var idx = t.getAttribute('data-dec-index');
        var rowEl = t.closest('.row');
        if (idx !== null && rowEl && t.tagName === 'TEXTAREA') { var rid = rowEl.getAttribute('data-id'); (decDrafts[rid] = decDrafts[rid] || {})[idx] = t.value; }
    });
    list.addEventListener('change', function (ev) {
        var t = ev.target;
        var askEl = t.closest('.item-ask');
        if (askEl && t.hasAttribute('data-ask-pick')) { askPickToggle(askEl.getAttribute('data-ask'), Number(t.getAttribute('data-ask-pick')), t.type === 'checkbox', t.checked); }
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state') {
            state = msg;
            document.body.classList.toggle('remote', !!state.remote);
            // The row the URL named (`?row`): unfolded once.
            if (state.openRow && openedRow !== state.openRow) { openedRow = state.openRow; expanded[state.openRow] = true; }
            render();
        }
    });
    // How long an ask waits moves on by itself.
    setInterval(function () { if (state && state.open) { renderList(); } }, 30000);
    vscode.postMessage({ type: 'ready' });
})();
