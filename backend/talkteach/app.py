"""TalkTeach job server (FastAPI) — wires the director, audio, data, engines,
and reliability layers into the 10 endpoints the four-screen wizard calls.

Phase 0 contract: the whole server imports and runs with NO ML deps. Clip
analysis works for PCM WAV via the stdlib `wave` module (no ffmpeg needed);
training runs in the engine's dependency-free simulation; transcription degrades
gracefully (returns `available: false` instead of crashing) until `[ml]` is
installed.
"""

from __future__ import annotations

import contextlib
import dataclasses
import io
import json
import logging
import re
import shutil
import tempfile
import threading
import uuid
import wave
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from typing import cast

import numpy as np
from fastapi import FastAPI, Form, HTTPException, Request, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import __version__, config
from .audio.quality import ClipQuality, analyze_samples
from .benchmark import BenchmarkReport, run_benchmark, scoreboard_payload
from .data.import_manifest import DatasetImportError, import_dataset
from .data.project import ProjectDB
from .director import (
    DataProfile,
    EngineKind,
    build_plan,
    probe_hardware,
    probe_language,
    sufficiency,
    supported_languages,
)
from .director.plan_config import plan_from_config
from .engines import get_engine
from .engines._train_common import simulate_training
from .engines.base import ASREngine, EngineUnavailableError, TrainProgress
from .engines.whisper_lora import has_real_model
from .eval.report import error_report, normalized_vs_raw, worst_utterances
from .obs import experiment
from .reliability.preflight import run_preflight
from .transcript.decode import DecodeOptions
from .transcript.subtitles import Segment, segments_to_srt, segments_to_text, segments_to_vtt
from .tts import available_providers, get_tts_provider

log = logging.getLogger("talkteach.app")


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    config.ensure_dirs()
    from .obs import configure_logging

    configure_logging(config.DEFAULT_PROJECT_DIR)
    with _db() as db:
        if db.get_project() is None:
            db.init_project(name="My project", language_code=None)
        _reconcile_interrupted_runs(db)
    yield


def _reconcile_interrupted_runs(db: ProjectDB) -> int:
    """Job durability (#40): on startup, any run still marked 'running' in the DB
    was orphaned by a previous crash/close (the in-memory job is gone). Mark it
    'interrupted' so the UI can offer to resume — training resumes from the latest
    checkpoint in its workdir (see engines/_whisper_train.find_latest_checkpoint).
    """
    from .obs import get_logger

    stale = [r for r in db.list_runs() if r["status"] == "running"]
    for run in stale:
        db.update_run(run["id"], status="interrupted")
    if stale:
        get_logger("app").info("Reconciled %d interrupted run(s) on startup", len(stale))
    return len(stale)


app = FastAPI(title="TalkTeach", version=__version__, lifespan=_lifespan)

# The server has no login, so only our own UI may talk to it (D-019).
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(config.ALLOWED_ORIGINS),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _only_our_ui(request: Request, call_next):  # noqa: ANN001, ANN202
    """Refuse other web pages and unknown host names.

    CORS alone only hides *responses*: a hostile page could still POST a form and,
    for example, start a job. Requests without an ``Origin`` (the CLI, ``curl``,
    ``<audio>`` playback) are fine, because a page cannot read those responses.
    """
    origin = request.headers.get("origin")
    if origin is not None and origin not in config.ALLOWED_ORIGINS:
        return JSONResponse({"detail": "This page can't use TalkTeach."}, status_code=403)
    if request.url.hostname not in config.ALLOWED_HOSTS:
        return JSONResponse({"detail": "Unknown host name."}, status_code=400)
    return await call_next(request)


# --- shared state -------------------------------------------------------------


def _db() -> ProjectDB:
    """Open the single Phase-0 project DB (one connection per call keeps SQLite
    happy across the main thread and background training threads via WAL)."""
    config.ensure_dirs()
    return ProjectDB.open(config.DEFAULT_DB_PATH)


# --- helpers ------------------------------------------------------------------


def _plan_to_dict(plan) -> dict:
    d = asdict(plan)
    d["engine"] = plan.engine.value
    d["compute"] = plan.compute.value
    d["precision"] = plan.precision.value
    d["effective_batch"] = plan.effective_batch
    return d


def _safe_ext(filename: str | None) -> str:
    """Recover a validated lowercase extension (no dot) from a client filename.

    Falls back to ``wav`` for missing/unknown extensions. The result is only ever
    used to build a *server-generated* storage name — never as a path component.
    """
    if not filename:
        return "wav"
    ext = Path(filename).suffix.lower().lstrip(".")
    return ext if ext in config.ALLOWED_AUDIO_EXTENSIONS else "wav"


def _safe_clip_name(filename: str | None) -> str:
    """Generate a collision-free, traversal-proof storage name (security #7).

    A crafted filename like ``../../etc/passwd`` cannot escape the clip dir
    because the client string is discarded entirely; only a validated extension
    survives, appended to a random uuid. See docs/architecture/DECISIONS.md D-004.
    """
    return f"clip_{uuid.uuid4().hex}.{_safe_ext(filename)}"


async def _read_validated_upload(audio: UploadFile) -> bytes:
    """Read an upload, rejecting empty/oversized/non-audio payloads early (#9).

    Raises HTTP 400 (empty), 413 (too large), or 415 (not an audio type). The
    content-type check is lenient for browser blobs (audio/* and video/webm) but
    blocks obviously-wrong uploads (e.g. an ``application/x-msdownload`` .exe).
    """
    ctype = (audio.content_type or "").lower()
    raw_ext = Path(audio.filename).suffix.lower().lstrip(".") if audio.filename else ""
    # If the client both declares a non-audio content-type AND gives no allowed
    # audio extension, reject before reading the whole body.
    ctype_ok = not ctype or ctype.startswith(config.ALLOWED_AUDIO_CONTENT_PREFIXES)
    ext_ok = raw_ext in config.ALLOWED_AUDIO_EXTENSIONS
    if not ctype_ok and not ext_ok:
        raise HTTPException(
            status_code=415,
            detail="That doesn't look like a sound file. Try a WAV, MP3, or a recording.",
        )

    raw = await audio.read()
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail="That recording was empty.")
    if len(raw) > config.MAX_UPLOAD_BYTES:
        mb = config.MAX_UPLOAD_BYTES // (1024 * 1024)
        raise HTTPException(
            status_code=413,
            detail=f"That file is too big — the limit is about {mb} MB per clip.",
        )
    return raw


def _decode_wav_bytes(data: bytes) -> tuple[np.ndarray, int] | None:
    """Decode PCM WAV to float32 mono-or-multichannel in [-1, 1], stdlib only.
    Returns None for non-WAV / unsupported payloads (caller degrades gracefully)."""
    try:
        with wave.open(io.BytesIO(data), "rb") as wf:
            n_channels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            sr = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
    except (wave.Error, EOFError, OSError):
        return None
    dtype: type[np.signedinteger]
    if sampwidth == 2:
        dtype, peak = np.int16, 32768.0
    elif sampwidth == 4:
        dtype, peak = np.int32, 2147483648.0
    elif sampwidth == 1:
        # 8-bit WAV is unsigned.
        arr = (np.frombuffer(frames, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
        if n_channels > 1:
            arr = arr.reshape(-1, n_channels)
        return arr, sr
    else:
        return None
    arr = np.frombuffer(frames, dtype=dtype).astype(np.float32) / peak
    if n_channels > 1:
        arr = arr.reshape(-1, n_channels)
    return arr, sr


def _ingest_audio(path: Path) -> tuple[Path, np.ndarray, int] | None:
    """Make a stored clip readable by every engine: ``(path, samples, rate)``.

    PCM WAV is read as-is. Anything else (browser webm/opus, m4a, mp3) becomes a
    16 kHz WAV that *replaces* the original, because the trainers cannot open those
    formats (INC-003). ``None`` means it could not be decoded on this machine.
    """
    from .audio.decode import AudioDecodeError, decode_to_samples

    decoded = _decode_wav_bytes(path.read_bytes())
    if decoded is not None:
        return path, *decoded
    try:
        samples, sr = decode_to_samples(str(path))
    except AudioDecodeError as e:
        log.warning("Could not decode %s: %s", path.name, e)
        return None
    path.unlink(missing_ok=True)
    return path.with_suffix(".16k.wav"), samples, sr


def _practice_dir() -> Path:
    return config.DEFAULT_PROJECT_DIR / "selftest"


def _is_practice(clip: dict) -> bool:
    """Practice clips are test tones, not speech: they must never reach real training."""
    return Path(clip["path"]).is_relative_to(_practice_dir())


def _has_words(clip: dict) -> bool:
    return bool((clip["transcript"] or "").strip())


def _can_teach_from(clip: dict) -> bool:
    return clip["is_good"] and clip["duration_s"] > 0 and _has_words(clip)


def _profile(clips: list[dict]) -> DataProfile:
    good = sum(c["duration_s"] for c in clips if c["is_good"]) / 60.0
    total = sum(c["duration_s"] for c in clips) / 60.0
    return DataProfile(good_minutes=good, total_minutes=total, clip_count=len(clips))


def _current_data_profile(db: ProjectDB) -> DataProfile:
    """The person's own recordings; practice tones don't count."""
    return _profile([c for c in db.list_clips() if not _is_practice(c)])


def _engine_or_fallback(kind: EngineKind) -> tuple[EngineKind, ASREngine]:
    """The requested engine, or Whisper-LoRA when it can't run here, so the flow
    completes rather than dead-ends (graceful-degradation contract)."""
    with contextlib.suppress(NotImplementedError):
        engine = get_engine(kind)
        if kind == EngineKind.WHISPER_LORA or engine.is_available()[0]:
            return kind, engine
    return EngineKind.WHISPER_LORA, get_engine(EngineKind.WHISPER_LORA)


def _run_engine(run: dict) -> ASREngine:
    """The engine that actually trained ``run`` (recorded by :func:`_run_training`)."""
    return get_engine(EngineKind(run["engine"]))


def _run_dir(run: dict) -> str:
    return run.get("checkpoint_path") or str(config.DEFAULT_PROJECT_DIR / "runs" / str(run["id"]))


def _is_simulated(run: dict) -> bool:
    """True if ``run`` left neither a model nor a measured curve behind."""
    workdir = _run_dir(run)
    return not has_real_model(workdir) and not experiment.read_curve(workdir)


# --- request models -----------------------------------------------------------


class ProjectIn(BaseModel):
    name: str
    language_code: str | None = None


class DraftIn(BaseModel):
    clip_id: int


class TranscriptIn(BaseModel):
    text: str


class ExportIn(BaseModel):
    run_id: int
    fmt: str = "ctranslate2"


class BenchmarkIn(BaseModel):
    """A request to run the TTS×ASR Arena. ``tts``/``engines`` are spec dicts in the
    same shape ``benchmarks/*.yaml`` use (the subset the user ticked); empty lists
    fall back to the built-in defaults. Clip counts override the defaults too."""

    tts: list[dict] = []
    engines: list[dict] = []
    languages: list[str] = []  # languages to cover; empty → the project/`language`
    language: str | None = None
    train_clips: int | None = Field(default=None, ge=1, le=50)
    eval_clips: int | None = Field(default=None, ge=1, le=50)
    name: str = "arena"


# --- endpoints ----------------------------------------------------------------


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "service": "talkteach", "version": app.version}


@app.post("/api/project")
def create_project(body: ProjectIn) -> dict:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Please give your project a name.")
    with _db() as db:
        pid = db.init_project(name=name, language_code=body.language_code)
    return {"project_id": pid}


@app.get("/api/project")
def current_project() -> dict:
    """What is already saved here, so a returning person can pick up where they left off."""
    with _db() as db:
        project = db.get_project() or {}
        clips = [c for c in db.list_clips() if not _is_practice(c)]
        runs = db.list_runs()
    return {
        "project_id": project.get("id"),
        "name": project.get("name"),
        "language_code": project.get("language_code"),
        "clip_count": len(clips),
        "run_count": len(runs),
    }


@app.get("/api/preflight")
def preflight() -> dict:
    report = run_preflight()
    return {
        "results": [asdict(r) | {"status": r.status.value} for r in report.results],
        "ok": report.ok,
        "can_train": report.can_train,
        "summary": report.summary,
    }


@app.post("/api/clips/analyze")
async def analyze_clip(audio: UploadFile) -> dict:
    """Analyze an uploaded clip, store it, and return the friendly verdict.

    Decodes PCM WAV with the stdlib (no ffmpeg). For other formats it accepts the
    clip but marks quality unknown so the flow never dead-ends."""
    raw = await _read_validated_upload(audio)
    # Decoding can take seconds; off the event loop so progress polling stays live.
    return await run_in_threadpool(_store_and_check_clip, raw, audio.filename)


def _store_and_check_clip(raw: bytes, filename: str | None) -> dict:
    config.ensure_dirs()
    clip_dir = config.DEFAULT_PROJECT_DIR / "clips"
    clip_dir.mkdir(parents=True, exist_ok=True)
    # Server-generated name: the client filename is never a path component (#7).
    dest = clip_dir / _safe_clip_name(filename)
    dest.write_bytes(raw)

    ingested = _ingest_audio(dest)
    if ingested is None:
        # No decoder here: keep the clip but flag it, so the flow never dead-ends.
        # Its duration stays 0, which keeps it out of the gate and out of training.
        with _db() as db:
            cid = db.add_clip(
                str(dest),
                duration_s=0.0,
                is_good=True,
                issues=["not checked yet (install the audio pack)"],
            )
        return {
            "clip_id": cid,
            "ok": True,
            "checked": False,
            "issues": ["We saved it but couldn't listen to it yet."],
            "duration_s": 0.0,
        }

    dest, samples, sr = ingested
    q: ClipQuality = analyze_samples(samples, sr)
    with _db() as db:
        cid = db.add_clip(str(dest), duration_s=q.duration_s, is_good=q.ok, issues=q.issues)
    return asdict(q) | {"clip_id": cid, "checked": True, "verdict": q.verdict.value}


@app.get("/api/sufficiency")
def sufficiency_status() -> dict:
    with _db() as db:
        clips = db.list_clips()
    own = [c for c in clips if not _is_practice(c)]
    profile = _profile(own)
    res = sufficiency(profile, target_minutes=config.TARGET_GOOD_MINUTES)
    return {
        "status": res.status.value,
        "good_minutes": res.good_minutes,
        "target_minutes": res.target_minutes,
        "fraction": res.fraction,
        "messages": res.messages,
        "practice_clips": len(clips) - len(own),
        "needs_words": sum(1 for c in own if c["is_good"] and not _has_words(c)),
    }


@app.get("/api/clips")
def list_clips() -> dict:
    """Screen 2's clip list — every recorded clip with its current transcript (#19)."""
    with _db() as db:
        clips = db.list_clips()
    return {
        "clips": [
            {
                "id": c["id"],
                "duration_s": c["duration_s"],
                "is_good": c["is_good"],
                "issues": c["issues"],
                "transcript": c["transcript"] or "",
                "practice": _is_practice(c),
            }
            for c in clips
        ]
    }


@app.get("/api/clips/{clip_id}/audio")
def clip_audio(clip_id: int) -> FileResponse:
    """Play a recording back: checking words is guesswork without hearing them."""
    with _db() as db:
        clip = db.get_clip(clip_id)
    if clip is None or not Path(clip["path"]).is_file():
        raise HTTPException(status_code=404, detail="That recording wasn't found.")
    return FileResponse(clip["path"])


@app.delete("/api/clips/{clip_id}")
def delete_clip(clip_id: int) -> dict:
    """Remove a recording and its audio file (only files inside our project folder)."""
    with _db() as db:
        clip = db.get_clip(clip_id)
        if clip is None:
            raise HTTPException(status_code=404, detail="That recording wasn't found.")
        db.delete_clip(clip_id)
    path = Path(clip["path"]).resolve()
    if path.is_relative_to(config.DEFAULT_PROJECT_DIR.resolve()):
        path.unlink(missing_ok=True)
    return {"deleted": True, "clip_id": clip_id}


@app.post("/api/clips/{clip_id}/transcript")
def save_transcript(clip_id: int, body: TranscriptIn) -> dict:
    """Persist the user's corrected transcript for one clip (#19)."""
    with _db() as db:
        if db.get_clip(clip_id) is None:
            raise HTTPException(status_code=404, detail="That recording wasn't found.")
        db.update_transcript(clip_id, body.text)
    return {"ok": True, "clip_id": clip_id, "transcript": body.text}


@app.get("/api/languages")
def languages() -> dict:
    """Every speech language the model can be trained for (#36).

    The ~99 Whisper languages (code + English name) that populate the New-Project
    picker. Languages outside this set are still trainable — the director switches
    the base model to wav2vec2/XLS-R — and `auto_detect` (no language chosen) lets
    Whisper identify it. See director/language.py and docs/features/LANGUAGES.md.
    """
    return {"languages": supported_languages(), "auto_detect": True}


@app.get("/api/prompts")
def prompts(lang: str | None = None, n: int | None = None) -> dict:
    """Karaoke sentences to read aloud (#21). The prompt is also the transcript."""
    from .prompts import available_languages, get_prompts

    return {"language": lang, "prompts": get_prompts(lang, n), "languages": available_languages()}


@app.get("/api/plan")
def plan_preview() -> dict:
    """The director's plan + plain-language rationale for Advanced mode (#23).

    Built from the current hardware, recorded data, and language — the same plan
    "Teach!" would use — so the user can see *why* before training starts.
    """
    with _db() as db:
        project = db.get_project() or {}
        profile = _current_data_profile(db)
    hw = probe_hardware(str(config.DEFAULT_PROJECT_DIR))
    lang = probe_language(project.get("language_code"))
    plan = build_plan(hw, profile, lang)
    return {
        "plan": _plan_to_dict(plan),
        "hardware": {
            "compute": hw.compute.value,
            "gpu_name": hw.gpu_name,
            "vram_gib": hw.vram_gib,
            "ram_gib": hw.ram_gib,
        },
    }


@app.post("/api/selftest")
def selftest() -> dict:
    """Seed a tiny toy dataset so 'Teach!' is verifiable on first run (#22)."""
    from .selftest import make_toy_dataset

    manifest = make_toy_dataset(_practice_dir(), language=None)
    with _db() as db:
        already = {c["path"] for c in db.list_clips()}
        for item in manifest:
            if item["path"] in already:
                continue  # pressing the button twice must not add the set twice
            db.add_clip(
                item["path"],
                duration_s=item["duration_s"],
                is_good=True,
                issues=[],
                transcript=item["text"],
            )
    return {"seeded": len(manifest), "message": "Practice sounds are ready. You can try Teach now!"}


@app.post("/api/transcribe/draft")
def draft_transcript(body: DraftIn) -> dict:
    with _db() as db:
        clip = db.get_clip(body.clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="That recording wasn't found.")
    engine = get_engine(EngineKind.WHISPER_LORA)
    try:
        text = engine.transcribe(clip["path"])
    except EngineUnavailableError as e:
        return {"text": "", "available": False, "message": str(e)}
    except Exception:  # noqa: BLE001 — one unreadable clip must not break the screen
        log.exception("Draft failed for clip %s", body.clip_id)
        return {
            "text": "",
            "available": False,
            "message": "We couldn't listen to this one. You can type the words yourself.",
        }
    # A draft never replaces words a person already saved; they get it as a suggestion.
    with _db() as db:
        if not _has_words(clip):
            db.update_transcript(body.clip_id, text)
    return {"text": text, "available": True, "saved": not _has_words(clip)}


def _decode_options(
    beam_size: int, hotwords: str, temperature: float | None
) -> DecodeOptions | None:
    """Build a :class:`DecodeOptions` from Advanced-mode controls (#50), or ``None``
    when everything is left at defaults so the decode behaves exactly as before."""
    words = tuple(w for w in (hotwords or "").replace(",", " ").split() if w)
    if beam_size == 5 and not words and temperature is None:
        return None
    kwargs: dict = {"beam_size": max(1, beam_size)}
    if words:
        kwargs["hotwords"] = words
    if temperature is not None:
        kwargs["temperature"] = (max(0.0, temperature),)
    return DecodeOptions(**kwargs)


@app.post("/api/transcribe")
async def transcribe(
    audio: UploadFile,
    beam_size: int = Form(5),
    hotwords: str = Form(""),
    temperature: float | None = Form(None),
    run_id: int | None = Form(None),
) -> dict:
    """The 'Try it' microphone.

    Returns the recognised ``text`` plus timestamped ``segments`` and ready-to-save
    ``srt``/``vtt`` caption strings (#48), formatted server-side by the tested
    :mod:`talkteach.transcript.subtitles`. Optional Advanced-mode decode controls
    (``beam_size``/``hotwords``/``temperature``, #50) tune faster-whisper; omitted →
    today's defaults.

    Uses the model the person taught: ``run_id``, or the newest finished run. With no
    trained model (nothing taught yet, or only practice runs) the starter model answers,
    and ``model.kind`` says so, so the UI never passes one off as the other (INC-003).
    """
    raw = await _read_validated_upload(audio)
    options = _decode_options(beam_size, hotwords, temperature)
    return await run_in_threadpool(_transcribe_upload, raw, audio.filename, options, run_id)


def _run_to_try(run_id: int | None) -> dict | None:
    """The run whose trained model should answer, or ``None`` for the starter model."""
    with _db() as db:
        if run_id is not None:
            run = db.get_run(run_id)
            if run is None:
                raise HTTPException(status_code=404, detail="That model wasn't found.")
            candidates = [run]
        else:
            candidates = [r for r in reversed(db.list_runs()) if r["status"] == "done"]
    return next((r for r in candidates if has_real_model(_run_dir(r))), None)


def _transcribe_upload(
    raw: bytes, filename: str | None, options: DecodeOptions | None, run_id: int | None
) -> dict:
    run = _run_to_try(run_id)
    model = {"kind": "trained", "run_id": run["id"]} if run else {"kind": "base", "run_id": None}
    engine = _run_engine(run) if run else get_engine(EngineKind.WHISPER_LORA)
    kwargs = {"model_dir": _run_dir(run)} if run else {}
    empty = {"text": "", "available": False, "segments": [], "srt": "", "vtt": "", "model": model}
    # Its own folder per request: two tries at once must not hear each other's audio.
    with tempfile.TemporaryDirectory(prefix="tt_try_") as td:
        src = Path(td) / f"try.{_safe_ext(filename)}"
        src.write_bytes(raw)
        ingested = _ingest_audio(src)
        path = str(ingested[0] if ingested else src)
        try:
            segments = cast(
                "list[Segment]", engine.transcribe_segments(path, options=options, **kwargs)
            )
        except EngineUnavailableError as e:
            return {**empty, "message": str(e)}
        except Exception:  # noqa: BLE001 — a bad clip gets a kind message, not a 500
            log.exception("Try-it transcription failed (model=%s)", model)
            return {**empty, "message": "We couldn't understand that recording. Please try again."}
    return {
        "text": segments_to_text(segments),
        "available": True,
        "segments": segments,
        "srt": segments_to_srt(segments),
        "vtt": segments_to_vtt(segments),
        "model": model,
    }


# --- training jobs ------------------------------------------------------------

_jobs: dict[int, _Job] = {}
_jobs_lock = threading.Lock()
_start_lock = threading.Lock()  # makes "is one running?" + "start one" a single step

_SIM_TAG = re.compile(r"\s*\[SIMULATION[^\]]*\]")
_ACTIVE = ("pending", "running")
_RESUMABLE = ("interrupted", "cancelled")


@dataclasses.dataclass
class _Job:
    run_id: int
    progress: TrainProgress
    cancel: threading.Event
    status: str = "running"


def _run_training(run_id: int, plan, manifest: list[dict], workdir: str, practice: bool) -> None:
    job = _jobs[run_id]
    cancel = job.cancel

    def on_progress(p: TrainProgress) -> None:
        with _jobs_lock:
            job.progress = p

    db = ProjectDB.open(config.DEFAULT_DB_PATH)
    status = "failed"
    try:
        if practice:
            db.update_run(run_id, status="running")
            final = simulate_training(
                plan, manifest, workdir, on_progress, cancel.is_set, engine_label="practice"
            )
        else:
            # Record the engine that really runs: "Try it", the report, and export must
            # all load the model with the engine that made it.
            kind, engine = _engine_or_fallback(plan.engine)
            db.update_run(run_id, status="running", engine=kind.value)
            final = engine.train(
                plan, manifest, workdir, progress=on_progress, should_stop=cancel.is_set
            )
        if final.failed:
            status = "failed"
        elif cancel.is_set() and not final.done:
            status = "cancelled"
        else:
            status = "done"
        fields: dict = {}
        if status == "done":
            # A simulated score is not a measurement, so it is never stored as one (D-012).
            measured = final.smartness is not None and "[SIMULATION" not in final.message
            fields["best_val_wer"] = round(1.0 - (final.smartness or 0.0), 4) if measured else None
            fields["checkpoint_path"] = workdir
        db.update_run(run_id, status=status, **fields)
        with _jobs_lock:
            job.progress = final
    except Exception as e:  # never let a training thread die silently
        log.exception("Training run %s failed", run_id)
        with _jobs_lock:
            job.progress = TrainProgress(
                epoch=0,
                total_epochs=plan.epochs,
                fraction=0.0,
                smartness=None,
                message=f"Something went wrong: {e}",
                done=False,
                failed=True,
            )
        db.update_run(run_id, status="failed")
        status = "failed"
    finally:
        with _jobs_lock:
            job.status = status  # last, so a poll never sees "done" before the DB does
        db.close()


def _refuse_if_busy() -> None:
    with _jobs_lock:
        busy = any(j.status in _ACTIVE for j in _jobs.values())
    if busy:
        raise HTTPException(
            status_code=409, detail="Teaching is already going on. Please wait or stop it first."
        )


def _launch(run_id: int, plan, manifest: list[dict], practice: bool, message: str) -> None:
    workdir = str(config.DEFAULT_PROJECT_DIR / "runs" / str(run_id))
    Path(workdir).mkdir(parents=True, exist_ok=True)
    # Saved so a resumed run learns from exactly the same clips as before.
    (Path(workdir) / "manifest.json").write_text(
        json.dumps({"practice": practice, "clips": manifest}), encoding="utf-8"
    )
    initial = TrainProgress(
        epoch=0, total_epochs=plan.epochs, fraction=0.0, smartness=None, message=message
    )
    with _jobs_lock:
        _jobs[run_id] = _Job(run_id=run_id, progress=initial, cancel=threading.Event())
    threading.Thread(
        target=_run_training, args=(run_id, plan, manifest, workdir, practice), daemon=True
    ).start()


@app.post("/api/train")
def start_training(practice: bool = False) -> dict:
    """Teach from the person's recordings, or (``practice``) rehearse with test tones.

    A practice run is always simulated and labelled as such: tones aren't speech, so
    there is nothing real to learn from them (D-020).
    """
    with _start_lock:
        _refuse_if_busy()
        with _db() as db:
            project = db.get_project() or {}
            clips = [c for c in db.list_clips(only_good=True) if _is_practice(c) == practice]
            usable = [c for c in clips if _can_teach_from(c)]
            if practice:
                if not usable:
                    raise HTTPException(status_code=409, detail="Add the practice set first.")
            else:
                own = [c for c in db.list_clips() if not _is_practice(c)]
                gate = sufficiency(_profile(own), target_minutes=config.TARGET_GOOD_MINUTES)
                if gate.status.value != "ready":
                    raise HTTPException(
                        status_code=409,
                        detail=" ".join(gate.messages) or "Add more good recordings first.",
                    )
                teachable = sufficiency(_profile(usable), target_minutes=config.TARGET_GOOD_MINUTES)
                if teachable.status.value != "ready":
                    missing = sum(1 for c in clips if not _has_words(c))
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            f"{missing} recording(s) have no words yet. "
                            "Add their words on the Check screen first."
                        ),
                    )
            manifest = [{"path": c["path"], "text": c["transcript"]} for c in usable]

            hw = probe_hardware(str(config.DEFAULT_PROJECT_DIR))
            lang = probe_language(project.get("language_code"))
            plan = build_plan(hw, _profile(usable), lang)
            run_id = db.create_run(
                engine=plan.engine.value,
                base_checkpoint=plan.base_checkpoint,
                plan_json=json.dumps(_plan_to_dict(plan)),
            )
        _launch(run_id, plan, manifest, practice, "Getting ready to teach…")
    return {"run_id": run_id, "plan": _plan_to_dict(plan), "practice": practice}


@app.post("/api/train/{run_id}/resume")
def resume_training(run_id: int) -> dict:
    """Carry on a stopped or interrupted run from its last checkpoint (#40)."""
    with _start_lock:
        _refuse_if_busy()
        with _db() as db:
            run = db.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="That training run wasn't found.")
        saved = Path(_run_dir(run)) / "manifest.json"
        if not _is_resumable(run):
            raise HTTPException(status_code=409, detail="That run can't be continued.")
        derived = {"effective_batch"}
        plan = plan_from_config({k: v for k, v in run["plan"].items() if k not in derived})
        data = json.loads(saved.read_text(encoding="utf-8"))
        _launch(run_id, plan, data["clips"], data["practice"], "Picking up where we left off…")
    return {"run_id": run_id, "plan": _plan_to_dict(plan), "practice": data["practice"]}


@app.get("/api/train/{run_id}")
def training_status(run_id: int) -> dict:
    """Progress plus ``status`` and ``active``. Poll while ``active``; ``done`` and
    ``failed`` alone cannot express a stopped or interrupted run."""
    with _jobs_lock:
        job = _jobs.get(run_id)
        if job is not None:
            out = asdict(job.progress)
            simulated = "[SIMULATION" in out["message"]
            out["message"] = _SIM_TAG.sub("", out["message"])
            active = job.status in _ACTIVE
            return out | {
                "run_id": run_id,
                "status": job.status,
                "active": active,
                # The final heartbeat can arrive just before the run is fully saved.
                "done": out["done"] and not active,
                "simulated": simulated,
                "resumable": job.status in _RESUMABLE,
            }
    # Not in memory (e.g. server restarted) — reconstruct from the DB.
    with _db() as db:
        run = db.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="That training run wasn't found.")
    done = run["status"] == "done"
    return {
        "run_id": run_id,
        "epoch": 0,
        "total_epochs": 0,
        "fraction": 1.0 if done else 0.0,
        "smartness": (1.0 - run["best_val_wer"]) if run.get("best_val_wer") is not None else None,
        "message": "",
        "done": done,
        "failed": run["status"] == "failed",
        "status": run["status"],
        "active": False,  # a live run is always in memory
        "simulated": done and _is_simulated(run),
        "resumable": _is_resumable(run),
    }


def _is_resumable(run: dict) -> bool:
    return run["status"] in _RESUMABLE and (Path(_run_dir(run)) / "manifest.json").is_file()


@app.post("/api/train/{run_id}/cancel")
def cancel_training(run_id: int) -> dict:
    with _jobs_lock:
        job = _jobs.get(run_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That training run wasn't found.")
    job.cancel.set()
    return {"cancelled": True}


# Export targets the picker offers (#57). ``dep`` is the import that makes the
# target real on this machine; ``scaffold`` marks honest dry-run-only formats
# (Whisper's `.generate()` resists torch.jit, so torchscript/gguf stay scaffolds).
_EXPORT_FORMATS: list[dict] = [
    {
        "fmt": "ctranslate2",
        "label": "CTranslate2 (fast offline CPU)",
        "dep": "ctranslate2",
        "scaffold": False,
    },
    {
        "fmt": "safetensors",
        "label": "HF safetensors (Transformers interop)",
        "dep": "transformers",
        "scaffold": False,
    },
    {"fmt": "onnx", "label": "ONNX (sherpa / edge)", "dep": "optimum", "scaffold": False},
    {"fmt": "torchscript", "label": "TorchScript (scaffold)", "dep": None, "scaffold": True},
    {"fmt": "gguf", "label": "GGUF / whisper.cpp (scaffold)", "dep": None, "scaffold": True},
]


@app.get("/api/export/formats")
def export_formats() -> dict:
    """The export targets the Advanced-mode picker shows, each flagged ``real`` when
    its converter is importable here vs an honest ``scaffold`` dry-run (#57)."""
    import importlib.util as _u

    out = []
    for f in _EXPORT_FORMATS:
        real = (not f["scaffold"]) and (f["dep"] is None or _u.find_spec(f["dep"]) is not None)
        out.append({"fmt": f["fmt"], "label": f["label"], "real": real, "scaffold": f["scaffold"]})
    return {"formats": out, "default": "ctranslate2"}


@app.post("/api/export")
def export_model(body: ExportIn) -> dict:
    with _db() as db:
        run = db.get_run(body.run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="That model wasn't found.")
    if body.fmt not in {f["fmt"] for f in _EXPORT_FORMATS}:
        raise HTTPException(status_code=400, detail="We don't know that file type.")
    out_dir = str(config.DEFAULT_PROJECT_DIR / "exports" / str(body.run_id))
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    result = _run_engine(run).export(_run_dir(run), out_dir, fmt=body.fmt)
    # "manifest" is a dry run: nothing usable was produced, and the UI must say so.
    return asdict(result) | {"real": result.format != "manifest"}


@app.get("/api/metrics/{run_id}")
def run_metrics(run_id: int) -> dict:
    """Local loss/WER curve for Advanced mode (#53). Reads the append-only
    ``metrics.jsonl`` the *real* trainer writes (D-008, no telemetry); a run with no
    curve was simulated or hasn't logged yet, so ``has_curve`` lets the UI say so
    honestly rather than draw synthetic numbers. ``best_val_wer`` is the held-out
    figure the smartness meter already uses."""
    with _db() as db:
        run = db.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="That run wasn't found.")
    curve = experiment.read_curve(_run_dir(run))
    return {
        "run_id": run_id,
        "status": run.get("status"),
        "best_val_wer": run.get("best_val_wer"),
        "curve": curve,
        "has_curve": bool(curve),
    }


def _import_content_root(tmp: Path) -> Path:
    """Descend past the wrapping folder(s) a browser ``webkitdirectory`` upload adds
    (files arrive as ``<picked-folder>/clip.wav``) to the directory that actually
    holds the data, so the tested auto-detector sees a folder-of-pairs / LibriSpeech
    root — not a lone subdir."""
    root = tmp
    while True:
        entries = list(root.iterdir())
        if len(entries) == 1 and entries[0].is_dir():
            root = entries[0]
        else:
            return root


@app.post("/api/import")
async def import_data(files: list[UploadFile]) -> dict:
    """Import an existing folder of audio + transcripts (#47).

    The browser sends a folder via ``<input webkitdirectory>``, each file's relative
    path preserved as its upload filename; we rebuild the tree in a throwaway temp
    dir (skipping any path-traversal filename) and hand the content root to the
    tested :func:`import_dataset` auto-detector (folder-of-pairs, LibriSpeech, or an
    in-folder CSV/JSON/TSV manifest). Matched audio is copied into the project clip
    dir under a traversal-safe uuid name (#7) and inserted as good clips.

    Imported clips skip the record path's quality check (#9), but their length is
    measured from the audio itself, so every format counts towards the Teach gate."""
    config.ensure_dirs()
    tmp = Path(tempfile.mkdtemp(prefix="tt_import_"))
    try:
        tmp_resolved = tmp.resolve()
        issues: list[str] = []
        for f in files:
            dest = (tmp / (f.filename or "")).resolve()
            if not dest.is_relative_to(tmp_resolved):
                continue  # skip traversal attempts ("../evil")
            if (f.size or 0) > config.MAX_UPLOAD_BYTES:
                issues.append(f"“{dest.name}” is too big — skipped")
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(await f.read())
        return await run_in_threadpool(_import_tree, tmp, issues)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _import_tree(tmp: Path, issues: list[str]) -> dict:
    """Read the rebuilt folder and copy its clips into the project."""
    root = _import_content_root(tmp)
    manifest_files = sorted(
        p for p in root.rglob("*") if p.suffix.lower() in (".csv", ".json", ".jsonl", ".tsv")
    )
    try:
        manifest = import_dataset(manifest_files[0] if manifest_files else root)
    except DatasetImportError as e:
        return {"imported": 0, "skipped": 0, "issues": [*issues, str(e)]}

    clip_dir = config.DEFAULT_PROJECT_DIR / "clips"
    clip_dir.mkdir(parents=True, exist_ok=True)
    imported = 0
    with _db() as db:
        for entry in manifest:
            src_audio = Path(entry["path"])
            if not src_audio.is_file():
                issues.append(f"missing audio for “{(entry.get('text') or '')[:30]}”")
                continue
            stored = clip_dir / f"clip_{uuid.uuid4().hex}{src_audio.suffix.lower()}"
            shutil.copyfile(src_audio, stored)
            ingested = _ingest_audio(stored)
            if ingested is None:
                stored.unlink(missing_ok=True)
                issues.append(f"couldn't read “{src_audio.name}” — skipped")
                continue
            stored, samples, sr = ingested
            db.add_clip(
                str(stored),
                len(samples) / sr,
                is_good=True,
                issues=[],
                transcript=entry.get("text") or "",
            )
            imported += 1
    return {"imported": imported, "skipped": len(manifest) - imported, "issues": issues}


@app.get("/api/eval/{run_id}")
def eval_report_endpoint(run_id: int) -> dict:
    """Advanced-mode "where it still struggles" report (#52, feeds #32).

    Runs the run's model on the project's good clips and returns the per-utterance
    and word-confusion breakdown — an *active-learning* signal ("fix/relabel these
    next"), deliberately **not** a generalization score (evaluating on the training
    clips would be optimistic). The honest held-out figure is ``best_val_wer`` — the
    same number the smartness meter uses. Guarded: needs ``[ml]`` to run the model,
    degrading to ``available:false`` like transcribe rather than crashing."""
    with _db() as db:
        run = db.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="That run wasn't found.")
        clips = [c for c in db.list_clips(only_good=True) if _has_words(c) and not _is_practice(c)]
    workdir = _run_dir(run)
    # Flagged so the UI never presents a simulated number as real accuracy (D-015).
    simulated = _is_simulated(run)
    base = {
        "best_val_wer": run.get("best_val_wer"),
        "n_clips": len(clips),
        "simulated": simulated,
    }
    if not clips:
        return {
            **base,
            "available": True,
            "hardest": [],
            "report": None,
            "cosmetic": None,
            "issues": [],
        }
    engine = _run_engine(run)
    refs: list[str] = []
    hyps: list[str] = []
    issues: list[str] = []
    for clip in clips:
        try:
            hyps.append(engine.transcribe(clip["path"], model_dir=workdir))
            refs.append(clip["transcript"] or "")
        except EngineUnavailableError as e:
            # No ML at all → the whole report is unavailable, like transcribe.
            return {**base, "available": False, "message": str(e), "hardest": [], "report": None}
        except Exception:  # noqa: BLE001 — one undecodable clip must not 500 the report
            issues.append(f"couldn't read “{Path(clip['path']).name}” — skipped")
    if not refs:
        return {
            **base,
            "available": True,
            "hardest": [],
            "report": None,
            "cosmetic": None,
            "issues": issues,
        }
    return {
        **base,
        "available": True,
        "n_evaluated": len(refs),
        "issues": issues,
        "hardest": [dataclasses.asdict(s) for s in worst_utterances(refs, hyps, k=5)],
        "report": error_report(refs, hyps),
        "cosmetic": normalized_vs_raw(refs, hyps),
    }


@app.get("/api/runs")
def list_runs() -> dict:
    """All training runs with status — lets the UI offer to resume an interrupted
    one (job durability, #40)."""
    with _db() as db:
        runs = db.list_runs()
    return {
        "runs": [
            {
                "id": r["id"],
                "status": r["status"],
                "engine": r["engine"],
                "best_val_wer": r.get("best_val_wer"),
                "resumable": _is_resumable(r),
                "simulated": r["status"] == "done" and _is_simulated(r),
            }
            for r in runs
        ]
    }


# --- benchmark "Arena" jobs ---------------------------------------------------
#
# An advanced tool that runs the full TTS×ASR matrix and ranks the engines on an ELO
# podium (see talkteach.benchmark). It mirrors the training-job pattern above, but
# benchmarks are transient comparisons, so the registry is in-memory only (keyed by
# a UUID) — no SQLite run row and no startup reconciliation. Lazy/partial results
# stream as each cell completes; cross-thread access is guarded by _bench_lock.

# Always award a 3-deep podium (🥇🥈🥉); ties share a medal (assign_medals).
_BENCH_MEDALS = 3

# Built-in defaults (lifted from benchmarks/quick.yaml) so a minimal request runs.
_BENCH_DEFAULT_TTS: list[dict] = [
    {"provider": "espeak", "voice": "en"},
    {"provider": "piper", "voice": "en_US-lessac-low"},
]
# The interactive Arena offers a quick, CPU-runnable set (both in the `small`
# fairness bracket). The full small/medium/large matrix lives in benchmarks/full.yaml
# for a CLI run on a provisioned box — see docs/ml/BENCHMARKING.md.
_BENCH_ENGINE_CATALOG: list[dict] = [
    {
        "name": "whisper",
        "label": "Whisper (LoRA)",
        "category": "small",
        "plan": {
            "engine": "whisper_lora",
            "base_checkpoint": "openai/whisper-tiny",
            "compute": "cpu",
            "precision": "fp32",
            "epochs": 1,
            "batch_size": 2,
            "learning_rate": 0.001,
            "lora_rank": 4,
            "freeze_encoder": True,
        },
    },
    {
        "name": "wav2vec2",
        "label": "wav2vec2 (CTC)",
        "category": "small",
        "plan": {
            "engine": "wav2vec2_ctc",
            "base_checkpoint": "facebook/wav2vec2-base-960h",
            "compute": "cpu",
            "precision": "fp32",
            "epochs": 1,
            "batch_size": 2,
            "learning_rate": 0.0001,
        },
    },
]

_bench_jobs: dict[str, _BenchJob] = {}
_bench_lock = threading.Lock()


@dataclasses.dataclass
class _BenchJob:
    id: str
    status: str  # "running" | "done" | "failed" | "cancelled"
    report: BenchmarkReport
    message: str
    medals: int
    cancel: threading.Event
    error: str | None = None


def _run_benchmark_job(job_id: str, cfg: dict, workdir: str) -> None:
    job = _bench_jobs[job_id]

    def on_cell(cell) -> None:
        # Stream partial progress: append under the lock the poll endpoint also
        # holds, so a concurrent read never sees a half-mutated cell list.
        with _bench_lock:
            job.report.cells.append(cell)
            job.message = f"Scored {len(job.report.cells)} combination(s)…"

    try:
        final = run_benchmark(cfg, workdir, on_cell=on_cell, should_stop=job.cancel.is_set)
        with _bench_lock:
            cancelled = job.cancel.is_set()
            job.report = final  # the full report carries eval_prompts + every cell
            job.status = "cancelled" if cancelled else "done"
            job.message = "Stopped." if cancelled else "Done — here are the results."
    except Exception as e:  # never let the thread die silently
        with _bench_lock:
            job.status = "failed"
            job.error = str(e)
            job.message = f"Something went wrong: {e}"
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def _engine_available(plan_cfg: dict) -> tuple[bool, str]:
    """Best-effort availability for an engine spec (so the picker can grey it out)."""
    from .director.plan_config import plan_from_config

    try:
        engine = get_engine(plan_from_config(plan_cfg).engine)
    except (KeyError, NotImplementedError) as exc:
        return False, str(exc)
    return engine.is_available()


# Display names for the languages we ship real prompt sets for (the only ones the
# Arena offers, so every contest reads sentences written in that language).
_LANG_NAMES = {
    "en": "English",
    "es": "Spanish",
    "de": "German",
    "hu": "Hungarian",
    "fr": "French",
    "it": "Italian",
}


@app.get("/api/benchmark/options")
def benchmark_options() -> dict:
    """What the Arena picker offers: TTS providers, ASR engines, and the languages we
    have real prompts for — each with an ``available`` flag so missing deps show
    disabled. ``default_language`` is the project's language, pre-selected if covered."""
    from .prompts import available_languages

    tts = []
    for name in available_providers():
        try:
            ok, msg = get_tts_provider(name).is_available()
        except Exception as exc:  # noqa: BLE001 - a bad provider shouldn't 500 the picker
            ok, msg = False, str(exc)
        default_voice = next(
            (t.get("voice") for t in _BENCH_DEFAULT_TTS if t["provider"] == name), None
        )
        tts.append({"provider": name, "available": ok, "detail": msg, "voice": default_voice})

    engines = []
    for spec in _BENCH_ENGINE_CATALOG:
        ok, msg = _engine_available(spec["plan"])
        engines.append(
            {
                "name": spec["name"],
                "label": spec["label"],
                "category": spec.get("category", "default"),
                "plan": spec["plan"],
                "available": ok,
                "detail": msg,
            }
        )

    languages = [{"code": c, "name": _LANG_NAMES.get(c, c)} for c in available_languages()]
    with _db() as db:
        proj = db.get_project() or {}
    default_language = proj.get("language_code") or "en"

    return {
        "tts": tts,
        "engines": engines,
        "languages": languages,
        "default_language": default_language,
        "defaults": {"train_clips": 6, "eval_clips": 6},
    }


@app.post("/api/benchmark")
def start_benchmark(body: BenchmarkIn) -> dict:
    """Kick off a full TTS×ASR matrix run in the background; returns its id to poll."""
    project = {}
    with _db() as db:
        project = db.get_project() or {}
    language = body.language or project.get("language_code") or "en"
    languages = body.languages or [language]
    cfg: dict = {
        "name": body.name,
        "language": language,
        "languages": languages,
        "tts": body.tts or _BENCH_DEFAULT_TTS,
        "engines": body.engines
        or [
            {"name": s["name"], "category": s.get("category", "default"), "plan": s["plan"]}
            for s in _BENCH_ENGINE_CATALOG
        ],
        "medals": _BENCH_MEDALS,
    }
    if body.train_clips is not None:
        cfg["train_clips"] = body.train_clips
    if body.eval_clips is not None:
        cfg["eval_clips"] = body.eval_clips

    bench_id = uuid.uuid4().hex
    workdir = str(config.DEFAULT_PROJECT_DIR / "benchmarks" / bench_id)
    Path(workdir).mkdir(parents=True, exist_ok=True)
    job = _BenchJob(
        id=bench_id,
        status="running",
        report=BenchmarkReport(name=body.name, language=language, train_clips=0, eval_clips=0),
        message="Getting the contest ready…",
        medals=_BENCH_MEDALS,
        cancel=threading.Event(),
    )
    with _bench_lock:
        _bench_jobs[bench_id] = job
    threading.Thread(target=_run_benchmark_job, args=(bench_id, cfg, workdir), daemon=True).start()
    return {"benchmark_id": bench_id}


@app.get("/api/benchmark/{bench_id}")
def benchmark_status(bench_id: str) -> dict:
    with _bench_lock:
        job = _bench_jobs.get(bench_id)
        if job is None:
            raise HTTPException(status_code=404, detail="That benchmark wasn't found.")
        # Snapshot the cell list under the lock so the (possibly long) ELO/payload
        # computation below runs on a stable matrix while on_cell keeps appending.
        snapshot = dataclasses.replace(job.report, cells=list(job.report.cells))
        status, message, medals = job.status, job.message, job.medals
    return {
        "status": status,
        "message": message,
        "done": status in ("done", "cancelled", "failed"),
        "failed": status == "failed",
        "report": scoreboard_payload(snapshot, medals=medals),
    }


@app.post("/api/benchmark/{bench_id}/cancel")
def cancel_benchmark(bench_id: str) -> dict:
    with _bench_lock:
        job = _bench_jobs.get(bench_id)
    if job is None:
        raise HTTPException(status_code=404, detail="That benchmark wasn't found.")
    job.cancel.set()
    return {"cancelled": True}


@app.get("/api/help-bundle")
def help_bundle() -> Response:
    """Export a local, redacted help bundle (logs + system report) as a zip (#41).

    Nothing is sent anywhere — the user downloads it and shares it
    deliberately (privacy posture, docs/architecture/DECISIONS.md D-008).
    """
    from .obs.logging import help_bundle_bytes

    data = help_bundle_bytes(config.DEFAULT_PROJECT_DIR)
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=talkteach-help-bundle.zip"},
    )


def main() -> None:
    import uvicorn

    uvicorn.run(app, host=config.HOST, port=config.PORT)


if __name__ == "__main__":
    main()
