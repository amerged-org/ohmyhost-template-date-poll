# Date Poll — Open-Source Doodle Alternative for OhMyHost

Create date and time-slot polls, collect multi-choice or single-choice votes without participant accounts, view live percentages, and close polls when you pick a winner — hosted on your own OhMyHost workspace with a PostgreSQL 18 database.

This template is independent software under the MIT License. It is not affiliated with, endorsed by, or sponsored by Doodle or When2meet.

## One-Prompt Import into Your OhMyHost Workspace

Paste this prompt into your coding agent (Claude, ChatGPT, Codex, Cursor, or CLI):

> Import `https://github.com/amerged-org/ohmyhost-template-date-poll` into a new OhMyHost Free workspace project in my preferred region (ask me whether I want `eu` or `us`), run the database migration, deploy to production, and share the live URL.

## What It Includes

- **Shareable polls without participant accounts:** Create open polls with custom slugs, multi-select support, and synthetic starter polls included in `migrations/20261215000001_init.sql`.
- **PostgreSQL 18 + zero idle crons:** Runs in OhMyHost `edge` mode (`src/ohmyhost/companion.ts`) so the database automatically sleeps after idle periods instead of burning credits on background schedules.
- **Enterprise & Company Login ready:** Protect internal team polls behind your company Okta/Google/Microsoft login with [Company Login & Cloudflare Zero Trust](https://docs.ohmyho.st/company-login) on a Paid workspace, or share analytics tables via [Scoped Database Grants](https://docs.ohmyho.st/database-grants).

## Honest Gaps vs. SaaS Poll Tools

- No external calendar sync (Google Calendar / Outlook / CalDAV).
- No email invitations or reminders on the Free plan (email notifications are a Paid upgrade).
- Note on Free credits: Each isolated visit that wakes a sleeping database runs PostgreSQL only while active (~10 minutes until sleep).

## Local Development & Verification

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
```
