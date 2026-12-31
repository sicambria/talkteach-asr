"""The project's language reaches the trainer, and languages outside Whisper's set can learn."""

from __future__ import annotations

import importlib.util
import json
import wave

import numpy as np
import pytest

from talkteach.director.language import probe_language
from talkteach.director.plan_config import plan_from_config
from talkteach.director.policy import build_plan
from talkteach.director.types import Compute, DataProfile, HardwareProfile
from talkteach.engines._wav2vec2_train import normalize_for_own_vocab

HAS_ML = all(importlib.util.find_spec(m) for m in ("torch", "transformers", "datasets", "peft"))


def test_plan_carries_the_language_and_survives_being_saved():
    hw = HardwareProfile(
        compute=Compute.CPU, gpu_name=None, vram_gib=0, ram_gib=8, cpu_cores=4, free_disk_gib=50
    )
    data = DataProfile(total_minutes=40, good_minutes=40, clip_count=100)
    plan = build_plan(hw, data, probe_language("hu"))
    assert plan.language == "hu"
    assert build_plan(hw, data, probe_language(None)).language is None
    assert plan_from_config({"language": "hu"}).language == "hu"  # a resumed run
    assert plan_from_config({}).language is None  # benchmarks stay as they were


@pytest.mark.parametrize(("minutes", "language"), [(5, None), (45, "kab")])
def test_whisper_never_gets_a_language_it_does_not_know(minutes, language):
    hw = HardwareProfile(Compute.CPU, None, 0, 8, 4, 50)
    data = DataProfile(total_minutes=minutes, good_minutes=minutes, clip_count=100)
    assert build_plan(hw, data, probe_language("kab")).language == language


@pytest.mark.skipif(not HAS_ML, reason="needs the [ml] extra")
def test_every_language_on_offer_is_one_whisper_accepts():
    from transformers.models.whisper.tokenization_whisper import LANGUAGES

    from talkteach.director.language import WHISPER_LANGS

    assert set(LANGUAGES) >= WHISPER_LANGS


def test_whisper_is_told_the_language(monkeypatch, tmp_path):
    from talkteach.engines import _whisper_train as wt
    from talkteach.engines import whisper_lora as wl

    seen = {}
    monkeypatch.setattr(wt, "run_real_training", lambda *a, **kw: seen.update(kw))
    monkeypatch.setattr(wt, "should_simulate", lambda *a, **kw: (False, ""), raising=False)
    monkeypatch.setattr(wl, "_missing", lambda *a: [])
    clip = tmp_path / "a.wav"
    clip.write_bytes(b"x")
    monkeypatch.delenv("TALKTEACH_FORCE_SIMULATION", raising=False)
    wl.WhisperLoRAEngine().train(
        plan_from_config({"language": "hu"}), [{"path": str(clip), "text": "x"}], str(tmp_path)
    )
    assert seen == {"language": "hu"}


@pytest.mark.parametrize(
    ("raw", "kept"),
    [
        ("Καλημέρα, κόσμε!", "καλημέρα κόσμε"),
        ("Привет — мир?", "привет мир"),
        ("l’eau, C'EST 2", "l'eau c'est 2"),
        ("नमस्ते", "नमस्ते"),  # combining vowel signs are part of the word
        ("e\u0301", "é"),
        ("...", ""),
    ],
)
def test_words_in_any_script_are_kept(raw, kept):
    assert normalize_for_own_vocab(raw) == kept


@pytest.mark.skipif(not HAS_ML, reason="needs the [ml] extra")
def test_a_language_with_its_own_script_really_trains(tmp_path, monkeypatch):
    """A tiny random stand-in for XLS-R: same shape of checkpoint, no tokenizer, no download."""
    from transformers import Wav2Vec2Config, Wav2Vec2ForPreTraining

    from talkteach.engines import _wav2vec2_train as w2v

    base = tmp_path / "base"
    small = {"hidden_size": 16, "num_hidden_layers": 1, "num_attention_heads": 2}
    codes = {"num_codevectors_per_group": 8, "codevector_dim": 16, "proj_codevector_dim": 16}
    config = Wav2Vec2Config(
        **small, **codes, intermediate_size=16, conv_dim=(16,) * 7, num_feat_extract_layers=7,
        num_conv_pos_embeddings=8, num_conv_pos_embedding_groups=2, feat_extract_norm="layer",
        do_stable_layer_norm=True,
    )  # fmt: skip
    Wav2Vec2ForPreTraining(config).save_pretrained(base)

    rng = np.random.default_rng(0)
    manifest = []
    for i, text in enumerate(["καλημέρα κόσμε", "το κόκκινο λεωφορείο", "ο σκύλος", "ναι", "όχι"]):
        path = tmp_path / f"{i}.wav"
        with wave.open(str(path), "wb") as w:
            w.setparams((1, 2, 16_000, 0, "NONE", ""))
            w.writeframes((rng.normal(0, 3000, 32_000)).astype("<i2").tobytes())
        manifest.append({"path": str(path), "text": text})

    plan = plan_from_config(
        {"engine": "wav2vec2_ctc", "base_checkpoint": str(base), "epochs": 1, "batch_size": 2}
    )
    out = tmp_path / "run"
    result = w2v.run_real_training(plan, manifest, str(out), None, None)
    assert result.done
    assert not result.failed
    vocab = json.loads((out / "vocab.json").read_text(encoding="utf-8"))
    assert {"κ", "ό", "|", "<pad>"} <= set(vocab)
    assert isinstance(w2v.transcribe(manifest[0]["path"], str(out)), str)

    # Carrying on later keeps the same alphabet even if new words appeared meanwhile.
    more = [*manifest, {"path": manifest[0]["path"], "text": "ψξ"}]
    processor, _ = w2v.load_processor(str(base), [m["text"] for m in more], str(out))
    assert len(processor.tokenizer) == len(vocab)
