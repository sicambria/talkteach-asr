# INC-004 — Stopped runs never ended for the interface

**Date:** 2026-12-31
**Type:** incident
**Area:** training lifecycle
**Status:** resolved
**Trigger:** full product review; the Teach screen kept waiting after Stop
**Guardrail Links:** `backend/tests/test_product_promises.py`, `ui/tests/screens.test.js`
**Automation Links:** `.github/workflows/ci.yml` (Python and UI jobs)

## Summary

A stopped or interrupted run was neither "done" nor "failed", so the interface asked for news forever.
Resuming was promised but had no endpoint. A run that hit NaN could still be reported as done.

## Root Cause

The status answer described two of the five states a run can be in. The interface had to guess the
others.

## Prevention

The server now reports `status`, `active` and `resumable`. The interface waits only while a run is
`active`, and offers to carry on when it is `resumable`.

## Guardrail Updates

- `backend/tests/test_product_promises.py` covers stopping, resuming and a server restart mid-run.
- `ui/tests/screens.test.js` covers stopping, carrying on, and a short outage during a run.

## Automation Follow-Up

- [x] Both suites run in CI and in `make prepush`.
