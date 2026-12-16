# Project instructions

## Specification first

- Read root `spec.md` before designing, implementing, testing or reviewing changes.
- `spec.md` is the single normative source of truth. Plans and chat history provide
  context, not competing specifications.
- Check every project decision against relevant requirement IDs
  (`SERVER-001`, `PUBLISH-001`, `PUBLISH-002`, `DEPLOY-001`, `DEPLOY-002`).
- Update `spec.md` whenever architecture, behavior, API, config defaults, deployment
  or invariants change; align code, tests and plans in the same PR.
- Preserve requirement IDs. Identify them in PR descriptions.

## Scope and workflow

- The service listens only on `127.0.0.1:8789`; Node `>=24 <25`; no native modules
  (SQLite is `node:sqlite`).
- Never touch other services on the host (WBB, OPDS, tunnel). Deploy scripts must not
  enable or start units on their own.
- Gate: `npm test && npm run typecheck && npm run build`.
- Tests use temporary directories and local fixtures; no real secrets in the repository.
- Report actual validation results and remaining operator steps.
