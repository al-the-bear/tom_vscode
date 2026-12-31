# Migration path dependencies — branch vscode_api_migration

The `path:` (Dart) and `file:` (npm) dependencies on another `@api_migration` worktree that exist only on this branch, for the lifetime of the idea agentkit_and_om (quest ai_runtime). Every todo that adds one adds a row; the final merge replaces each with the published version named here, and its check fails while one is left.

| File | Dependency | Replacing version |
| --- | --- | --- |
| `tom_vscode_extension/package.json` | `tom_aiom_ts_api: file:../../ai_build@api_migration/tom_ai_om/tom_aiom_ts_api` (04c_agkit1; built with `npm run build` in that package, then `node_modules/tom_aiom_ts` and `node_modules/tom_aiom_ts_api` removed and `npm install` run here: npm copies a `file:` package with `install-links=true` and does not see a changed one) | `tom_aiom_ts_api` vendored like the SOM packages: `file:vendor/tom_aiom/tom_aiom_ts_api.tgz`, built by the pack script with `versions.json` (DP-part-generated-models-1) |
| `tom_vscode_extension/package.json` | `tom_aiom_ts: file:../../ai_build@api_migration/tom_ai_om/tom_aiom_ts` (04c_agkit1; the generated types, and `tom_aiom_ts_api`'s own `file:../tom_aiom_ts`, which npm cannot resolve from here) | `tom_aiom_ts` vendored the same way: `file:vendor/tom_aiom/tom_aiom_ts.tgz` |
