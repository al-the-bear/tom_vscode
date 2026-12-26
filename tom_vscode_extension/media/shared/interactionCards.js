// @ts-nocheck
// The cards of an open interaction — a question (tomAi_askUser, its answer
// choices, notes, prompts and Give me more details), a tool approval, a plan
// proposal, a picker, an ask waiting in the MD Browser — as the Q&A editor
// (media/qaPanel/main.js) shows them for an open ask of any window. They were
// the cards of the retired user-input panel (Tom AI — Waiting for you) and post
// the very messages it posted, so the host answers them the same way:
//   question: { type: 'submit' | 'answers' | 'moreDetails', requestId, text, answers?, promptIndex? },
//             { type: 'choice', requestId, choiceId };
//   approval: { type: 'approval', id, approved, approveAll };
//   plan:     { type: 'plan', id, accepted, feedback };
//   picker:   { type: 'picker', id, dismissed, selected, other };
//   MD Browser ask: { type: 'reveal', id }.
// Classic script: window.TomInteractionCards.build(interaction, post) answers
// the card's element (or null for an unknown kind); listeners are attached
// with addEventListener, so a nonce-only CSP applies.
(function () {
    /** The message sink of the card being built (set per build). */
    let post = function () { /* set by build */ };

    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    function runLine(i) {
        const parts = ['run ' + i.run];
        if (i.session) { parts.push('session ' + i.session); }
        if (i.queueItemId) { parts.push('item ' + String(i.queueItemId).slice(0, 8)); }
        return el('div', 'ui-run-line', parts.join(' · '));
    }

    // ----- question -------------------------------------------------------------

    function questionCard(i) {
        const data = i.data || {};
        const requestId = data.requestId || i.id;
        const card = el('div', 'ui-card ui-question');
        const titleEl = el('h2', 'ask-title', data.title && typeof data.title === 'string' ? data.title : 'The assistant has some questions');
        titleEl.id = 'askTitle';
        const hint = el('p', 'ask-hint', 'Answer in the box below in your own words. The questions are numbered so you can structure your reply. Your reply is sent back to the assistant exactly as written. You can also answer from Telegram.');
        const listQ = el('ol', 'ask-questions');
        listQ.id = 'askQuestions';
        const answerEl = el('textarea', 'ask-answer');
        answerEl.id = 'askAnswer';
        answerEl.rows = 10;
        answerEl.placeholder = 'Type your answer here…';
        const bar = el('div', 'ask-bar');
        const timerEl = el('span', 'ask-timer');
        timerEl.id = 'askTimer';
        const submitBtn = el('button', 'primary', 'Submit answer');
        submitBtn.id = 'btnSubmit';
        // Beside Send answers: the ask's prompts (answer and queue the prompt after the turn) and Give me more details.
        const prompts = Array.isArray(data.prompts) ? data.prompts : [];
        const promptBtns = prompts.map(function (p, pi) {
            const b = el('button', 'ask-prompt', String(p.label || ''));
            b.setAttribute('data-prompt-index', String(pi));
            b.title = 'Answer as the main button does and queue this prompt after the turn: ' + String(p.text || '');
            b.addEventListener('click', function () { submit(pi); });
            return b;
        });
        const detailsBtn = el('button', 'ask-details', 'Give me more details');
        detailsBtn.id = 'btnMoreDetails';
        detailsBtn.title = 'Answer with a request to explain the questions in full and ask them again (template ask-more-details); your words go with it';
        detailsBtn.addEventListener('click', function () { submit('details'); });
        bar.appendChild(timerEl);
        bar.appendChild(el('div', 'spacer'));
        bar.appendChild(detailsBtn);
        promptBtns.forEach(function (b) { bar.appendChild(b); });
        bar.appendChild(submitBtn);
        card.appendChild(titleEl);
        card.appendChild(runLine(i));
        card.appendChild(hint);
        card.appendChild(listQ);
        card.appendChild(answerEl);
        card.appendChild(bar);

        let submitted = false;
        const questions = Array.isArray(data.questions) ? data.questions : [];
        // Choices (utils/askChoices.ts): `layout[i]` cuts question i at its
        // `{{choice:<id>}}` markers (segments) and names the choices shown under it.
        const choices = Array.isArray(data.choices) ? data.choices : [];
        const layout = Array.isArray(data.layout) ? data.layout : [];
        const choiceButtons = [];
        const selectsAnswers = choices.some(function (c) { return c.kind === 'answer'; });
        const selected = [];
        const notes = [];

        // A choice's `edit` text goes into its question's input when it is selected (to edit in place);
        // it comes out again when another choice is selected, unless the user changed it.
        const filled = [];
        function applyEdit(qi) {
            const note = notes[qi];
            if (!note) { return; }
            const choice = choices.find(function (c) { return c.id === selected[qi]; });
            const text = choice && typeof choice.edit === 'string' ? choice.edit : '';
            if (note.value === '' || note.value === filled[qi]) {
                note.value = text;
                filled[qi] = text;
                note.rows = text ? Math.max(2, Math.min(8, text.split('\n').length + Math.floor(text.length / 90))) : 2;
            }
        }

        function showSelection(qi) {
            choiceButtons.forEach(function (b) {
                if (b.getAttribute('data-question') !== String(qi) || b.getAttribute('data-kind') !== 'answer') { return; }
                const on = b.getAttribute('data-choice-id') === selected[qi];
                b.classList.toggle('selected', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        }

        function lock() {
            submitted = true;
            submitBtn.disabled = true;
            detailsBtn.disabled = true;
            promptBtns.forEach(function (b) { b.disabled = true; });
            choiceButtons.forEach(function (b) { b.disabled = true; });
            notes.forEach(function (n) { if (n) { n.disabled = true; } });
        }

        function choiceButton(id, qi) {
            const choice = choices.find(function (c) { return c.id === id; });
            if (!choice) { return document.createTextNode('{{choice:' + id + '}}'); }
            const btn = el('button', 'ask-choice ask-choice-' + choice.kind, choice.label);
            btn.setAttribute('data-choice-id', choice.id);
            btn.setAttribute('data-question', String(qi));
            btn.setAttribute('data-kind', choice.kind);
            if (choice.kind === 'answer') {
                btn.title = 'Select this answer (click again to clear); sent with Send answers';
                btn.setAttribute('aria-pressed', 'false');
                btn.addEventListener('click', function () {
                    if (submitted) { return; }
                    selected[qi] = selected[qi] === choice.id ? undefined : choice.id;
                    showSelection(qi);
                    applyEdit(qi);
                });
            } else {
                btn.title = choice.kind === 'move' ? 'Moves the process to ' + choice.target + ' when clicked' : choice.label + ' (acts when clicked)';
                btn.addEventListener('click', function () {
                    if (submitted) { return; }
                    lock();
                    btn.classList.add('chosen');
                    post({ type: 'choice', requestId: requestId, choiceId: choice.id });
                });
            }
            choiceButtons.push(btn);
            return btn;
        }

        questions.forEach(function (q, qi) {
            const li = document.createElement('li');
            const place = layout[qi];
            if (place && Array.isArray(place.segments)) {
                place.segments.forEach(function (seg) {
                    li.appendChild(seg.choiceId !== undefined ? choiceButton(seg.choiceId, qi) : document.createTextNode(seg.text));
                });
                if (Array.isArray(place.below) && place.below.length) {
                    const row = el('div', 'ask-choice-row');
                    place.below.forEach(function (id) { row.appendChild(choiceButton(id, qi)); });
                    li.appendChild(row);
                }
                const hasAnswer = choiceButtons.some(function (b) { return b.getAttribute('data-question') === String(qi) && b.getAttribute('data-kind') === 'answer'; });
                if (hasAnswer) {
                    const note = el('textarea', 'ask-note');
                    note.rows = 2;
                    note.setAttribute('data-question', String(qi));
                    note.placeholder = 'Your own words for question ' + (qi + 1) + ' (optional)';
                    notes[qi] = note;
                    li.appendChild(note);
                }
            } else {
                li.textContent = String(q);
            }
            listQ.appendChild(li);
        });

        // Preselected answers (`selected`, e.g. the recommended one), with their edit text.
        questions.forEach(function (_q, qi) {
            const pre = choiceButtons.find(function (b) {
                if (b.getAttribute('data-question') !== String(qi) || b.getAttribute('data-kind') !== 'answer') { return false; }
                const c = choices.find(function (x) { return x.id === b.getAttribute('data-choice-id'); });
                return !!(c && c.selected);
            });
            if (pre) {
                selected[qi] = pre.getAttribute('data-choice-id');
                showSelection(qi);
                applyEdit(qi);
            }
        });

        if (selectsAnswers) {
            submitBtn.textContent = 'Send answers';
            hint.textContent = 'Pick an answer per question (click it again to clear it), add your own words under a question or in the box below, then Send answers. Nothing is sent before.';
            answerEl.placeholder = 'Anything else (optional)…';
            answerEl.rows = 4;
        }

        /**
         * Answer: `how` undefined — as it is; a number — with the ask's prompt of that
         * index (`promptIndex`, queued after the turn); 'details' — Give me more details.
         */
        function submit(how) {
            if (submitted) { return; }
            lock();
            let msg;
            if (selectsAnswers) {
                const answers = questions.map(function (_q, qi) {
                    const a = { text: notes[qi] ? notes[qi].value : '' };
                    if (selected[qi] !== undefined) { a.choiceId = selected[qi]; }
                    return a;
                });
                msg = { type: 'answers', requestId: requestId, answers: answers, text: answerEl.value };
            } else {
                msg = { type: 'submit', requestId: requestId, text: answerEl.value };
            }
            if (how === 'details') { msg.type = 'moreDetails'; }
            if (typeof how === 'number') { msg.promptIndex = how; }
            post(msg);
        }

        submitBtn.addEventListener('click', function () { submit(); });
        function submitOnCtrlEnter(e) {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
        }
        answerEl.addEventListener('keydown', submitOnCtrlEnter);
        notes.forEach(function (n) { if (n) { n.addEventListener('keydown', submitOnCtrlEnter); } });

        if (typeof data.timeoutAt === 'number') {
            const tick = function () {
                if (!card.isConnected && submitted) { return; }
                const remainingMs = data.timeoutAt - Date.now();
                if (remainingMs <= 0) {
                    timerEl.textContent = 'Time is up — the assistant will continue on its own.';
                    timerEl.classList.add('expired');
                    return;
                }
                const totalSec = Math.floor(remainingMs / 1000);
                timerEl.textContent = 'Auto-continues in ' + Math.floor(totalSec / 60) + 'm ' + String(totalSec % 60).padStart(2, '0') + 's';
                setTimeout(tick, 1000);
            };
            tick();
        }
        card.__focus = function () { answerEl.focus(); };
        return card;
    }

    // ----- approval, plan, picker, MD Browser -----------------------------------------

    function buttonRow(buttons) {
        const bar = el('div', 'ask-bar');
        bar.appendChild(el('div', 'spacer'));
        buttons.forEach(function (b) { bar.appendChild(b); });
        return bar;
    }

    function approvalCard(i) {
        const d = i.data || {};
        const card = el('div', 'ui-card ui-approval');
        card.appendChild(el('h2', 'ask-title', 'Tool approval: ' + (d.toolName || '')));
        card.appendChild(runLine(i));
        card.appendChild(el('pre', 'ui-pre', String(d.inputSummary || '')));
        const approve = el('button', 'primary', 'Approve');
        const all = el('button', '', 'Approve all (this tool, this session)');
        const deny = el('button', 'danger', 'Deny');
        function answer(approved, approveAll) {
            [approve, all, deny].forEach(function (b) { b.disabled = true; });
            post({ type: 'approval', id: i.id, approved: approved, approveAll: approveAll });
        }
        approve.addEventListener('click', function () { answer(true, false); });
        all.addEventListener('click', function () { answer(true, true); });
        deny.addEventListener('click', function () { answer(false, false); });
        card.appendChild(buttonRow([deny, all, approve]));
        return card;
    }

    function planCard(i) {
        const d = i.data || {};
        const card = el('div', 'ui-card ui-plan');
        card.appendChild(el('h2', 'ask-title', 'The agent proposes a plan'));
        card.appendChild(runLine(i));
        card.appendChild(el('pre', 'ui-pre', String(d.plan || '')));
        const note = el('textarea', 'ask-note');
        note.rows = 3;
        note.placeholder = 'A note to the agent with Keep planning (optional)';
        card.appendChild(note);
        const accept = el('button', 'primary', 'Accept and leave plan mode');
        const keep = el('button', '', 'Keep planning');
        function answer(accepted) {
            accept.disabled = true; keep.disabled = true; note.disabled = true;
            post({ type: 'plan', id: i.id, accepted: accepted, feedback: note.value });
        }
        accept.addEventListener('click', function () { answer(true); });
        keep.addEventListener('click', function () { answer(false); });
        card.appendChild(buttonRow([keep, accept]));
        return card;
    }

    function pickerCard(i) {
        const d = i.data || {};
        const items = Array.isArray(d.items) ? d.items : [];
        const many = d.canPickMany === true;
        const card = el('div', 'ui-card ui-picker');
        card.appendChild(el('h2', 'ask-title', d.title || 'Pick'));
        card.appendChild(runLine(i));
        if (d.prompt) { card.appendChild(el('p', 'ask-hint', String(d.prompt))); }
        const list = el('div', 'ui-picker-list');
        const inputs = items.map(function (it, idx) {
            const row = el('label', 'ui-picker-item');
            const input = document.createElement('input');
            input.type = many ? 'checkbox' : 'radio';
            input.name = 'pick-' + i.id;
            input.value = String(idx);
            row.appendChild(input);
            row.appendChild(document.createTextNode(' ' + (it.label || '') + (it.description ? ' — ' + it.description : '')));
            list.appendChild(row);
            return input;
        });
        card.appendChild(list);
        const other = el('input', 'ui-picker-other');
        other.type = 'text';
        other.placeholder = 'Other… (your own answer)';
        card.appendChild(other);
        const choose = el('button', 'primary', 'Choose');
        const dismiss = el('button', '', 'Dismiss');
        function done(dismissed) {
            choose.disabled = true; dismiss.disabled = true;
            const selected = inputs.filter(function (x) { return x.checked; }).map(function (x) { return Number(x.value); });
            post({ type: 'picker', id: i.id, dismissed: dismissed, selected: selected, other: other.value });
        }
        choose.addEventListener('click', function () { done(false); });
        dismiss.addEventListener('click', function () { done(true); });
        card.appendChild(buttonRow([dismiss, choose]));
        return card;
    }

    function mdBrowserCard(i) {
        const d = i.data || {};
        const card = el('div', 'ui-card ui-mdbrowser');
        card.appendChild(el('h2', 'ask-title', 'Waiting in the MD Browser' + (d.title ? ': ' + d.title : '')));
        card.appendChild(runLine(i));
        card.appendChild(el('p', 'ask-hint', String(d.file || '')));
        const show = el('button', 'primary', 'Show it');
        show.addEventListener('click', function () { post({ type: 'reveal', id: i.id }); });
        card.appendChild(buttonRow([show]));
        return card;
    }

    // ----- a waiting Needs-attention item (needattn4) -----------------------------

    /** The codicon of an action's kind (as the Needs attention tab shows it). */
    const ATT_ICON = { answer: 'reply', run: 'terminal', copy: 'copy', queueTodo: 'list-ordered', sendPrompt: 'send' };

    /**
     * A Needs-attention item someone waits on (`mode: wait`): where it comes from, its text (rendered by the host),
     * its actions as buttons and Dismiss. A click posts `attentionAction` {id, action} or `attentionDismiss` {id}; the
     * host records the answer the waiting script or agent reads.
     */
    function attentionCard(i) {
        const d = i.data || {};
        const s = d.source || {};
        const card = el('div', 'ui-card ui-attention');
        card.appendChild(el('h2', 'ask-title', 'Waiting for your answer: ' + (d.title || i.title || '')));
        const from = [s.script || 'a script', s.quest ? 'quest ' + s.quest + (s.run ? ' (run ' + s.run + ')' : '') : '', 'on ' + (s.host || 'unknown host')]
            .filter(function (x) { return x; }).join(', ');
        card.appendChild(el('div', 'ui-run-line', 'from ' + from + (s.cwd ? ' · in ' + s.cwd : '')
            + (s.quest && s.run ? ' · the run waits for you' : ' · no run waits: it names no quest and run')));
        if (d.textHtml) {
            const text = el('div', 'ui-attention-text');
            // Rendered by the host from the item's Markdown (utils/questLogMarkdown.ts), as the Needs attention tab shows it.
            text.innerHTML = String(d.textHtml);
            card.appendChild(text);
        }
        const buttons = (Array.isArray(d.actions) ? d.actions : []).map(function (a, idx) {
            const b = el('button', idx === 0 ? 'primary' : '', a.label || a.id);
            b.setAttribute('data-att-action', String(a.id));
            // A copy action's text: a remote page copies it within the tap (the host records the click).
            if (a.copy) { b.setAttribute('data-copy', String(a.copy)); }
            if (a.detail) { b.title = a.detail; }
            const icon = el('span', 'codicon codicon-' + (ATT_ICON[a.kind] || 'circle-filled'));
            b.insertBefore(icon, b.firstChild);
            b.addEventListener('click', function () { done(); post({ type: 'attentionAction', id: i.id, action: a.id }); });
            return b;
        });
        const dismiss = el('button', '', 'Dismiss');
        dismiss.title = 'Take it away; the waiting script or agent is told it was dismissed';
        dismiss.addEventListener('click', function () { done(); post({ type: 'attentionDismiss', id: i.id }); });
        function done() { buttons.concat([dismiss]).forEach(function (b) { b.disabled = true; }); }
        card.appendChild(buttonRow(buttons.concat([dismiss])));
        return card;
    }

    const BUILDERS = { question: questionCard, approval: approvalCard, plan: planCard, picker: pickerCard, mdBrowser: mdBrowserCard, attention: attentionCard };

    /**
     * The card of interaction `i` ({id, kind, run, title, data, session?, queueItemId?}); its messages go to
     * `sink(message)`. Null for a kind without a card.
     */
    function build(i, sink) {
        const builder = BUILDERS[i && i.kind];
        if (!builder) { return null; }
        post = sink;
        const card = builder(i);
        card.setAttribute('data-id', i.id);
        card.setAttribute('data-kind', i.kind);
        return card;
    }

    window.TomInteractionCards = { build: build, kinds: Object.keys(BUILDERS) };
})();
