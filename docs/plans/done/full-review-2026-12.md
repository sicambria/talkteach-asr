# Full review and improvement — December 2026

**Type:** IMPROVEMENT · **Status:** done · **Branch:** `improve/full-review-2026-12`

## Objective

Review the whole product and raise it to a level people can rely on: every button does what it
says, the interface is accessible and pleasant in light and dark, tests cover the paths people
actually use, and the automated gates are green and meaningful.

## What the review found

| # | Finding | Severity | How it was confirmed |
|---|---------|----------|----------------------|
| F1 | "Try it" always ran the stock Whisper `small` model, never the model the person had just taught | critical | code: the endpoint passed no model directory |
| F2 | The backend could not start on a base install (`scipy` imported at module level) | critical | reproduced in a clean environment on Python 3.10, 3.11 and 3.12 |
| F3 | Browser recordings (webm/opus) were stored as-is, and the trainer cannot read them | critical | `soundfile` raises "Format not recognised" on a real webm clip |
| F4 | Stopped or interrupted runs never reported an end, so the interface polled forever; resume was promised but had no endpoint | high | code: neither `done` nor `failed` was ever set for those states |
| F5 | Any website open in the person's browser could read recordings and start jobs on the local server | high | CORS allowed every origin |
| F6 | The practice set promised to unlock Teach but supplied 0.27 of the 30 minutes required, and its test tones were mixed into real training data | high | measured |
| F7 | Clips with no words were taught as empty sentences | high | code |
| F8 | The same sentence could be in both the learning and the scoring split, inflating "smartness" | high | random split over a small, repeating prompt list |
| F9 | "Save" on the Try screen reported success without saving; "Pause" did not pause | high | code |
| F10 | Simulated runs showed "92% smart" and a raw `[SIMULATION]` tag in Easy mode | high | code |
| F11 | Check drafted every clip at once, reloading the model each time, and could overwrite a saved correction | medium | code |
| F12 | Button, status and Advanced-panel colours missed WCAG AA contrast; no dark theme; no reduced motion | medium | computed ratios |
| F13 | No user interface tests; Python coverage 60%; the safety guardrail module had no callers and no tests | medium | measured |
| F14 | CI, the kaizen gate and the vulnerability scan had all been failing | high | run history |
| F15 | The credits generator and many comments pointed at a folder that no longer exists | low | script crashes |

Found while implementing:

| # | Finding | Severity | How it was confirmed |
|---|---------|----------|----------------------|
| F16 | Languages outside Whisper's set became empty text and could not train; the chosen language never reached Whisper | high | code, then a real run on Greek and Hungarian text |
| F17 | Hyperparameter sweeps recorded an untrained model as each setting's result and named a winner | high | code |
| F18 | Focus moved to the heading one frame late and could interrupt someone already typing | low | an intermittent test failure |
| F19 | Tied engines disappeared from the podium | low | code |
| F20 | The test-gaming gate did not recognise `expect(…)` | medium | it rejected 29 valid tests |

## Definition of done

| Area | Done when |
|------|-----------|
| Correctness | F1–F11 fixed, each with a regression test |
| UI / UX | Light and dark themes meet AA; keyboard and screen-reader semantics on every control; axe reports no violations on every screen; usable at 375 px |
| Coverage | UI unit tests exist and gate in CI; Python floor set from a clean `[dev]` install and enforced |
| Workflows | CI steps pass locally from a clean environment; the kaizen gate sets up Python |
| Guardrails | Stale-path, import-hygiene and contrast checks run as tests; leakage guardrail is wired into training |
| Docs | Decisions, incidents, changelog, accessibility notes and agent guide updated |

## Out of scope (kept visible on purpose)

- Several projects side by side (`docs/features/MULTIPROJECT.md`), mascot artwork and sound.
- New accuracy research and SOTA scores. No banked benchmark number changes here.
- Human screen-reader certification and translations by native speakers.
- Rust advisories with no upstream fix (they arrive through Tauri's GTK stack).

## Standards & Guardrails Evidence

- [x] Tests / shift-left: API flow tests extend backend/tests/test_api.py:138; the environment pin is backend/tests/conftest.py:33
- [x] Reused patterns / grounding: engine dispatch follows backend/talkteach/engines/__init__.py:1; resume reuses backend/talkteach/engines/_train_common.py:92; leakage check reuses backend/talkteach/reliability/guardrails.py:173
- [x] Security: upload safety stays as in backend/talkteach/config.py:27; origin and host checks are added beside backend/talkteach/app.py:85
- [x] Evidence classification: findings table above separates measured, reproduced and code-read facts; engine contract at backend/talkteach/engines/base.py:157
- [x] Reproducibility: the training manifest is saved per run and the seed comes from backend/talkteach/director/types.py:1
- [x] Statistical validity: N/A — no accuracy claim is made or changed by this work
- [x] Baseline / SOTA calibration: N/A — banked scoreboard numbers are untouched
