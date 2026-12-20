# CodeScale AI

> Find slow code, benchmark alternatives, and verify faster versions before you ship.

CodeScale AI is a VS Code extension that finds code which works on small input but breaks on big input. It measures real run times with a Python engine, then uses AI ([Groq](https://groq.com), default model `openai/gpt-oss-120b`) to suggest and explain better versions. One panel holds a "Choose a tool" screen and a chat assistant that **remembers your projects and context** and **adapts to how you work**.

<p align="center">
  <img src="docs/screenshots/tools.png" alt="CodeScale AI panel: the CodeScale robot and the Choose a tool screen" width="340">
  &nbsp;&nbsp;
  <img src="docs/screenshots/tools-more.png" alt="More tools: Suggest Tests, Suggest Data Structures, Benchmark Function, Analyze Complexity, Code Movie" width="340">
</p>

**Evidence first, AI second.** Numbers come from running your code. AI writes the suggestion, and you can run a check that the new version gives the same answer.

---

## Highlights

- **One panel, many tools**: code analysis, optimization, security, data cleaning, design, plugins and GitHub in one place.
- **Measured, not guessed**: benchmarks, worst-case input search and crossover search run your real code and report the times.
- **Safe changes**: optimized code is shown as a diff, can be verified against the original, and can be undone.
- **Chat with CodeScale**: a project-aware assistant that remembers you, plans projects, designs UIs and writes real files after you approve.
- **Context remembering**: chat history, memory notes, project plans, design tokens, database schema and your reference photo are saved and reused.
- **Adaptive behavior**: CodeScale learns from how you use it and changes its replies to suit you. You can view, pause or erase this at any time.
- **Privacy first**: code is scanned for secrets before it is sent anywhere, and you approve before AI calls.

---

## Context remembering

Chat with CodeScale does not start from zero each time. It keeps the following and feeds the relevant parts back into every answer.

| What is remembered | How it works |
|---|---|
| **Conversation history** | Chats are saved, and the latest messages (up to 24) go with each request so the assistant follows the thread. |
| **Memory notes** | After an exchange, CodeScale extracts up to 3 short durable facts (your name, goals, preferences, tech stack, project decisions). Duplicates are skipped, and notes are shown in the chat's Memory tab. |
| **Project roadmap** | For a real project the assistant writes a 5 to 9 step plan, ticks steps off as they finish, and always ends with one clear "Next step". |
| **Pattern learning** | Repeated choices (for example Tailwind, dark mode, React, minimal animation) are recorded as patterns and applied to future answers. |
| **Frontend tokens** | Colors, typography, spacing and animation values from your design are stored. Applying edits in the Frontend Studio tab rewrites all CSS to use CSS variables in `:root`. |
| **Database schema** | The schema the assistant designs (tables, columns, relations) is kept so later backend code stays consistent. |
| **Reference photo** | A design photo you attach is described once by a vision model and its palette, fonts and spacing are reused. |
| **Your plugins and persona** | Plugins you switched on and the behavior text you set in **Behavior** are included in each request. |

**Smart context budgeting.** Groq limits tokens per minute, so every request is shrunk to fit. If it is too large, CodeScale steps through three levels, cutting older messages, memory notes and optional prompt parts first while keeping your newest message as whole as possible. It also retries with a smaller answer size if a limit error comes back.

**Memory is a bonus, never an error.** If note extraction fails, the chat carries on normally.

---

## Adaptive behavior (acts according to the user)

CodeScale has an optional personalization engine (`adaptive.js`) that learns *how you work* and shapes its answers around it.

**What it watches**

- **Which tools you open and use** (each panel action is observed).
- **What you write in chat** (your messages are observed).
- **What the assistant learns about you** during replies (a hidden report is read from the reply, stored, and removed before you see the answer).

**How it uses it**

- A short personalization block is added to the chat system prompt on every request. It is trimmed at the lower context levels so it never causes limit errors.
- The model client is wrapped, so personalization can apply to AI calls across the tools, not only chat.
- Style, depth and defaults drift toward your habits over time.

**You stay in control**

| Command | What it does |
|---|---|
| `/me` | Shows what CodeScale has learned about how you work. |
| `/adaptive off` | Stops using and updating what it learned (it keeps the data). |
| `/adaptive on` | Turns learning back on. |
| `/forget-me` | Erases everything it learned. |

If `adaptive.js` is missing, CodeScale simply works as before.

**Behavior and modes.** You can also steer replies yourself:

- **Behavior panel** (`/behavior`): write how you want the assistant to act (style only, it can never override file, safety or accuracy rules).
- `/caveman`: terse replies, facts and code stay exact.
- `/token-shield`: fewest possible tokens, only changed code.
- `/token-saver`: compact bullets, reuse earlier context.
- `/token-audit`: adds a one-line token estimate and waste hint after each reply.
- `/prompt your idea`: Prompt Forge rewrites a rough idea into a better prompt.
- Your own plugins can be called in chat as `/plugin-name text`.

---

## Chat with CodeScale

- Answers questions about every CodeScale tool and can point you to the right one.
- **Creates projects**: websites, apps, scripts and backends are written as real files (`file:path` blocks). Nothing is written to disk until you approve.
- **Designs first**: asks for a reference design photo, extracts the exact palette, fonts, spacing and radius, and offers 4 to 6 design ideas (font, palette, animation, visual, layout).
- **Backends**: outputs a database schema, then server, routes, auth and DB helpers (Node/Express, Python/FastAPI, Supabase, Firebase).
- **Images**: attach a picture and it is read by a vision model.
- **Plugins in chat**: the assistant can run an installed plugin and use its result.
- **Prompt Forge** and **AI spelling fix** for your own messages.
- Clean, simple writing style: short answers first, tables for comparisons, tagged code blocks.

---

## Tools

### Code quality and performance
- **Optimize with AI**: scan, run, apply, undo, diff, patch and download optimized code, with a safe undo.
- **Analyze Complexity**, with **AI rivals** (alternative implementations to compare).
- **Find Crossover**: compare implementations and see where one overtakes the other.
- **Find Worst-Case Input** for a function.
- **Benchmark Function**.
- **Suggest Tests** and **Run Tests**.
- **Suggest Data Structures** (DSA suggestions).
- **Code Movie**: run a function on small sample data and replay every step.
- **Analyze Repository** and **Check Code Hygiene**.

### Security
- **Scan for Secrets** in code (Command Palette: *CodeScale AI: Scan for Secrets*).
- **Security Shield**: scans a file, folder or project for risky code and AI-app holes, gives a score and fixes, and checks text for prompt injection. *(Its screen is built, but the tool list has no tile that opens it yet. See Known limitations.)*
- **API Security Auditor**: finds API keys in files, Git history and GitHub repos, shows where each is stored and used, rates risk, and explains how to revoke or rotate. Supports multiple accounts.
- **Automatic secret guard**: before anything is sent to Groq, CodeScale scans for secrets and blocks the request if it finds any.

### Build and create
- **Error Solver**: send an error as text, a photo, a file or a folder and get a fix, with preview and code together.
- **Sketch to Web**: draw, describe it to the CodeScale bunny, or turn a picture into a drawing, then add animations and get live preview and code. Open in the browser, preview beside the editor, copy or save.
- **AI Engineering Studio**: agents, frontend and backend generation, LLM and RAG, multi-agent workflows, testing, evaluation and monitoring.
- **System Design**: architecture planning for your project.
- **Plugin Studio**: marketplace, plugin builder, SDK, MCP generation, permissions, sandboxing and history. Plugins can be toggled on for chat.
- **Clean Data**: clean CSV files.

### Workflow
- **GitHub**: connect multiple accounts, browse recent repos, create or select repos, switch branches, commit, pull, push, publish, download and view diffs.
- **API Keys gateway**: lets a signed-in user create their own `csk_` keys that work like a Groq key. The server and key store are in `gateway/` and the extension routes `apk` messages to it. *(The chat window has no screen for it yet.)*
- **History**: a log of changes with the option to restore earlier versions.
- **Settings**: API key, vision model override (`codescale-ai.visionModel`) and preferences.

### Fun and polish
- **Pet Studio** and a **Pet in editor** overlay.
- **Tool rabbits**: little rabbits sit on the tools, wander from tool to tool, and hop over to the tool you point at, click or tab to. Switch them off in the settings, or with your system's reduced-motion setting.
- Multiple chat themes and layouts (including Retro, Comic and Doodle styles).

---

## Getting started

### What you need

| Needed | Version | Used for |
|---|---|---|
| [VS Code](https://code.visualstudio.com) | 1.85 or newer | Running the extension |
| [Node.js](https://nodejs.org) | Current LTS | `npm install` (installs `groq-sdk`) |
| [Python](https://www.python.org) | 3.12 or newer | The analysis engine (`analyzer/`). The extension looks for `py -3.12`, `python` or `python3`, and falls back to `uv` if it is installed. |
| [Groq API key](https://console.groq.com) | free account | Every AI feature |
| `pytest` (optional) | any recent | The **Run Tests** tool: `py -m pip install pytest` |

### Run it from source

```bash
git clone https://github.com/rashalmaurya/codescale-ai.git
cd codescale-ai
npm install
code .
```

1. In VS Code press **F5** (or **Ctrl+F5**). A second window opens with `[Extension Development Host]` in its title. Use that window.
2. Press **Ctrl+Shift+P**, run **CodeScale AI: Set Groq API Key**, and paste your key.
3. Run **CodeScale AI: Open Chat**. The panel opens.
4. Open a project folder (**File > Open Folder**), then double-click a file or folder in the panel so `Target:` shows it.
5. Click a tool, or start talking to Chat with CodeScale. Type `/help` in the chat to see the chat commands.

If the window says the extension host did not start in time, run it without the debugger (**Ctrl+F5**).

### Try it with the demo pack

The `demo/` folder has small files made for each tool: a script that crashes (Error Solver), a messy CSV (Clean Data), tests with one that fails on purpose (Run Tests), code that is slow on sorted input (Find Worst-Case Input), two versions of one function (Find Crossover), and a 4-page college notes PDF for AI Engineering Studio. Open `demo/` in the test window and follow [demo/README.md](demo/README.md).

### Command Palette commands

| Command | What it does |
|---|---|
| Open Chat | Opens the CodeScale panel |
| Set / Check Groq API Key, Test Groq Connection | Manage and test your key |
| Read Workspace | Counts the files in the open folder (up to 100) |
| Analyze Current File | Analyzes the open Python file, with warnings in the Problems panel and a summary |
| Analyze Repository | Scans every Python file in a folder with the static analyzers |
| Check Code Hygiene | Finds unused imports, unused variables and repeated work inside loops |
| Benchmark Function | Times a function on growing inputs |
| Suggest Data Structures | Spots slow list patterns and suggests better ones |
| Suggest Tests / Run Tests | Proposes tests, runs them with pytest |
| Find Worst-Case Input | Searches for the input that makes a function slowest |
| Find Crossover Between Two Versions | Finds the size where one version overtakes the other |
| Verify Optimized Version | Checks a faster version returns the same results |
| Optimize with AI (Diff Preview) | Suggests a faster version and shows the diff first |
| Scan for Secrets | Looks for keys and passwords in code |
| Clean CSV File | Cleans a CSV file |
| Show History / Export Report | Past results and a report |
| Set as Target / Remove from Quick Targets | Manage the **Quick Targets** list in the activity bar |

---

## Privacy and safety

- A warning asks for your approval before messages, memory notes and project file names are sent to Groq.
- Secrets in your text or context stop the request and nothing is sent.
- Your API key is kept in VS Code's secret storage.
- Local profile data and memory stay on your computer.
- You can see, pause or delete what the adaptive engine knows with `/me`, `/adaptive off` and `/forget-me`.
- Every optional module loads on its own. If one is missing or broken, the rest of CodeScale keeps working.

---

## Repository layout

| Path | Purpose |
|---|---|
| `extension.js` | Main extension: commands, Groq client, chat agent, tool routing, GitHub. |
| `webview/chat.html` | The panel UI: tool screen, chat, themes, studios. |
| `webview/error-fixer.html` | The Error Solver screen. |
| `analyzer/` | Python engine: complexity, benchmark, worst case, crossover, data cleaner, secret scanner, code movie. Many files here are also run by `tests/`. |
| `adaptive.js` | Personalization engine (optional). |
| `groq-pool.js` | Groq client and key handling. |
| `sdi/`, `dataclean/` | System Design and Clean Data modules. |
| `plugin-studio.js`, `ai-studio.js`, `error-fixer.js` | Plugin Studio, AI Engineering Studio, Error Solver. |
| `sketch-studio.js`, `pet-studio.js`, `pet-art.js`, `pet-overlay.js` | Sketch to Web and the pet features. |
| `api-auditor.js`, `api-auditor-accounts.js`, `security-shield.js` | API Security Auditor and Security Shield. |
| `crossover-core.js`, `verify.js`, `phase4.js`, `phase5.js`, `history.js` | Analysis helpers, verification and history. |
| `gateway/`, `gateway-server.js` | API Keys gateway: server, key store, Dockerfile and `render.yaml` for hosting. |
| `tests/` | Python tests (pytest). |
| `demo/` | Demo pack: sample files for each tool and a notes PDF. One test in `demo/4_run_tests` fails on purpose. |
| `docs/screenshots/` | Images used in this README. |
| `ARCHITECTURE.md`, `PROGRESS.md` | Design notes and a log of what was checked. |

Every optional module loads on its own. If one is missing or broken, the rest of CodeScale keeps working.

---

## Tests

```bash
py -m pip install pytest
py -m pytest          # Python engine tests in tests/
```

---

## Known limitations

- **Python only for the analysis engine.** Complexity, benchmark, worst case and crossover work on Python functions.
- **Security Shield and API Keys have no screen in the tool list yet.** Their code is in the repository and loads with the extension, but no tile opens them. *Scan for Secrets* works from the Command Palette.
- **AI features need a Groq key and internet.** Their wording changes from one run to the next.
- **Worst case is "worst observed".** The tool reports the slowest input it measured. It is a measurement, not a proof.
- **Some files are not used by `extension.js`.** `attachments.js`, `changeset.js`, `memory.js`, `safety.js`, `store.js`, `tools.js`, `vscode-ui.js`, `worker.js`, `profiles.js`, `projects.js`, `github.js` and `extension-snippet.js` are earlier experiments. `agent.test.js` and `ui.test.js` test an `agent/` folder that is not in this repository, so they do not run.
- **Not published on the VS Code Marketplace.** Run it from source as shown above.

---

## Tech

VS Code Extension API, Node.js, Groq SDK (`groq-sdk`), a Python 3.12 engine (standard library only), and an HTML/CSS/JS webview.

## Credits

CodeScale AI is a group project, built by:

- Shreya Sen
- Rashal Maurya

## License

MIT. See [LICENSE](LICENSE).
