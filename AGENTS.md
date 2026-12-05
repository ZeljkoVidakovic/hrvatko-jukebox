# Hrvatko Jukebox — rules for AI agents

- Names: product "Hrvatko Jukebox", packages @hrvatko-jukebox/*, Android id com.hrvatko.jukebox, Windows folders HrvatkoJukebox. Never use other project names.
- Read docs/PLAN.md before changing anything. The plan's decisions are binding; propose changes to the plan before deviating.
- Work phase by phase. Do only the phase I name. Don't add features from later phases.
- Target: Windows 11 host only. TypeScript strict, ESM only ("type":"module"), Node 24. Package manager: pnpm. No `any` without a comment.
- Shared request/response/WS types and zod schemas live in packages/shared and are used by both host and web.
- All DB writes that touch queue/limits go through QueueService inside a single better-sqlite3 transaction.
- Never build file paths from client input. Clients send track IDs only.
- Every new route needs: zod validation, auth hook (requireUser/requireAdmin), an integration test.
- Windows 11: use path.join, spawn with arg arrays (no shell), treat file names case-insensitively, test with non-ASCII names (č ć š đ ž).
- Queue limit rule: a user's usage = their songs with status 'queued' (the playing song does NOT count). Always derive it from status; never store counters.
- Uploads go only into the uploader's folder Uploads/<sanitised nickname>/ chosen by the server.
- Radio: only public, legitimate directories (Radio Browser, M3U/PLS/JSON URLs the admin adds, manual entries). Never extract or call proprietary APIs from third-party apps. Only http(s) URLs may reach mpv/ffmpeg.
- Output bridge: at most one active bridge; in bridge mode queue status changes come from bridge started/ended events.
- Don't hard-code port/paths; use config.ts and paths.ts.
- After each task: run `pnpm lint && pnpm typecheck && pnpm test` and fix failures; give me a short summary and manual test steps.
- Before adding a dependency, check it's maintained (`npm view <pkg>`), prefer built-ins.
