"""Small checks on the repository itself, so documentation and code cannot drift apart."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
# These describe the past, when the old paths were right.
HISTORY = ("docs/plans/", "docs/assessment/", ".harness/", "docs/errors/", "CHANGELOG.md")


@pytest.fixture(scope="module")
def tracked() -> list[str]:
    try:
        out = subprocess.run(
            ["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True
        )
    except (OSError, subprocess.CalledProcessError):
        pytest.skip("not a git checkout")
    files = out.stdout.split("\n")
    return [f for f in files if f and (ROOT / f).is_file() and not f.startswith(HISTORY)]


def _text(name: str) -> str:
    try:
        return (ROOT / name).read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return ""  # binary


def test_no_paths_into_the_old_docs_folder(tracked):
    old = "project" + "/docs"
    assert [f for f in tracked if old in _text(f)] == []


def test_documents_named_in_code_exist(tracked):
    code = [f for f in tracked if f.endswith((".py", ".js", ".svelte", ".yml", ".toml", ".sh"))]
    missing = {
        (f, doc)
        for f in code
        for doc in re.findall(r"\bdocs/[\w./-]+?\.md\b", _text(f))
        if not (ROOT / doc).exists()
    }
    assert missing == set()


def test_in_app_credits_match_the_licence_list():
    script = ROOT / "scripts" / "gen_credits.py"
    done = subprocess.run([sys.executable, str(script), "--check"], capture_output=True, text=True)
    assert done.returncode == 0, done.stdout + done.stderr
    shown = json.loads((ROOT / "ui/src/lib/credits.json").read_text(encoding="utf-8"))
    assert len(shown["components"]) > 10


def test_documents_have_no_leftover_editor_tags(tracked):
    tag = "</" + "content>"
    assert [f for f in tracked if f.endswith(".md") and tag in _text(f).splitlines()] == []
