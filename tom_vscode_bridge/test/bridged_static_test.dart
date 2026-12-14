// A script reaches the statics of a bridged class while the bridge library
// exports `vsCodeBridgeDefinition` (a tom_d4rt `BridgedClass` value).
//
// A class value used in a script (`TodoWire` in `TodoWire.fromBridge(...)`)
// must resolve to the class's statics. It once was dispatched as an instance
// of the bridged `BridgedClass` type instead, and the call failed with
// "Bridged class 'BridgedClass' has no instance method"; tom_d4rt 1.280.0
// fixed the interpreter and the generator never bridges `BridgedClass`.

import 'package:test/test.dart';
import 'package:tom_vscode_bridge/bridge_server.dart';
import 'package:tom_vscode_bridge/src/d4rt_bridges/tom_vscode_bridge_bridges.b.dart'
    as all_bridges;

void main() {
  test('BRIDGE-STATIC-01: a script calls a static of a bridged class '
      '[2026-12-14] (PASS)', () async {
    // The package's own bridges, registered as a consumer's tom_bs does.
    final bridge = VSCodeBridgeServer(
      additionalBridgeRegistrars: [
        (d4rt) => all_bridges.AllBridge.registerBridges(
          d4rt,
          'package:tom_vscode_bridge/tom_vscode_bridge.dart',
        ),
      ],
    );
    const script = '''
import 'package:tom_vscode_bridge/tom_vscode_bridge.dart';

dynamic main() {
  final todo = TodoWire.fromBridge(<String, dynamic>{
    'id': 't1',
    'title': 'A todo',
    'status': 'not-started',
  });
  return todo.todo.id;
}
''';
    final answer = await bridge.handleCliRequest(
      'executeScriptVcb',
      {'script': script},
      'static-1',
      (_) {},
    );
    expect(answer?['success'], isTrue, reason: '${answer?['error']}');
    expect(answer?['result'], 't1');
  });
}
