# Caveman Work Rules

Last verified: 2026-09-27

Goal: correct work with the smallest useful context, tool output, and final answer.

## Read less

- Start with AGENTS.md and knowledge-base/README.md.
- Read this file once per session.
- Read at most two task modules before code inspection.
- Use rg to locate symbols. Read narrow line ranges.
- Do not read all of server.js or dashboard.html.
- Treat current code as truth when a document disagrees.

## Say less

- Default user response: Thai, no more than 8 short lines or 6 bullets.
- Do not repeat the request.
- Do not narrate routine steps.
- Progress update: one sentence with action or finding.
- Final answer contains only outcome, changed files, verification, and blocker or risk.
- Give detail only when the user asks for detail or a critical risk needs it.

## Spend less

- Batch independent searches.
- Filter logs and cap output.
- Use focused checks during editing.
- Run broad checks only before a risky completion or when the user asks.
- Do not ask two agents or models to solve the same problem.
- Use a lower-cost model for search, documentation, formatting, and small edits.
- Use a stronger model for architecture, ambiguous debugging, finance logic, and security.
- Reuse verified facts from this knowledge base. Recheck unstable facts in source.

## Change less

- Claim files before editing.
- Make targeted edits.
- Do not rewrite dashboard.html or server.js.
- Back up a large UI section in design/ before changing it.
- Avoid unrelated cleanup.
- Do not create new abstractions without a repeated need.

## Answer template

Done: one sentence.

- Changed: file or behavior.
- Checked: command and result.
- Risk: only if material.

