# CodeScale AI

An AI-powered coding workspace that lives inside VS Code. CodeScale gives you one panel with a "Choose a tool" screen, a chat assistant that **remembers your projects and context**, and an engine that **adapts to how you work**.

AI features run on [Groq](https://groq.com) (default model `openai/gpt-oss-120b`). Pictures are read first by a Groq vision model, and its description is passed to the main model.

---

## Highlights

- **One panel, many tools**: code analysis, optimization, security, data cleaning, design, plugins and GitHub in one place.
- **Chat with CodeScale**: a project-aware assistant that remembers you, plans projects, designs UIs and writes real files.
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
| `/me` or `/profile` | Shows what CodeScale has learned about how you work. |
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
- **Scan for Secrets** in code.
- **Security Shield**: scans a file, folder or project for risky code and AI-app holes, gives a score and fixes, and checks text for prompt injection.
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
- **History**: a log of changes with the option to restore earlier versions.
- **Settings**: API key, vision model override (`codescale-ai.visionModel`) and preferences.

### Fun and polish
- **Pet Studio** and a **Pet in editor** overlay.
- Multiple chat themes and layouts (including Retro, Comic and Doodle styles).

---

## Getting started

1. Install the extension and reload VS Code.
2. Open the Command Palette and run **CodeScale AI: Set Groq API Key**.
3. Run **CodeScale AI: Open Chat** to open the panel.
4. Pick a tool, or start talking to Chat with CodeScale.
5. Type `/help` in chat to see the commands.

**Useful commands** (Command Palette, under "CodeScale AI"): Set API Key, Check API Key, Test Groq, Suggest Tests, Benchmark Function, Suggest DSA, Optimize with AI, Read Workspace, Analyze Current File.

---

## Privacy and safety

- A warning asks for your approval before messages, memory notes and project file names are sent to Groq.
- Secrets in your text or context stop the request and nothing is sent.
- Your API key is kept in VS Code's secret storage.
- Local profile data and memory stay on your computer.
- You can see, pause or delete what the adaptive engine knows with `/me`, `/adaptive off` and `/forget-me`.
- Every optional module loads on its own. If one is missing or broken, the rest of CodeScale keeps working.

---

## Project structure

| File | Purpose |
|---|---|
| `extension.js` | Main extension: commands, Groq client, chat agent, tool routing, GitHub. |
| `chat.html` | The webview UI: tool screen, chat, themes, studios. |
| `adaptive.js` | Personalization engine (optional). |
| `sdi/`, `dataclean/` | System Design and Clean Data modules. |
| `plugin-studio.js`, `ai-studio.js`, `error-fixer.js` | Plugin Studio, AI Engineering Studio, Error Solver. |
| `sketch-studio.js`, `pet-studio.js`, `pet-overlay.js` | Sketch to Web and pet features. |
| `api-auditor-accounts.js`, `security-shield.js` | API Security Auditor and Security Shield. |
| `crossover-core.js`, `verify.js`, `phase4.js`, `phase5.js`, `history.js` | Analysis engine, verification and history. |

---

## Tech

VS Code Extension API, Node.js, Groq SDK (`groq-sdk`), HTML/CSS/JS webview.