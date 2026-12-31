"""Regression tests for what the product promises people (INC-003, INC-004, D-019, D-020).

Each test names a promise that was once broken. All of them run on a base install: no
ML packages, no network, and no GPU.
"""

from __future__ import annotations

import io
import json
import shutil
import subprocess
import sys
import threading
import time
import wave
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

import talkteach.app as appmod
from talkteach import config
from talkteach.data.project import ProjectDB
from talkteach.engines.base import TrainProgress


def wav_bytes(seconds: float = 1.5, sr: int = 16_000) -> bytes:
    t = np.linspace(0, seconds, int(sr * seconds), endpoint=False)
    pcm = (0.2 * np.sin(2 * np.pi * 220 * t) * 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


@pytest.fixture
def client(tmp_path, monkeypatch):
    """A client on its own empty project, with no jobs left over from other tests."""
    monkeypatch.setattr(config, "DEFAULT_PROJECT_DIR", tmp_path / "project")
    monkeypatch.setattr(config, "DEFAULT_DB_PATH", tmp_path / "project" / "project.db")
    appmod._jobs.clear()
    with TestClient(appmod.app) as c:
        yield c
    for job in appmod._jobs.values():
        job.cancel.set()


def db():
    return ProjectDB.open(config.DEFAULT_DB_PATH)


def seed(minutes: int = 40, transcript: str | None = "hello there") -> None:
    with db() as d:
        for i in range(minutes):
            d.add_clip(f"/seed/{i}.wav", 60.0, True, [], transcript=transcript)


def wait_until_idle(client, run_id: int) -> dict:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        body = client.get(f"/api/train/{run_id}").json()
        if not body["active"]:
            return body
        time.sleep(0.01)
    raise AssertionError("the run never ended")


def finished_run(engine: str = "whisper_lora", *, real: bool = True) -> int:
    with db() as d:
        run_id = d.create_run(engine=engine, base_checkpoint="x", plan_json="{}")
        workdir = config.DEFAULT_PROJECT_DIR / "runs" / str(run_id)
        workdir.mkdir(parents=True)
        (workdir / ("adapter_config.json" if real else "checkpoint_epoch_1.json")).write_text("{}")
        d.update_run(run_id, status="done", checkpoint_path=str(workdir))
    return run_id


class RecordingEngine:
    """Remembers how it was called, so tests can see which model answered."""

    def __init__(self):
        self.calls: list[dict] = []

    def is_available(self):
        return True, ""

    def transcribe_segments(self, path, model_dir=None, options=None):
        self.calls.append({"path": path, "model_dir": model_dir, "options": options})
        return [{"start": 0.0, "end": 1.0, "text": "hi"}]

    def transcribe(self, path, model_dir=None, **_):
        self.calls.append({"path": path, "model_dir": model_dir})
        return "suggested words"


@pytest.fixture
def engine(monkeypatch):
    fake = RecordingEngine()
    fake.kinds = []

    def get(kind):
        fake.kinds.append(kind.value)
        return fake

    monkeypatch.setattr(appmod, "get_engine", get)
    return fake


# --- the server starts without optional packages -----------------------------


def test_app_imports_without_any_optional_package():
    """F2: a module-level ``import scipy`` once stopped the whole server from starting."""
    code = (
        "import sys\n"
        "heavy = ['scipy','torch','transformers','soundfile','librosa','faster_whisper',\n"
        "         'datasets','peft','jiwer','ctranslate2','pocket_tts','piper']\n"
        "for m in heavy: sys.modules[m] = None\n"
        "import talkteach.app\n"
    )
    root = Path(appmod.__file__).parents[1]
    r = subprocess.run([sys.executable, "-c", code], cwd=root, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


# --- "Try it" uses the model you taught (INC-003) ----------------------------


def try_it(client, **data):
    return client.post(
        "/api/transcribe", files={"audio": ("t.wav", wav_bytes(), "audio/wav")}, data=data
    )


def test_try_it_uses_the_newest_trained_model(client, engine):
    finished_run()
    newest = finished_run()
    body = try_it(client).json()
    assert body["model"] == {"kind": "trained", "run_id": newest}
    assert engine.calls[-1]["model_dir"].endswith(f"runs/{newest}")


def test_try_it_can_ask_for_a_specific_run(client, engine):
    first = finished_run()
    finished_run()
    assert try_it(client, run_id=first).json()["model"]["run_id"] == first
    assert try_it(client, run_id=999).status_code == 404


def test_try_it_says_when_the_starter_model_answered(client, engine):
    finished_run(real=False)  # a practice run leaves no model behind
    assert try_it(client).json()["model"]["kind"] == "base"
    assert engine.calls[-1]["model_dir"] is None


def test_try_it_and_export_use_the_engine_that_trained_the_run(client, engine):
    finished_run("wav2vec2_ctc")
    try_it(client)
    assert engine.kinds[-1] == "wav2vec2_ctc"


def test_try_it_failure_is_kind_and_not_a_500(client, monkeypatch):
    class Broken(RecordingEngine):
        def transcribe_segments(self, *a, **k):
            raise RuntimeError("tensor mismatch")

    monkeypatch.setattr(appmod, "get_engine", lambda kind: Broken())
    r = try_it(client)
    assert r.status_code == 200 and r.json()["available"] is False
    assert "tensor" not in r.json()["message"]


def test_try_it_leaves_no_audio_behind(client, engine):
    try_it(client)
    assert not Path(engine.calls[-1]["path"]).exists()


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="needs the ffmpeg binary")
def test_browser_recording_is_stored_in_a_format_the_trainer_can_read(client, tmp_path):
    src, webm = tmp_path / "a.wav", tmp_path / "a.webm"
    src.write_bytes(wav_bytes())
    subprocess.run(["ffmpeg", "-loglevel", "error", "-i", src, "-c:a", "libopus", webm], check=True)
    r = client.post(
        "/api/clips/analyze", files={"audio": ("rec.webm", webm.read_bytes(), "audio/webm")}
    ).json()
    assert r["checked"] is True
    with db() as d:
        stored = Path(d.get_clip(r["clip_id"])["path"])
    with wave.open(str(stored)) as wf:
        assert wf.getframerate() == 16_000
    assert [p.suffix for p in stored.parent.iterdir()] == [".wav"]  # the original is gone


# --- a run always reaches an end, and can be continued (INC-004) --------------


class SlowEngine(RecordingEngine):
    """Trains until told to stop, then finishes when run a second time."""

    def __init__(self):
        super().__init__()
        self.started = threading.Event()
        self.manifests: list[list[dict]] = []

    def train(self, plan, manifest, workdir, progress=None, should_stop=None):
        self.manifests.append(manifest)
        self.started.set()
        again = len(self.manifests) > 1
        while not again and not should_stop():
            time.sleep(0.005)
        return TrainProgress(1, 1, 1.0, 0.8, "All done" if again else "Stopped", done=again)


def test_stop_then_resume(client, monkeypatch):
    slow = SlowEngine()
    monkeypatch.setattr(appmod, "get_engine", lambda kind: slow)
    seed()
    run_id = client.post("/api/train").json()["run_id"]
    assert slow.started.wait(5)

    # Only one run at a time.
    assert client.post("/api/train").status_code == 409

    client.post(f"/api/train/{run_id}/cancel")
    stopped = wait_until_idle(client, run_id)
    assert (stopped["status"], stopped["resumable"]) == ("cancelled", True)

    # New recordings must not change what a continued run learns from.
    seed(5, transcript="something new")
    assert client.post(f"/api/train/{run_id}/resume").status_code == 200
    assert wait_until_idle(client, run_id)["status"] == "done"
    assert slow.manifests[0] == slow.manifests[1]
    with db() as d:
        assert d.get_run(run_id)["best_val_wer"] == pytest.approx(0.2)

    assert client.post(f"/api/train/{run_id}/resume").status_code == 409  # nothing left to do


def test_interrupted_run_reports_an_end_after_restart(client):
    with db() as d:
        run_id = d.create_run(engine="whisper_lora", base_checkpoint="x", plan_json="{}")
        d.update_run(run_id, status="running")
        appmod._reconcile_interrupted_runs(d)
    body = client.get(f"/api/train/{run_id}").json()
    assert body["status"] == "interrupted" and body["active"] is False


def test_a_crashing_engine_ends_the_run_as_failed(client, monkeypatch):
    class Crashing(RecordingEngine):
        def train(self, *a, **k):
            raise RuntimeError("boom")

    monkeypatch.setattr(appmod, "get_engine", lambda kind: Crashing())
    seed()
    run_id = client.post("/api/train").json()["run_id"]
    assert wait_until_idle(client, run_id)["status"] == "failed"
    assert client.post(f"/api/train/{run_id}/resume").status_code == 409


def test_the_engine_that_really_ran_is_recorded(client, monkeypatch):
    class Missing(RecordingEngine):
        def is_available(self):
            return False, "needs a GPU"

    done = SlowEngine()
    done.manifests.append([])  # finish straight away
    monkeypatch.setattr(
        appmod, "get_engine", lambda kind: done if kind.value == "whisper_lora" else Missing()
    )
    real_build = appmod.build_plan

    def wants_wav2vec2(*a):
        import dataclasses

        return dataclasses.replace(real_build(*a), engine=appmod.EngineKind.WAV2VEC2_CTC)

    monkeypatch.setattr(appmod, "build_plan", wants_wav2vec2)
    seed()
    run_id = client.post("/api/train").json()["run_id"]
    wait_until_idle(client, run_id)
    with db() as d:
        assert d.get_run(run_id)["engine"] == "whisper_lora"


# --- simulated numbers are never presented as real (D-012, D-020) -------------


def test_simulated_run_is_flagged_and_stores_no_score(client):
    seed()
    run_id = client.post("/api/train").json()["run_id"]
    body = wait_until_idle(client, run_id)
    assert body["status"] == "done" and body["simulated"] is True
    assert "SIMULATION" not in body["message"]
    with db() as d:
        assert d.get_run(run_id)["best_val_wer"] is None
    # Still flagged after a restart, when only the files on disk are left.
    appmod._jobs.clear()
    assert client.get(f"/api/train/{run_id}").json()["simulated"] is True


def test_practice_set_really_lets_you_try_teach(client):
    assert client.post("/api/train?practice=true").status_code == 409  # not added yet
    n = client.post("/api/selftest").json()["seeded"]
    client.post("/api/selftest")  # pressing twice adds nothing
    suff = client.get("/api/sufficiency").json()
    assert suff["practice_clips"] == n
    assert suff["good_minutes"] == 0 and suff["status"] == "blocked"

    body = client.post("/api/train?practice=true").json()
    assert body["practice"] is True
    assert wait_until_idle(client, body["run_id"])["simulated"] is True


def test_practice_tones_never_reach_real_training(client):
    client.post("/api/selftest")
    seed()
    run_id = client.post("/api/train").json()["run_id"]
    wait_until_idle(client, run_id)
    saved = json.loads(
        (config.DEFAULT_PROJECT_DIR / "runs" / str(run_id) / "manifest.json").read_text()
    )
    assert len(saved["clips"]) == 40
    assert all("selftest" not in c["path"] for c in saved["clips"])


# --- words are respected -----------------------------------------------------


def test_recordings_without_words_are_not_taught(client):
    seed(40, transcript="  ")
    assert client.get("/api/sufficiency").json()["needs_words"] == 40
    r = client.post("/api/train")
    assert r.status_code == 409 and "no words yet" in r.json()["detail"]


def test_a_draft_never_replaces_saved_words(client, engine):
    with db() as d:
        cid = d.add_clip("a.wav", 1.0, True, [], transcript="my own words")
        empty = d.add_clip("b.wav", 1.0, True, [])
    r = client.post("/api/transcribe/draft", json={"clip_id": cid}).json()
    assert r["text"] == "suggested words" and r["saved"] is False
    assert client.post("/api/transcribe/draft", json={"clip_id": empty}).json()["saved"] is True
    with db() as d:
        assert d.get_clip(cid)["transcript"] == "my own words"
        assert d.get_clip(empty)["transcript"] == "suggested words"


def test_draft_of_an_unreadable_clip_is_kind(client, monkeypatch):
    class Broken(RecordingEngine):
        def transcribe(self, *a, **k):
            raise RuntimeError("bad header")

    monkeypatch.setattr(appmod, "get_engine", lambda kind: Broken())
    with db() as d:
        cid = d.add_clip("a.wav", 1.0, True, [])
    r = client.post("/api/transcribe/draft", json={"clip_id": cid})
    assert r.status_code == 200 and r.json()["available"] is False


# --- listening to and removing recordings -------------------------------------


def test_play_and_delete_a_recording(client):
    data = wav_bytes()
    cid = client.post("/api/clips/analyze", files={"audio": ("a.wav", data, "audio/wav")}).json()[
        "clip_id"
    ]
    assert client.get(f"/api/clips/{cid}/audio").content == data
    with db() as d:
        path = Path(d.get_clip(cid)["path"])
    assert client.delete(f"/api/clips/{cid}").json()["deleted"] is True
    assert not path.exists()
    assert client.get(f"/api/clips/{cid}/audio").status_code == 404
    assert client.delete(f"/api/clips/{cid}").status_code == 404


def test_delete_never_touches_files_outside_the_project(client, tmp_path):
    outside = tmp_path / "precious.wav"
    outside.write_bytes(b"keep me")
    with db() as d:
        cid = d.add_clip(str(outside), 1.0, True, [])
    client.delete(f"/api/clips/{cid}")
    assert outside.exists()


# --- project -----------------------------------------------------------------


def test_returning_person_sees_their_project(client):
    client.post("/api/project", json={"name": "  Robot  ", "language_code": "hu"})
    client.post("/api/selftest")
    seed(3)
    body = client.get("/api/project").json()
    assert (body["name"], body["language_code"], body["clip_count"]) == ("Robot", "hu", 3)
    assert client.post("/api/project", json={"name": "   "}).status_code == 400


def test_import_skips_oversized_files_and_measures_length(client, monkeypatch):
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", 60_000)
    r = client.post(
        "/api/import",
        files=[
            ("files", ("d/ok.wav", wav_bytes(1.5), "audio/wav")),
            ("files", ("d/ok.txt", b"fine", "text/plain")),
            ("files", ("d/big.wav", wav_bytes(4), "audio/wav")),
        ],
    ).json()
    assert r["imported"] == 1 and any("too big" in i for i in r["issues"])
    assert client.get("/api/clips").json()["clips"][0]["duration_s"] == pytest.approx(1.5)


def test_export_rejects_unknown_format_and_flags_dry_runs(client):
    run_id = finished_run(real=False)
    ask = lambda fmt: client.post("/api/export", json={"run_id": run_id, "fmt": fmt})  # noqa: E731
    assert ask("exe").status_code == 400
    assert ask("ctranslate2").json()["real"] is False


# --- only our own UI may talk to the server (D-019) ---------------------------


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "http://localhost:3000"])
def test_other_web_pages_are_refused(client, origin):
    assert client.get("/api/clips", headers={"Origin": origin}).status_code == 403
    # A plain form POST needs no CORS preflight, so this is the case CORS cannot stop.
    assert client.post("/api/selftest", headers={"Origin": origin}).status_code == 403
    assert client.get("/api/clips").json()["clips"] == []


@pytest.mark.parametrize("origin", sorted(config.ALLOWED_ORIGINS))
def test_our_own_ui_is_welcome(client, origin):
    r = client.get("/api/clips", headers={"Origin": origin})
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == origin


def test_dns_rebinding_is_refused(client):
    assert client.get("/api/clips", headers={"Host": "evil.example"}).status_code == 400
