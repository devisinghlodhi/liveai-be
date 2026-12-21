# AI Visual Tutor: API

The backend of **AI Visual Tutor**, an AI teacher that explains any topic out loud while drawing it on a board. This API plans and writes the lessons, answers questions in the middle of a lesson, builds courses, and stores everything.

**[Try it live](https://mylivetutor.vercel.app)** · [Web app repo](https://github.com/devisinghlodhi/liveai-fe)

![A lesson in the web app](https://raw.githubusercontent.com/devisinghlodhi/liveai-fe/main/docs/classroom.jpg)

## What it does

- **Streams lessons.** The model's output is checked and repaired line by line, then sent as small events, so teaching starts before the lesson is finished.
- **Answers interruptions.** A question gets its own side-note answer, and the lesson carries on from where it was.
- **Plans courses.** Sections and classes for a topic, level and class length. Each class is written when it is needed.
- **Works with several AI models.** Gemini, Claude, and any OpenAI-compatible service, including Ollama and LM Studio.
- **Reuses finished work.** The same question, level and language is served from saved lessons without calling the model again.
- **Keeps browsers separate, with no accounts.** Online, each browser has its own library, settings and keys.
- **Protects API keys.** Keys saved in Settings are encrypted in the database and never sent back to the browser.

## Built with

NestJS 12, TypeScript, Prisma 7, SQLite (Turso when hosted), Zod, Vitest, the Claude Agent SDK, and the Anthropic and OpenAI SDKs.

## Run it on your computer

The two repos share a small package (`@liveai/protocol`), so they are installed together from one parent folder. You need **Node 22.12+**, **pnpm** and git. This was tested with Node 26 and pnpm 12.

```bash
mkdir ai-visual-tutor && cd ai-visual-tutor
git clone https://github.com/devisinghlodhi/liveai-fe.git
git clone https://github.com/devisinghlodhi/liveai-be.git

cat > pnpm-workspace.yaml <<'YAML'
packages:
  - liveai-fe
  - liveai-be
  - liveai-be/vendor/*
allowBuilds:
  better-sqlite3: true
  prisma: true
  '@prisma/engines': true
YAML

pnpm install
cp liveai-be/.env.example liveai-be/.env

pnpm --filter liveai-be dev     # API on http://127.0.0.1:4000
pnpm --filter liveai-fe dev     # in a second terminal: web on http://127.0.0.1:3000
```

The first run creates the SQLite database in `data/`.

## Choose a teacher

Pick one in the web app under **Settings**. You can paste API keys there, or put them in `.env`.

| Teacher | What it needs |
| --- | --- |
| Free default teacher | `GEMINI_API_KEY` on the server |
| Gemini | A Gemini API key |
| Claude (Claude Code login) | Claude Code installed and logged in. Only on your own computer. Don't set `ANTHROPIC_API_KEY` |
| Claude (API key) | An Anthropic API key, or `TUTOR_ANTHROPIC_API_KEY` |
| OpenAI-compatible | A base URL and model, plus a key if the service needs one |
| Mock | Nothing. Replays hand-written lessons for free |

**Voices:** the browser's own voice by default, or Kokoro (on your own computer), OpenAI or ElevenLabs. Every option is listed in [.env.example](.env.example).

## Main routes

| Route | Purpose |
| --- | --- |
| `POST /tutor/run` | Streams a lesson, an answer or a course plan |
| `/lessons` | Saved lessons, their events and playback position |
| `/courses` | Courses, classes and progress |
| `/settings`, `/keys`, `/providers/health` | Preferences, API keys and model checks |
| `/tts`, `/stt`, `/images` | Voice, speech recognition and pictures |
| `GET /health` | Is the API running? |

## Folders

```
src/tutor/    the streaming endpoint
src/lesson/   writing lessons and answering questions
src/course/   course planning
src/llm/      AI models and prompts
src/tts/      voices
src/storage/  database, settings, keys and reuse
src/learner/  a separate space for each browser
prisma/       schema and migrations
vendor/       built copies of the shared packages
```

## Checks

```bash
pnpm --filter liveai-be test        # unit and end-to-end tests
pnpm --filter liveai-be typecheck
pnpm --filter liveai-be lint
```

## Deploy

It runs on Vercel with a Turso database. See [DEPLOY.md](DEPLOY.md).
