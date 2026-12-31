# INC-003 — "Try it" ignored the taught model, and browser recordings could not be taught

**Date:** 2026-12-31
**Type:** incident
**Area:** product flow (record, teach, try)
**Status:** resolved
**Trigger:** full product review that followed one recording through every step
**Guardrail Links:** `backend/tests/test_product_promises.py`, `ui/e2e/journey.spec.js`
**Automation Links:** `.github/workflows/ci.yml` (Python and UI jobs)

## Summary

"Try it" always answered with the standard Whisper model, never with the one the person had just
taught. Separately, browser recordings were stored as webm/opus, which the trainer cannot open. On an
installation without `scipy`, the server did not start at all.

## Root Cause

Each step was tested alone, with WAV files made by the tests. No test followed the path a person
takes: speak into a browser, teach, then try. The developers' machines had every optional package, so
the missing one went unnoticed.

## Prevention

- The run id travels with the request, and the answer says which model spoke. The interface shows it.
- Recordings become 16 kHz WAV in the browser, and again on the server when needed (D-022).
- Optional packages are no longer imported when a module loads.

## Guardrail Updates

- `backend/tests/test_product_promises.py` has one test per promise the interface makes.
- `ui/e2e/journey.spec.js` checks in a real browser that a WAV is sent and that the taught run is asked.

## Automation Follow-Up

- [x] CI installs only `[dev]`, so an undeclared import fails there.
- [x] CI runs the browser journey on every pull request.
