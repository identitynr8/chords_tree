
# Web MIDI Demo (WebMidi.js)

A minimal static demo that uses WebMidi.js in the browser to list available MIDI inputs and log `noteon`/`noteoff` events from MIDI channel 1. The page is served as a simple static site with one HTML entry point and a small ES module script.

## Overview

- Stack: Static HTML + vanilla JavaScript
- MIDI library: [WebMidi.js IIFE build] via CDN
- Entry points:
  - `web/index.html` (single HTML page)
  - `web/app.js` (ES module loaded by `index.html`)
- Package manager / build: None (no `package.json`, no build step)

The app lists connected MIDI input devices and logs/prints note events from the first input device on channel 1.

## Requirements

- A modern Chromium-based browser (Chrome/Edge) with Web MIDI support
- Secure context requirement: must be served over HTTPS or from `http://localhost` (do not open via `file://`)
- A MIDI input device available to the OS
  - If you don’t have hardware on Windows, create a virtual device (e.g., loopMIDI)

## Getting started (serve locally)

Because Web MIDI requires a secure context, serve the project via a local HTTP server from the repository root and open the HTML page under `/web/`.

Options (Windows PowerShell examples):

1) Node http-server (no project dependencies required)

```
npx http-server -c-1 -p 8080
# then open: http://localhost:8080/web/index.html
```

2) Python (if available)

```
python -m http.server 8080
# then open: http://localhost:8080/web/index.html
```

3) VS Code Live Server

- Start Live Server with the project root as the workspace root so `/web/index.html` resolves correctly.

On first load, the browser will prompt to allow MIDI device access—grant permission so devices can be enumerated.

## How it works

- `web/index.html` includes WebMidi.js from jsDelivr and loads `web/app.js` as a module.
- `web/app.js` calls `WebMidi.enable()` and then:
  - Appends connected input devices to the document body
  - Listens for `noteon` and `noteoff` on channel 1 from the first input (`WebMidi.inputs[0]`)
  - Logs events to both the DOM and DevTools console

Note: WebMidi.js channels are 1-based, so the code listens on `mySynth.channels[1]`.

## Scripts/Commands

There is no `package.json` in this repository. Useful ad-hoc commands:

- Serve locally (pick one):
  - `npx http-server -c-1 -p 8080`
  - `python -m http.server 8080`

## Environment variables

None required for this demo.

## Tests

This is a static demo; full automated end-to-end testing of Web MIDI typically requires a real or virtual MIDI device and a real browser. For quick confidence, you can run a lightweight static smoke check to ensure the page wires up WebMidi.js as expected.

Temporary PowerShell smoke test (optional):

```
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$indexPath = Join-Path $projectRoot 'web\index.html'
if (-not (Test-Path $indexPath)) { throw "Missing web\\index.html at $indexPath" }
$html = Get-Content -Path $indexPath -Raw
$checks = @(
  @{ name = 'WebMidi CDN include'; pattern = 'webmidi\.iife\.js' },
  @{ name = 'Enable call'; pattern = 'WebMidi\s*\.\s*enable\s*\(' },
  @{ name = 'noteon listener'; pattern = 'addListener\(\s*"noteon"' }
)
$failed = @(); foreach ($c in $checks) { if ($html -notmatch $c.pattern) { $failed += $c.name } }
if ($failed.Count) { throw "Smoke test failed. Missing: $($failed -join ', ')" }
"Smoke test passed"
```

How to run locally:

1. Save as `tests/smoke.ps1` in the repo root (temporary; do not commit unless you plan to expand testing)
2. Run: `./tests/smoke.ps1`
3. Expected output: `Smoke test passed`

### Manual verification

1. Serve the project and open `/web/index.html`.
2. Confirm the page lists input devices by index and name.
3. Play a few notes on the selected device (the sample uses `WebMidi.inputs[0]`).
4. Expected: the page appends note identifiers (e.g., `C4`), and the console logs corresponding `noteon`/`noteoff` event objects.

## Project structure

```
.
├─ README.md
└─ web/
   ├─ index.html   # Static entry page; loads WebMidi.js (CDN) and app.js
   └─ app.js       # Enables WebMidi; lists inputs; listens on channel 1
```

## Notes and TODOs

- CDN pinning: currently uses `https://cdn.jsdelivr.net/npm/webmidi@latest/dist/iife/webmidi.iife.js`. Pin to a known-good version (e.g., `@3.x.y`) to avoid CDN drift. TODO.
- Device selection UI: the sample uses the first input. Consider `WebMidi.getInputByName('Exact Device Name')` and a simple selector. TODO.
- DOM updates: for larger apps prefer creating and appending nodes instead of repeated `innerHTML` writes. TODO when refactoring UI.
- Advanced testing: consider Playwright-based checks with a virtual MIDI device, or abstract logic for unit tests. TODO.

## License

No license file is present. TODO: choose and add a license (e.g., MIT) or state the intended licensing explicitly.

[WebMidi.js IIFE build]: https://cdn.jsdelivr.net/npm/webmidi/dist/iife/webmidi.iife.js
