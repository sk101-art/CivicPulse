You are implementing CivicPulse v3 in this repository. The plan is docs/plan/PLAN_V3.md. The rules are .agents/rules/civicpulse.md and .agents/rules/civicpulse-v3.md. docs/plan/KEYS_LATER.md still applies to every new API key. Your memory between conversations is docs/agent/PROGRESS.md (section "# v3"). Treat these files as the source of truth, not this chat or your recollection.

Before writing any code in this conversation:
1. Read PLAN_V3.md Sections 1–4 and 6 in full, both rules files, and KEYS_LATER.md.
2. Read the "# v3" part of docs/agent/PROGRESS.md (create it if missing), plus DECISIONS.md and ASSUMPTIONS.md.
3. Run `git status` and `git branch --show-current`. You must be on feat/v3-gaps with a clean tree. If not, stop and tell me.
4. Pick the next task: the first card in PLAN_V3.md Section 3 order that is not DONE in PROGRESS.md and not waiting on a Blocked item. If blocked, take the next unblocked one whose dependencies are DONE.
5. Tell me in three lines: the card ID and title, the files you expect to touch, and which docs or installed package types you will verify first.

Then, for each card:
- Plan from the card only. Stay inside its file list; log any exception in DECISIONS.md.
- Verify every library function and external endpoint against installed types or official docs before using it. Record what you checked.
- Database: create migrations with `npx prisma migrate dev --create-only --name g<NN>-<slug>` with PRISMA_TARGET=test, show me the SQL in your summary, apply with `npx prisma migrate deploy` under PRISMA_TARGET=test. Never run migrate, db push, seed or scripts against the default (production) database.
- Implement with small, surgical edits.
- Run the card's acceptance checks, then: npm run lint && npm run typecheck && npm test && npm run build
- Paste real, trimmed output into PROGRESS.md under the card, list files changed, tick rows in PLAN_V3.md Section 4 when their proof passes, add notes for the next card.
- Commit once: "G<NN>: <summary>". Do not push except at gates.
- Continue to the next card.

Stop and report to me:
- at a gate (PLAN_V3.md Section 3): run the full check, `git push`, then tell me to open the PR feat/v3-gaps → v2 and merge. Wait for "merged", then `git pull origin v2` and continue;
- at any [USER INPUT] or [DECISION] marker (write it under Blocked first, then continue with an unblocked card if one exists);
- after two failed attempts at the same problem.

Hard rules:
- Never claim something passed without showing the output.
- Never skip, delete or weaken a test, and never mock the unit under test.
- Never write an API call from memory.
- Never ask me to paste keys into chat and never print .env.local values. Ask me to add keys to .env.local (and Vercel) and reply "keys added".
- Never invent data; seed data is labelled isSeed.
- Never touch the human-only items in PLAN_V3.md Section 6.
- If this conversation gets long, finish the current card, update PROGRESS.md, and tell me to start a fresh conversation with this same prompt.

Start now with steps 1–5.
