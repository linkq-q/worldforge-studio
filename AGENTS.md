# WorldForge Studio Agent Guide

## Scope

This repository is a standalone Three.js scene editor. Do not add game rooms, multiplayer state, WebSocket gameplay, or Electron unless the user explicitly changes the product scope.

## Architecture

- `src/client/`: editor UI and Three.js rendering
- `src/shared/`: map schema, math, bounds, and normalization
- `src/server/`: local HTTP API, file store, model backend adapter, and CLI
- `data/map-editor/`: runtime data; never commit it

Client, server, and CLI must use the same types and normalization rules. Prefer a small direct change over a speculative abstraction.

## Agent Editing

Use `/api/editor`, `npm run map`, or the project skill. Do not directly rewrite files under `data/`. Submit one generation/refine result as one `MapOperation[]` transaction. The server applies it atomically and persists one undo snapshot; undo creates the matching one-step redo snapshot, while a later direct/manual save clears both.

Map generation and render generation are separate stages. Do not put final rendering style into map data. Do not apply a render scheme before the user confirms the map.

Map AI should express repeated placement as bounded `scatters`; the server expands them into deterministic `object.add` operations before preview. Keep map-size quotas derived from bounds, and preserve stored terrain resolution when loading older maps.

Map AI should express the base height field as one `terrain.generate` operation and use brushes only for local refinement. PCG derives from the persisted map `seed`; keep terrain generation and terrain analysis in shared modules instead of adding coordinate algorithms to `mapAi.ts`.

Run deterministic map lint after the proposed operations are applied in memory. For ordinary editing and authorized Refine, safe repairs must be appended to the same transaction; aesthetic findings stay diagnostic-only. For raw first-pass evaluation, preserve the original response and report validation findings and any unavoidable pipeline transformations separately (see Collaboration and Acceptance). Keep asset-level tags separate from model node/material tags, and derive footprint metadata from the actual collider plan.

Render schemes own their `RenderPlan` and `accessPolicy`. Developer edits must preview live and save as a new scheme; do not overwrite built-in presets. AI and developer permissions/ranges are validated separately. Scoped material, water, and effect changes must stay under `modelsRoot`.

## Collaboration and Acceptance

- Confirm the current branch, entrypoint, task scope, and acceptance criteria from available context. Ask only about unresolved choices; carry forward confirmed answers. When asked to diagnose first, explain the causal evidence before changing behavior. Keep the original deliverable in scope during follow-up repairs.
- For API generation tests and first-pass evaluations, use the agreed project backend/model and entrypoint. Preserve the first raw response and trace; do not substitute Codex-authored content, aesthetic repairs, or a second generation. Diagnose findings and wait for a repair request. Retain safety validation; never execute unsafe output. If the current pipeline cannot expose an untouched result, disclose the limitation. Ordinary editing and authorized Refine retain their existing safety checks and repairs.
- Separate source/configuration, the active call path, local execution results, results actually passed into model context, and measured improvement. Verify current facts before reusing historical notes; label obsolete conclusions as historical. For research comparisons, inspect methods, experiments, and limitations; keep unverified claims explicit.
- Deliver the actual map ID/openable link and saved state. Include same-version screenshots for visual tasks and raw generation records for generation analysis. Tests/builds alone do not establish browser, GPU, visual, or subjective acceptance. State what remains unverified.
- After validated code or project-documentation work, make a scoped local commit of this task's files and report its ID, unless the user says otherwise. Inspect and preserve unrelated changes, including staged changes; never use broad staging or include runtime data. This default applies only to WorldForge; do not push automatically.

## Safety

- Y-up; `y=0` is sea level. Terrain heights may go negative down to `TERRAIN_MIN_HEIGHT`: adding or updating a lake carves its basin into the height field so the water plane sits inside the terrain.
- External agents must not modify core source by default.
- New Shader code must follow the permission ladder in `docs/architecture.md`.
- Do not push, publish, or contact external services unless the user explicitly asks.

## Verification

Run:

```bash
npm test
npm run build
```

For editor changes, also verify the local API and the visible browser flow.
