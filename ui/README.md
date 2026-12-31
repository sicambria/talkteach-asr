# TalkTeach — UI

The friendly web front-end for **TalkTeach**, an easy-to-use app for teaching a
computer to understand speech. It is a [Svelte](https://svelte.dev) app that runs
inside a [Tauri](https://tauri.app) desktop shell.

The whole experience is **one path**, designed to need no setup or ML knowledge:

> **Record → Check → Teach → Try**

(plus a "New project" start screen and a hidden "Advanced mode" gear ⚙ that
reveals technical detail).

Everything on screen uses plain language — never jargon.

## Run it

You need [Node.js](https://nodejs.org) 24 (see `.nvmrc`).

```bash
cd ui
npm install        # one time
npm run dev        # web-only preview at http://localhost:1420
```

`npm run dev` opens the UI in a normal browser — handy for quick design work.

### Full desktop app

The complete app (the real window, and later the bundled backend) needs **Rust**
and the Tauri toolchain. From the **repo root**:

```bash
# install Rust from https://rustup.rs, then, from the repo root:
npm install          # one time — installs @tauri-apps/cli
npm run tauri dev    # runs the Svelte UI inside the Tauri window
```

## The backend

The UI talks to a Python **FastAPI** backend at `http://127.0.0.1:8756`.
That base URL lives in one place: `src/lib/constants.js`.

The desktop app starts it for you. For browser development, start it yourself (see the main README).
Until it answers, the app shows a friendly waiting screen and keeps looking.

## Where things are

| Path                  | What it is                                                            |
| --------------------- | --------------------------------------------------------------------- |
| `src/App.svelte`      | App host: waiting for the server, navigation, wizard steps            |
| `src/screens/`        | New project, "Is everything ready?", Record, Check, Teach, Try, Arena |
| `src/components/`     | Shared pieces such as the microphone button and progress bar          |
| `src/lib/api.js`      | Client for every backend endpoint, with friendly error messages       |
| `src/lib/recorder.js` | Recording and conversion to WAV                                       |
| `src/lib/i18n.js`     | Every sentence on screen                                              |
| `src/styles.css`      | Colour tokens for light and dark, and shared styles                   |

## Checks

```bash
npm run check      # types and templates
npm run lint
npm test           # unit tests (npm run coverage adds the floor)
npm run e2e        # the whole journey in a real browser, with accessibility checks
```

`npm run e2e` needs Chromium: run `npx playwright install chromium` once, or set `CHROMIUM_PATH` to
one you already have. It uses a pretend server and a pretend microphone.

When you add text, add it to `i18n.js`. When you add a colour, add a token in `styles.css`. The tests
will point out anything missed.
