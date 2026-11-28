# Runtime scenarios

Observable user journeys for Excalidraw-rs running as the compiled Leptos WASM UI served from `dist/`.
Shared runtime verification owns execution and evidence.

## App boots, renders canvas, and reports build identity
1. Open the app root URL in Chromium.
2. Wait for the WASM bundle to hydrate with zero console errors or WASM panics.
3. Verify the interactive drawing canvas, floating toolbar, zoom control, and `/health` + `/build-id` endpoints respond cleanly.
**What would make this fail:** WASM fails to instantiate, an uncaught panic appears in console, canvas has zero dimensions, or `/build-id` does not match the candidate identity.

## User draws shapes, arrows, and text, then edits and undoes
1. Select the Rectangle tool, draw a rectangle on the canvas, and verify the element is rendered and selected.
2. Select the Arrow tool, draw an arrow connecting from the rectangle, and add text via the Text tool.
3. Drag to move the rectangle, change stroke/fill properties in the inspector, and press Undo (`Ctrl+Z`) then Redo (`Ctrl+Y`).
**What would make this fail:** pointer events fail to create shapes, properties do not update rendering, or undo/redo corrupts scene geometry or history.

## User saves, reloads from local persistence, and exports
1. Create at least two distinct elements on the canvas.
2. Reload the page and confirm the scene restores automatically from browser persistence (`IndexedDB`/`localStorage`).
3. Export the scene as `.excalidraw` JSON and SVG, clear the canvas, and re-import the `.excalidraw` JSON file.
**What would make this fail:** reload loses scene state, exported `.excalidraw` JSON or SVG is empty/malformed, or re-import fails to restore all elements accurately.
