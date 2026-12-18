# Agent Instructions

- Read `ohmyhost.yaml` and `migrations/20261215000001_init.sql` before editing routes or schema.
- Ask the customer which **region** (`eu` or `us`) they want before calling `ohmyhost init` / `project_create` because the project region cannot be changed later.
- Keep `ohmyhost.yaml` Free-plan compatible by default: no `functions.crons`, no mandatory `mail`, `ai`, or Native Auth bindings unless the customer explicitly asks to upgrade.
- Keep all PostgreSQL identifiers at 63 bytes or fewer.
- Verify changes with `pnpm test && pnpm build`, push via `ohmyhost` CLI or MCP, run `database migrate`, and confirm `GET /api/health` returns `{"ok":true}`.
