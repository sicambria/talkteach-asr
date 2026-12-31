# Decision log (ADR-lite)

Every non-obvious choice made while taking TalkTeach forward from Phase 0
is recorded here. The mandate for this work was explicit:

> When questions arise, generate the top 5 options, score them 0–100, pick the
> best, and document the decision here — do not ask.

So each entry below lists the options that were weighed, a 0–100 score, and the
rationale for the pick. Decisions are append-only; if one is later reversed, a
new entry supersedes it and links back (we never silently rewrite history).

## How to read a decision

```
### D-NNN — <title>            (status: accepted | superseded by D-MMM)
Context: why this came up.
Options (score /100):
  1. <pick>           92  — why it wins
  2. <runner-up>      80  — why it lost
  ...
Decision: <the pick>.
Consequence: what this commits us to / what to revisit.
```

Scores are deliberate but not pseudo-precise: they encode *fit to this
project's constraints* (easy-to-use, offline-first, GPL-3.0, mostly integration
not research, must degrade gracefully on a GPU-less laptop), not abstract merit.

---

## D-001 — Definition of "implement all ROADMAP items" under sandbox limits

Context: the goal says "implement all items in `ROADMAP.md`." Several items
are physically impossible to *run to completion* in this environment: signed
installers for three OSes (#24) need code-signing certs and three build hosts;
compiling the Tauri shell (#14) needs the WebKit/GTK dev libs installed;
director calibration (#6) needs real GPUs and labelled datasets; cloud fallback
(#27) needs a remote GPU; mascot art (#31) needs an artist. Treating "done" as
"binary literal completion" would force checkbox stubs that fail the final
coherence check.

Options (score /100):
1. **Tiered definition of done + a traceability matrix** — 95 — every item gets
   an honest status: Tier A (code + tests verified here), Tier B (code written &
   guarded; integration deferred behind a marker because it needs
   network/GPU/root), Tier C (design doc + scaffolding + script). The matrix
   (`ROADMAP_STATUS.md`) is the spine that proves coverage.
2. Implement only the feasible subset, mark the rest "won't do" — 60 — honest but
   abandons the breadth the goal asked for; loses design value.
3. Stub every item to "done" — 20 — fails coherence, dishonest.
4. Ask the user to descope — 15 — the goal explicitly forbids asking.
5. Attempt real installers/training in-sandbox anyway — 35 — burns the whole
   budget on flaky work that can't finish; starves everything else.

Decision: **Option 1.** Tier each item; the matrix is authoritative. Tier B/C
items ship real, reviewable artifacts (code paths, configs, design docs,
scripts) and a documented "how to verify on a provisioned machine."

Consequence: the bar for "95/100" becomes *coverage × honesty × quality of
artifacts*, not a green checkbox per line. The matrix must stay in sync with
reality at the final coherence pass.

> **Update (2026-06-28, pre-release):** #14 is no longer deferred — the Tauri
> shell was compiled and run end-to-end on a host with WebKit/GTK present
> (`npm run tauri dev` → window + sidecar spawn + live `/api/health` 200), so it
> is now Tier A. See `ROADMAP_STATUS.md` #14 and `PHASE0_STATUS.md`. The "needs
> root" note above was wrong: the dev libs need to be *present*, not installed as
> root at build time.

## D-002 — Test strategy for ML code that needs network/GPU

Context: the real training loop, export, VAD, and forced alignment all need heavy
deps and (for end-to-end) network downloads and a GPU. CI and this sandbox have
neither reliably.

Options (score /100):
1. **Extract pure functions, unit-test those; gate end-to-end behind a marker** —
   94 — `build_training_arguments(plan)`, the data collator, and `compute_metrics`
   (WER) are deterministic and testable with synthetic tensors and no network.
   The full fine-tune lives behind `@pytest.mark.integration` + an env flag.
2. Mock torch/transformers entirely — 55 — brittle, tests the mock not the code.
3. Only test end-to-end — 30 — can't run in CI; gives zero signal here.
4. Skip tests for ML code — 10 — abandons the quality bar.
5. Snapshot-test against a recorded run — 45 — heavy fixtures, fragile.

Decision: **Option 1.** Pure-core + marked-integration. The pure helpers are the
parts most likely to harbour off-by-one/precision bugs anyway.

Consequence: `pytest -q` stays fast and green with or without `[ml]`; the
integration suite is opt-in (`TALKTEACH_RUN_INTEGRATION=1 pytest -m integration`).

## D-003 — WER metric library

Context: item #2 needs WER/CER for the smartness meter and `compute_metrics`.

Options (score /100):
1. **jiwer** — 90 — tiny, MIT, the de-facto standard for WER/CER, no torch dep,
   already used across the Whisper fine-tuning ecosystem.
2. `evaluate` (HF) — 70 — heavier, pulls a large dep tree for one metric.
3. Hand-rolled Levenshtein — 60 — avoids a dep but reinvents a solved, subtle
   problem (tokenisation, normalisation).
4. torchmetrics — 55 — needs torch even to compute a string metric.
5. `editdistance` only — 50 — gives raw distance, not normalised WER/CER.

Decision: **jiwer**, added to the `[ml]` extra and imported lazily.

Consequence: WER/CER are computed identically in tests (synthetic strings) and in
the trainer's `compute_metrics`.

## D-004 — Upload filename sanitisation (security #7)

Context: `app.py` wrote uploads to `clip_dir / audio.filename`; a crafted
filename (`../../etc/...`) escaped the project dir — a path-traversal vuln.

Options (score /100):
1. **Generate a server-side name (uuid hex) + keep a safe extension allow-list** —
   93 — fully removes attacker control over the path; stable, collision-free;
   extension constrained to known audio types.
2. `os.path.basename` only — 72 — strips directories but keeps attacker-chosen
   names (odd unicode, overwrites, `.` tricks); weaker.
3. `werkzeug.secure_filename` — 70 — good, but adds a dep for one function.
4. `Path(name).name` + reject if it changes — 68 — clunky UX (rejects valid odd
   names).
5. Reject any non-basename and 400 — 60 — breaks legitimate browser blobs.

Decision: **Option 1** — `clip_<uuid4hex>.<ext>` where `ext` is validated against
an allow-list (`wav/webm/ogg/mp3/m4a/flac`), defaulting to `wav`. The original
name is stored as metadata only, never used for the path.

Consequence: filenames are no longer a trust boundary. A regression test asserts a
`../`-laden upload lands inside `clip_dir`.

## D-005 — Tauri Content-Security-Policy (security #8)

Context: `tauri.conf.json` had `security.csp: null` (no CSP — permissive).

Options (score /100):
1. **Locked CSP: `default-src 'self'`; connect to the local backend; styles
   `'self' 'unsafe-inline'`; no remote** — 90 — the app is fully local/offline;
   the only network target is `http://127.0.0.1:8756` (+ ws for live progress).
   `'unsafe-inline'` for styles is required by Svelte's scoped-style injection;
   scripts stay strict.
2. Strict `default-src 'self'` with zero inline — 70 — breaks Svelte styles and
   inline bootstrap; would need a nonce pipeline not worth it for a local app.
3. Allow `https:` broadly — 40 — defeats the point; app is offline.
4. Leave `null` — 10 — the vuln.
5. CSP via meta tag in index.html only — 50 — Tauri's config CSP is the canonical,
   enforced layer; meta-only is weaker and easy to drop.

Decision: **Option 1.** Backend origin is configurable via the documented
`TALKTEACH_PORT`; the shipped CSP targets the default `:8756` and `ws:` for the
progress stream.

Consequence: any future remote feature (cloud fallback #27, HF publish #34) must
explicitly widen the CSP and is called out in that work.

## D-006 — Real export format (#4)

Context: "Use on my computer" must produce a runnable offline model. The roadmap
names sherpa-onnx (ONNX) and CTranslate2.

Options (score /100):
1. **CTranslate2 int8 as the default, ONNX via sherpa-onnx as an opt-in target** —
   88 — CT2 is already wired, is the fastest CPU path for Whisper, and pairs with
   faster-whisper which we already use for "Try it"; ONNX/sherpa is the
   streaming/edge path (Phase 2) and is additive.
2. ONNX-only — 65 — loses the faster-whisper synergy; Whisper→ONNX export is
   fiddlier than CT2 for the default desktop case.
3. Raw PEFT adapter only — 50 — not runnable standalone without the base + peft.
4. Merge LoRA then ship safetensors — 60 — portable but slow at inference vs CT2.
5. TorchScript — 40 — heavy runtime, poor CPU story.

Decision: **Option 1.** Export first merges the LoRA adapter into the base model,
then converts to CT2 int8; ONNX/sherpa export is a documented Phase-2 target with
a scaffolded code path.

Consequence: the export step depends on the training loop producing a PEFT adapter
in `workdir`; documented in the engine.

## D-007 — Job durability model (#40)

Context: training jobs live in an in-memory `_jobs` dict; a backend/sidecar
restart orphans a run.

Options (score /100):
1. **DB is the source of truth + reattach to checkpoints on startup; in-memory
   dict is just a live cache** — 90 — the SQLite `training_run` table already
   persists status; on startup we reconcile "running" rows against their workdir
   checkpoints and expose status from the DB when not in memory (already
   partially done in `training_status`). Add a recovery sweep.
2. Full job queue (Celery/RQ) — 45 — massive over-engineering for a local
   single-user app; adds a broker dep.
3. Re-spawn the training thread on restart automatically — 55 — risky (double
   training, resource spikes) without user intent; better to surface "resume?".
4. Write a pidfile/jobs.json — 50 — duplicates the DB as a second source of truth.
5. Do nothing — 20 — the orphaned-run bug.

Decision: **Option 1.** On startup, mark stale "running" rows as "interrupted" and
let the user resume (training already resumes from the latest checkpoint in
`workdir`). Status reads fall back to the DB, which they already do.

Consequence: "running" in the DB means "was running"; a startup reconciliation
pass distinguishes live (in `_jobs`) from interrupted.

## D-008 — Telemetry posture (#41)

Context: observability wants telemetry, but the product promise is offline,
safe, private.

Options (score /100):
1. **Off by default, local-only structured logs + an explicit "Export a help
   bundle" button; any network telemetry strictly opt-in and documented** — 96 —
   matches the offline/privacy promise; the help bundle gives support data
   without a phone-home.
2. Opt-out anonymous telemetry — 40 — violates the privacy promise for the
   app.
3. No logging at all — 30 — abandons supportability.
4. Always-on local logs, no export — 60 — useful but no support path.
5. Third-party crash reporter (Sentry) — 35 — network + PII risk for the app.

Decision: **Option 1.** `structlog`-style JSON logs to the project dir, rotating;
no network by default; a help-bundle exporter zips logs + redacted env.

Consequence: telemetry remains a non-feature until/unless a user opts in; documented
in `OBSERVABILITY.md`.

## D-009 — Python lint/format/type stack (#39)

Options (score /100):
1. **ruff (lint+format) + mypy** — 93 — ruff replaces flake8/isort/black/pyupgrade
   in one fast tool; mypy is the mature type checker; both have zero runtime cost.
2. black + flake8 + isort + mypy — 70 — four tools, slower, more config.
3. ruff + pyright — 75 — pyright is excellent but Node-based; mypy fits the Python
   CI better and the codebase already type-annotates for it.
4. ruff only (use its type rules) — 55 — ruff doesn't type-check.
5. No type checker — 30 — abandons a quality gate the roadmap names.

Decision: **ruff + mypy**, configured in `backend/pyproject.toml`, gated in CI and
pre-commit.

Consequence: existing code must pass; findings fixed as part of the guardrails
commit (tracked in `LEARNINGS.md`).

## D-010 — UI audio capture → trainable format (#20)

Context: the browser `MediaRecorder` emits webm/opus; training needs 16 kHz mono
WAV. ffmpeg (#10) is the decode path.

Options (score /100):
1. **Record webm in the browser, decode+resample to 16 kHz mono WAV server-side
   via bundled ffmpeg** — 90 — keeps the UI thin, reuses the ffmpeg dep we bundle
   anyway, one canonical conversion path shared by uploads and recordings.
2. WebAudio `AudioContext` → WAV in the browser — 70 — no ffmpeg needed for
   recordings, but duplicates resampling logic and still needs ffmpeg for uploads;
   two code paths.
3. Ship a WASM ffmpeg in the UI — 55 — large bundle, slower, redundant with the
   server ffmpeg.
4. Train directly on webm — 20 — frameworks expect PCM; lossy/awkward.
5. Require users to upload WAV — 30 — breaks the record-in-app promise.

Decision: **Option 1.** The backend gains an `audio/decode.py` ffmpeg wrapper used
by both `/clips/analyze` and recordings; it degrades gracefully (clear message)
when ffmpeg is absent, exactly as today.

Consequence: ties UI recording to the ffmpeg bundling work; both are Tier B
(code + guarded) here since ffmpeg isn't installed in-sandbox.

## D-011 — svelte-check strictness on a plain-JS Svelte codebase

Context: the UI is plain JavaScript Svelte (no TypeScript). Enabling
`svelte-check` with `checkJs: true` + `strict: true` surfaced **61** errors —
all of them JS-level strictness noise (`document.getElementById` may be `null`,
untyped function params), zero genuine Svelte template/binding bugs.

Options (score /100):
1. **Run svelte-check with `checkJs: false` (template/component validation only)**
   — 88 — catches the errors that actually matter for a Svelte app (undefined
   components, bad bindings, a11y, store misuse) without imposing TS-strict typing
   on a codebase that deliberately isn't TypeScript. Confirmed 0 errors.
2. Fix all 61 with JSDoc types + null guards — 65 — large churn for a 9-file UI;
   buys real type safety but is a TS-migration in disguise, out of scope now.
3. Migrate the UI to TypeScript — 60 — the right long-term move, but a separate,
   large piece of work; tracked as a follow-up, not part of the guardrails pass.
4. Drop svelte-check entirely — 30 — abandons a gate the roadmap names (#39).
5. `checkJs: true` but disable strict — 55 — still ~dozens of nullability errors;
   awkward middle ground.

Decision: **Option 1** now; **Option 3 (TS migration)** noted as a future
follow-up in `I18N.md`-adjacent backlog. svelte-check gates template
correctness; ESLint + Prettier cover JS hygiene and style.

Consequence: `npm run check` is a real, green gate. A future TS migration can
flip `checkJs` back on incrementally.

## D-012 — When does `train()` run the real loop vs. the simulation?

Context: with `[ml]` installed (as in this venv), we want "Teach!" to *really*
train. But the fast test suite must never trigger a multi-GB model download +
fit, and the existing tests seed clips with non-existent paths (`/seed/*.wav`,
`a.wav`) expecting the dependency-free simulation.

Options (score /100):
1. **Real when (deps present) AND (manifest audio actually exists on disk) AND
   (not force-simulated); simulate otherwise** — 93 — elegant and honest: if the
   engine literally cannot load the audio it was handed, it can't really train,
   so it demonstrates via the simulation (clearly `[SIMULATION]`-marked). Real
   clips on a real install → real training. The existing tests (fake paths) keep
   passing *unchanged* because their paths don't resolve. An explicit
   `TALKTEACH_FORCE_SIMULATION=1` override exists for demos/CI.
2. Real behind an opt-in env flag (default simulate) — 75 — safest for tests but
   undersells the promise; a plain `[ml]` install would still only simulate.
3. Real whenever torch present — 55 — faithful to the promise but breaks the fast
   tests (fake paths) and risks an accidental 2 GB download in CI.
4. Real only inside the integration marker — 60 — the product flow never trains
   for real; wrong.
5. A UI consent gate before real training — 70 — good product idea (model
   download consent) but orthogonal to the engine-level decision; layer it on top.

Decision: **Option 1.** `_should_simulate(manifest)` returns True when training
deps are missing, when `TALKTEACH_FORCE_SIMULATION=1`, or when no manifest entry
points to an existing file. The end-to-end real fit is additionally exercised by
`pytest -m integration` against the toy dataset (#22).

Consequence: the real `Seq2SeqTrainer` path is the default for a real install
with real recordings, while the test suite stays fast, deterministic, and green
without modification. Pure helpers (args-from-plan, WER, NaN-guard, checkpoint
discovery) are unit-tested directly.

## D-013 — TTS-backed benchmark: how do we compare ASR engines "for real"?

Context: the end-to-end automated path trained on sine *tones* — which have no
phonetic content, so any WER measured on them was noise, not recognition. We could
not validate that a model learned words, nor compare OSS engines on equal footing.
We want synthetic *speech* (known transcript) → train each engine → measure WER on
a shared eval set, with all hyperparameters pinned.

Options (score /100):
1. **Pluggable `TTSProvider` (espeak + piper) feeding a config-driven TTS×ASR
   benchmark with a shared, held-out eval set and `plan_from_config`-pinned
   hyperparameters** — 92 — mirrors the `ASREngine` adapter pattern; espeak (system
   binary, no download) is the CI fast-path, piper (neural) the fidelity end; new
   OSS engines plug in with one registry entry. WER is meaningful because the prompt
   *is* the transcript and the eval clips never overlap training.
2. One TTS engine only (piper) — 70 — simpler, but can't show that a result is
   robust across voices/synthesizers, and piper needs a model download (bad for CI).
3. Reuse the director to pick hyperparameters per cell — 45 — defeats comparison:
   the director would vary params by detected hardware, so cells wouldn't be
   comparable. Pinning via `plan_from_config` is the whole point.
4. Assert a tiny fine-tune *lowers* WER in CI — 40 — too noisy on a few clips;
   flaky. We instead assert the *measurement discriminates* (clean speech → low WER,
   tones → high WER) with no training, and keep training-improvement opt-in/loose.

Engine tiering (what "all real" means): **whisper_lora** and **wav2vec2_ctc** are
real fine-tunes, CPU-runnable and CI-able; **nemo_rnnt** is a real but GPU-only,
opt-in path (needs `[nemo]` + CUDA) that self-skips otherwise and never gates CI.
Comparable axes are WER/CER/train-time — export formats differ per engine
(Whisper→CTranslate2, wav2vec2→ONNX, NeMo→`.nemo`).

Decision: **Option 1.** See `BENCHMARKING.md` and `TTS.md`. wav2vec2 fine-tuning
disables SpecAugment and sets `ctc_zero_infinity` (both needed for stability on
short clips). The espeak measurement-is-real test runs in a dedicated
`benchmark-smoke` CI job (`[ml,tts]` + espeak-ng); the default `pytest -q` stays
ML-free.

Consequence: a single `scripts/benchmark.py --config benchmarks/*.yaml` run yields a
real, reproducible TTS×ASR WER/CER/time matrix; the tone fixtures remain only for
plumbing/simulation tests where intelligibility doesn't matter.

## D-014 — Scope + shape of the competitive-parity batch (#46–#57)

Context: the roadmap's parity items (#46–#57, from `COMPETITIVE_GAPS.md`) were all
⬜ Tier C. They are additive (no new ML research), but span a wide surface. The
question: which do we build now, and to what bar?

Decision: build the **additive, pure-Python, CPU/CI-testable** slice to the repo's
existing pure-helper + guarded-ML bar (D-002), and keep the rest at its honest tier:

- Built (module + tests + docs + status flip): #46 augmentation, #47 dataset import,
  #48 subtitles, #49 long-form, #50 decoding controls, #51 punctuation (rules),
  #52 richer eval, #53 local metrics, #54 headless CLI, #55 custom vocab,
  #57 safetensors export.
- Kept scaffold/doc **on purpose** (not neglect): ITN and the neural punctuation
  model (#51); TorchScript/GGUF export (#57) — Whisper `.generate()` (kv-cache +
  beam) does not `torch.jit` cleanly, so we ship an honest dry-run manifest rather
  than a broken trace; multi-GPU (#56) — HF multi-GPU is **launcher-driven**
  (`torchrun`/`accelerate`), so we document the escape hatch (`MULTIGPU.md`) and do
  NOT invent a `TrainingArguments` flag that maps to nothing.

Rejected: (a) faking installers/cloud/art/GPU items to mark them "done" — dishonest;
they stay deferred with reasons (see `docs/plans/roadmap-parity-batch.md`). (b) pulling
the 🟡 app-surface items (#29 multi-project, #34 publish, #30 denoise) into this
batch — they need UI refactors / network-auth / a neural model, i.e. outside the
"additive + pure + CPU-testable" boundary that defines this batch.

Consequence: every new module imports torch-free and is exercised by the default
`make test`; heavy paths stay guarded and CLI-invocable on an `[ml]` machine. The
plan of record is `docs/plans/roadmap-parity-batch.md` (scored + advisor-gated).

## D-015 — Easy/Advanced product tiers + surfacing the parity features in the UI

Two decisions, taken together.

**Terminology / positioning.** The product was framed as a "kids' app" (child /
grown-up / family / 10-year-old persona). We repositioned it to a general-audience
tool with two UI tiers: **Easy** — the existing wizard (Record → Check → Teach →
Try) with great defaults and few meaningful options — and **Advanced** — the `⚙`
toggle (`advancedMode`) that reveals full detail/config. The persona wording is
gone across the repo (one code identifier renamed: `grownUpMode → advancedMode`; no
API/DB/i18n-key changes). The friendly Easy-mode tone (mascot, bright palette,
"smartness" meter) is **kept on purpose** — friendly ≠ childish — and is the right
register for an easy tier. Plan of record: `docs/plans/terminology-easy-advanced.md`.

**Where shipped-but-UI-less features live.** The parity batch (#46–57, D-014) shipped
backend + CLI only. Advanced mode is their home: export-format picker (#57),
loss/WER curve (#53), caption download (#48), decode controls (#50), "where it still
struggles" report (#52) all sit behind `{#if $advancedMode}`; dataset import (#47)
is an understated secondary action on Screen0. Easy mode renders identically —
every new control is Advanced-gated or a plain secondary affordance.

Two honesty rules we held:
- **Metrics/curve** read the *real* trainer's `metrics.jsonl`; a run with no curve
  is reported as such (`has_curve=false`) rather than drawing synthetic numbers.
- **The report is not "accuracy."** Evaluating on the *training* clips would be
  optimistic, so the generalization headline is the existing held-out
  `best_val_wer`; the per-utterance/confusion breakdown is labeled an
  active-learning signal ("fix/relabel these next", feeds #32), not a score.

Rejected: (a) surfacing everything in the Easy wizard — it would bloat the one path
that must stay simple; (b) a full de-infantilization (removing the mascot / neutral
palette) — out of scope for this pass (labels-only tone was the chosen tier). Plan of
record: `docs/plans/advanced-mode-ui-sweep.md` (scored + advisor-gated).

---

## D-016 — First Principles Engineering as a real-time design rule

Context: the project has grown from Phase-0 scaffold to 15 SOTA domains, 30
experiments, and >400 decision entries. As complexity compounds, the temptation
grows to follow existing patterns or popular frameworks by default rather than
reasoning from first principles about what each component actually needs.

Options (score /100):
1. **Mandate first-principles decomposition for every significant component** — 94 —
   prevents cargo-cult architecture; forces explicit articulation of objectives,
   constraints, and assumptions before choosing a solution; the decomposition
   itself becomes documentation and review artefact.
2. Follow established patterns from similar projects — 60 — faster but risks
   importing accidental complexity and misaligned assumptions; TalkTeach is unusual
   (offline desktop, training wizard, zero-config director) so patterns built for
   server-side API services or notebook-based research often don't transfer cleanly.
3. Delegate all design decisions to the AI coding assistant — 25 — abdicates
   engineering judgment; the AI may replicate patterns from unrelated domains.
4. Require formal architecture review for every change — 50 — introduces process
   friction disproportionate to a small team's velocity; first-principles thinking
   per component is lighter-weight and more actionable.
5. "Ship the simplest thing that works" with no explicit decomposition — 55 —
   works for small decisions but provides no defence against complexity
   accumulation across 30+ components.

Decision: **Option 1.** For every significant component: identify the core
problem; distinguish essential from accidental complexity; challenge inherited
assumptions; evaluate alternatives; justify the design with evidence and trade-off
analysis; document why simpler or more general approaches were rejected. Optimize
for correctness, simplicity, maintainability, extensibility, reproducibility, and
measurable real-world performance. Avoid local optimizations that increase overall
system complexity.

Consequence: every substantial PR should make the first-principles reasoning
visible — either in the commit message, the PR description, or a new/updated
D-entry. The ADR-lite format already encodes "context → options scored →
decision → consequence," which is a natural fit. The `docs/architecture/PLAN.md`
Principles section records this as a standing engineering rule.

## D-017 — Open Source Reuse Before Reinvention

Context: TalkTeach integrates many third-party components (Whisper, CTranslate2,
jiwer, faster-whisper, Silero VAD, espeak, piper, ruff, structlog, SQLite), but
the decision to use (or not use) each one has been recorded ad hoc in separate
D-entries. A standing policy makes the default explicit: existing, well-maintained
OSS is the first choice.

Options (score /100):
1. **Codify "OSS first" as a standing engineering policy with documented
   exceptions** — 92 — makes the expectation unambiguous for humans and AI agents;
   prevents unnecessary reinvention; surfaces decision debt when custom code
   exists without a written OSS-avoidance justification.
2. Continue ad-hoc OSS evaluation per component — 65 — worked so far (jiwer over
   hand-rolled WER, CT2 over custom export, ruff over flake8+black+isort) but
   doesn't scale as the decision surface grows; ad-hoc evaluation is easy to skip.
3. Require OSS for everything, no exceptions — 40 — unrealistic: the director
   policy, trainer adapter, and experiment harness are TalkTeach-specific by
   nature; the policy would force contortions.
4. Prefer custom implementations to avoid dependency risk — 25 — contradicts the
   project's actual track record (20+ OSS deps, zero regretted); increases
   maintenance burden and bug surface.
5. Assign a dependency curator to periodically audit — 55 — useful but reactive;
   the proactive "before implementing" rule catches problems earlier.

Decision: **Option 1.** Before implementing any non-trivial algorithm, utility,
workflow, parser, optimizer, benchmark, visualization, or infrastructure
component: search for mature OSS alternatives; compare multiple candidates;
document trade-offs (maturity, maintenance, community, license, security,
performance, extensibility, sustainability); prefer composition over custom
implementation. Custom solutions require documented justification: no suitable OSS
exists, measurable requirements cannot be met, licensing prevents use,
security/compliance mandates custom, or requirements fundamentally differ.

Consequence: every new dependency must be justified in a D-entry or a
`THIRD_PARTY.md` entry; every custom implementation without an OSS-avoidance
justification is a review finding. The `docs/architecture/PLAN.md` Principles
section records this as a standing rule. Existing custom code (director policy,
experiment harness, trainer adapter) already has implicit justification
(repository-specific requirements) but should be documented explicitly.

## D-018 — Continuous Technology Discovery as an ongoing improvement process

Context: the OSS landscape evolves constantly (new ASR engines, quantization
methods, alignment tools, TTS models). A one-time architecture review freezes the
tech stack at a moment in time. Without a standing process, the project
accumulates "unknown unknowns" — custom code that could have been replaced by a
newer, better OSS component if someone had looked.

Options (score /100):
1. **Continuous discovery: identify replacement opportunities, rank them by
   impact/effort/risk, validate through benchmarks before adoption** — 90 — turns
   tech-stack maintenance from a reactive fire drill into a ranked, evidence-based
   pipeline; the benchmark harness (D-013) already provides the measurement
   infrastructure to validate "better."
2. Periodic architecture review (e.g. quarterly) — 70 — structured but slow;
   misses opportunities between reviews; quarterly is an eternity in the ML tools
   ecosystem.
3. Delegate to AI-assisted codebase analysis — 60 — useful as a trigger (AI
   proposes replacements) but must be gated by human judgment and reproducible
   benchmarks; the policy should describe the workflow, not just the tool.
4. Do nothing; trust engineers to notice — 40 — passive; OSS-ecosystem awareness
   varies across contributors; what one person knows, another doesn't.
5. Automatically upgrade all dependencies to latest — 20 — maximises freshness but
   ignores compatibility, stability, and the fact that "newer" ≠ "better" for
   every use case.

Decision: **Option 1.** Continuously identify opportunities to replace custom
implementations with higher-quality OSS components. Produce a migration backlog
ranked by expected impact, engineering effort, technical risk, maintenance cost
reduction, and projected benchmark improvement. For each proposed replacement:
estimate expected gains in correctness, performance, maintainability, reliability,
developer productivity, and TCO; validate estimates through reproducible
benchmarks before adoption. The benchmark harness (TTS×ASR WER/CER/time matrix,
D-013) is the validation scaffold.

Consequence: the migration backlog lives as a living document (initially in
`COMPETITIVE_GAPS.md` or a new `TECH_RADAR.md`). Proposals that clear the
benchmark gate become regular D-entries (like D-003 jiwer, D-009 ruff). The
`docs/architecture/PLAN.md` Principles section records this as a standing process
rule.

## D-019 — Only TalkTeach's own window may talk to the local server

Context: the server listens on `127.0.0.1`, but any website open in the person's browser can also
reach that address. It accepted every origin, so such a page could read recordings or start jobs.

Options (score /100):
1. **Allow only the app's origins, and check the `Host` header** — 92 — closes both cross-site
   requests and DNS rebinding with a few lines and nothing for the person to do.
2. A secret token shared by shell and UI at start — 80 — stronger against other local programs, but
   needs work in three layers and makes the browser development setup awkward.
3. Restrict CORS only — 55 — browsers still *send* simple form posts, so jobs could be started.
4. A Unix socket or named pipe — 45 — web views cannot call it directly.
5. Leave it open — 5 — recordings of someone's voice are personal data.

Decision: **Option 1.** Extra origins and hosts can be added with `TALKTEACH_ALLOWED_ORIGINS` and
`TALKTEACH_ALLOWED_HOSTS`.

Consequence: tools such as `curl` still work, because they send no `Origin`. Another program running
as the same user can still reach the server; that is the operating system's boundary, not ours.

## D-020 — Practice sounds are kept apart from real recordings

Context: the practice set promised to unlock Teach but held a fraction of the minutes needed, and its
test tones were mixed into the person's own training data.

Options (score /100):
1. **A separate practice run that is always simulated and labelled** — 90 — the promise is kept, and
   tones never reach a real model.
2. Ship real speech clips — 70 — a better demo, but adds size and licensing work.
3. Lower the minimum minutes while practice clips exist — 30 — would let a poor real run start.
4. Remove the feature — 40 — people without a microphone could no longer look around.

Decision: **Option 1.** Practice clips do not count towards "good minutes", and a practice run never
shows a score.

## D-021 — Svelte 5 and Vite 8 now, new component syntax later

Context: `npm audit` listed 15 advisories, fixed only in the next major versions. D-011 had postponed
that upgrade together with TypeScript.

Options (score /100):
1. **Upgrade the tools, keep the Svelte 4 component syntax** — 88 — removes every advisory with a
   small change. Svelte 5 still supports that syntax.
2. Upgrade and convert every component to runes — 74 — the final destination, but a second large
   change on top of a redesign, with no benefit people would notice.
3. Stay on Svelte 4 — 35 — the advisories remain.

Decision: **Option 1.** Only the "deprecated syntax" notices are hidden (`ui/svelte.config.js`), so
other warnings stay visible. This replaces the Svelte part of D-011's postponement; TypeScript is
still open.

Consequence: Svelte will drop the old syntax in some future major version. The unit and browser tests
added here make that conversion much safer.

## D-022 — The browser turns recordings into WAV, up to 30 seconds

Context: browsers record webm/opus, which the trainer could not read (INC-003).

Options (score /100):
1. **Convert to 16 kHz WAV in the browser, and convert again on the server when needed** — 90 —
   works without ffmpeg, and any other format is still handled.
2. Convert on the server only — 75 — ffmpeg becomes necessary for the most basic action.
3. Teach each trainer to read every format — 45 — the same work in several places.

Decision: **Option 1**, and recording stops by itself at 30 seconds, because Whisper listens to at
most 30 seconds at a time and would silently lose the rest.

## D-023 — One set of colour tokens, two themes, contrast checked by tests

Context: several colours missed WCAG AA, there was no dark theme, and system motion settings were
ignored.

Options (score /100):
1. **Named colour tokens for light and dark, with ratios computed in a test** — 92 — keeps the warm
   look, and an unreadable colour fails the build.
2. A component library — 60 — accessible by default, but it replaces the app's character.
3. Correct single colours by hand — 50 — nothing prevents the next mistake.

Decision: **Option 1.** The Nunito font (OFL) is bundled, so nothing is fetched while offline.

Related choices: edits on the Check screen save by themselves, because a separate Save button was easy
to miss; language buttons show the language's own name instead of a flag, since a flag stands for a
country; the Arena stays the opening view, as designed earlier.

## D-024 — Coverage floors come from a clean install

Context: Python coverage was measured on machines with different optional packages, so no number could
be enforced. The interface had no tests.

Options (score /100):
1. **A floor measured in a clean `[dev]` install, plus separate UI floors** — 90 — the number means
   the same everywhere, and it can only move up.
2. A high target such as 90% — 40 — invites mock-heavy tests of the trainers that prove little.
3. Report without enforcing — 45 — drifts unnoticed.

Decision: **Option 1.** Python: 65% including branches. UI: 85% of lines, 80% of statements and
functions, 70% of branches. The real trainers stay outside the light suite and are covered by the
tests that run when `[ml]` is present.

## D-025 — A sweep that does not train must say so

Context: `sweep_runner` scored the *untrained* base model for every combination of settings, stored the
number as that combination's best result, and announced a winner.

Options (score /100):
1. **Label the rows `untrained`, store no best score, name no winner** — 88 — honest now, and the
   data, scoring and registry checks stay useful.
2. Connect real training right away — 70 — the real goal, but it needs compute and a pre-registered
   experiment of its own.
3. Remove the runner — 45 — loses working parts.

Decision: **Option 1**, in the spirit of D-012. No banked scoreboard number came from this path.

## D-026 — The project's language reaches the trainer, and new scripts get their own alphabet

Context: the chosen language was not passed to Whisper. For languages outside Whisper's set, the CTC
trainer deleted every character except A–Z, and its base model has no tokenizer (INC-005).

Options (score /100):
1. **Carry the language in the plan, and build the alphabet from the person's transcripts** — 91 —
   uses the existing `engines/vocab.py`, and any script works.
2. Romanise every text — 40 — people would see their language in the wrong letters.
3. Offer only Whisper's languages — 50 — honest, but gives up a central promise.

Decision: **Option 1.** Benchmark plans set no language, so banked numbers are unaffected. The policy's
heuristics did not change; the plan only gained a field.

Consequence: proven end to end with a tiny stand-in for XLS-R. Accuracy with the real base model has
not been measured yet. The wizard still lists only Whisper's languages, because it has no sentences to
read aloud in others; the API and command line accept any code. With little data the plan falls back to
Whisper and leaves the language open, since Whisper rejects codes it does not know.
