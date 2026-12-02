// Quest TODO panel — prefix grouping.
//
// Pure string/array logic with no DOM and no `vscode` handle, kept in its own
// file so it can be loaded into a bare `vm` sandbox and unit-tested directly
// (src/utils/__tests__/questTodoPrefixGroups.test.ts). Prepended to main.js by
// getQuestTodoScript(); classic script, so the declarations below are globals
// that main.js can call.

/** Label of the catch-all group for todos whose id yields no prefix. */
var QT_UNPREFIXED_LABEL = 'Unprefixed';

/**
 * @typedef {{ id?: unknown }} QtTodoLike
 * @typedef {{ prefix: string, label: string, todos: QtTodoLike[] }} QtPrefixGroup
 */

/**
 * Grouping key of a todo id (tom_todo_model `tomTodoGroupOf`): a leading
 * number is part of the group's name and only sorts the groups
 * (`001_cleanup1` → `001_cleanup`); after it, everything up to the first
 * digit, which starts the todo's number.
 *
 * Returns `''` — meaning "no prefix" — when no number follows the prefix
 * (`aaa_cleanup`, `001_cleanup`). Separators are kept verbatim (`qr-4` →
 * `qr-`): the rule is the literal text, not a normalised key, so ids the
 * author spelled differently stay in different groups.
 *
 * @param {unknown} id
 * @returns {string}
 */
function qtTodoPrefix(id) {
    if (id === null || id === undefined) { return ''; }
    var m = /^([0-9]*)([^0-9]*)[0-9]/.exec(String(id));
    // A leading number names a group only together with the text after it.
    if (!m || (m[1] && !m[2])) { return ''; }
    return m[1] + m[2];
}

/**
 * Natural order of two strings: digit runs compare by value (`qr2` before
 * `qr10`), letters without regard to case; equal that way, by code point, so
 * the order is total and the same on every machine.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function qtNaturalCompare(a, b) {
    var cmp = a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) { return cmp; }
    return a < b ? -1 : a > b ? 1 : 0;
}

/** @param {QtTodoLike} t */
function qtIdText(t) {
    return t && t.id !== null && t.id !== undefined ? String(t.id) : '';
}

/**
 * Compare two todos by id in natural order (`qr2` before `qr10`) — the
 * list's `id` sort, and its order when no sort is chosen.
 *
 * @param {QtTodoLike} a
 * @param {QtTodoLike} b
 * @returns {number}
 */
function qtCompareTodoIds(a, b) {
    return qtNaturalCompare(qtIdText(a), qtIdText(b));
}

/**
 * Split a todo list into prefix groups for the list pane.
 *
 * The groups are **sorted naturally by prefix** (`001_cleanup` before `002_x` before `qr`), the `Unprefixed`
 * catch-all last — whatever the list's sort and filter, so every group is
 * always in the same place. Inside a group the todos keep the incoming order:
 * the list's sort (by id in natural order when none is chosen). The filter
 * still decides which todos appear.
 *
 * @param {QtTodoLike[] | null | undefined} todos
 * @returns {QtPrefixGroup[]}
 */
function qtGroupTodosByPrefix(todos) {
    var list = todos || [];
    // '#'-namespaced keys: a bare `{}` lookup reports inherited names such as
    // `constructor` and `toString` as already present, which would drop every
    // todo whose prefix happens to spell one.
    /** @type {Record<string, QtPrefixGroup>} */
    var byKey = {};
    /** @type {string[]} */
    var order = [];
    /** @type {QtPrefixGroup | null} */
    var unprefixed = null;

    for (var i = 0; i < list.length; i++) {
        var todo = list[i];
        var prefix = qtTodoPrefix(todo ? todo.id : undefined);
        if (!prefix) {
            if (!unprefixed) { unprefixed = { prefix: '', label: QT_UNPREFIXED_LABEL, todos: [] }; }
            unprefixed.todos.push(todo);
            continue;
        }
        var key = '#' + prefix;
        if (!Object.prototype.hasOwnProperty.call(byKey, key)) {
            byKey[key] = { prefix: prefix, label: prefix, todos: [] };
            order.push(key);
        }
        byKey[key].todos.push(todo);
    }

    var groups = order
        .map(function(k) { return byKey[k]; })
        .sort(/** @param {QtPrefixGroup} a @param {QtPrefixGroup} b */ function(a, b) { return qtNaturalCompare(a.prefix, b.prefix); });
    if (unprefixed) { groups.push(unprefixed); }
    return groups;
}

/**
 * The stem of a group prefix (vscimpb175): the text after its first underscore, a trailing `-` or `_` dropped —
 * `01b_flutterm` → `flutterm`, `02_wslayout-` → `wslayout`. A prefix without an underscore (`vscimpb`, `qr`) has no
 * stem: ''.
 *
 * @param {string | null | undefined} prefix
 * @returns {string}
 */
function qtPrefixStem(prefix) {
    var p = String(prefix || '');
    var at = p.indexOf('_');
    if (at < 0) { return ''; }
    return p.substring(at + 1).replace(/[-_]+$/, '');
}

/**
 * The prefix groups ordered by stem (the sort picker's "Sort groups by stem", vscimpb175): the groups with a stem
 * first, alphabetically by stem (any case); the same stem (`01b_rdv`, `02b_rdv`) in natural order of the whole prefix;
 * then the groups without a stem, alphabetically by prefix (any case); `Unprefixed` (prefix '') last. A tie (the same
 * prefix of two quests in a list of several) keeps the quest order. Returns a new array; the groups' rows are untouched.
 *
 * @template {{ prefix: string, quest?: string }} G
 * @param {G[]} groups
 * @returns {G[]}
 */
function qtOrderGroupsByStem(groups) {
    var lower = function(/** @type {string} */ x) { return x.toLowerCase(); };
    return (groups || []).slice().sort(function(a, b) {
        if (!a.prefix !== !b.prefix) { return a.prefix ? -1 : 1; }
        var sa = qtPrefixStem(a.prefix);
        var sb = qtPrefixStem(b.prefix);
        if (!sa !== !sb) { return sa ? -1 : 1; }
        var byStem = sa ? qtNaturalCompare(lower(sa), lower(sb)) : qtNaturalCompare(lower(a.prefix), lower(b.prefix));
        return byStem || qtNaturalCompare(a.prefix, b.prefix) || qtNaturalCompare(a.quest || '', b.quest || '');
    });
}

/**
 * @typedef {{ ref: string, quest?: string, id?: string, title?: string, status?: string, found?: boolean }} QtGroupMemberInfo
 * @typedef {{ id?: unknown, title?: string, status?: string, comprised_of?: string[], group_members?: QtGroupMemberInfo[] }} QtGroupTodoLike
 * @typedef {{ ref: string, row: QtTodoLike | null, title: string, status: string, foreign: boolean, found: boolean }} QtGroupMember
 * @typedef {{ todo: QtGroupTodoLike, members: QtGroupMember[], done: number, total: number }} QtTodoGroup
 */

/**
 * The prefix groups of a list holding several quests: one group per quest and prefix, so a prefix two quests use
 * gives two groups — a group is always one quest's (its walk, its rename and its group todos are that quest's).
 * Each group carries its `quest` and an expand `key` (`<quest>::<prefix>`). Order: by prefix (natural), a prefix
 * shared by quests by quest; the `Unprefixed` groups last, by quest.
 *
 * @param {QtTodoLike[] | null | undefined} todos
 * @param {(t: QtTodoLike) => string} questOf the quest a row belongs to
 * @returns {Array<QtPrefixGroup & { quest: string, key: string }>}
 */
function qtGroupTodosByQuestPrefix(todos, questOf) {
    var split = qtSplitByQuest(todos, questOf);
    /** @type {Array<QtPrefixGroup & { quest: string, key: string }>} */
    var out = [];
    split.quests.forEach(function(q) {
        qtGroupTodosByPrefix(split.byQuest['#' + q]).forEach(function(g) {
            out.push({ prefix: g.prefix, label: g.label, todos: g.todos, quest: q, key: q + '::' + g.prefix });
        });
    });
    out.sort(function(a, b) {
        if (!a.prefix !== !b.prefix) { return a.prefix ? -1 : 1; }
        return qtNaturalCompare(a.prefix, b.prefix) || qtNaturalCompare(a.quest, b.quest);
    });
    return out;
}

/**
 * The rows of a list by quest, the quests in natural order.
 *
 * @param {QtTodoLike[] | null | undefined} todos
 * @param {(t: QtTodoLike) => string} questOf
 * @returns {{ quests: string[], byQuest: Record<string, QtTodoLike[]> }}
 */
function qtSplitByQuest(todos, questOf) {
    /** @type {Record<string, QtTodoLike[]>} */
    var byQuest = {};
    /** @type {string[]} */
    var quests = [];
    (todos || []).forEach(function(t) {
        var q = String(questOf(t) || '');
        if (!Object.prototype.hasOwnProperty.call(byQuest, '#' + q)) { byQuest['#' + q] = []; quests.push(q); }
        byQuest['#' + q].push(t);
    });
    quests.sort(qtNaturalCompare);
    return { quests: quests, byQuest: byQuest };
}

/** Statuses a group member counts as done with. */
var QT_GROUP_DONE = ['completed', 'cancelled'];

/**
 * The todo groups of a list (vscimpb126): every todo with status `group` or a
 * `comprised_of`, sorted by title (natural order), each with its members in
 * `comprised_of` order and its progress (done / all, counted over every
 * member, whatever the filter).
 *
 * A member of this quest is shown by its row when `todos` (the filtered list)
 * holds it; one the filter hides is left out (`row` null and not foreign —
 * the caller skips it). A member of another quest (`<quest>/<id>`) has no row
 * here and is shown by its ref, title and status (`foreign`).
 *
 * @param {QtGroupTodoLike[] | null | undefined} todos the list's (filtered) rows
 * @param {string} questId the list's quest; a member ref `<questId>/<id>` is this quest's
 * @returns {QtTodoGroup[]}
 */
function qtTodoGroupsOf(todos, questId) {
    var list = todos || [];
    /** @type {Record<string, QtGroupTodoLike>} */
    var byId = {};
    for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].id !== null && list[i].id !== undefined) { byId['#' + String(list[i].id)] = list[i]; }
    }
    /** @type {QtTodoGroup[]} */
    var out = [];
    for (var k = 0; k < list.length; k++) {
        var t = list[k];
        if (!t) { continue; }
        var comprised = Array.isArray(t.comprised_of) ? t.comprised_of : [];
        if (t.status !== 'group' && !comprised.length) { continue; }
        /** @type {QtGroupMemberInfo[]} */
        var infos = Array.isArray(t.group_members) && t.group_members.length === comprised.length
            ? t.group_members
            : comprised.map(function(ref) { return { ref: ref }; });
        /** @type {QtGroupMember[]} */
        var members = infos.map(function(m) {
            var ref = String(m.ref);
            var slash = ref.indexOf('/');
            var local = slash < 0 || (!!questId && ref.slice(0, slash) === questId);
            var localId = slash < 0 ? ref : ref.slice(slash + 1);
            var row = local && Object.prototype.hasOwnProperty.call(byId, '#' + localId) ? byId['#' + localId] : null;
            return {
                ref: ref,
                row: row,
                title: String((row && row.title) || m.title || ''),
                status: String((row && row.status) || m.status || ''),
                foreign: !local,
                found: !!row || m.found === true,
            };
        });
        var done = 0;
        for (var d = 0; d < infos.length; d++) {
            var st = members[d].row ? members[d].status : String(infos[d].status || '');
            if (QT_GROUP_DONE.indexOf(st) >= 0) { done++; }
        }
        out.push({ todo: t, members: members, done: done, total: members.length });
    }
    out.sort(/** @param {QtTodoGroup} a @param {QtTodoGroup} b */ function(a, b) {
        return qtNaturalCompare(String(a.todo.title || a.todo.id || ''), String(b.todo.title || b.todo.id || ''));
    });
    return out;
}

/**
 * The todo groups of a list holding several quests: each quest's group todos with the members resolved in that
 * quest (a member id names a todo of the group's own quest), sorted by title over all of them; each carries its
 * `quest`.
 *
 * @param {QtGroupTodoLike[] | null | undefined} todos
 * @param {(t: QtGroupTodoLike) => string} questOf
 * @returns {Array<QtTodoGroup & { quest: string }>}
 */
function qtTodoGroupsByQuest(todos, questOf) {
    var split = qtSplitByQuest(todos, questOf);
    /** @type {Array<QtTodoGroup & { quest: string }>} */
    var out = [];
    split.quests.forEach(function(q) {
        qtTodoGroupsOf(split.byQuest['#' + q], q).forEach(function(g) {
            out.push({ todo: g.todo, members: g.members, done: g.done, total: g.total, quest: q });
        });
    });
    out.sort(function(a, b) {
        return qtNaturalCompare(String(a.todo.title || a.todo.id || ''), String(b.todo.title || b.todo.id || '')) || qtNaturalCompare(a.quest, b.quest);
    });
    return out;
}
