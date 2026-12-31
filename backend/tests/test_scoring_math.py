"""The scoring helpers against values worked out by hand."""

from __future__ import annotations

import math

import pytest

from talkteach.sota import scoring as s


def test_real_time_factor():
    assert s.rtf(10.0, 2.5) == 0.25
    assert s.rtf(0.0, 1.0) == math.inf


def test_error_rates_ignore_case_and_punctuation():
    assert s.wer(["The big, red bus!"], ["the big red bus"]) == 0.0
    assert s.wer(["one two three four"], ["one two three"]) == 0.25
    assert s.cer(["abcd"], ["abcx"]) == 0.25


def test_confidence_interval_is_repeatable_and_holds_the_mean():
    values = [0.1, 0.2, 0.3, 0.4, 0.5]
    lo, hi = s.confidence_interval(values, n_bootstrap=500)
    assert lo < 0.3 < hi
    assert (lo, hi) == s.confidence_interval(values, n_bootstrap=500)
    assert s.confidence_interval([0.2, 0.4]) == pytest.approx((0.3, 0.3))  # too few to resample


def test_effect_size():
    assert s.cohens_d([1, 2, 3], [3, 4, 5]) == pytest.approx(-2.0)
    assert s.cohens_d([1, 1], [1, 1]) == 0.0


def test_precision_at_k():
    assert s.precision_at_k([["a", "b"]], [["a", "x", "b"]], k=2) == 0.5
    assert s.precision_at_k([], []) == 0.0


def test_equity():
    assert s.demographic_equity_gini({"a": 0.2, "b": 0.2}) == pytest.approx(0.0)
    assert s.demographic_equity_gini({"a": 0.0, "b": 1.0}) == pytest.approx(0.5)
    assert s.demographic_equity_gini({"a": 0.3}) == 0.0


def test_weighted_average():
    assert s.aggregate_wer([0.0, 1.0], [3.0, 1.0]) == pytest.approx((0.5, 0.25))
    assert s.aggregate_wer([0.0, 1.0]) == pytest.approx((0.5, 0.5))
    assert s.aggregate_wer([0.0, 1.0], [0.0, 0.0]) == pytest.approx((0.5, 0.5))
