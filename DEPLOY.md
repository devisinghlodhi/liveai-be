# Putting the tutor online with Vercel

Two Vercel projects (this API and `liveai-fe`) and one Turso database. Locally nothing changes: `pnpm dev` still
uses the SQLite file and asks for no password.

1. **Database.** Create one at https://turso.tech, in a region near the API (Vercel's default is Washington, D.C.,
   so AWS US East). Copy its URL (`libsql://...`) and create a token.
2. **API.** In Vercel, import the `liveai-be` repository as a new project. Before the first deploy, add these
   environment variables:

   | Name | Value |
   | --- | --- |
   | `TURSO_DATABASE_URL` | the database URL |
   | `TURSO_AUTH_TOKEN` | the database token |
   | `APP_PASSWORD` | the password you will sign in with, 12 characters or more |
   | `PUBLIC_DEMO` | instead of `APP_PASSWORD`: `true` turns sign-in off. Everyone who opens the site can use it |
   | `GEMINI_API_KEY` | pays for the free default teacher, which everyone uses until they add a key of their own. Set a spending cap in Google: there is no limit per visitor. Without it, visitors start with the mock teacher |
   | `DEFAULT_GEMINI_MODEL` | optional: the free teacher's model (default `gemini-3.8-flash`) |
   | `APP_SECRET` | the output of `openssl rand -hex 32` |
   | `WEB_ORIGINS` | the web app's address, e.g. `https://liveai-fe.vercel.app` |

   Each build creates or updates the tables (`scripts/migrate-hosted.mjs`). The API refuses to start if the
   password, secret or database is missing.
3. **Web app.** In the `liveai-fe` project set `NEXT_PUBLIC_API_URL` to the API's address and redeploy: the value is
   built in, so changing it needs a new deploy.
4. **First visit.** Sign in (unless it is a public demo), and ask something. For another teacher or voice, open Settings and paste its API key: it counts for this
   browser only and is stored encrypted with `APP_SECRET`; if that changes, keys must be entered again.

## What is different online

- Every browser has its own library, courses, progress, settings and API keys, tied to a random token it keeps. Clearing
  the browser's data, a private window or another device starts an empty space.
- A question or course that was already made (same request, language and level) is served from the database as a private
  copy, without a model call.
- Claude Code (your subscription) and Kokoro run on your own computer only: use Gemini or a Claude API key, and
  ElevenLabs, OpenAI or the browser's voice.
- The database starts empty: local lessons and courses are not copied.
- One request may run for 300 seconds. A lesson takes well under a minute, but "prepare all" on a long course can be
  cut off; press it again to write the rest.
