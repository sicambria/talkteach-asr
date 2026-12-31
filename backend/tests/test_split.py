"""The learning/scoring split must not share sentences (guardrail Mo3)."""

from __future__ import annotations

import pytest

from talkteach.engines import _train_common as common
from talkteach.engines._whisper_train import generate_kwargs
from talkteach.transcript.decode import DecodeOptions


@pytest.mark.parametrize("seed", range(10))
def test_repeated_sentences_stay_on_one_side(seed):
    texts = [f"Sentence {i % 8}" for i in range(80)]
    train, held_out = common.split_by_sentence(texts, seed=seed)
    assert not {texts[i] for i in train} & {texts[i] for i in held_out}
    assert sorted(train + held_out) == list(range(80))
    assert len(held_out) >= 8 and train


def test_case_and_spacing_do_not_hide_a_repeat():
    train, held_out = common.split_by_sentence(["Hi  there", "hi there", "bye"])
    assert {0, 1} <= set(train) or {0, 1} <= set(held_out)


def test_split_is_reproducible():
    texts = ["a", "a", "b", "c", "d"]
    assert common.split_by_sentence(texts, seed=1) == common.split_by_sentence(texts, seed=1)


@pytest.mark.parametrize("texts", [["a", "b", "c"], ["a", "a"], ["a"], []])
def test_no_regrouping_when_unneeded_or_impossible(texts):
    assert common.split_by_sentence(texts) is None


class FakeDataset(list):
    def select(self, idx):
        return [self[i] for i in idx]

    def train_test_split(self, test_size, seed):
        return {"train": self[test_size:], "test": self[:test_size], "seed": seed}


def test_split_dataset_keeps_the_seeded_split_for_unique_sentences():
    # Banked benchmark numbers rely on this exact path.
    assert common.split_dataset(FakeDataset("abc"), ["a", "b", "c"], 7)["seed"] == 7


def test_split_dataset_groups_repeats():
    texts = ["a", "a", "b", "b"]
    out = common.split_dataset(FakeDataset(texts), texts, 42)
    assert not set(out["train"]) & set(out["test"])


def test_split_dataset_warns_when_the_score_cannot_be_fair(caplog):
    common.split_dataset(FakeDataset("aa"), ["a", "a"], 42)
    assert "held out" in caplog.text


def test_generate_kwargs():
    assert generate_kwargs(None) == {}
    assert generate_kwargs(DecodeOptions(beam_size=3)) == {"num_beams": 3}
    hot = generate_kwargs(DecodeOptions(beam_size=1, temperature=(0.4,)))
    assert hot == {"num_beams": 1, "do_sample": True, "temperature": 0.4}
