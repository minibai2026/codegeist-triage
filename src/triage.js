// Triage Copilot engine — deterministic, explainable issue triage.
// Ported from minibai2026/pr-triage-agent (Agentware): rule-based scoring
// where every verdict cites the rule that fired. No model calls, no tuning:
// a false positive costs a glance, a false negative ships an outage.

const SEVERITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

// --- secret patterns (from pr-triage-agent risk.py) -----------------------
const SECRET_PATTERNS = [
  [/AKIA[0-9A-Z]{16}/, 'AWS access key ID'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub personal access token'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub fine-grained token'],
  [/gho_[A-Za-z0-9]{20,}/, 'GitHub OAuth token'],
  [/ghs_[A-Za-z0-9]{20,}/, 'GitHub server-to-server token'],
  [/ghu_[A-Za-z0-9]{20,}/, 'GitHub user-to-server token'],
  [/glpat-[A-Za-z0-9_-]{20}/, 'GitLab personal access token'],
  [/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JSON Web Token'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/sk-(live|proj)-[A-Za-z0-9]{10,}/, 'OpenAI-style API key'],
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'private key block'],
  [/(api[_-]?key|secret|password|passwd|auth[_-]?token)\s*[:=]\s*['"][^'"]{8,}['"]/i, 'hardcoded credential assignment'],
];

export function scanSecrets(text) {
  const hits = [];
  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(text)) hits.push(label);
  }
  return hits;
}

// --- urgency signals -------------------------------------------------------
const URGENCY_RULES = [
  { rule: 'U01', severity: 'critical', points: 50, label: 'production-outage',
    pattern: /\b(outage|down for (all|everyone)|site (is )?down|service (is )?down|unavailable|500s? (everywhere|for all)|sev[- ]?[01]|p0)\b/i,
    message: 'Reports a production outage or total unavailability.' },
  { rule: 'U02', severity: 'critical', points: 45, label: 'data-loss',
    pattern: /\b(data loss|lost (data|records|files)|deleted (all|my|our)|corrupt(ed|ion)?|missing (records|data|orders))\b/i,
    message: 'Reports data loss or corruption.' },
  { rule: 'U03', severity: 'critical', points: 45, label: 'security',
    pattern: /\b(security (hole|issue|breach|vulnerabilit\w*)|unauthori[sz]ed access|account takeover|privilege escalation|sql injection|xss|csrf|exposed (data|records|credentials))\b/i,
    message: 'Reports a security exposure.' },
  { rule: 'U04', severity: 'high', points: 30, label: 'payments',
    pattern: /\b(payment|checkout|billing|invoice|charge(d|s)?|refund|stripe|paypal)\b.*\b(fail\w*|broken|error|declin\w*|stuck|twice|double)\b|\b(fail\w*|broken|error)\b.*\b(payment|checkout|billing)\b/i,
    message: 'Payments or billing are failing.' },
  { rule: 'U05', severity: 'high', points: 25, label: 'crash',
    pattern: /\b(crash(es|ed|ing)?|white screen|blank page|stack trace|exception|fatal error|segfault|oom|out of memory)\b/i,
    message: 'Reports a crash or fatal error.' },
  { rule: 'U06', severity: 'high', points: 25, label: 'blocked',
    pattern: /\b(blocked|blocker|cannot (work|proceed|login|log in|sign in)|unable to (login|log in|access)|locked out)\b/i,
    message: 'Reporter is blocked from working or logging in.' },
  { rule: 'U07', severity: 'medium', points: 15, label: 'regression',
    pattern: /\b(regression|used to work|stopped working|broke after|since (the )?(last )?(deploy|release|update|upgrade))\b/i,
    message: 'Sounds like a regression from a recent change.' },
  { rule: 'U08', severity: 'medium', points: 10, label: 'customer-impact',
    pattern: /\b(customer|client|enterprise|vip|paying user)s?\b.*\b(report\w*|complain\w*|escalat\w*|angry|churn)\b|\bescalat(ed|ion)\b/i,
    message: 'Customer escalation signal.' },
  { rule: 'U09', severity: 'low', points: 5, label: 'performance',
    pattern: /\b(slow|sluggish|timeout|timing out|latency|takes (forever|\d+\s*(s|sec|seconds|minutes)))\b/i,
    message: 'Performance complaint.' },
  { rule: 'U10', severity: 'low', points: 3, label: 'ui-polish',
    pattern: /\b(typo|alignment|spacing|colour|color|icon|tooltip|label text|cosmetic)\b/i,
    message: 'Cosmetic / UI polish.' },
];

// --- owning-area hints -----------------------------------------------------
const AREA_RULES = [
  ['auth', /\b(login|log in|sign[- ]?in|sign[- ]?up|password|session|oauth|sso|saml|mfa|2fa|token|permission|rbac)\b/i],
  ['payments', /\b(payment|checkout|billing|invoice|stripe|paypal|refund|subscription)\b/i],
  ['api', /\b(api|endpoint|webhook|rest|graphql|rate limit|429|5\d\d)\b/i],
  ['frontend', /\b(button|page|screen|modal|dropdown|css|layout|mobile|responsive|browser|chrome|safari|firefox)\b/i],
  ['data', /\b(database|migration|query|report|export|import|csv|sync)\b/i],
  ['infra', /\b(deploy|kubernetes|docker|ci\/cd|pipeline|dns|ssl|certificate|server)\b/i],
  ['notifications', /\b(email|notification|sms|push|alert|reminder)\b/i],
];

// --- readiness checklist ---------------------------------------------------
const READINESS = [
  ['repro-steps', 'Reproduction steps', /\b(steps to reproduce|repro(duce|duction)?|how to reproduce|1\.\s|first,|then,)\b/i],
  ['expected-actual', 'Expected vs actual behavior', /\b(expected|actual|should (be|have|show)|instead)\b/i],
  ['environment', 'Environment (browser / version / OS)', /\b(chrome|safari|firefox|edge|ios|android|windows|macos|version \d|v\d+\.\d+)\b/i],
  ['evidence', 'Evidence (screenshot / log / error text)', /\b(screenshot|attached|stack trace|error (message|code)|log(s)? (show|attached)|console)\b/i],
  ['impact', 'Impact / who is affected', /\b(all users|everyone|customers?|team|blocked|workaround|no workaround)\b/i],
];

function textOf(issue) {
  const parts = [issue.summary || ''];
  const desc = issue.description;
  if (typeof desc === 'string') parts.push(desc);
  else if (desc && typeof desc === 'object') parts.push(adfToText(desc));
  if (Array.isArray(issue.comments)) parts.push(issue.comments.join('\n'));
  return parts.join('\n');
}

export function adfToText(node) {
  if (!node || typeof node !== 'object') return '';
  let out = '';
  if (node.type === 'text' && typeof node.text === 'string') out += node.text + ' ';
  if (Array.isArray(node.content)) for (const child of node.content) out += adfToText(child);
  return out;
}

/**
 * Triage one issue. Input: {key, summary, description (string|ADF), labels?,
 * priority?, status?, created?, updated?, assignee?}. Pure and deterministic.
 */
export function triageIssue(issue, now = Date.now()) {
  const text = textOf(issue);
  const findings = [];
  let score = 0;

  for (const rule of URGENCY_RULES) {
    if (rule.pattern.test(text)) {
      score += rule.points;
      findings.push({ rule: rule.rule, severity: rule.severity, label: rule.label, message: rule.message });
    }
  }

  const secrets = scanSecrets(text);
  if (secrets.length > 0) {
    score += 40;
    findings.push({
      rule: 'S01', severity: 'critical', label: 'secret-exposed',
      message: `Issue text appears to contain a live credential (${secrets.join(', ')}). Rotate it and scrub the issue history.`,
    });
  }

  const areas = AREA_RULES.filter(([, pattern]) => pattern.test(text)).map(([area]) => area);

  const readiness = READINESS.map(([key, label, pattern]) => ({ key, label, present: pattern.test(text) }));
  const readinessScore = readiness.filter((r) => r.present).length;
  if (readinessScore <= 1 && text.length < 280) {
    findings.push({
      rule: 'Q01', severity: 'medium', label: 'needs-info',
      message: 'Very little detail: no repro steps, environment, or evidence. Ask the reporter before assigning.',
    });
  }

  // Age / staleness
  const created = issue.created ? Date.parse(issue.created) : NaN;
  const updated = issue.updated ? Date.parse(issue.updated) : NaN;
  const ageDays = Number.isFinite(created) ? Math.floor((now - created) / 86400000) : null;
  const staleDays = Number.isFinite(updated) ? Math.floor((now - updated) / 86400000) : null;
  const open = !/done|closed|resolved/i.test(issue.status || '');
  if (open && staleDays !== null && staleDays >= 14) {
    score += 10;
    findings.push({ rule: 'T01', severity: 'medium', label: 'stale',
      message: `Open and untouched for ${staleDays} days.` });
  }
  if (open && !issue.assignee) {
    score += 8;
    findings.push({ rule: 'T02', severity: 'medium', label: 'unassigned',
      message: 'Open with no assignee — nobody owns the next step.' });
  }

  const suggestedPriority =
    score >= 45 ? 'Highest' : score >= 28 ? 'High' : score >= 12 ? 'Medium' : score >= 4 ? 'Low' : 'Lowest';

  const suggestedLabels = [...new Set([
    ...findings.map((f) => f.label),
    ...areas.map((a) => `area-${a}`),
  ])];

  findings.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);

  return {
    key: issue.key || null,
    score,
    suggestedPriority,
    currentPriority: issue.priority || null,
    priorityMismatch: Boolean(issue.priority) && issue.priority !== suggestedPriority,
    suggestedLabels,
    areas,
    readiness,
    readinessScore,
    ageDays,
    staleDays,
    secretsFound: secrets,
    findings,
    verdict: verdictLine(score, findings),
  };
}

function verdictLine(score, findings) {
  if (findings.some((f) => f.rule === 'S01')) return 'Act now: credential exposed in issue text — rotate and scrub first.';
  if (score >= 45) return 'Act now: critical urgency signals present.';
  if (score >= 28) return 'Triage today: high urgency signals present.';
  if (score >= 12) return 'Schedule this sprint: moderate signals.';
  if (score >= 4) return 'Backlog: low urgency, batch with related work.';
  return 'Backlog: no urgency signals detected.';
}

/** Rank a queue of issues; returns triage results sorted by score desc. */
export function triageQueue(issues, now = Date.now()) {
  return issues
    .map((issue) => ({ ...triageIssue(issue, now), summary: issue.summary || '' }))
    .sort((a, b) => b.score - a.score);
}

export function formatTriage(result) {
  const lines = [
    `${result.key || 'Issue'} — score ${result.score}, suggested priority ${result.suggestedPriority}` +
      (result.currentPriority ? ` (current: ${result.currentPriority})` : ''),
    result.verdict,
  ];
  if (result.suggestedLabels.length) lines.push(`Labels: ${result.suggestedLabels.join(', ')}`);
  for (const f of result.findings) lines.push(`- [${f.rule}/${f.severity}] ${f.message}`);
  const missing = result.readiness.filter((r) => !r.present).map((r) => r.label);
  if (missing.length) lines.push(`Missing info: ${missing.join('; ')}`);
  return lines.join('\n');
}
