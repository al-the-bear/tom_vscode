// @ts-nocheck
// The Q&A editor — the Questions tab (the asks: open ones of every window
// first, answered ones from the journals and the trail, process decisions), the
// Answers tab (tomAi_answerUser, unread first) and the Decisions tab (the
// todos' decisions). A search narrows the Questions and Answers lists (posts
// search {query}). An open question or picker shows the queue editor's ask panel
// (media/shared/queueEntryRenderFunctions.js renderItemAsks); its Send, choices,
// Give me more details, prompts, Choose and Dismiss post answerAsk {key,
// response}; an open MD Browser ask has Show document (posts showAsk {key}). The
// shared renderers' onclick attributes do not run under the page's CSP: their
// buttons are handled here by their data attributes.
// Host: src/handlers/qaPanel-handler.ts posts {type: 'state', tab, filter,
// currentQuest, allQuests, quests, counts, questions, selected, decisions,
// total, unread, limit} whenever something changes. The tabs post tab; the
// filter posts filter; the list posts select (key); a stored answer's
// suggested todo posts addTodo, a suggested prompt copyPrompt, its own buttons
// delete / markUnread, the bar deleteRead / deleteAll; an open decision posts
// answerDecision {key, answer}. Every answer given shows its question blocks
// (options as buttons, the agent's answer marked, a text field each) and the
// user's words; Send prompt and Give me more details post answerPrompt
// {kind: 'send' | 'details', key, picks: {<block id>: {letter, text}}, userText}.
/* global acquireVsCodeApi, renderItemAsks, escapeJsSingleQuoted, waitUiState, askToggleChoice, askChoiceAct, askSend, askPickSend, askDraft, askPickToggle -- media/shared/queueEntryUtils.js, queueEntryRenderFunctions.js */
(function () {
    var vscode = acquireVsCodeApi();
    var INIT = window.__INIT__ || {};
    if (INIT.codiconsUri) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = INIT.codiconsUri;
        document.head.appendChild(link);
    }
    var tabs = document.getElementById('tabs');
    var filterBox = document.getElementById('filter');
    var pageQuestions = document.getElementById('page-questions');
    var pageDecisions = document.getElementById('page-decisions');
    var bar = document.getElementById('bar');
    var list = document.getElementById('list');
    var detail = document.getElementById('detail');
    /** The todo records shown, by `<answer id>|<index>`, kept across refreshes. */
    var expanded = {};
    /** What the user typed into an open decision, by its key, kept across refreshes. */
    var drafts = {};
    /** An answer's picks per question block, by the answer's key: {<block id>: {letter, text}}, kept across refreshes. */
    var picks = {};
    /** The user's words under an answer, by the answer's key. */
    var words = {};
    var state = null;

    function esc(text) {
        return String(text === null || text === undefined ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function time(iso) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) { return String(iso); }
        var d = new Date(iso);
        if (isNaN(d.getTime())) { return ''; }
        var pad = function (n) { return (n < 10 ? '0' : '') + n; };
        var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
        return d.toDateString() === new Date().toDateString() ? hm : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hm;
    }
    function hostLabel(host) { return host ? host : 'unknown host'; }
    var KIND_ICON = { question: 'question', answerGiven: 'comment', decision: 'git-merge' };
    var KIND_LABEL = { question: 'Question', answerGiven: 'Answer given', decision: 'Process decision' };
    // The shared ask panel answers through these globals (askPost → postItemAsk; a selection → render).
    window.postItemAsk = function (key, _askId, response) { vscode.postMessage({ type: 'answerAsk', key: key, response: response }); };
    window.render = function () { renderDetail(); };
    /** The list of the shown tab. */
    function tabRows() { return (state.tab === 'answers' ? state.answers : state.questions) || []; }

    function renderTabs() {
        var c = state.counts || {};
        var tab = function (id, label, n) {
            return '<button class="tab' + (state.tab === id ? ' active' : '') + '" data-tab="' + id + '">' + label
                + (n ? ' <span class="count" data-count="' + id + '">' + n + ' new</span>' : '') + '</button>';
        };
        tabs.innerHTML = tab('questions', 'Questions', c.questions) + tab('answers', 'Answers', c.answers) + tab('decisions', 'Decisions', c.decisions);
    }

    function renderFilter() {
        var f = state.filter || { scope: 'current', selected: [] };
        var opt = function (v, label) { return '<option value="' + v + '"' + (f.scope === v ? ' selected' : '') + '>' + label + '</option>'; };
        var html = '<label>Quests <select id="scope">'
            + opt('current', 'Current quest' + (state.currentQuest ? ' (' + esc(state.currentQuest) + ')' : ''))
            + opt('workspace', 'The workspace\'s quests')
            + opt('all', 'All quests')
            + opt('selected', 'Selected quests')
            + '</select></label>';
        if (f.scope === 'selected') {
            html += '<div class="quest-picks">' + (state.allQuests || []).map(function (q) {
                return '<label class="pick"><input type="checkbox" data-quest="' + esc(q) + '"' + (f.selected.indexOf(q) >= 0 ? ' checked' : '') + '> ' + esc(q) + '</label>';
            }).join('') + '</div>';
        } else {
            html += '<span class="muted shown">' + esc((state.quests || []).join(', ') || 'no quest') + '</span>';
        }
        filterBox.innerHTML = html;
    }

    function renderBar() {
        var rows = tabRows();
        var open = rows.filter(function (r) { return r.open; }).length;
        bar.innerHTML = '<span>' + rows.length + ' entr' + (rows.length === 1 ? 'y' : 'ies') + (open ? ' · <b>' + open + ' open</b>' : '')
            + (state.unread ? ' · <b>' + state.unread + ' unread</b> stored' : '') + '</span>'
            + '<span class="grow"></span>'
            + '<button class="icon" data-action="deleteRead" title="Delete the stored answers you have read (the journals keep them)"><span class="codicon codicon-clear-all"></span></button>'
            + '<button class="icon" data-action="deleteAll" title="Delete all stored answers (asks first; the journals keep them)"><span class="codicon codicon-trash"></span></button>';
    }

    function renderList() {
        var rows = tabRows();
        if (!rows.length) {
            list.innerHTML = '<div class="muted">' + (state.search ? 'Nothing matches the search' : state.tab === 'answers' ? 'No answers yet' : 'No questions or process decisions yet') + ' for ' + esc((state.quests || []).join(', ') || 'this filter') + '.</div>';
            return;
        }
        var sel = state.selected ? state.selected.key : '';
        list.innerHTML = rows.map(function (r) {
            return '<div class="item kind-' + esc(r.kind) + (r.isNew ? ' new' : '') + (r.unread ? ' unread' : '') + (r.key === sel ? ' selected' : '') + '" data-key="' + esc(r.key) + '">'
                + '<div class="title" title="' + esc(r.title) + '"><span class="codicon codicon-' + (KIND_ICON[r.kind] || 'circle') + '"></span> ' + esc(r.title) + '</div>'
                + '<div class="meta"><span>' + esc(time(r.time)) + '</span><span class="host">' + esc(hostLabel(r.host)) + '</span><span>' + esc(r.quest) + '</span>'
                + (r.run ? '<span>run ' + esc(r.run) + '</span>' : '')
                + (r.todo ? '<span class="todo" title="The todo its item ran">' + esc(r.todo) + '</span>' : '')
                + (r.open ? '<span class="open" title="Waiting for your answer' + (r.otherWindow ? ' in another window' : '') + '">open' + (r.otherWindow ? ' · other window' : '') + '</span>' : '')
                + (r.unanswered ? '<span class="muted" title="Never answered: its window went away">unanswered</span>' : '')
                + (r.unread ? '<span class="badge">unread</span>' : '')
                + (r.isNew ? '<span class="badge">new</span>' : '')
                + '</div></div>';
        }).join('');
    }

    function metaLine(a) {
        return '<div class="meta"><span>' + esc(KIND_LABEL[a.kind] || '') + '</span><span>' + esc(time(a.time || a.at)) + '</span>'
            + '<span class="host">' + esc(hostLabel(a.host)) + '</span><span>quest ' + esc(a.quest) + '</span>'
            + (a.run ? '<span>run ' + esc(a.run) + '</span>' : '')
            + (a.session ? '<span>session ' + esc(a.session) + '</span>' : '')
            + (a.queueItemId ? '<span>queue item ' + esc(a.queueItemId) + '</span>' : '')
            + (a.todo ? '<span>todo ' + esc(a.todo) + '</span>' : '')
            + (a.tool ? '<span>' + esc(a.tool) + '</span>' : '')
            + '<span class="grow"></span>'
            + (a.stored
                ? '<button class="icon" data-action="markUnread" title="Mark as unread"><span class="codicon codicon-mail"></span></button>'
                + '<button class="icon" data-action="delete" title="Delete from this machine\'s answer store (the journal keeps it)"><span class="codicon codicon-trash"></span></button>'
                : '')
            + '</div>';
    }

    function renderQuestion(a) {
        var html = '<h1 class="title">' + esc(a.title || 'Question') + '</h1>' + metaLine(a);
        if (a.live) {
            // Open now: answered right here (a question or picker), or shown where it waits (an MD Browser ask).
            html += '<div class="live-where">Open in ' + esc(a.live.where) + '.</div>';
            if (a.ask && typeof renderItemAsks === 'function') {
                return html + '<div class="inline-ask">' + renderItemAsks({ id: a.key, status: 'sending', askViews: [a.ask] }, escapeJsSingleQuoted(String(a.key))) + '</div>';
            }
            return html + '<div class="question">' + esc(a.mdFile || '') + '</div>'
                + '<div class="answer-actions"><div class="buttons"><button class="btn" data-action="showAsk" title="' + esc(a.live.mine ? 'Bring the document forward in the MD Browser' : 'Bring that window and the document to the front') + '">Show document</button></div></div>';
        }
        (a.questions || []).forEach(function (q, i) {
            html += '<div class="question"><b>' + (i + 1) + '.</b> ' + esc(q) + '</div>';
        });
        if (a.choices && a.choices.length) {
            html += '<div class="choices">Choices: ' + a.choices.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join(' ') + '</div>';
        }
        if (a.reply) {
            html += '<h2 class="section">Answer</h2><div class="meta"><span>' + esc(time(a.reply.time)) + '</span>'
                + (a.reply.source ? '<span>via ' + esc(a.reply.source) + '</span>' : '')
                + (a.reply.host ? '<span class="host">' + esc(a.reply.host) + '</span>' : '') + '</div>'
                + '<div class="reply">' + esc(a.reply.text) + '</div>';
            // Answered: revise it — a prompt into its run with your choice and words, or more details.
            html += renderAnswerActions(a);
        } else {
            html += '<h2 class="section">Answer</h2><div class="muted open">Not answered (its window went away).</div>';
        }
        return html;
    }

    function renderAnswerGiven(a) {
        var html = '<h1 class="title">' + esc(a.title) + '</h1>' + metaLine(a)
            + (a.question ? '<div class="question">' + esc(a.question) + '</div>' : '')
            // Rendered by the host (renderQuestLogMarkdown): escaped Markdown, no script.
            + '<div class="answer">' + a.answerHtml + '</div>'
            + renderBlocks(a) + renderAnswerActions(a);
        if (a.todos && a.todos.length) {
            html += '<h2 class="section">Suggested todos</h2>' + a.todos.map(function (t, i) {
                var key = a.id + '|' + i;
                return '<div class="card" data-todo="' + i + '"><div class="card-head">'
                    + '<span class="name"><span class="id">' + esc(t.id) + '</span>' + (t.title ? ' — ' + esc(t.title) : '') + ' <span class="muted">· ' + esc(t.quest) + (t.file ? ' / ' + esc(t.file) : '') + '</span></span>'
                    + '<button class="btn secondary" data-action="toggleRecord" data-index="' + i + '">' + (expanded[key] ? 'Hide record' : 'Show record') + '</button>'
                    + (t.addedId
                        ? '<span class="added"><span class="codicon codicon-check"></span> added as ' + esc(t.addedId) + '</span>'
                        : '<button class="btn" data-action="addTodo" data-index="' + i + '">Add todo</button>')
                    + '</div>' + (expanded[key] ? '<pre>' + esc(t.record) + '</pre>' : '') + '</div>';
            }).join('');
        } else if (a.todoLabels && a.todoLabels.length) {
            html += '<h2 class="section">Suggested todos</h2><div class="muted">Stored on the host that gave the answer:</div>'
                + a.todoLabels.map(function (l) { return '<div class="card">' + esc(l) + '</div>'; }).join('');
        }
        if (a.prompts && a.prompts.length) {
            html += '<h2 class="section">Suggested prompts</h2>' + a.prompts.map(function (p, i) {
                return '<div class="card" data-prompt="' + i + '"><div class="card-head"><span class="name">' + esc(p.label) + '</span>'
                    + '<button class="btn" data-action="copyPrompt" data-index="' + i + '" title="Copy the prompt; queue it from the chat panel">Copy</button></div>'
                    + '<pre>' + esc(p.text) + '</pre></div>';
            }).join('');
        } else if (a.promptLabels && a.promptLabels.length) {
            html += '<h2 class="section">Suggested prompts</h2><div class="muted">Stored on the host that gave the answer:</div>'
                + a.promptLabels.map(function (l) { return '<div class="card">' + esc(l) + '</div>'; }).join('');
        }
        return html;
    }

    /** The question blocks of an answer: the options as buttons (the agent's marked, the user's pick selected), a text field each. */
    function renderBlocks(a) {
        var blocks = a.blocks || [];
        if (!blocks.length) { return ''; }
        var mine = picks[a.key] || {};
        return '<h2 class="section">Decisions in this answer</h2>' + blocks.map(function (b) {
            var pick = mine[b.id] || {};
            var chosen = pick.letter || b.letter;
            return '<div class="qblock" data-block="' + esc(b.id) + '">'
                + '<div class="qhead"><span class="id">' + esc(b.id) + '</span> <b>' + esc(b.topic) + '</b>' + (b.text ? ' — ' + esc(b.text) : '') + '</div>'
                + '<div class="options">' + (b.options || []).map(function (o) {
                    var cls = 'btn option' + (o.letter === chosen ? ' picked' : ' secondary') + (o.letter === b.letter ? ' agent' : '');
                    var title = (o.letter === b.letter ? 'The agent\'s answer' + (b.answeredBy ? ' (' + b.answeredBy + ')' : '') + '. ' : '') + o.text;
                    return '<button class="' + cls + '" data-pick="' + esc(o.letter) + '" title="' + esc(title) + '">('
                        + esc(o.letter) + ')' + (o.letter === b.recommended ? ' ★' : '') + (o.letter === b.letter ? ' <span class="tag">agent</span>' : '') + ' '
                        + esc(o.text.length > 80 ? o.text.slice(0, 77) + '…' : o.text) + '</button>';
                }).join('') + '</div>'
                + (b.answer ? '<div class="agent-answer"><span class="muted">Answer' + (b.answeredBy ? ' (' + esc(b.answeredBy) + ')' : '') + ':</span> ' + esc(b.answer) + '</div>' : '<div class="muted">Not answered in the answer.</div>')
                + '<textarea data-block-text="' + esc(b.id) + '" placeholder="Your words on ' + esc(b.id) + ' (optional)">' + esc(pick.text || '') + '</textarea>'
                + '</div>';
        }).join('');
    }

    /** Under every answer: the user's words, Send prompt, Give me more details, and the answer's suggested prompts beside them. */
    function renderAnswerActions(a) {
        var suggested = (a.prompts || []).map(function (p, i) {
            return '<button class="btn secondary" data-action="copyPrompt" data-index="' + i + '" title="Copy this suggested prompt: ' + esc(p.text) + '">' + esc(p.label) + '</button>';
        }).join('');
        return '<div class="answer-actions">'
            + '<textarea data-user-text placeholder="Your words to the agent (optional)">' + esc(words[a.key] || '') + '</textarea>'
            + '<div class="buttons">'
            + '<button class="btn" data-action="sendPrompt" title="Queue a prompt with your choices and words into the answer\'s run (template answer-tool-template)">Send prompt</button>'
            + '<button class="btn secondary" data-action="moreDetails" title="Ask the agent to explain the question or answer further and update it (template answer-more-details)">Give me more details</button>'
            + suggested
            + '</div></div>';
    }

    function renderDetail() {
        var a = state.selected;
        if (!a) { detail.innerHTML = '<div class="empty">Select an entry.</div>'; return; }
        if (a.kind === 'answerGiven') { detail.innerHTML = renderAnswerGiven(a); return; }
        if (a.kind === 'decision') {
            detail.innerHTML = '<h1 class="title">' + esc(a.title) + '</h1>' + metaLine(a) + '<div class="answer">' + a.detailsHtml + '</div>';
            return;
        }
        detail.innerHTML = renderQuestion(a);
    }

    function renderDecisions() {
        var rows = state.decisions || [];
        if (!rows.length) {
            pageDecisions.innerHTML = '<div class="empty">No todo of ' + esc((state.quests || []).join(', ') || 'this filter') + ' has decisions.</div>';
            return;
        }
        var open = rows.filter(function (d) { return d.open; }).length;
        pageDecisions.innerHTML = '<div class="dec-head">' + open + ' open · ' + (rows.length - open) + ' answered</div>' + rows.map(function (d) {
            var html = '<div class="decision' + (d.open ? ' open' : '') + (d.isNew ? ' new' : '') + '" data-key="' + esc(d.key) + '">'
                + '<div class="dec-title">' + (d.open ? '<span class="codicon codicon-question"></span> ' : '<span class="codicon codicon-check"></span> ')
                + '<b>' + esc(d.summary) + '</b>' + (d.isNew ? ' <span class="badge">new</span>' : '') + '</div>'
                + '<div class="meta"><span class="id">' + esc(d.todoId) + '</span><span>' + esc(d.todoTitle) + '</span><span>' + esc(d.quest) + '</span>'
                + '<span>' + esc(d.archived ? 'archived' : d.todoStatus) + '</span>' + (d.time ? '<span>' + esc(time(d.time)) + '</span>' : '') + '</div>'
                + (d.neededHtml ? '<div class="needed">' + d.neededHtml + '</div>' : '');
            if (d.open) {
                html += '<div class="answer-form">'
                    + (d.options && d.options.length ? '<div class="options">' + d.options.map(function (o) {
                        return '<button class="btn secondary" data-option="' + esc(o) + '">(' + esc(o) + ')</button>';
                    }).join(' ') + '</div>' : '')
                    + '<textarea data-draft="' + esc(d.key) + '" placeholder="Your decision">' + esc(drafts[d.key] || '') + '</textarea>'
                    + '<button class="btn" data-save="' + esc(d.key) + '">Save</button></div>';
            } else {
                html += '<div class="decided"><span class="muted">Decision:</span> ' + esc(d.decision || '(not decided)') + '</div>';
            }
            return html + '</div>';
        }).join('');
    }

    function render() {
        if (!state) { return; }
        if (document.activeElement !== searchEl && searchEl.value !== (state.search || '')) { searchEl.value = state.search || ''; }
        renderTabs();
        renderFilter();
        var questions = state.tab !== 'decisions';
        pageQuestions.classList.toggle('hidden', !questions);
        pageDecisions.classList.toggle('hidden', questions);
        if (questions) {
            renderBar();
            renderList();
            renderDetail();
        } else {
            renderDecisions();
        }
    }

    tabs.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button[data-tab]');
        if (btn) { vscode.postMessage({ type: 'tab', tab: btn.getAttribute('data-tab') }); }
    });

    function postFilter(scope, selected) {
        vscode.postMessage({ type: 'filter', filter: { scope: scope, selected: selected } });
    }
    // The search: one field, made once (the filter above it is drawn again with every state).
    var searchEl = document.createElement('input');
    searchEl.id = 'search';
    searchEl.type = 'search';
    searchEl.placeholder = 'Search';
    searchEl.title = 'Narrow the Questions and Answers lists (and the decisions): titles, texts, answers, quest, run, todo';
    filterBox.parentNode.appendChild(searchEl);
    var searchTimer = null;
    searchEl.addEventListener('input', function () {
        var query = searchEl.value;
        if (searchTimer) { clearTimeout(searchTimer); }
        searchTimer = setTimeout(function () { searchTimer = null; vscode.postMessage({ type: 'search', query: query }); }, 250);
    });
    filterBox.addEventListener('change', function (ev) {
        var f = state.filter || { scope: 'current', selected: [] };
        if (ev.target.id === 'scope') { postFilter(ev.target.value, f.selected || []); return; }
        var q = ev.target.getAttribute('data-quest');
        if (q === null) { return; }
        var selected = (f.selected || []).filter(function (x) { return x !== q; });
        if (ev.target.checked) { selected.push(q); }
        postFilter('selected', selected);
    });

    bar.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button[data-action]');
        if (btn) { vscode.postMessage({ type: btn.getAttribute('data-action') }); }
    });

    list.addEventListener('click', function (ev) {
        var item = ev.target.closest('.item');
        if (item) { vscode.postMessage({ type: 'select', key: item.getAttribute('data-key') }); }
    });

    /** A click in the shared ask panel of an open ask. Answers whether it was one. */
    function askPanelClick(ev) {
        var askEl = ev.target.closest('.item-ask');
        if (!askEl || !state || !state.selected) { return false; }
        var key = state.selected.key;
        var askId = askEl.getAttribute('data-ask');
        var choice = ev.target.closest('[data-ask-choice]');
        if (choice) {
            var view = waitUiState('__askViews')[askId];
            var c = view && (view.data.choices || []).filter(function (x) { return x.id === choice.getAttribute('data-ask-choice'); })[0];
            if (c && c.kind === 'answer') { askToggleChoice(askId, Number(choice.getAttribute('data-question')), c.id); } else if (c) { askChoiceAct(key, askId, c.id); }
            return true;
        }
        var prompt = ev.target.closest('[data-ask-prompt]');
        if (prompt) { askSend(key, askId, Number(prompt.getAttribute('data-ask-prompt'))); return true; }
        var act = ev.target.closest('[data-ask-action]');
        if (act) {
            var what = act.getAttribute('data-ask-action');
            if (what === 'send') { askSend(key, askId); }
            else if (what === 'details') { askSend(key, askId, 'details'); }
            else if (what === 'choose' || what === 'dismiss') { askPickSend(key, askId, what === 'dismiss'); }
            // Open question: the user-input panel (this window) — not offered for another window's here.
            return true;
        }
        return true;
    }

    detail.addEventListener('change', function (ev) {
        var t = ev.target;
        var askEl = t.closest('.item-ask');
        if (askEl && t.hasAttribute('data-ask-pick')) { askPickToggle(askEl.getAttribute('data-ask'), Number(t.getAttribute('data-ask-pick')), t.type === 'checkbox', t.checked); }
    });

    detail.addEventListener('click', function (ev) {
        if (askPanelClick(ev)) { return; }
        var pickBtn = ev.target.closest('button[data-pick]');
        if (pickBtn && state && state.selected) {
            var blockId = pickBtn.closest('.qblock').getAttribute('data-block');
            var mine = (picks[state.selected.key] = picks[state.selected.key] || {});
            var entry = (mine[blockId] = mine[blockId] || {});
            var letter = pickBtn.getAttribute('data-pick');
            if (entry.letter === letter) { delete entry.letter; } else { entry.letter = letter; }
            renderDetail();
            return;
        }
        var btn = ev.target.closest('button[data-action]');
        if (!btn || !state || !state.selected) { return; }
        var action = btn.getAttribute('data-action');
        var id = state.selected.id;
        var index = Number(btn.getAttribute('data-index'));
        if (action === 'toggleRecord') {
            expanded[id + '|' + index] = !expanded[id + '|' + index];
            renderDetail();
            return;
        }
        if (action === 'addTodo' || action === 'copyPrompt') { vscode.postMessage({ type: action, id: id, index: index }); return; }
        if (action === 'showAsk') { vscode.postMessage({ type: 'showAsk', key: state.selected.key }); return; }
        if (action === 'sendPrompt' || action === 'moreDetails') {
            var key = state.selected.key;
            vscode.postMessage({ type: 'answerPrompt', kind: action === 'sendPrompt' ? 'send' : 'details', key: key, picks: picks[key] || {}, userText: words[key] || '' });
            return;
        }
        if (action === 'delete' || action === 'markUnread') { vscode.postMessage({ type: action, id: id }); }
    });

    detail.addEventListener('input', function (ev) {
        if (!state || !state.selected) { return; }
        var askEl = ev.target.closest('.item-ask');
        if (askEl) {
            if (ev.target.classList.contains('item-ask-text') || ev.target.classList.contains('item-ask-other')) { askDraft(askEl.getAttribute('data-ask'), ev.target.value); }
            return;
        }
        var key = state.selected.key;
        if (ev.target.hasAttribute('data-user-text')) { words[key] = ev.target.value; return; }
        var blockId = ev.target.getAttribute('data-block-text');
        if (blockId !== null) {
            var mine = (picks[key] = picks[key] || {});
            (mine[blockId] = mine[blockId] || {}).text = ev.target.value;
        }
    });

    pageDecisions.addEventListener('input', function (ev) {
        var key = ev.target.getAttribute('data-draft');
        if (key !== null) { drafts[key] = ev.target.value; }
    });
    pageDecisions.addEventListener('click', function (ev) {
        var opt = ev.target.closest('button[data-option]');
        if (opt) {
            var card = opt.closest('.decision');
            var area = card && card.querySelector('textarea');
            if (!area) { return; }
            var letter = '(' + opt.getAttribute('data-option') + ')';
            var rest = area.value.replace(/^\s*\([a-z]\)\s*/i, '');
            area.value = letter + (rest ? ' ' + rest : ' ');
            drafts[card.getAttribute('data-key')] = area.value;
            area.focus();
            return;
        }
        var save = ev.target.closest('button[data-save]');
        if (save) {
            var key = save.getAttribute('data-save');
            var text = (drafts[key] || '').trim();
            if (!text) { return; }
            vscode.postMessage({ type: 'answerDecision', key: key, answer: text });
            delete drafts[key];
        }
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state') { state = msg; render(); }
    });
    vscode.postMessage({ type: 'ready' });
})();
