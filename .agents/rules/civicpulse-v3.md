# CivicPulse v3 — additional workspace rules

Always apply, together with `civicpulse.md`. Where they conflict, this file wins for v3 work.

## Branch and git
1. Work only on `feat/v3-gaps`. Never commit to `v2` or `main`. Never force-push. Never rewrite history.
2. One commit per card: `G<NN>: <summary>`. Push only at gates in PLAN_V3.md Section 3.

## Database safety
3. Production is migrated only by Vercel's build after Sujay merges. You never run `prisma migrate dev`, `migrate deploy`, `migrate reset`, `db push`, `db seed` or any script that writes data against the default target.
4. All migration work uses `PRISMA_TARGET=test`. New migrations are created with `--create-only`, reviewed (SQL shown in PROGRESS.md), then applied to the test DB.
5. Migrations are additive: new tables, nullable columns, new enum values. No column drops, renames or type changes without a `[DECISION]` from Sujay.
6. Never print connection strings. To compare databases, print only yes/no answers.
7. On Windows PowerShell, set env vars as `$env:PRISMA_TARGET="test"; <command>; Remove-Item Env:PRISMA_TARGET`. Add npm scripts (`db:test:migrate`, `db:test:status`) so Sujay never types this by hand.

## Roles and state
8. `FIELD` users act only on issues assigned to their own `Personnel` record. Every crew route checks this on the server.
9. Every status change still goes through `transition(...)`. Notifications are emitted inside the same transaction (outbox), and sent only by the `notifications` job.
10. Crew location checks are always repeated on the server; client values are input, not proof.

## Messages and privacy
11. No message, export or public page contains another person's name, phone, email, user ID or device data. Officials appear by title on public pages.
12. WhatsApp and email are opt-in with stored consent (version + time). Quiet hours 21:00–08:00 Asia/Kolkata for citizens.
13. Mask phone numbers, emails and push endpoints in logs (`+91******1234`).
14. Message texts are templates, never LLM output.

## Scope
15. Don't redesign screens that the card doesn't name. Reuse existing components (capture, outbox, map helpers, `formatDisplayId`, IST time helpers).
16. Desk UI stays English; citizen and crew UI get Kannada in G10.

## Budget (Hard Constraint)
17. **Zero-budget constraint (₹0):** This project must cost ₹0. Never introduce a paid service, a paid tier, or a service that bills on overage. If a card provider's free tier cannot do the job, say so and propose a free alternative rather than assuming an upgrade.

## Testing
18. A test must never depend on accumulated rows in the shared test database. Mock quota and usage counters.
