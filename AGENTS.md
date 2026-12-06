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

## v2 — Party & Bar Management rules
- Read docs/PLAN-v2.md. Phases 12–21 in order; only the phase I name. The repo wins over the plan where they differ — record differences in internal/phase-NN.md.
- MONEY: integers in minor units only (never floats); one venue currency; prices are tax-inclusive; never compute VAT. Format with <Money/> / Intl, never by hand.
- LEDGER: charges, payments and token_ledger are append-only (void, never edit/delete; DB triggers enforce). Only LedgerService/TokenService write them, inside transactions, with an audit_log row. Balances are always derived sums, never stored counters.
- Clients never send prices or totals — only product ids + quantities. Order lines snapshot name and price.
- Every money/order mutation accepts an Idempotency-Key and replays the stored response on duplicates.
- Permissions: use requireCapability('<capability>') from permissions.ts; never ad-hoc role checks. Every new route is added to the role-matrix test (anon, guest, table-host, waiter, admin, owner).
- WS: role-filtered channels; a client must never receive another table's/user's private events. Server sends error CODES and structured payloads, never localized prose.
- i18n: no hard-coded UI strings; add keys to en (and hr); plurals via suffixes; run pnpm i18n:check.
- UI: use components from apps/web/src/ui; 48px primary touch targets; dark mode; status never by colour alone; skeletons not spinners; no CDN assets (LAN-only).
- This app is cash/tab tracking ONLY: no payment processing, no fiscal receipts. Keep the 'Not a fiscal receipt' notice on bill views.
- Uploaded images (products, sponsors, venue logo, floor background): magic-byte check, EXIF strip, resize with sharp, size limits.
- CSV/JSON import and export: validate with row/column error codes, dry-run before apply, neutralise formula injection.
- Each phase: migration + v1-DB upgrade test, lint/typecheck/test green, short internal/phase-NN.md.
