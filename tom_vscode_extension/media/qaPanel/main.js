// @ts-nocheck
// The Q&A editor — the Questions tab (the asks: open ones of every window
// first, answered ones from the journals and the trail, process decisions), the
// Answers tab (tomAi_answerUser, unread first) and the Decisions tab (the
// todos' decisions). A search narrows the Questions and Answers lists (posts
// search {query}). An open ask of any window — a question, a picker, a tool
// approval, a plan proposal, an MD Browser ask — shows its card
// (media/shared/interactionCards.js, the retired user-input panel's), which posts
// the panel's own messages (submit, answers, choice, moreDetails, approval, plan,
// picker, reveal) with the ask's id; the host answers it here or in its window.
// A card is kept while its ask stays open, so typed text survives a refresh.
// Host: src/handlers/qaPanel-handler.ts posts {type: 'state', tab, filter,
// currentQuest, allQuests, quests, counts, questions, selected, decisions,
// total, unread, limit} whenever something changes. The tabs post tab; the
// filter posts filter; the list posts select (key); a stored answer's
// suggested todo posts addTodo, a suggested prompt sendSuggestedPrompt (Send…: the host asks run and session) or
// copyPrompt (Copy), its own buttons
// delete / markUnread, the bar deleteRead / deleteAll {tab} (the entries the
// tab lists: the read ones — an answered question is read — or all; an open ask
// stays). The Decisions tab lists the todos waiting for decisions and posts
// writeDecision {quest, todoId, index, text} as the user types (never the
// status), releaseDecisions {quest, todoId} for Reset todo / Answer done and
// skipDecisions {quest, todoId} for Skip (both take the todo off the list at
// once), deleteTodo {quest, todoId} for Delete todo; a refresh keeps the fields' dragged size,
// the caret and the open folds. Every answer given shows its question blocks
// (options as buttons, the agent's answer marked, a text field each) and the
// user's words; Send prompt and Give me more details post answerPrompt
// {kind: 'send' | 'details', key, picks: {<block id>: {letter, text}}, userText}.
// The Suggested todos tab (sugtodos1) lists the todos agents suggested (tomAi_suggestTodo) and the answers'
// suggested todos not added yet: title, target quest, origin (a todo link), suggested id, when, the description
// folded after a few lines; Add todo posts addSuggested {key}, Dismiss dismissSuggested {key}, Open origin the
// todo link's revealTodo.
// The Needs attention tab (needattn1) lists the open items of the machine's store (~/.tom/attention/, scripts and
// tomAi_needsAttention): title, source (host, quest, run, script, since when), the text (rendered by the host), a
// waiting note for a `wait` item, its answer once clicked; an action posts attentionAction {id, action}, Dismiss
// attentionDismiss {id}, Archive archiveAttention {id}.
// The NA Archive and TODO Archive tabs (relevt2) list the Needs attention items and suggested todos moved there with
// Archive (the host asks the reminder): no reminder first, then the next reminder first. Each is drawn as on its own
// tab (qaarcfull1: the same card, every action posting as there), with its reminder and when it was archived, and
// under it the archive bar: Restore posts restoreArchived {tab, key}, Change reminder changeReminder {tab, key},
// Dismiss as on its own tab. A suggestion's Archive posts archiveSuggested {key}.
// Every Needs attention, suggested, decision and archive entry about another window has its window links
// (qawinlink1, `windowLinks` from the host): `from <quest> ↗` / `concerns <quest> ↗` post bringToFront {windowId}, or
// {windowId: '', quest} for a quest with no open window (the host opens one); on the remote the quests as text.
// On the remote (state.remote; the idea remote_control, part-qa) the page is one column under 600 px — the list, then
// the entry with Back —, copies within the tap (the state's copy texts; a copy action's data-copy) instead of asking the
// host, and leaves the desk-only "other window" link out; a Needs attention run started here shows its state, the end
// of its output (`attentionRun` from the host) and Stop (posts attentionStop {id}); everything else posts as in VS Code.
/* global acquireVsCodeApi, todoLinkApi, todoLinkHtml */
(function () {
    var vscode = acquireVsCodeApi();
    // The reload round's banner (media/shared/reloadBanner.js, reloadready1) posts through this page's handle.
    window.reloadBannerPost = function (m) { vscode.postMessage(m); };
    // The page's text area (media/shared/pageTextAsk.js, qmtextarea1) answers through this page's handle too.
    window.pageTextAskPost = function (m) { vscode.postMessage(m); };
    // Todo id links (media/shared/todoLinks.js) post through this page's handle.
    if (typeof todoLinkApi === 'function') { todoLinkApi(vscode); }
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
    var pageSuggested = document.getElementById('page-suggested');
    var pageAttention = document.getElementById('page-attention');
    var pageArchive = document.getElementById('page-archive');
    /** The suggested todos whose description is unfolded, by key, kept across refreshes. */
    var unfolded = {};
    var bar = document.getElementById('bar');
    var list = document.getElementById('list');
    var detail = document.getElementById('detail');
    /** The todo records shown, by `<answer id>|<index>`, kept across refreshes. */
    var expanded = {};
    /** What the user typed into a decision field, by `<quest>|<todo>|<index>`, kept across refreshes until written back. */
    var decDrafts = {};
    /** Which Decisions sections are open (by `<quest>|<todo>`), the user's choice, kept across refreshes. */
    var openSections = {};
    /** The decision todos taken off the list here (Answer done, Skip) until the host's list no longer holds them. */
    var gone = {};
    /** An answer's picks per question block, by the answer's key: {<block id>: {letter, text}}, kept across refreshes. */
    var picks = {};
    /** The user's words under an answer, by the answer's key. */
    var words = {};
    /** The sends still waiting for the host's answer (qasend1): the answer's key, or `suggested:<id>:<index>`. */
    var inFlight = {};
    /** What each answer card sent while the page is open (qasend1): `Sent to <run> / <session> at hh:mm (queue item <id>)`. */
    var sentLines = {};
    var state = null;
    /** On the remote's one column: the entry is shown instead of the list (until Back). */
    var showDetail = false;
    /** The decision todo the URL named, once opened and scrolled to. */
    var revealedDecision = null;
    /** The Needs attention runs started from the remote, by item id (the state's, then the master's `attentionRun`). */
    var runs = {};

    /** Copy `text` on this device within the tap (the remote page: the host's clipboard is the desk's). */
    function copyInPage(text) {
        var done = function () { var n = document.createElement('div'); n.className = 'copied-note'; n.textContent = 'Copied.'; document.body.appendChild(n); setTimeout(function () { n.remove(); }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(String(text)).then(done, function () { fallbackCopy(text); done(); });
            return;
        }
        fallbackCopy(text);
        done();
    }
    function fallbackCopy(text) {
        var area = document.createElement('textarea');
        area.value = String(text);
        document.body.appendChild(area);
        area.select();
        try { document.execCommand('copy'); } catch (e) { /* nothing more to try */ }
        area.remove();
    }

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
    /** The cards of open asks, by the ask's id: built once, kept while it is open (typed text survives). */
    var cards = {};
    function cardOf(interaction) {
        if (!window.TomInteractionCards) { return null; }
        if (!cards[interaction.id]) { cards[interaction.id] = window.TomInteractionCards.build(interaction, function (msg) { vscode.postMessage(msg); }); }
        return cards[interaction.id];
    }
    /**
     * Rebuild `container` without interrupting typing in it (qafocus1, media/shared/keepTyping.js): the focused text
     * field stays the same element, with its text as typed, its caret, selection and scroll, and the focus.
     */
    function keepTyping(container, rebuild) {
        if (window.TomKeepTyping) { window.TomKeepTyping.keep(container, rebuild); } else { rebuild(); }
    }
    /** Drop the cards of asks no longer listed open. */
    function pruneCards() {
        var open = {};
        (state.questions || []).forEach(function (r) { if (r.open && r.liveId) { open[r.liveId] = true; } });
        Object.keys(cards).forEach(function (id) { if (!open[id]) { delete cards[id]; } });
    }
    /** The list of the shown tab. */
    /** A todo id as a link to the @TOM TODO panel (pefix6, media/shared/todoLinks.js); plain text without it. */
    function todoLink(id, quest, label) {
        return typeof todoLinkHtml === 'function' ? todoLinkHtml(id, quest, label) : esc(label || id);
    }

    function tabRows() { return (state.tab === 'answers' ? state.answers : state.questions) || []; }

    function renderTabs() {
        var c = state.counts || {};
        var tab = function (id, label, n) {
            return '<button class="tab' + (state.tab === id ? ' active' : '') + '" data-tab="' + id + '">' + label
                + (n ? ' <span class="count" data-count="' + id + '">' + n + ' new</span>' : '') + '</button>';
        };
        tabs.innerHTML = tab('questions', 'Questions', c.questions) + tab('answers', 'Answers', c.answers) + tab('decisions', 'Decisions', c.decisions)
            + '<button class="tab' + (state.tab === 'suggested' ? ' active' : '') + '" data-tab="suggested">Suggested todos'
            + (c.suggested ? ' <span class="count" data-count="suggested" title="Open suggestions: each waits for Add todo or Dismiss">' + c.suggested + ' open</span>' : '') + '</button>'
            + tab('attention', 'Needs attention', c.attention)
            + archiveTab('naArchive', 'NA Archive', c.naArchive) + archiveTab('todoArchive', 'TODO Archive', c.todoArchive);
    }

    /** An archive's tab: its entry count, not new ones (each waits for its reminder or Restore). */
    function archiveTab(id, label, n) {
        return '<button class="tab' + (state.tab === id ? ' active' : '') + '" data-tab="' + id + '">' + label
            + (n ? ' <span class="count archived" data-count="' + id + '" title="Archived entries">' + n + '</span>' : '') + '</button>';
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
        // One line (vscimpb208): the workspace's and all quests show no list; Selected quests shows its quests, cut
        // to about 50 characters (the host's qaFilterLabel), the full list as the tooltip, and opens the pick list on a click.
        if (f.scope === 'selected') {
            var label = state.filterLabel || { text: (f.selected || []).join(', '), title: '' };
            html += '<button id="questPicks" class="quest-picks-btn" type="button" title="' + esc((label.title || label.text) + ' — click to choose the quests') + '">'
                + '<span class="codicon codicon-checklist"></span> ' + esc(label.text) + '</button>';
        }
        filterBox.innerHTML = html;
    }

    // ---- The Selected quests pick list (vscimpb208): a popup over the editor, from the quests the state carries ----
    // Every quest with its short description, the workspace's first (state.questChoices; the host reads only the
    // quest folders and their short descriptions, kept for a while), a filter field, check marks, OK / Cancel. It opens
    // without asking the host; OK posts the filter.
    var picker = null;
    function closePicker() {
        if (picker && picker.parentNode) { picker.parentNode.removeChild(picker); }
        picker = null;
    }
    function openPicker(selected) {
        closePicker();
        var chosen = {};
        (selected || []).forEach(function (q) { chosen[q] = true; });
        var choices = state.questChoices || (state.allQuests || []).map(function (q) { return { id: q, description: '', workspace: false }; });
        picker = document.createElement('div');
        picker.className = 'qp-overlay';
        picker.innerHTML = '<div class="qp-box" role="dialog" aria-label="Selected quests">'
            + '<div class="qp-head"><b>Selected quests</b><input id="qpFilter" type="search" placeholder="Filter quests" title="Narrow the list by id or description"></div>'
            + '<div class="qp-list" id="qpList"></div>'
            + '<div class="qp-foot"><span class="muted" id="qpCount"></span><span class="qp-spacer"></span>'
            + '<button class="btn secondary" type="button" data-qp="none" title="Clear every check mark">None</button>'
            + '<button class="btn" type="button" data-qp="ok">OK</button><button class="btn secondary" type="button" data-qp="cancel">Cancel</button></div>'
            + '</div>';
        document.body.appendChild(picker);
        var listEl = picker.querySelector('#qpList');
        var filterEl = picker.querySelector('#qpFilter');
        var countEl = picker.querySelector('#qpCount');
        function count() { countEl.textContent = Object.keys(chosen).filter(function (k) { return chosen[k]; }).length + ' chosen'; }
        function draw() {
            var q = (filterEl.value || '').trim().toLowerCase();
            var lastGroup = null;
            listEl.innerHTML = choices.filter(function (c) { return !q || c.id.toLowerCase().indexOf(q) >= 0 || (c.description || '').toLowerCase().indexOf(q) >= 0; })
                .map(function (c) {
                    var head = '';
                    if (c.workspace !== lastGroup) {
                        lastGroup = c.workspace;
                        head = '<div class="qp-group">' + (c.workspace ? 'The workspace\'s quests' : 'Other quests') + '</div>';
                    }
                    return head + '<label class="qp-row"><input type="checkbox" data-qp-quest="' + esc(c.id) + '"' + (chosen[c.id] ? ' checked' : '') + '>'
                        + '<span class="qp-id">' + esc(c.id) + '</span><span class="qp-desc muted" title="' + esc(c.description || '') + '">' + esc(c.description || '') + '</span></label>';
                }).join('') || '<div class="muted qp-empty">No quest matches.</div>';
            count();
        }
        listEl.addEventListener('change', function (ev) {
            var id = ev.target.getAttribute('data-qp-quest');
            if (id) { chosen[id] = ev.target.checked; count(); }
        });
        filterEl.addEventListener('input', draw);
        picker.addEventListener('click', function (ev) {
            if (ev.target === picker) { closePicker(); renderFilter(); return; }
            var b = ev.target.closest('[data-qp]');
            if (!b) { return; }
            var what = b.getAttribute('data-qp');
            if (what === 'none') { chosen = {}; draw(); return; }
            if (what === 'ok') {
                var list = choices.map(function (c) { return c.id; }).filter(function (id) { return chosen[id]; });
                closePicker();
                postFilter('selected', list);
                return;
            }
            closePicker();
            renderFilter();   // Cancel: the choice shown goes back to the filter in force
        });
        picker.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape') { closePicker(); renderFilter(); }
            if (ev.key === 'Enter' && ev.target === filterEl) { picker.querySelector('[data-qp="ok"]').click(); }
        });
        draw();
        filterEl.focus();
    }

    function renderBar() {
        var rows = tabRows();
        var open = rows.filter(function (r) { return r.open; }).length;
        var what = state.tab === 'answers' ? 'answers' : 'questions';
        bar.innerHTML = '<span>' + rows.length + ' entr' + (rows.length === 1 ? 'y' : 'ies') + (open ? ' · <b>' + open + ' open</b>' : '')
            + (state.unread ? ' · <b>' + state.unread + ' unread</b> stored' : '') + '</span>'
            + '<span class="grow"></span>'
            + '<button class="icon" data-action="deleteRead" title="Delete the read ' + what + ' listed (answered ones are read; an open ask stays; the journals keep them)"><span class="codicon codicon-clear-all"></span></button>'
            + '<button class="icon" data-action="deleteAll" title="Delete all ' + what + ' listed, read or not (asks first; an open ask stays; the journals keep them)"><span class="codicon codicon-trash"></span></button>';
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
                + (r.todo ? '<span class="todo" title="The todo its item ran">' + todoLink(r.todo, r.quest) + '</span>' : '')
                + (r.open ? '<span class="open" title="Waiting for your answer' + (r.otherWindow ? ' in another window' : '') + '">open'
                    + (r.otherWindow && !state.remote ? ' · ' + frontLinkHtml('other window', r.frontWindow || '', r.quest, 'Bring the window of quest ' + (r.quest || '?') + ' to the front') : '') + '</span>' : '')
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
            + (a.todo ? '<span>todo ' + todoLink(a.todo, a.quest) + '</span>' : '')
            + (a.tool ? '<span>' + esc(a.tool) + '</span>' : '')
            + '<span class="grow"></span>'
            + (a.stored
                ? '<button class="icon" data-action="markUnread" title="Mark as unread"><span class="codicon codicon-mail"></span></button>'
                + '<button class="icon" data-action="delete" title="Delete: from this machine\'s answer store and this page (the journal keeps it)"><span class="codicon codicon-trash"></span></button>'
                : '')
            + '</div>';
    }

    function renderQuestion(a) {
        var html = '<h1 class="title">' + esc(a.title || 'Question') + '</h1>' + metaLine(a);
        if (a.live) {
            // Open now: its card (answered right here, or shown where it waits).
            var where = a.live.mine || !a.live.frontWindow ? esc(a.live.where)
                : frontLinkHtml(a.live.where, a.live.frontWindow, a.live.quest, 'Bring the window of quest ' + (a.live.quest || '?') + ' to the front');
            return html + '<div class="live-where">Open in ' + where + '.</div><div class="live-card"></div>' + renderEntryActions('questions', a.key, a.actions);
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
        return html + renderEntryActions('questions', a.key, a.actions);
    }

    function renderAnswerGiven(a) {
        var html = '<h1 class="title">' + esc(a.title) + '</h1>' + metaLine(a)
            + (a.question ? '<div class="question">' + esc(a.question) + '</div>' : '')
            // Rendered by the host (renderQuestLogMarkdown): escaped Markdown, no script.
            + '<div class="answer">' + a.answerHtml + '</div>'
            + renderBlocks(a) + renderAnswerActions(a) + renderEntryActions('questions', a.key, a.actions);
        if (a.todos && a.todos.length) {
            html += '<h2 class="section">Suggested todos</h2>' + a.todos.map(function (t, i) {
                var key = a.id + '|' + i;
                return '<div class="card" data-todo="' + i + '"><div class="card-head">'
                    + '<span class="name"><span class="id">' + esc(t.id) + '</span>' + (t.title ? ' — ' + esc(t.title) : '') + ' <span class="muted">· ' + esc(t.quest) + (t.file ? ' / ' + esc(t.file) : '') + '</span></span>'
                    + '<button class="btn secondary" data-action="toggleRecord" data-index="' + i + '">' + (expanded[key] ? 'Hide record' : 'Show record') + '</button>'
                    + (t.addedId
                        ? '<span class="added"><span class="codicon codicon-check"></span> added as ' + todoLink(t.addedId, t.quest) + '</span>'
                        : '<button class="btn" data-action="addTodo" data-index="' + i + '">Add todo</button>'
                            + '<button class="btn secondary" data-action="addTodo" data-queue="1" data-index="' + i + '" title="' + ADD_AND_QUEUE_TIP + '">Add and queue</button>')
                    + '</div>' + (expanded[key] ? '<pre>' + esc(t.record) + '</pre>' : '') + '</div>';
            }).join('');
        } else if (a.todoLabels && a.todoLabels.length) {
            html += '<h2 class="section">Suggested todos</h2><div class="muted">Stored on the host that gave the answer:</div>'
                + a.todoLabels.map(function (l) { return '<div class="card">' + esc(l) + '</div>'; }).join('');
        }
        if (a.prompts && a.prompts.length) {
            html += '<h2 class="section">Suggested prompts</h2>' + a.prompts.map(function (p, i) {
                return '<div class="card" data-prompt="' + i + '"><div class="card-head"><span class="name">' + esc(p.label) + '</span>'
                    + '<button class="btn" data-action="sendSuggestedPrompt" data-index="' + i + '"' + (inFlight['suggested:' + a.id + ':' + i] ? ' disabled' : '') + ' title="Queue this prompt: asks the run and the session (the answer\'s run preselected)">Send…</button>'
                    + '<button class="btn secondary" data-action="copyPrompt" data-index="' + i + '" title="Copy the prompt">Copy</button></div>'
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
        // A send waiting for the host: its buttons are disabled until it answers (qasend1).
        var busy = inFlight[a.key] ? ' disabled' : '';
        var suggested = (a.prompts || []).map(function (p, i) {
            return '<button class="btn secondary" data-action="sendSuggestedPrompt" data-index="' + i + '"' + (inFlight['suggested:' + a.id + ':' + i] ? ' disabled' : '') + ' title="Queue this suggested prompt (asks the run and the session): ' + esc(p.text) + '">' + esc(p.label) + '…</button>';
        }).join('');
        var sent = (sentLines[a.key] || []).map(function (line) { return '<div class="sent-line muted">' + esc(line) + '</div>'; }).join('');
        return '<div class="answer-actions">'
            + '<textarea data-user-text placeholder="Your words to the agent (optional)">' + esc(words[a.key] || '') + '</textarea>'
            + '<div class="buttons">'
            + '<button class="btn" data-action="sendPrompt"' + busy + ' title="Queue a prompt with your choices and words (template answer-tool-template): asks the run and the session, the answer\'s run preselected">Send prompt</button>'
            + '<button class="btn secondary" data-action="moreDetails"' + busy + ' title="Ask the agent to explain the question or answer further and update it (template answer-more-details): asks the run and the session, the answer\'s run preselected">Give me more details</button>'
            + suggested
            + '</div>' + (sent ? '<div class="sent-lines">' + sent + '</div>' : '') + '</div>';
    }

    /** The remote's Back to the list (shown on its one column only). */
    function backButton() {
        return state.remote ? '<button class="btn secondary back" data-back type="button"><span class="codicon codicon-arrow-left"></span> Back</button>' : '';
    }

    function renderDetail() {
        keepTyping(detail, renderDetailNow);
    }

    function renderDetailNow() {
        var a = state.selected;
        if (!a) { detail.innerHTML = backButton() + '<div class="empty">Select an entry.</div>'; return; }
        if (a.kind === 'answerGiven') { detail.innerHTML = backButton() + renderAnswerGiven(a); return; }
        if (a.kind === 'decision') {
            detail.innerHTML = backButton() + '<h1 class="title">' + esc(a.title) + '</h1>' + metaLine(a) + '<div class="answer">' + a.detailsHtml + '</div>'
                + renderEntryActions('questions', a.key, a.actions);
            return;
        }
        detail.innerHTML = backButton() + renderQuestion(a);
        // An open ask: its card, built once and kept while the ask is open.
        var slot = detail.querySelector('.live-card');
        if (slot && a.interaction) {
            var card = cardOf(a.interaction);
            if (card) { slot.appendChild(card); } else { slot.textContent = 'This kind of ask is answered where it waits.'; }
        }
    }

    /** A Decisions section is open: the user's choice, else open while its todo waits in decision-needed. */
    function sectionOpen(t) { return openSections[t.key] !== undefined ? openSections[t.key] : t.waiting; }
    /** What a decision field shows: the user's draft while it is not yet written back, else the todo's answer. */
    function fieldText(t, d) {
        var k = t.key + '|' + d.index;
        if (decDrafts[k] !== undefined) {
            // The draft stays while its field has the focus (qafocus1): the host saves it trimmed, and the trimmed text
            // must not replace what is being typed (a trailing space, the caret).
            var active = document.activeElement;
            var typing = active && active.getAttribute && active.getAttribute('data-dec-field') === k;
            if (!typing && (decDrafts[k] || '').trim() === (d.decision || '')) { delete decDrafts[k]; } else { return decDrafts[k]; }
        }
        return d.decision || '';
    }

    /**
     * The Decisions tab: one foldable section per todo waiting for decisions — its id, title, status and quest on
     * top, then the summary of its description, the description and its work analysis, and each decision with its
     * question, its option letters and a field that writes into the todo as you type (never its status). Reset todo /
     * Answer done and Skip take the todo off the list at once (Skip leaves the todo as it is); Delete todo asks first.
     */
    function renderDecisions() {
        var rows = (state.decisions || []).filter(function (t) { return !gone[t.key]; });
        if (!rows.length) {
            replaceDecisions('<div class="empty">No todo of ' + esc((state.quests || []).join(', ') || 'this filter') + ' waits for your decisions.</div>');
            return;
        }
        replaceDecisions('<div class="dec-head">' + rows.length + ' waiting for your decisions</div>' + rows.map(function (t) {
            var open = sectionOpen(t);
            var ref = ' data-quest="' + esc(t.quest) + '" data-todo="' + esc(t.todoId) + '"';
            var html = '<section class="dec-todo waiting' + (t.isNew ? ' new' : '') + '" data-key="' + esc(t.key) + '">'
                + '<div class="dec-todo-head" data-fold="' + esc(t.key) + '" title="' + (open ? 'Fold' : 'Open') + '">'
                + '<span class="codicon codicon-chevron-' + (open ? 'down' : 'right') + '"></span>'
                + '<span class="todo-id">' + todoLink(t.todoId, t.quest) + '</span>'
                + '<b class="dec-todo-title">' + esc(t.title) + '</b>'
                + '<span class="status status-' + esc(t.status) + '">' + esc(t.status) + '</span>'
                + '<span class="muted">' + esc(t.quest) + '</span>'
                + windowLinksHtml(t.windowLinks)
                + (t.isNew ? ' <span class="badge">new</span>' : '') + '</div>';
            if (open) {
                html += '<div class="dec-todo-body">'
                    + (t.descriptionSummary ? '<div class="dec-summary">' + esc(t.descriptionSummary) + '</div>' : '')
                    + (t.descriptionHtml ? '<details class="dec-description"><summary>Description</summary><div class="answer">' + t.descriptionHtml + '</div></details>' : '')
                    + (t.workAnalysisHtml ? '<details class="dec-work-analysis"><summary>Work analysis</summary><div class="answer">' + t.workAnalysisHtml + '</div></details>' : '')
                    + t.decisions.map(function (d) {
                        var k = t.key + '|' + d.index;
                        return '<div class="dec-item" data-index="' + d.index + '">'
                            + '<div class="dec-title">' + (d.decision ? '<span class="codicon codicon-check"></span> ' : '<span class="codicon codicon-question"></span> ') + '<b>' + esc(d.summary) + '</b></div>'
                            + (d.neededHtml ? '<div class="needed">' + d.neededHtml + '</div>' : '')
                            + (d.options && d.options.length ? '<div class="options">' + d.options.map(function (o) {
                                return '<button class="btn secondary" data-dec-option="' + esc(o) + '" data-dec-field="' + esc(k) + '">(' + esc(o) + ')</button>';
                            }).join(' ') + '</div>' : '')
                            + '<textarea class="dec-field" rows="3" data-dec-field="' + esc(k) + '"' + ref + ' data-index="' + d.index + '"'
                            + ' placeholder="Your decision (saved as you type)">' + esc(fieldText(t, d)) + '</textarea>'
                            // The decision's own actions (qaactions1): an answer one writes its label as the decision.
                            + renderEntryActions('decisions', t.key + '#' + d.index, d.actions)
                            + '</div>';
                    }).join('')
                    + '<div class="dec-bar">'
                    + '<button class="btn" data-release="' + esc(t.key) + '"' + ref + ' title="Take the todo out of decision-needed: ' + (t.isGroup ? 'group' : 'not-started') + '. It leaves this list.">Reset todo / Answer done</button>'
                    + '<button class="btn secondary" data-skip="' + esc(t.key) + '"' + ref + ' title="Leave the todo as it is and take it off this list; it is back here when the queue stops at it.">Skip</button>'
                    + '<button class="btn secondary" data-delete-todo="' + esc(t.key) + '"' + ref + ' title="Delete the todo (asks first; it moves to the -deleted file, from where it can be restored).">Delete todo</button>'
                    + '</div>' + renderEntryActions('decisions', t.key, t.actions) + '</div>';
            }
            return html + '</section>';
        }).join(''));
    }

    /**
     * The Suggested todos tab: one section per suggested todo — its title, the quest it is suggested for, where it
     * came from (the origin todo as a link), the suggested id and when; the description (rendered by the host) folded
     * after a few lines; Add todo, Dismiss (a suggestion; an answer's is added or left), Open origin.
     */
    function renderSuggested() {
        var rows = state.suggested || [];
        if (!rows.length) {
            pageSuggested.innerHTML = '<div class="empty">' + (state.search ? 'No suggested todo matches the search' : 'No todo is suggested') + ' for ' + esc((state.quests || []).join(', ') || 'this filter') + '.</div>';
            return;
        }
        pageSuggested.innerHTML = '<div class="dec-head">' + rows.length + ' suggested todo' + (rows.length === 1 ? '' : 's') + ' waiting for your review</div>'
            + rows.map(function (r) { return suggestedCard(r, 'live'); }).join('');
    }

    /**
     * A suggested todo's card (qaarcfull1), on the Suggested todos tab (`live`) and in the TODO Archive (`archived`):
     * the same title, quest, id, origin, reason, description and buttons — Add todo, Add and queue, Open origin and its
     * entry actions. Archived, it carries the archive marks (when it comes back, when it was archived) and its Archive
     * and Dismiss give way to the archive bar below (Restore, Change reminder, Dismiss).
     */
    function suggestedCard(r, mode) {
        var archived = mode === 'archived';
        var o = r.origin || {};
        var origin = o.quest ? (o.todo ? todoLink(o.todo, o.quest, o.quest + '/' + o.todo) : esc(o.quest) + (o.run ? ' (run ' + esc(o.run) + ')' : '')) : '<span class="muted">unknown</span>';
        var open = !!unfolded[r.key];
        return '<section class="dec-todo sug-todo' + (archived ? ' arc-item' : '') + '" data-key="' + esc(r.key) + '">'
            + '<div class="sug-head">'
            + '<span class="codicon codicon-lightbulb"></span>'
            + '<b class="dec-todo-title">' + esc(r.title || r.id) + '</b>'
            + '<span class="sug-quest" title="The quest it is suggested for">' + esc(r.quest) + '</span>'
            + (r.source === 'answer' ? '<span class="badge" title="From an answer: ' + esc(r.answerTitle || '') + '">from an answer</span>' : '')
            + (archived ? reminderBadge(r) : '')
            + '</div>'
            + '<div class="sug-meta">'
            + '<span>id <span class="id">' + esc(r.id) + '</span></span>'
            + '<span>from ' + origin + '</span>'
            + (r.at ? '<span>' + esc(time(r.at)) + '</span>' : '')
            + (archived ? archivedAt(r) : '')
            + windowLinksHtml(r.windowLinks)
            + '</div>'
            + (r.reason ? '<div class="sug-reason"><span class="muted">Why:</span> ' + esc(r.reason) + '</div>' : '')
            // A stored suggestion Add todo cannot create as it is (sugcheck1): the reason, and Add todo opens it to edit.
            + (r.addProblem ? '<div class="sug-problem" title="Add todo checks the record as tomAi_createQuestTodo does"><span class="codicon codicon-warning"></span> Cannot be added as it is: ' + esc(r.addProblem) + '</div>' : '')
            + (r.descriptionHtml ? '<div class="sug-desc answer' + (open ? '' : ' folded') + '">' + r.descriptionHtml + '</div>'
                + '<button class="link" data-sug-fold="' + esc(r.key) + '">' + (open ? 'Fold' : 'Show all') + '</button>' : '')
            + '<div class="dec-bar">'
            + (r.addProblem
                ? '<button class="btn" data-sug-add="' + esc(r.key) + '" title="Opens the record for editing (the file it is stored in) with the reason; fixed, Add todo files it">Add todo (edit first)</button>'
                : '<button class="btn" data-sug-add="' + esc(r.key) + '" title="Pick its id and where it goes (as it is, an id group, a group todo, a new group todo, a new prefix), then file it">Add todo</button>'
                    + '<button class="btn secondary" data-sug-add="' + esc(r.key) + '" data-sug-queue="1" title="' + ADD_AND_QUEUE_TIP + '">Add and queue</button>')
            + (r.source === 'suggestion' && !archived ? '<button class="btn secondary" data-sug-archive="' + esc(r.key) + '" title="Move it to the TODO Archive; you pick when it comes back (or never)">Archive</button>' : '')
            + (r.source === 'suggestion' && !archived ? '<button class="btn secondary" data-sug-dismiss="' + esc(r.key) + '" title="Decline it (asks an optional reason); it moves to the quest\'s todos-suggested-deleted file">Dismiss</button>' : '')
            + (o.todo ? '<button class="btn secondary" data-sug-origin="' + esc(r.key) + '" data-quest="' + esc(o.quest) + '" data-todo="' + esc(o.todo) + '" title="The todo it was suggested from, in the TODO panel">Open origin</button>' : '')
            + '</div>' + renderEntryActions('suggested', r.key, r.actions)
            + (archived ? archiveBar(r.key, 'todoArchive') : '') + '</section>';
    }

    /** The tooltip of every Add and queue button (rmcfollow8). */
    var ADD_AND_QUEUE_TIP = 'File it, then queue it: a queued walk that reaches it takes it (not queued again), else it is queued as a TODO item where you pick';

    /** `msg` with `andQueue: true` when `el` is an Add and queue button (it carries `attr`). */
    function withQueue(msg, el, attr) {
        if (el.hasAttribute(attr)) { msg.andQueue = true; }
        return msg;
    }

    /** Whether an action of `kind` files a todo: it gets an Add and queue companion (rmcfollow8). */
    function addsTodo(kind) { return kind === 'suggestTodo' || kind === 'fileIntoGroup'; }

    /** The label of an action's Add and queue companion: `Create and queue` for Create todo, else `<label> and queue`. */
    function andQueueLabel(a) {
        return a.id === 'builtin-createTodo' ? 'Create and queue' : String(a.label).replace(/\u2026$|\.\.\.$/, '') + ' and queue';
    }

    /**
     * A link that brings a window to the front (vscimpb208, qawinlink1): the Questions tab's `other window` and every
     * entry's window links. Without a window (none of the quest is open) it names the quest, and a click opens its
     * workspace; the host sends `bringToFront` either way.
     */
    function frontLinkHtml(text, windowId, quest, title) {
        return '<a href="#" class="other-window" data-front-window="' + esc(windowId || '') + '"' + (quest ? ' data-front-quest="' + esc(quest) + '"' : '')
            + ' title="' + esc(title) + '">' + esc(text) + '</a>';
    }

    /** What an entry's window link says: `from <quest>`, `concerns <quest>`, or the quest alone when it is both. */
    var WINDOW_ROLE = { from: 'from ', concerns: 'concerns ', both: '' };

    /**
     * An entry's window links (qawinlink1, built by the host: utils/qaWindowLinks.ts): `from <quest> ↗` and
     * `concerns <quest> ↗`, each bringing that window to the front, or opening a window of the quest when none is
     * open. On the remote there is no window switching: the quests as text.
     */
    function windowLinksHtml(links) {
        if (!links || !links.length) { return ''; }
        return links.map(function (l) {
            var label = WINDOW_ROLE[l.role] + l.quest;
            if (state.remote) { return '<span class="win-link">' + esc(label) + '</span>'; }
            var title = l.windowId
                ? 'Bring the window of quest ' + l.quest + ' to the front'
                : 'No window of quest ' + l.quest + ' is open: opens a window of quest ' + l.quest;
            return '<span class="win-link">' + frontLinkHtml(label + ' \u2197', l.windowId || '', l.quest, title) + '</span>';
        }).join('');
    }

    /** The codicon of an action's kind (the one action set of every entry, qaactions1). */
    var ATT_ICON = {
        answer: 'reply', run: 'terminal', copy: 'copy', queueTodo: 'list-ordered', sendPrompt: 'send',
        sendToQuestMaster: 'organization', suggestTodo: 'add', fileIntoGroup: 'folder-library',
    };

    /**
     * An entry's actions (qaactions1): the agent's, then the editor's own, as one bar of buttons. A click posts
     * `entryAction` with the tab the entry is on, its key and the action; the host asks the target where it queues.
     */
    function renderEntryActions(tab, key, actions) {
        if (!actions || !actions.length) { return ''; }
        return '<div class="entry-actions">' + actions.map(function (a) {
            var attrs = ' data-entry-action="' + esc(a.id) + '" data-entry-tab="' + esc(tab) + '" data-entry-key="' + esc(key) + '" data-kind="' + esc(a.kind) + '"';
            return '<button class="btn secondary"' + attrs
                + (a.copy ? ' data-copy="' + esc(a.copy) + '"' : '')
                + (a.detail ? ' title="' + esc(a.detail) + '"' : '') + '><span class="codicon codicon-' + (ATT_ICON[a.kind] || 'circle-filled') + '"></span> ' + esc(a.label) + '</button>'
                + (addsTodo(a.kind) ? '<button class="btn secondary"' + attrs + ' data-entry-queue="1" title="' + ADD_AND_QUEUE_TIP + '"><span class="codicon codicon-list-ordered"></span> ' + esc(andQueueLabel(a)) + '</button>' : '');
        }).join('') + '</div>';
    }

    /**
     * The Needs attention tab: one section per open item, newest first — its title, where it comes from (host, quest,
     * run, script) and since when, the text, the action buttons and Dismiss; a `wait` item says a script waits for
     * the answer, an answered one names the action taken.
     */
    /** A run's state in words. */
    var RUN_STATE = { running: 'Running…', done: 'Done', failed: 'Failed', stopped: 'Stopped' };
    /**
     * A Needs attention run started from the remote (part-qa): its state, the exit code, the note of a background run,
     * the end of its output and Stop while it runs. `withTitle`: a run whose item is closed, shown by itself.
     */
    function runHtml(run, withTitle) {
        if (!run) { return ''; }
        var head = (withTitle ? '<b>' + esc(run.label) + '</b> · <code>' + esc(run.command) + '</code> · ' : '')
            + '<span class="att-run-state state-' + esc(run.state) + '">' + esc(RUN_STATE[run.state] || run.state) + '</span>'
            + (run.exitCode !== null && run.exitCode !== undefined ? ' · exit code ' + esc(run.exitCode) : '');
        return '<div class="att-run" data-run="' + esc(run.id) + '">'
            + '<div class="att-run-head">' + head
            + (run.state === 'running' ? ' <button class="btn secondary" data-att-stop="' + esc(run.id) + '" title="Interrupt it; killed after 5 s">Stop</button>' : '') + '</div>'
            + (run.note ? '<div class="att-run-note muted">' + esc(run.note) + '</div>' : '')
            + (run.state === 'running' ? '<div class="att-run-note muted">A command that reads input cannot be answered from the phone: Stop ends it.</div>' : '')
            + (run.tail ? '<pre class="att-run-tail">' + esc(run.tail) + '</pre>' : '')
            + '</div>';
    }

    function renderAttention() {
        var rows = state.attention || [];
        // The runs started from the remote whose item is closed (a notify item closes when its run starts).
        var listed = {};
        rows.forEach(function (r) { listed[r.id] = true; });
        var alone = Object.keys(runs).filter(function (id) { return !listed[id]; }).map(function (id) { return runs[id]; });
        var aloneHtml = alone.length ? '<section class="dec-todo att-runs"><div class="dec-head">Commands started from here</div>' + alone.map(function (run) { return runHtml(run, true); }).join('') + '</section>' : '';
        if (!rows.length) {
            pageAttention.innerHTML = aloneHtml + '<div class="empty">' + (state.search ? 'No item matches the search.' : 'Nothing needs your attention on this machine.') + '</div>';
            return;
        }
        pageAttention.innerHTML = aloneHtml + '<div class="dec-head">' + rows.length + ' item' + (rows.length === 1 ? '' : 's') + ' need' + (rows.length === 1 ? 's' : '') + ' your attention (every quest and script of this machine)</div>'
            + rows.map(function (r) { return attentionCard(r, 'live'); }).join('');
    }

    /**
     * A Needs attention item's card (qaarcfull1), on the Needs attention tab (`live`) and in the NA Archive
     * (`archived`): the same title, source, waiting note, answer, taken-up todos, text, action buttons and run. Archived,
     * it carries the archive marks and its Archive and Dismiss give way to the archive bar below.
     */
    function attentionCard(r, mode) {
        var archived = mode === 'archived';
        var s = r.source || {};
        var from = [esc(s.script || 'a script'), s.quest ? 'quest ' + esc(s.quest) + (s.run ? ' (run ' + esc(s.run) + ')' : '') : '', 'on ' + esc(s.host || 'unknown host')]
            .filter(function (x) { return x; }).join(', ');
        var waiting = r.mode === 'wait' && !r.answered;
        return '<section class="dec-todo att-item' + (r.isNew && !archived ? ' new' : '') + (waiting ? ' waiting' : '') + (archived ? ' arc-item' : '') + '" data-id="' + esc(r.id) + '"' + (archived ? ' data-key="' + esc(r.id) + '"' : '') + '>'
            + '<div class="sug-head">'
            + '<span class="codicon codicon-warning"></span>'
            + '<b class="dec-todo-title">' + esc(r.title) + '</b>'
            + (r.isNew && !archived ? '<span class="badge">new</span>' : '')
            + (archived ? reminderBadge(r) : '')
            + '</div>'
            + '<div class="sug-meta att-source">'
            + '<span>from ' + from + '</span>'
            + (s.cwd ? '<span>in <span class="id">' + esc(s.cwd) + '</span></span>' : '')
            + '<span title="' + esc(r.created) + '">since ' + esc(time(r.created)) + '</span>'
            + (archived ? archivedAt(r) : '')
            + windowLinksHtml(r.windowLinks)
            + '</div>'
            + (waiting ? '<div class="att-waiting"><span class="codicon codicon-loading"></span> ' + (s.script === 'tomAi_needsAttention' ? 'An agent' : 'A script') + ' is waiting for your answer.</div>' : '')
            + (r.answered ? '<div class="att-answered">Answered: <b>' + esc(r.answered.label) + '</b> at ' + esc(time(r.answered.at)) + (r.mode === 'wait' ? ' — the script that waits for it closes the item' : '') + '</div>' : '')
            + (r.todos && r.todos.length ? '<div class="att-todos">Taken up: ' + r.todos.map(function (t) { return todoLink(t, s.quest || ''); }).join(', ') + '</div>' : '')
            + (r.textHtml ? '<div class="answer att-text">' + r.textHtml + '</div>' : '')
            + '<div class="dec-bar">'
            + (r.actions || []).map(function (a, i) {
                var attrs = ' data-att-action="' + esc(a.id) + '" data-att-item="' + esc(r.id) + '" data-kind="' + esc(a.kind) + '"';
                return '<button class="btn' + (i === 0 ? '' : ' secondary') + '"' + attrs
                    + (a.copy ? ' data-copy="' + esc(a.copy) + '"' : '')
                    + (a.detail ? ' title="' + esc(a.detail) + '"' : '') + '><span class="codicon codicon-' + (ATT_ICON[a.kind] || 'circle-filled') + '"></span> ' + esc(a.label) + '</button>'
                    + (addsTodo(a.kind) ? '<button class="btn secondary"' + attrs + ' data-att-queue="1" title="' + ADD_AND_QUEUE_TIP + '"><span class="codicon codicon-list-ordered"></span> ' + esc(andQueueLabel(a)) + '</button>' : '');
            }).join('')
            + (archived ? '' : '<button class="btn secondary" data-att-archive="' + esc(r.id) + '" title="Move it to the NA Archive; you pick when it comes back (or never)">Archive</button>'
                + '<button class="btn secondary" data-att-dismiss="' + esc(r.id) + '" title="Take it off the tab; a waiting script is told it was dismissed">Dismiss</button>')
            + '</div>' + runHtml(runs[r.id], false)
            + (archived ? archiveBar(r.id, 'naArchive') : '') + '</section>';
    }

    /** When an archived entry comes back, in words: `back <time>`, or `no reminder`. */
    function reminderText(mark) {
        return mark && mark.remindAt ? 'back ' + time(mark.remindAt) : 'no reminder';
    }

    /** An archived entry's reminder badge: `back <time>` or `no reminder`. */
    function reminderBadge(r) {
        var mark = r.archived || {};
        return '<span class="badge arc-reminder' + (mark.remindAt ? '' : ' none') + '" title="' + esc(mark.remindAt || '') + '">' + esc(reminderText(mark)) + '</span>';
    }

    /** When an entry was archived, for its meta line. */
    function archivedAt(r) {
        var mark = r.archived || {};
        return '<span class="arc-at" title="' + esc(mark.at || '') + '">archived ' + esc(time(mark.at)) + '</span>';
    }

    /** The archive bar under an archived card: Restore, Change reminder, Dismiss (as on its own tab). */
    function archiveBar(key, tabId) {
        var na = tabId === 'naArchive';
        return '<div class="dec-bar arc-bar">'
            + '<button class="btn" data-arc-restore="' + esc(key) + '" data-arc-tab="' + tabId + '" title="Back to ' + (na ? 'Needs attention' : 'Suggested todos') + ' now">Restore</button>'
            + '<button class="btn secondary" data-arc-remind="' + esc(key) + '" data-arc-tab="' + tabId + '" title="Pick another reminder (or none)">Change reminder</button>'
            + (na
                ? '<button class="btn secondary" data-att-dismiss="' + esc(key) + '" title="Close it; a waiting script is told it was dismissed">Dismiss</button>'
                : '<button class="btn secondary" data-sug-dismiss="' + esc(key) + '" title="Decline it (asks an optional reason); it moves to the quest\'s todos-suggested-deleted file">Dismiss</button>')
            + '</div>';
    }

    /**
     * The NA Archive and TODO Archive tabs (relevt2): the entries as the host orders them (no reminder first, then the
     * next reminder first), each drawn as on its own tab with every option it has there (qaarcfull1), the reminder and
     * when it was archived, and the archive bar below: Restore, Change reminder, Dismiss.
     */
    function renderArchive() {
        var na = state.tab === 'naArchive';
        var rows = (na ? state.naArchive : state.todoArchive) || [];
        if (!rows.length) {
            pageArchive.innerHTML = '<div class="empty">' + (state.search ? 'Nothing archived matches the search.' : na ? 'No Needs attention item is archived.' : 'No suggested todo is archived for ' + esc((state.quests || []).join(', ') || 'this filter') + '.') + '</div>';
            return;
        }
        pageArchive.innerHTML = '<div class="dec-head">' + rows.length + (na ? ' archived Needs attention item' : ' archived suggested todo') + (rows.length === 1 ? '' : 's') + ' — no reminder first, then the next reminder first</div>'
            + rows.map(function (r) { return na ? attentionCard(r, 'archived') : suggestedCard(r, 'archived'); }).join('');
    }

    /** The Decisions page's last markup: a refresh that would write the same leaves the page alone. */
    var decisionsHtml = null;

    /**
     * Put `html` into the Decisions page. The host refreshes the page every few seconds and after every write, so a
     * rebuild must not undo what the user did on it: each field keeps the size it was dragged to and its scroll, the
     * focused field stays the same element with its text, caret and selection ({@link keepTyping}), and each open
     * description or work analysis stays open.
     */
    function replaceDecisions(html) {
        if (html === decisionsHtml) { return; }
        var fields = {};
        Array.prototype.forEach.call(pageDecisions.querySelectorAll('textarea.dec-field'), function (a) {
            fields[a.getAttribute('data-dec-field')] = { height: a.style.height, width: a.style.width, scrollTop: a.scrollTop };
        });
        var folds = {};
        Array.prototype.forEach.call(pageDecisions.querySelectorAll('section.dec-todo details[open]'), function (d) {
            folds[d.closest('section.dec-todo').getAttribute('data-key') + '|' + d.className] = true;
        });
        keepTyping(pageDecisions, function () { pageDecisions.innerHTML = html; });
        decisionsHtml = html;
        Array.prototype.forEach.call(pageDecisions.querySelectorAll('textarea.dec-field'), function (a) {
            var was = fields[a.getAttribute('data-dec-field')];
            if (!was) { return; }
            if (was.height) { a.style.height = was.height; }
            if (was.width) { a.style.width = was.width; }
            a.scrollTop = was.scrollTop;
        });
        Array.prototype.forEach.call(pageDecisions.querySelectorAll('section.dec-todo details'), function (d) {
            if (folds[d.closest('section.dec-todo').getAttribute('data-key') + '|' + d.className]) { d.open = true; }
        });
    }

    function render() {
        if (!state) { return; }
        if (document.activeElement !== searchEl && searchEl.value !== (state.search || '')) { searchEl.value = state.search || ''; }
        document.body.classList.toggle('remote', !!state.remote);
        renderTabs();
        renderFilter();
        var questions = state.tab === 'questions' || state.tab === 'answers';
        pageQuestions.classList.toggle('show-detail', !!state.remote && showDetail);
        pageQuestions.classList.toggle('hidden', !questions);
        pageDecisions.classList.toggle('hidden', state.tab !== 'decisions');
        pageSuggested.classList.toggle('hidden', state.tab !== 'suggested');
        pageAttention.classList.toggle('hidden', state.tab !== 'attention');
        pageArchive.classList.toggle('hidden', state.tab !== 'naArchive' && state.tab !== 'todoArchive');
        if (questions) {
            renderBar();
            renderList();
            renderDetail();
        } else if (state.tab === 'suggested') {
            renderSuggested();
        } else if (state.tab === 'attention') {
            renderAttention();
        } else if (state.tab === 'naArchive' || state.tab === 'todoArchive') {
            renderArchive();
        } else {
            renderDecisions();
            revealDecision();
        }
    }

    /** The decision todo the URL named (`?todo`): opened once and scrolled into view. */
    function revealDecision() {
        var key = state.selectedDecision;
        if (!key || revealedDecision === key) { return; }
        revealedDecision = key;
        openSections[key] = true;
        renderDecisions();
        var section = Array.prototype.filter.call(pageDecisions.querySelectorAll('section[data-key]'), function (s) { return s.getAttribute('data-key') === key; })[0];
        if (section && section.scrollIntoView) { section.scrollIntoView({ block: 'start' }); }
    }

    tabs.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button[data-tab]');
        if (btn) { showDetail = false; vscode.postMessage({ type: 'tab', tab: btn.getAttribute('data-tab') }); }
    });
    // On the remote a copy action copies on this device first (the host only records the click).
    document.addEventListener('click', function (ev) {
        if (!state || !state.remote) { return; }
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-copy]') : null;
        if (btn) { copyInPage(btn.getAttribute('data-copy')); }
    }, true);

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
        if (ev.target.id !== 'scope') { return; }
        // Selected quests: the pick list first; the filter changes on its OK.
        if (ev.target.value === 'selected') { openPicker(f.selected || []); return; }
        postFilter(ev.target.value, f.selected || []);
    });
    filterBox.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('#questPicks') : null;
        if (btn) { openPicker((state.filter && state.filter.selected) || []); }
    });

    bar.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button[data-action]');
        if (btn) { vscode.postMessage({ type: btn.getAttribute('data-action'), tab: state && state.tab === 'answers' ? 'answers' : 'questions' }); }
    });

    // `open · other window`, the detail's "the window of <quest>" (vscimpb208) and every entry's window link
    // (qawinlink1): that window brought to the front; caught before the list selects the row or a section folds.
    document.addEventListener('click', function (ev) {
        var front = ev.target && ev.target.closest ? ev.target.closest('.other-window') : null;
        if (!front) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        // Bringing a window to the front is only at the desk.
        if (state && state.remote) { return; }
        var windowId = front.getAttribute('data-front-window') || '';
        // No window of the quest is open (qawinlink1): the host opens one.
        var quest = !windowId ? front.getAttribute('data-front-quest') : '';
        vscode.postMessage(quest ? { type: 'bringToFront', windowId: '', quest: quest } : { type: 'bringToFront', windowId: windowId });
    }, true);
    // An entry action of any tab (qaactions1): the host runs it.
    document.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-entry-action]') : null;
        if (!btn) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        vscode.postMessage(withQueue({ type: 'entryAction', tab: btn.getAttribute('data-entry-tab'), key: btn.getAttribute('data-entry-key'), action: btn.getAttribute('data-entry-action') }, btn, 'data-entry-queue'));
    }, true);
    list.addEventListener('click', function (ev) {
        var item = ev.target.closest('.item');
        if (item) {
            if (state && state.remote) { showDetail = true; pageQuestions.classList.add('show-detail'); }
            vscode.postMessage({ type: 'select', key: item.getAttribute('data-key') });
        }
    });

    // A file name of an answer (pefix9; `tomai-file:` hrefs): the host opens it — *.md in the MD Browser, anything
    // else in the editor. Caught before the webview would follow the href itself.
    document.addEventListener('click', function (ev) {
        var a = ev.target && ev.target.closest ? ev.target.closest('a[href^="tomai-file:"]') : null;
        if (!a) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        vscode.postMessage({ type: 'openFileLink', href: a.getAttribute('href') });
    }, true);

    detail.addEventListener('click', function (ev) {
        // A card's own buttons post through its sink.
        if (ev.target.closest('.ui-card')) { return; }
        if (ev.target.closest('button[data-back]')) { showDetail = false; pageQuestions.classList.remove('show-detail'); return; }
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
        if (action === 'sendSuggestedPrompt') {
            // One send at a time per button (qasend1): disabled until the host answers.
            var requestKey = 'suggested:' + id + ':' + index;
            if (inFlight[requestKey]) { return; }
            inFlight[requestKey] = true;
            renderDetail();
            vscode.postMessage({ type: action, id: id, index: index, key: state.selected.key });
            return;
        }
        // On the remote the prompt is copied on this device, from the state's copy texts.
        if (action === 'copyPrompt' && state.remote) { copyInPage(((state.copy || {}).prompts || [])[index] || ''); return; }
        if (action === 'addTodo') { vscode.postMessage(withQueue({ type: action, id: id, index: index }, btn, 'data-queue')); return; }
        if (action === 'copyPrompt') { vscode.postMessage({ type: action, id: id, index: index }); return; }
        if (action === 'sendPrompt' || action === 'moreDetails') {
            var key = state.selected.key;
            if (inFlight[key]) { return; }
            inFlight[key] = true;
            renderDetail();
            vscode.postMessage({ type: 'answerPrompt', kind: action === 'sendPrompt' ? 'send' : 'details', key: key, picks: picks[key] || {}, userText: words[key] || '' });
            return;
        }
        if (action === 'delete' || action === 'markUnread') { vscode.postMessage({ type: action, id: id }); }
    });

    detail.addEventListener('input', function (ev) {
        if (!state || !state.selected) { return; }
        if (ev.target.closest('.ui-card')) { return; }
        var key = state.selected.key;
        if (ev.target.hasAttribute('data-user-text')) { words[key] = ev.target.value; return; }
        var blockId = ev.target.getAttribute('data-block-text');
        if (blockId !== null) {
            var mine = (picks[key] = picks[key] || {});
            (mine[blockId] = mine[blockId] || {}).text = ev.target.value;
        }
    });

    /** Write a decision field into its todo (the answer only; the host never changes the status for it). */
    var saveTimers = {};
    function saveField(area, now) {
        var k = area.getAttribute('data-dec-field');
        if (saveTimers[k]) { clearTimeout(saveTimers[k]); delete saveTimers[k]; }
        var send = function () {
            delete saveTimers[k];
            vscode.postMessage({ type: 'writeDecision', quest: area.getAttribute('data-quest'), todoId: area.getAttribute('data-todo'), index: Number(area.getAttribute('data-index')), text: decDrafts[k] !== undefined ? decDrafts[k] : area.value });
        };
        if (now) { send(); } else { saveTimers[k] = setTimeout(send, 700); }
    }
    pageDecisions.addEventListener('input', function (ev) {
        var t = ev.target;
        if (!t.classList || !t.classList.contains('dec-field') || t.readOnly) { return; }
        decDrafts[t.getAttribute('data-dec-field')] = t.value;
        saveField(t, false);
    });
    pageDecisions.addEventListener('focusout', function (ev) {
        var t = ev.target;
        if (t.classList && t.classList.contains('dec-field') && !t.readOnly && saveTimers[t.getAttribute('data-dec-field')]) { saveField(t, true); }
    });
    /** Send the pending writes of the section of todo `key` now. */
    function flushSection(key) {
        Array.prototype.forEach.call(pageDecisions.querySelectorAll('section[data-key="' + key.replace(/"/g, '\\"') + '"] textarea.dec-field'), function (a) {
            if (saveTimers[a.getAttribute('data-dec-field')]) { saveField(a, true); }
        });
    }
    pageDecisions.addEventListener('click', function (ev) {
        var opt = ev.target.closest('button[data-dec-option]');
        if (opt) {
            var area = pageDecisions.querySelector('textarea[data-dec-field="' + opt.getAttribute('data-dec-field').replace(/"/g, '\\"') + '"]');
            if (!area || area.readOnly) { return; }
            var rest = area.value.replace(/^\s*\([a-z]\)\s*/i, '');
            area.value = '(' + opt.getAttribute('data-dec-option') + ')' + (rest ? ' ' + rest : ' ');
            decDrafts[area.getAttribute('data-dec-field')] = area.value;
            saveField(area, true);
            area.focus();
            return;
        }
        var release = ev.target.closest('button[data-release], button[data-skip]');
        if (release) {
            var key = release.getAttribute('data-release') || release.getAttribute('data-skip');
            // Pending writes first, then the release (or the skip); the todo leaves the list at once.
            flushSection(key);
            vscode.postMessage({ type: release.hasAttribute('data-skip') ? 'skipDecisions' : 'releaseDecisions', quest: release.getAttribute('data-quest'), todoId: release.getAttribute('data-todo') });
            gone[key] = true;
            renderDecisions();
            return;
        }
        var del = ev.target.closest('button[data-delete-todo]');
        if (del) {
            // The host asks first; the list follows its answer.
            flushSection(del.getAttribute('data-delete-todo'));
            vscode.postMessage({ type: 'deleteTodo', quest: del.getAttribute('data-quest'), todoId: del.getAttribute('data-todo') });
            return;
        }
        var fold = ev.target.closest('[data-fold]');
        if (fold) {
            var t = (state.decisions || []).filter(function (x) { return x.key === fold.getAttribute('data-fold'); })[0];
            if (t) { openSections[t.key] = !sectionOpen(t); renderDecisions(); }
        }
    });

    /** The page's cards again after a fold: the tab that shows them. */
    function renderCards() {
        if (state.tab === 'suggested') { renderSuggested(); } else if (state.tab === 'naArchive' || state.tab === 'todoArchive') { renderArchive(); }
    }

    /** A click on a suggested todo's card (its tab, or the TODO Archive); answers whether it was one of its buttons. */
    function suggestedClick(ev) {
        var add = ev.target.closest('button[data-sug-add]');
        if (add) { vscode.postMessage(withQueue({ type: 'addSuggested', key: add.getAttribute('data-sug-add') }, add, 'data-sug-queue')); return true; }
        var dismiss = ev.target.closest('button[data-sug-dismiss]');
        if (dismiss) { vscode.postMessage({ type: 'dismissSuggested', key: dismiss.getAttribute('data-sug-dismiss') }); return true; }
        var archive = ev.target.closest('button[data-sug-archive]');
        if (archive) { vscode.postMessage({ type: 'archiveSuggested', key: archive.getAttribute('data-sug-archive') }); return true; }
        var origin = ev.target.closest('button[data-sug-origin]');
        if (origin) { vscode.postMessage({ type: 'revealTodo', quest: origin.getAttribute('data-quest'), id: origin.getAttribute('data-todo') }); return true; }
        var fold = ev.target.closest('button[data-sug-fold]');
        if (fold) { var k = fold.getAttribute('data-sug-fold'); unfolded[k] = !unfolded[k]; renderCards(); return true; }
        return false;
    }

    /** A click on a Needs attention item's card (its tab, or the NA Archive); answers whether it was one of its buttons. */
    function attentionClick(ev) {
        var act = ev.target.closest('button[data-att-action]');
        if (act) { vscode.postMessage(withQueue({ type: 'attentionAction', id: act.getAttribute('data-att-item'), action: act.getAttribute('data-att-action') }, act, 'data-att-queue')); return true; }
        var dismiss = ev.target.closest('button[data-att-dismiss]');
        if (dismiss) { vscode.postMessage({ type: 'attentionDismiss', id: dismiss.getAttribute('data-att-dismiss') }); return true; }
        var archive = ev.target.closest('button[data-att-archive]');
        if (archive) { vscode.postMessage({ type: 'archiveAttention', id: archive.getAttribute('data-att-archive') }); return true; }
        var stop = ev.target.closest('button[data-att-stop]');
        if (stop) { stop.disabled = true; vscode.postMessage({ type: 'attentionStop', id: stop.getAttribute('data-att-stop') }); return true; }
        return false;
    }

    pageSuggested.addEventListener('click', suggestedClick);
    pageAttention.addEventListener('click', attentionClick);

    // An archived card's own buttons post as on its tab; the archive bar adds Restore and Change reminder.
    pageArchive.addEventListener('click', function (ev) {
        var restore = ev.target.closest('button[data-arc-restore]');
        if (restore) { vscode.postMessage({ type: 'restoreArchived', tab: restore.getAttribute('data-arc-tab'), key: restore.getAttribute('data-arc-restore') }); return; }
        var remind = ev.target.closest('button[data-arc-remind]');
        if (remind) { vscode.postMessage({ type: 'changeReminder', tab: remind.getAttribute('data-arc-tab'), key: remind.getAttribute('data-arc-remind') }); return; }
        if (state.tab === 'naArchive') { attentionClick(ev); } else { suggestedClick(ev); }
    });

    window.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state') {
            state = msg;
            if (state.attentionRuns) { runs = Object.assign({}, state.attentionRuns); }
            // A todo taken off here and gone from the host's list too: nothing left to keep.
            var listed = {};
            (state.decisions || []).forEach(function (t) { listed[t.key] = true; });
            Object.keys(gone).forEach(function (k) { if (!listed[k]) { delete gone[k]; } });
            pruneCards();
            render();
        }
        // A Needs attention run started from the remote: its state and the end of its output.
        if (msg.type === 'attentionRun' && msg.id) {
            runs[msg.id] = msg;
            if (state && state.tab === 'attention') { renderAttention(); } else if (state && state.tab === 'naArchive') { renderArchive(); }
        }
        // Answer done or Skip was refused: the todo is back on the list.
        if (msg.type === 'decisionBack' && msg.key) { delete gone[msg.key]; if (state) { render(); } }
        // A send's outcome (qasend1): the buttons come back; a send that went shows its line, and a Send prompt or Give
        // me more details clears the words and the picks it was made of.
        if (msg.type === 'answerPromptResult' && msg.requestKey) {
            delete inFlight[msg.requestKey];
            if (msg.ok && msg.line && msg.cardKey) {
                (sentLines[msg.cardKey] = sentLines[msg.cardKey] || []).push(msg.line);
                if (msg.clear) { delete words[msg.cardKey]; delete picks[msg.cardKey]; }
            }
            if (state && state.selected) { renderDetail(); }
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
