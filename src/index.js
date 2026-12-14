// Triage Copilot — Forge function handlers.
// Actions are shared by the Rovo agent and the rovo:mcp module; the issue
// panel resolver reuses the same engine so every surface agrees.
import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { triageIssue, triageQueue, formatTriage } from './triage.js';

async function fetchIssue(issueKey) {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,labels,priority,status,created,updated,assignee,comment`,
  );
  if (!res.ok) throw new Error(`Jira returned ${res.status} for ${issueKey}`);
  const data = await res.json();
  const f = data.fields || {};
  return {
    key: data.key,
    summary: f.summary || '',
    description: f.description || '',
    labels: f.labels || [],
    priority: f.priority ? f.priority.name : null,
    status: f.status ? f.status.name : null,
    created: f.created || null,
    updated: f.updated || null,
    assignee: f.assignee ? f.assignee.displayName : null,
    comments: ((f.comment && f.comment.comments) || []).map((c) => c.body),
  };
}

/** Rovo/MCP action: triage a single issue by key. Read-only. */
export async function triageIssueAction(payload) {
  const issueKey = (payload && payload.issueKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(issueKey)) {
    return 'Please provide a Jira issue key like PROJ-123.';
  }
  const issue = await fetchIssue(issueKey);
  return formatTriage(triageIssue(issue));
}

/** Rovo/MCP action: rank a project's open backlog by triage score. */
export async function queueHealthAction(payload) {
  const projectKey = (payload && payload.projectKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+$/.test(projectKey)) {
    return 'Please provide a Jira project key like PROJ.';
  }
  const jql = `project = ${projectKey} AND statusCategory != Done ORDER BY created ASC`;
  const res = await api.asUser().requestJira(
    route`/rest/api/3/search/jql?jql=${jql}&maxResults=50&fields=summary,description,labels,priority,status,created,updated,assignee`,
  );
  if (!res.ok) throw new Error(`Jira search returned ${res.status}`);
  const data = await res.json();
  const issues = (data.issues || []).map((data2) => {
    const f = data2.fields || {};
    return {
      key: data2.key, summary: f.summary || '', description: f.description || '',
      labels: f.labels || [], priority: f.priority ? f.priority.name : null,
      status: f.status ? f.status.name : null, created: f.created || null,
      updated: f.updated || null, assignee: f.assignee ? f.assignee.displayName : null,
    };
  });
  if (!issues.length) return `No open issues in ${projectKey}. Queue is clean.`;
  const ranked = triageQueue(issues);
  const lines = [`${projectKey} queue health — ${issues.length} open issues, ranked by triage score:`];
  for (const r of ranked.slice(0, 15)) {
    lines.push(`- ${r.key} [${r.score}] ${r.suggestedPriority} — ${r.summary.slice(0, 80)}`);
  }
  const secretCount = ranked.filter((r) => r.secretsFound.length).length;
  if (secretCount) lines.push(`WARNING: ${secretCount} issue(s) appear to contain live credentials. Rotate and scrub.`);
  return lines.join('\n');
}

/**
 * Rovo action: apply the triage verdict — set priority, add labels, and post
 * an explanatory comment citing every rule that fired. UPDATE verb, so Rovo
 * asks the user to confirm before it runs.
 */
export async function applyTriageAction(payload) {
  const issueKey = (payload && payload.issueKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(issueKey)) {
    return 'Please provide a Jira issue key like PROJ-123.';
  }
  const issue = await fetchIssue(issueKey);
  const result = triageIssue(issue);
  const labels = [...new Set([...(issue.labels || []), ...result.suggestedLabels])];

  const update = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { priority: { name: result.suggestedPriority }, labels } }),
  });
  if (!update.ok) throw new Error(`Jira update returned ${update.status}`);

  const commentBody = {
    body: {
      type: 'doc', version: 1,
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: `Triage Copilot applied priority ${result.suggestedPriority} and labels [${result.suggestedLabels.join(', ')}].\n${formatTriage(result)}` }],
      }],
    },
  };
  const comment = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(commentBody),
  });
  if (!comment.ok) throw new Error(`Jira comment returned ${comment.status}`);
  return `Applied triage to ${issueKey}: priority ${result.suggestedPriority}, labels ${result.suggestedLabels.join(', ') || '(none)'}.`;
}

// Issue panel resolver — same engine, structured result for UI Kit.
const resolver = new Resolver();
resolver.define('getTriage', async (req) => {
  const issueKey = req.context && req.context.extension && req.context.extension.issue
    ? req.context.extension.issue.key : null;
  if (!issueKey) return { error: 'No issue in context.' };
  const issue = await fetchIssue(issueKey);
  return triageIssue(issue);
});
export const panelHandler = resolver.getDefinitions();
