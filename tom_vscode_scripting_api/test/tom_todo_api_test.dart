/// Tests for the todo facade over the shared todo model (tom_todo_model).
///
/// The extension answers in two shapes: quest and workspace todos as their
/// YAML fields plus `_sourceFile` / `_extra` (fields its reader does not
/// enumerate), session todos as `{id, title, details, status: pending|done,
/// createdAt, ...}`; `todo.listAllVce` adds `_scope`. [TodoWire] maps both
/// onto [TomItem] and back.
///
///   TODOAPI-1 a quest todo: every schema field, `_sourceFile` kept beside it
///   TODOAPI-2 `_extra`: schema fields merged into the todo, others kept apart
///   TODOAPI-3 dates: `YYYY-MM-DD`, or the date of an ISO timestamp
///   TODOAPI-4 a todo without a title takes its id as the title
///   TODOAPI-5 a session todo: details, pending/done, createdAt/updatedAt
///   TODOAPI-6 writing: the schema map for quest/workspace, the session shape
///   TODOAPI-7 a list keeps the todos it can read and names the ones it cannot
///   TODOAPI-8 the API: ops, params, `_scope`, a missing todo is null
///   TODOAPI-9 the published floor admits no tom_todo_model before 1.2.0: the
///             extension writes `blocking` (1.2.0) and `user_action` (1.1.0),
///             which an older model reads as unknown keys
///   TODOAPI-10 a todo file with every key of the release model (tom_todo_model
///             7.0.0: a release todo with a release phase todo, a reference
///             entry, `processes`, an issue item, a todo in status `failed`)
///             is read without a refusal or an unknown key
library;

import 'dart:io';

import 'package:test/test.dart';
import 'package:tom_todo_model/tom_todo_model.dart'
    show TomItemType, TomTodoFile, TomTodoGroupKind;
import 'package:tom_vscode_scripting_api/tom_vscode_scripting_api.dart';

class _FakeAdapter implements VSCodeAdapter {
  String? lastMethod;
  Map<String, dynamic>? lastParams;
  final Map<String, dynamic> response;

  _FakeAdapter(this.response);

  @override
  Future<Map<String, dynamic>> sendRequest(
    String method,
    Map<String, dynamic> params, {
    String? scriptName,
    Duration timeout = const Duration(seconds: 60),
  }) async {
    lastMethod = method;
    lastParams = params;
    return response;
  }
}

Map<String, dynamic> _questJson() => {
  'id': 'vex1_ajug-add-retry',
  'title': 'Add retry',
  'description': 'Retry the send.',
  'status': 'decision-needed',
  'priority': 'high',
  'tags': ['queue'],
  'scope': {
    'projects': ['tom_vscode_extension'],
    'files': ['src/a.ts'],
  },
  'references': [
    {'path': 'src/a.ts', 'lines': '1-4'},
  ],
  'dependencies': ['vex0'],
  'blocked_by': ['vex2'],
  'decisions': [
    {'summary': 'How often', 'decision_needed': 'Once or twice?'},
  ],
  'notes': 'n',
  'created': '2026-10-20',
  'updated': '2026-10-21',
  'completed_by': 'x',
  'execution_role': 'software_engineer',
  'bundle_id': 'b1',
  '_sourceFile': 'todos.vscode_extension.todo.yaml',
};

void main() {
  group('TodoWire.fromBridge', () {
    test('TODOAPI-1: a quest todo with every field it carries', () {
      final entry = TodoWire.fromBridge(_questJson());
      final todo = entry.todo;
      expect(todo.id, 'vex1_ajug-add-retry');
      expect(todo.headline, 'Add retry');
      expect(todo.status, TomTodoStatus.decisionNeeded);
      expect(todo.priority, TomTodoPriority.high);
      expect(todo.workflow!.scope!.files, ['src/a.ts']);
      expect(todo.workflow!.scope!.projects, ['tom_vscode_extension']);
      expect(todo.links.external.single.lines, '1-4');
      expect(todo.blockedBy, ['vex2']);
      expect(todo.workflow!.decisions.single.isOpen, isTrue);
      expect(todo.workflow!.executionRole, 'software_engineer');
      expect(todo.workflow!.bundleId, 'b1');
      expect(TomItem.encodeDate(todo.created!), '2026-10-20');
      expect(entry.sourceFile, 'todos.vscode_extension.todo.yaml');
      expect(entry.level, isNull);
      expect(entry.unknownFields, isEmpty);
    });

    test(
      'TODOAPI-10: a repeated todo: its status, rule, next repetition and count',
      () {
        final json = _questJson()
          ..['status'] = 'waiting-for-repeat'
          ..['repeat'] = {
            'rule': 'weekly',
            'every': 2,
            'weekdays': ['mon', 'thu'],
            'time': '10:00',
          }
          ..['next_repeat'] = '2026-11-16T10:00+01:00'
          ..['repeat_count'] = 3;
        final entry = TodoWire.fromBridge(json);
        final todo = entry.todo;
        expect(todo.status, TomTodoStatus.waitingForRepeat);
        expect(todo.repeat!.rule, TomTodoRepeatRule.weekly);
        expect(todo.repeat!.every, 2);
        expect(todo.repeat!.weekdays, ['mon', 'thu']);
        expect(todo.nextRepeat, '2026-11-16T10:00+01:00');
        expect(todo.repeatCount, 3);
        expect(
          entry.unknownFields,
          isEmpty,
          reason: 'the model has a field for each',
        );
        final back = TodoWire.toBridge(todo);
        expect(back['status'], 'waiting-for-repeat');
        expect((back['repeat'] as Map)['rule'], 'weekly');
        expect(back['next_repeat'], '2026-11-16T10:00+01:00');
        expect(back['repeat_count'], 3);
        expect(TodoWire.toSessionBridge(todo)['status'], 'pending');
      },
    );

    test('TODOAPI-11: a todo group: its status and members', () {
      final json = _questJson()
        ..['status'] = 'group'
        ..['comprised_of'] = ['tdm1_akpu-a', 'd4rt/ghissues64_akpu-b'];
      final entry = TodoWire.fromBridge(json);
      final todo = entry.todo;
      expect(todo.status, TomTodoStatus.group);
      expect(todo.isGroup, isTrue);
      expect(todo.comprisedOf, ['tdm1_akpu-a', 'd4rt/ghissues64_akpu-b']);
      expect(
        entry.unknownFields,
        isEmpty,
        reason: 'the model has a field for each',
      );
      final back = TodoWire.toBridge(todo);
      expect(back['status'], 'group');
      expect(back['comprised_of'], ['tdm1_akpu-a', 'd4rt/ghissues64_akpu-b']);
      // A session todo has no groups: a group is written as pending.
      expect(TodoWire.toSessionBridge(todo)['status'], 'pending');
    });

    test('TODOAPI-2: _extra fields the schema has join the todo', () {
      final json = _questJson()
        ..['_extra'] = {
          'due': '2026-11-01',
          'estimate': 'PT2H',
          'blocked_until': ['tom_todo_model >= 1.1.0'],
          'author': 'me',
          'my_own_key': 42,
        };
      final entry = TodoWire.fromBridge(json);
      expect(TomItem.encodeDate(entry.todo.due!), '2026-11-01');
      expect(entry.todo.estimate, 'PT2H');
      expect(entry.todo.blockedUntil, ['tom_todo_model >= 1.1.0']);
      expect(entry.todo.author, 'me');
      expect(entry.unknownFields, {'my_own_key': 42});
    });

    test('TODOAPI-3: dates are dates, a timestamp gives its date', () {
      final json = _questJson()
        ..['created'] = '2026-10-20T13:45:00.000Z'
        ..['completed_date'] = '2026-10-21';
      final todo = TodoWire.fromBridge(json).todo;
      expect(TomItem.encodeDate(todo.created!), '2026-10-20');
      expect(TomItem.encodeDate(todo.completedDate!), '2026-10-21');
      final bad = TodoWire.fromBridge(_questJson()..['updated'] = 'yesterday');
      expect(bad.todo.updated, isNull);
      expect(bad.unknownFields, {'updated': 'yesterday'});
    });

    test('TODOAPI-4: no title: the id stands in', () {
      final json = _questJson()..remove('title');
      expect(TodoWire.fromBridge(json).todo.headline, 'vex1_ajug-add-retry');
    });

    test('TODOAPI-5: a session todo', () {
      final entry = TodoWire.fromBridge({
        'id': 'wt-3',
        'title': 'Look at the log',
        'details': 'after the build',
        'priority': 'medium',
        'tags': ['later'],
        'status': 'done',
        'createdAt': '2026-10-19T08:00:00.000Z',
        'updatedAt': '2026-10-21T09:30:00.000Z',
        'source': 'copilot',
        '_scope': 'session',
      });
      expect(entry.level, TodoLevel.session);
      expect(entry.todo.description, 'after the build');
      expect(entry.todo.status, TomTodoStatus.completed);
      expect(TomItem.encodeDate(entry.todo.created!), '2026-10-19');
      expect(TomItem.encodeDate(entry.todo.updated!), '2026-10-21');
      expect(entry.unknownFields, {'source': 'copilot'});
      final pending = TodoWire.fromBridge({
        'id': 'wt-4',
        'title': 't',
        'status': 'pending',
        'priority': 'low',
        'tags': <String>[],
        'createdAt': '2026-10-19T08:00:00.000Z',
        'updatedAt': '2026-10-19T08:00:00.000Z',
        'source': 'user',
      });
      expect(pending.level, TodoLevel.session, reason: 'known by its shape');
      expect(pending.todo.status, TomTodoStatus.notStarted);
    });
  });

  group('TodoWire.toBridge', () {
    test('TODOAPI-6: the schema map, and the session shape', () {
      final todo = TodoWire.fromBridge(_questJson()).todo;
      final map = TodoWire.toBridge(todo);
      expect(map, todo.toMap());
      expect(map.containsKey('_sourceFile'), isFalse);

      final session = TomItem(
        id: 'wt-5',
        headline: 'Check',
        description: 'the queue',
        status: TomTodoStatus.completed,
        priority: TomTodoPriority.high,
        tags: ['q'],
      );
      expect(TodoWire.toSessionBridge(session), {
        'id': 'wt-5',
        'title': 'Check',
        'details': 'the queue',
        'status': 'done',
        'priority': 'high',
        'tags': ['q'],
      });
      session.status = TomTodoStatus.inProgress;
      expect(TodoWire.toSessionBridge(session)['status'], 'pending');
    });
  });

  group('TomTodoApi', () {
    test('TODOAPI-7: a list keeps what it can read, names the rest', () async {
      TomTodoApi.setAdapter(
        _FakeAdapter({
          'todos': [
            _questJson(),
            {'id': 'broken', 'title': 't', 'status': 'someday'},
          ],
          'questId': 'vscode_extension',
        }),
      );
      final result = await TomTodoApi.listQuestTodos('vscode_extension');
      expect(result.todos.map((t) => t.id), ['vex1_ajug-add-retry']);
      expect(result.entries.single.sourceFile, isNotNull);
      expect(result.questId, 'vscode_extension');
      expect(result.invalid.single.id, 'broken');
      expect(result.invalid.single.error, contains('someday'));
    });

    test('TODOAPI-8: ops, params, scope and a missing todo', () async {
      final adapter = _FakeAdapter({
        'todos': [
          _questJson()..['_scope'] = 'quest',
          {
            'id': 'wt-1',
            'title': 's',
            'status': 'pending',
            'priority': 'medium',
            'tags': <String>[],
            'createdAt': '2026-10-21T00:00:00.000Z',
            'updatedAt': '2026-10-21T00:00:00.000Z',
            'source': 'user',
            '_scope': 'session',
          },
        ],
      });
      TomTodoApi.setAdapter(adapter);
      final all = await TomTodoApi.listAllTodos(includeWorkspace: false);
      expect(adapter.lastMethod, 'todo.listAllVce');
      expect(adapter.lastParams!['includeWorkspace'], isFalse);
      expect(all.entries.map((e) => e.level), [
        TodoLevel.quest,
        TodoLevel.session,
      ]);

      final created = _FakeAdapter(_questJson());
      TomTodoApi.setAdapter(created);
      final todo = TomItem(id: 'n1', headline: 'New', description: 'd');
      final entry = await TomTodoApi.createQuestTodo(
        'vscode_extension',
        todo,
        file: 'f.todo.yaml',
      );
      expect(created.lastMethod, 'todo.createQuestVce');
      expect(created.lastParams!['todo'], todo.toMap());
      expect(created.lastParams!['file'], 'f.todo.yaml');
      expect(entry.todo.id, 'vex1_ajug-add-retry');

      final session = _FakeAdapter({
        'id': 'wt-2',
        'title': 'New',
        'details': 'd',
        'status': 'pending',
        'priority': 'medium',
        'tags': <String>[],
        'createdAt': '2026-10-21T00:00:00.000Z',
        'updatedAt': '2026-10-21T00:00:00.000Z',
        'source': 'copilot',
      });
      TomTodoApi.setAdapter(session);
      await TomTodoApi.createSessionTodo(todo);
      expect(session.lastMethod, 'todo.createSessionVce');
      expect(session.lastParams!['todo'], TodoWire.toSessionBridge(todo));

      // The extension answers a missing todo with null, which reaches the
      // adapter as an empty map.
      TomTodoApi.setAdapter(_FakeAdapter({}));
      expect(await TomTodoApi.getQuestTodo('q', 'none'), isNull);
      expect(await TomTodoApi.getSessionTodo('none'), isNull);
    });
  });

  test('TODOAPI-9: the tom_todo_model floor is 2.0.0', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    final m = RegExp(
      r'^\s+tom_todo_model:\s*\^(\d+)\.(\d+)\.(\d+)\s*$',
      multiLine: true,
    ).firstMatch(pubspec);
    expect(m, isNotNull, reason: 'tom_todo_model is declared as ^x.y.z');
    final floor = [for (var i = 1; i <= 3; i++) int.parse(m!.group(i)!)];
    expect(
      floor[0] >= 2,
      isTrue,
      reason:
          'declared ^${floor.join('.')}; 2.0.0 carries repeated todos (`waiting-for-repeat`, `repeat`)',
    );
  });

  test('TODOAPI-12: every key of the release model is read', () {
    final file = TomTodoFile.parse(
      File('test/fixtures/release_model.todo.yaml').readAsStringSync(),
    );
    expect(file.entries.map((e) => e.error), everyElement(isNull));
    final entries = [
      for (final e in file.entries)
        TodoWire.fromBridge({
          ...e.raw,
          '_sourceFile': 'todos.tom_uam.todo.yaml',
        }),
    ];
    expect(entries.map((e) => e.unknownFields), everyElement(isEmpty));
    final byId = {for (final e in entries) e.todo.id: e.todo};
    expect(byId['rel1']!.workflow!.groupKind, TomTodoGroupKind.release);
    expect(byId['relph1']!.workflow!.releasePhase, 'gate2');
    expect(byId['01b_rel4_alek-tenant-export-api']!.isPointer, isTrue);
    expect(TodoWire.toBridge(byId['01b_rel4_alek-tenant-export-api']!), {
      'id': '01b_rel4_alek-tenant-export-api',
      'ref': 'tom_core/01b_rel4_alek-tenant-export-api',
    });
    expect(byId['w1']!.status, TomTodoStatus.failed);
    expect(byId['w1']!.workflow!.processes.single.status, 'refused');
    expect(byId['UAM-alghAb']!.types(), {TomItemType.issue});
    expect(byId['UAM-alghAb']!.issue!.severity, 'high');
    expect(byId['cand1']!.workflow!.groupKind, TomTodoGroupKind.candidates);
  });
}
