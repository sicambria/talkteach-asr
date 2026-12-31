"""The experiment registry and the sweep runner: what is recorded must be true."""

from __future__ import annotations

import json
import sys

import pytest

from talkteach.obs import experiment_db as db
from talkteach.obs import sweep_runner


@pytest.fixture()
def path(tmp_path):
    return tmp_path / "nested" / "experiments.db"


def _log(path, run_id, wer=None, **kw):
    db.log_experiment(run_id, {"r": 8}, engine="whisper_lora", db_path=path, **kw)
    if wer is not None:
        db.mark_completed(run_id, wer=wer, best_wer=wer, db_path=path)


def test_config_hash_ignores_key_order():
    assert db.hash_config({"a": 1, "b": 2}) == db.hash_config({"b": 2, "a": 1})
    assert db.hash_config({"a": 1}) != db.hash_config({"a": 2})


def test_life_of_a_run(path):
    _log(path, "r1", domain_id="D01", tags=["lora"])
    assert db.query_recent(db_path=path)[0]["status"] == "running"
    db.update_metrics("r1", db_path=path)  # nothing given: nothing changes
    db.update_metrics("r1", cer=0.1, epochs=3, db_path=path)
    db.mark_completed("r1", wer=0.2, notes="ok", db_path=path)
    row = db.query_recent(db_path=path)[0]
    assert (row["status"], row["wer"], row["cer"], row["epochs"]) == ("completed", 0.2, 0.1, 3)
    db.mark_failed("r1", "out of memory", db_path=path)
    assert db.query_recent(status="failed", db_path=path)[0]["notes"] == "out of memory"


def test_filters(path):
    _log(path, "a", domain_id="D01", tags=["lora"])
    _log(path, "b", domain_id="D02", tags=["lora-big"])

    def ids(**kw):
        return [r["run_id"] for r in db.query_recent(db_path=path, **kw)]

    assert ids(domain_id="D02") == ["b"]
    assert ids(tag="lora") == ["a"]  # a whole tag, not a prefix of another
    assert ids(engine="other") == []
    assert len(ids(limit=1)) == 1


def test_best_compare_and_regression(path):
    _log(path, "good", 0.0, domain_id="D01")  # a perfect score is a score, not "missing"
    _log(path, "worse", 0.2, domain_id="D01")
    _log(path, "tie", 0.2, domain_id="D01")
    _log(path, "unscored", domain_id="D01")
    assert db.best_by_domain("D01", path)["run_id"] == "good"
    assert db.best_by_domain("D09", path) is None
    assert db.compare_runs("good", "worse", path)["winner"] == "good"
    assert db.compare_runs("worse", "tie", path)["winner"] is None
    assert db.compare_runs("good", "unscored", path)["delta_wer"] is None
    assert "error" in db.compare_runs("good", "nope", path)
    assert db.regression_check("D01", 0.05, db_path=path)["regression"] is True
    assert db.regression_check("D01", 0.005, db_path=path)["regression"] is False
    assert db.regression_check("D09", 0.5, db_path=path)["reason"] == "no prior baseline"


def _cli(monkeypatch, main, *args):
    monkeypatch.setattr(sys, "argv", ["x", *map(str, args)])
    main()


def test_registry_command_line(path, tmp_path, monkeypatch, capsys):
    _cli(monkeypatch, db.cli_main, "--db", path)
    assert "No experiments found" in capsys.readouterr().out
    _log(path, "perfect", 0.0, domain_id="D01")
    _cli(monkeypatch, db.cli_main, "--db", path)
    assert "0.0000" in capsys.readouterr().out
    _cli(monkeypatch, db.cli_main, "--db", path, "--best", "D01")
    assert json.loads(capsys.readouterr().out)["run_id"] == "perfect"
    _cli(monkeypatch, db.cli_main, "--db", path, "--best", "D02")
    assert "No completed experiments" in capsys.readouterr().out
    _cli(monkeypatch, db.cli_main, "--db", path, "--compare", "perfect", "perfect")
    assert json.loads(capsys.readouterr().out)["winner"] is None
    out = tmp_path / "all.json"
    _cli(monkeypatch, db.cli_main, "--db", path, "--export", out)
    assert json.loads(out.read_text())[0]["run_id"] == "perfect"


CONFIG = """
name: ranks
engine: whisper_lora
base_model: tiny
domain_id: D01
fixed_params: {epochs: 5}
grid: {lora_rank: [4, 8], lora_alpha: [auto]}
"""


def test_grid_and_auto_values():
    assert sweep_runner.expand_grid({"a": [1, 2], "b": ["x"]}) == [
        {"a": 1, "b": "x"},
        {"a": 2, "b": "x"},
    ]
    resolve = sweep_runner.resolve_auto_params
    assert resolve({"lora_rank": 8, "lora_alpha": "auto"})["lora_alpha"] == 16


def test_sweep_never_passes_off_an_untrained_model_as_a_result(path, tmp_path, monkeypatch, capsys):
    """No cell trains yet, so no setting may be called best or become a domain's best score."""
    config = tmp_path / "ranks.yaml"
    config.write_text(CONFIG)
    monkeypatch.setattr(sweep_runner, "run_cell", lambda **kw: {"wer": 0.3, "cer": 0.1})
    out = tmp_path / "out.json"
    args = ("--config", config, "--db", path, "--workdir", tmp_path / "w", "--json", out)
    _cli(monkeypatch, sweep_runner.cli_main, *args)
    printed = capsys.readouterr().out
    assert sweep_runner.UNTRAINED_NOTE in printed
    assert "Best" not in printed
    rows = db.query_recent(tag="untrained", db_path=path)
    assert len(rows) == len(json.loads(out.read_text())) == 2
    assert {json.loads(r["config"])["lora_alpha"] for r in rows} == {8, 16}
    assert all(r["notes"] == sweep_runner.UNTRAINED_NOTE for r in rows)
    assert db.best_by_domain("D01", path) is None


def test_sweep_records_failures_and_carries_on(path, tmp_path, monkeypatch):
    config = tmp_path / "ranks.yaml"
    config.write_text(CONFIG)
    replies = iter([{"error": "no clips"}, RuntimeError("boom")])

    def cell(**kw):
        reply = next(replies)
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(sweep_runner, "run_cell", cell)
    results = sweep_runner.run_sweep(config, tmp_path / "w", path)
    assert [r["error"] for r in results] == ["no clips", "boom"]
    assert len(db.query_recent(status="failed", db_path=path)) == 2


def test_sweep_needs_a_grid_and_a_config(tmp_path, monkeypatch, capsys):
    config = tmp_path / "x.yaml"
    config.write_text("engine: e\nbase_model: m\n")
    with pytest.raises(ValueError, match="no 'grid'"):
        sweep_runner.run_sweep(config, tmp_path)
    _cli(monkeypatch, sweep_runner.cli_main, "--config", tmp_path / "missing.yaml")
    assert "not found" in capsys.readouterr().out
