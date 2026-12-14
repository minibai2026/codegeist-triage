# Triage Copilot — Codegeist 2026

Deterministic, explainable Jira triage for Atlassian Forge, Rovo, and MCP.
Built for **Codegeist 2026** (Apps for Software Teams; Best Agents and Best
app with Atlassian MCP bonus categories).

Ported from [pr-triage-agent](https://github.com/minibai2026/pr-triage-agent)
(Agentware): rule-based scoring where **every verdict cites the rule that
fired**. No model calls in the engine, nothing to tune — a false positive
costs a glance, a false negative ships an outage.

## What it does

- **Issue panel** (`jira:issuePanel`): score, suggested priority, suggested
  labels, the rules that fired, and a 5-point report-readiness checklist,
  right where the team reads the issue.
- **Rovo agent** (`rovo:agent` + `action`): ask "triage this issue",
  "what should we work on next?", or "how healthy is our backlog?" in chat.
  Applying a verdict (priority + labels + explanatory comment) only happens
  on explicit request — the action verb is UPDATE, so Rovo confirms first.
- **MCP tools** (`rovo:mcp`): the same triage and queue-ranking actions are
  exposed as tools any MCP-compatible agent can invoke.

## The engine

`src/triage.js` is pure and dependency-free:

- **Urgency rules** (U01–U10): outage, data loss, security, payments,
  crash, blocked, regression, customer escalation, performance, cosmetic.
- **Secret scan** (S01): credentials pasted into issue text (AWS keys,
  GitHub/GitLab/Slack tokens, JWTs, private keys, hardcoded assignments)
  are flagged critical with rotate-and-scrub advice.
- **Area hints**: auth / payments / api / frontend / data / infra /
  notifications, suggested as `area-*` labels.
- **Readiness checklist**: repro steps, expected vs actual, environment,
  evidence, impact — thin reports get a `needs-info` flag instead of an
  assignee.
- **Queue health**: stale (14d+) and unassigned open issues accumulate
  score, so the backlog ranking surfaces neglect as well as urgency.

## Develop

```bash
npm test            # engine unit tests (node:test, no Forge login needed)
forge login         # Atlassian API token
forge register      # writes app id into manifest.yml (first time)
forge deploy
forge install --site <your-site>.atlassian.net --product jira
```

To share an installation link for judges: `forge deploy` to production,
then follow Atlassian's "Start sharing your app" flow in the developer
console.

## License

MIT
