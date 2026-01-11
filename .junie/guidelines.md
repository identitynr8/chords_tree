# Project Development Guidelines (midi)

Last verified: 2025-12-02 20:52 local time (Windows/PowerShell).

This project is a minimal Web MIDI demo using WebMidi.js (IIFE build) served as a static page under `web/index.html`. The page enumerates available MIDI inputs and logs `noteon`/`noteoff` events from MIDI channel 1 to both the DOM and the console.

## Build / Run / Configuration

- Secure context requirement:
  - Web MIDI is only available in a secure context (HTTPS) or on `http://localhost`.
  - Do not open `web/index.html` directly from the filesystem (file://); serve it via a local HTTP server.

- Quick local server options (Windows PowerShell):
  - Node (http-server):
    - `npx http-server -c-1 -p 8080` (disable cache; pick any free port)
    - Navigate to `http://localhost:8080/web/index.html`
  - VS Code Live Server also works (ensure the root is the project root so `/web/index.html` resolves correctly).

- Browser requirements (Chrome/Edge):
  - On first load, the browser will prompt for “Allow MIDI devices.” You must grant access for the page to enumerate devices.
  - System-level MIDI input device required to see events. On Windows, a virtual device such as loopMIDI can be used if no hardware controller is available.
  - Sysex is not used by this sample. If you add sysex later, you will need to request it explicitly and the browser may require a more explicit permission.

- CDN pinning recommendation:
  - `index.html` currently uses `https://cdn.jsdelivr.net/npm/webmidi@latest/dist/iife/webmidi.iife.js`. For reproducibility, prefer pinning to a known-good version (e.g., `@3.x.y`) once settled.

## Testing

### Manual verification
1. Serve the project as described above and open `/web/index.html`.
2. Confirm that the page lists connected MIDI input devices by index and name.
3. Play a few notes on the selected device (the sample uses the first input: `WebMidi.inputs[0]`).
4. Expected:
   - The page appends note identifiers (e.g., `C4`) in the body.
   - DevTools console logs corresponding `noteon` and `noteoff` event objects.

### Automated smoke test (static)
This repo is a static web page; full end-to-end MIDI testing requires a controllable MIDI device and real browser automation. For CI/local confidence, a lightweight static smoke test can assert the presence of key wiring in `web/index.html`.

- Temporary test script (PowerShell):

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

- How to run locally:
  - Save as `tests/smoke.ps1` (temporary) in the repo root.
  - Run: `./tests/smoke.ps1`
  - Expected output: `Smoke test passed: web/index.html contains expected WebMidi setup.` (or similar)

Note: This smoke test was executed and passed during guideline authoring. Since the repository is intentionally minimal, keep the script out of version control unless you plan to expand testing; delete it after use to keep the repo clean.

### Adding more tests
- Static checks:
  - Extend the PowerShell script to validate additional wiring (e.g., `noteoff` listener, DOM updates, `getInputByName` usage when added).
- End-to-end (advanced):
  - Use Playwright to launch a Chromium instance and load the page, but Web MIDI requires a secure context and real/virtual MIDI. On Windows, set up a virtual device (e.g., loopMIDI) and a MIDI event injector. There is no standard headless injection API for MIDI; tests typically become semi-automated/manual.
  - For deterministic tests, abstract MIDI handling into a small wrapper module and unit-test transformation logic separately from the browser API, leaving only a slim integration layer to exercise manually.

## Development notes and code style

- File layout: single static entrypoint at `web/index.html`.
- Event channel indexing: WebMidi.js channels are 1-based; the sample listens on channel 1: `mySynth.channels[1]`.
- Device selection:
  - Current sample uses the first input: `WebMidi.inputs[0]`.
  - For robustness, prefer `WebMidi.getInputByName('Exact Device Name')` with a fallback and a simple selector UI when developing further.
- Logging/DOM updates:
  - The sample appends strings directly to `document.body.innerHTML`. For non-trivial apps, avoid repeated `innerHTML` writes; prefer appending nodes (`document.createElement`) to prevent layout thrash and potential XSS.
- Error handling:
  - `WebMidi.enable().catch(err => alert(err))` surfaces initialization errors. Common causes: insecure context or permissions denied.
- Debugging tips:
  - Check support: `('requestMIDIAccess' in navigator)` in DevTools.
  - Chrome permissions: `chrome://settings/content/midiDevices` and `chrome://flags` (rarely needed nowadays).
  - If devices don’t appear, verify OS-level MIDI is working and that no other app has exclusively locked the device.

## Future improvements
- Pin CDN version; optionally vend or bundle WebMidi.js to avoid CDN drift.
- Add a minimal device selector and connection status UI.
- Provide a mock layer for transforming MIDI events to application state so logic can be unit-tested without hardware.
