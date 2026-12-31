# Dependency hygiene (roadmap #42)

How we keep the dependency surface current, and the standing assessment of known
advisories.

## Automation

- **Dependabot** (`.github/dependabot.yml`) opens weekly PRs for pip (`/backend`),
  npm (`/ui` + root), cargo (`/src-tauri`), and GitHub Actions.
- **CI** (`.github/workflows/ci.yml`) runs the lint/type/test gates on every PR so
  a bump that breaks something is caught immediately.
- **pinned + lockfiles**: `ui/package-lock.json`, `src-tauri/Cargo.lock` (on
  build), and pinned wheels in the bundled runtime (`BUNDLING.md`).

## Known advisories (checked on 2026-12-31 against OSV)

| Part | Before | Now |
|---|---|---|
| UI (`ui/`) | 15 advisories | 0 |
| Root (`@tauri-apps/cli`) | 0 | 0 |
| Desktop shell (`src-tauri/`) | 14 affected crates | 0 |

The UI needed Svelte 5 and Vite 8 (D-021). The Rust crates needed only `cargo update`.
`cargo-platform` is held at a version that still builds with Rust 1.96. The `osv-scan` workflow repeats
the check on every push and every week.

## Starlette TestClient / httpx warning

The fast suite emitted `StarletteDeprecationWarning: Using httpx with
starlette.testclient is deprecated`. It's a test-only transport detail we don't
control. Silenced via `filterwarnings` in `backend/pyproject.toml` so a *real*
warning stands out; revisit when Starlette/FastAPI settle the httpx transport.

## Python pins

The base backend stays light (fastapi/uvicorn/pydantic/numpy/python-multipart);
heavy ML lives in optional extras (`[ml]`, `[export]`, `[vad]`, `[denoise]`) so a
plain install has a tiny, easily-audited surface.
