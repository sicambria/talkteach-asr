"""The safety checks must fire on bad input, stay quiet on good input, and say what to do."""

from __future__ import annotations

import math

import pytest

from talkteach.reliability import guardrails as g


@pytest.mark.parametrize("loss", [math.nan, math.inf, -math.inf])
def test_broken_loss_is_critical(loss):
    result = g.check_nan_gradient(loss)
    assert (result.passed, result.severity, result.name) == (False, "critical", "nan_loss")


def test_broken_gradient_is_critical_and_healthy_training_passes():
    assert g.check_nan_gradient(0.5, math.nan).name == "nan_gradient"
    assert g.check_nan_gradient(0.5, 1.0).passed
    assert g.check_nan_gradient(0.5).passed


def test_bias_gap_between_groups():
    assert g.check_bias_demographic({"a": 0.10, "b": 0.20}).passed
    unfair = g.check_bias_demographic({"a": 0.10, "b": 0.40})
    assert not unfair.passed
    assert unfair.value == pytest.approx(0.30)
    assert "more data" in unfair.recommendation
    assert g.check_bias_demographic({"a": 0.9}).passed  # one group: nothing to compare


@pytest.mark.parametrize(
    ("text", "seconds", "problem"),
    [
        ("thank you thank you thank you thank you", 4.0, "repetition"),
        ("one two", 60.0, "too slow"),
        ("one two three four five six seven eight nine ten", 1.0, "too fast"),
    ],
)
def test_hallucination_signs(text, seconds, problem):
    result = g.check_hallucination_rate(text, seconds)
    assert not result.passed
    assert problem in result.detail


def test_ordinary_and_empty_speech_is_not_a_hallucination():
    assert g.check_hallucination_rate("the big red bus goes very fast", 3.0).passed
    assert g.check_hallucination_rate("", 3.0).passed


def test_leakage_by_speaker_and_by_sentence():
    assert g.check_data_leakage({"ann"}, {"ann", "bob"}).name == "data_leakage_speaker"
    shared = g.check_data_leakage(set(), set(), {"hello"}, {"hello", "bye"})
    assert (shared.name, shared.severity) == ("data_leakage_sentence", "critical")
    assert g.check_data_leakage({"ann"}, {"bob"}, {"hello"}, {"bye"}).passed


def test_low_confidence_ratio():
    assert g.check_ood_confidence([]).passed
    assert g.check_ood_confidence([0.9] * 9 + [0.1]).passed  # exactly 10% is allowed
    assert not g.check_ood_confidence([0.9] * 8 + [0.1] * 2).passed


def test_combined_report_counts_and_reads_well():
    report = g.run_all_guardrails(
        per_group_wer={"a": 0.1, "b": 0.5},
        transcripts=["the big red bus"],
        audio_durations=[2.0],
        train_speakers={"ann"},
        eval_speakers={"ann"},
        confidence_scores=[0.9],
        loss_value=0.4,
    )
    assert not report.all_passed
    assert (report.critical_count, report.warning_count) == (1, 1)
    assert report.summary == "Guardrail failures: 1 CRITICAL, 1 WARNING"
    text = g.format_report(report)
    assert "[FAIL] data_leakage_speaker" in text
    assert "Threshold: 0.15" in text
    assert "[PASS] nan_check" in text


def test_nothing_to_check_passes():
    report = g.run_all_guardrails()
    assert report.all_passed
    assert report.summary == "All guardrails passed"
    assert "ALL PASSED" in g.format_report(report)
