# INC-005 — Languages in other scripts were taught as empty text

**Date:** 2026-12-31
**Type:** incident
**Area:** wav2vec2 / XLS-R training
**Status:** resolved
**Trigger:** checking a README promise during the full review
**Guardrail Links:** `backend/tests/test_languages.py`, `backend/talkteach/engines/_wav2vec2_train.py`
**Automation Links:** `.github/workflows/ci.yml` (Python job)

## Summary

For a language outside Whisper's set, the app switches to XLS-R. That path kept only the letters A–Z,
so Greek or Cyrillic transcripts became empty. Before reaching that point it would already have
stopped, because the XLS-R base model ships without a tokenizer.

## Root Cause

The trainer was written and tested with an English base model. The code that builds an alphabet
(`engines/vocab.py`) existed with its own tests, but nothing called it. The documentation described the
intended behaviour as if it were finished.

## Prevention

The alphabet is built from the person's transcripts when the base model has none, and a resumed run
keeps it (D-026). The chosen language is also passed to Whisper.

## Guardrail Updates

- `backend/tests/test_languages.py` checks text in five scripts and trains a tiny offline model on
  Greek when `[ml]` is installed.

## Automation Follow-Up

- [x] The text and plan checks run in CI on every Python version.
- [ ] Offer these languages in the wizard, with a way to record without ready-made sentences.
- [ ] Measure accuracy with the real XLS-R base on a language outside Whisper's set.
