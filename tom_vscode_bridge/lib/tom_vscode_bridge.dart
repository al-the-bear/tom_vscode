/// VS Code Bridge Library
/// 
/// Provides JSON-RPC bridge between Dart and TypeScript (VS Code Extension)
/// and comprehensive Dart wrappers for the VS Code API.
/// 
/// The VS Code API wrappers are in the `tom_vscode_scripting_api` package.
library;

// Core bridge
export 'bridge_server.dart';

// Script execution API. `vsCodeBridgeDefinition` (the bridge server's own
// registration, a tom_d4rt `BridgedClass`) stays inside the package: exported,
// d4rtgen bridges tom_d4rt's BridgedClass type, and a script's class values
// (BridgedClass objects at run time) are then dispatched as instances of it, so
// `TodoWire.fromBridge(...)` fails with "Bridged class 'BridgedClass' has no
// instance method" (vscimpb160).
export 'script_api.dart' hide vsCodeBridgeDefinition;

// Re-export VS Code API from tom_vscode_scripting_api
export 'package:tom_vscode_scripting_api/tom_vscode_scripting_api.dart';
