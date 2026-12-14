import { test } from 'node:test';
import assert from 'node:assert/strict';
import { triageIssue, triageQueue, scanSecrets, formatTriage } from '../src/triage.js';

const NOW = Date.parse('2026-12-14T00:00:00Z');

test('production outage scores critical / Highest', () => {
  const r = triageIssue({
    key: 'PROJ-1',
    summary: 'Site is down for all users after deploy',
    description: 'Steps to reproduce: open the app. Expected: dashboard. Actual: white screen. Chrome 131. Screenshot attached. All users blocked, no workaround.',
    priority: 'Medium', status: 'To Do', created: '2026-12-14T00:00:00Z', updated: '2026-12-14T00:00:00Z',
    assignee: 'Jamie',
  }, NOW);
  assert.equal(r.suggestedPriority, 'Highest');
  assert.ok(r.findings.some((f) => f.rule === 'U01'));
  assert.equal(r.priorityMismatch, true);
  assert.equal(r.readinessScore, 5);
});

test('pasted credential is flagged critical with rotation advice', () => {
  const r = triageIssue({
    key: 'PROJ-2',
    summary: 'API failing, here is my config',
    description: 'It broke. api_key = "sk-live-1234567890abcdef" please help',
    status: 'To Do', created: '2026-12-13T00:00:00Z', updated: '2026-12-13T00:00:00Z',
  }, NOW);
  assert.ok(r.secretsFound.length > 0);
  assert.ok(r.findings.some((f) => f.rule === 'S01' && f.severity === 'critical'));
  assert.match(r.verdict, /rotate/i);
  assert.ok(r.suggestedLabels.includes('secret-exposed'));
});

test('cosmetic typo stays low', () => {
  const r = triageIssue({
    key: 'PROJ-3', summary: 'Typo in tooltip label text',
    description: 'The tooltip says "Recieve" instead of "Receive". Cosmetic alignment issue on the settings page.',
    status: 'To Do', created: '2026-12-10T00:00:00Z', updated: '2026-12-13T00:00:00Z', assignee: 'Jamie',
  }, NOW);
  assert.ok(['Low', 'Lowest'].includes(r.suggestedPriority));
  assert.ok(r.areas.includes('frontend'));
});

test('thin report asks for info', () => {
  const r = triageIssue({
    key: 'PROJ-4', summary: 'Broken', description: 'doesnt work',
    status: 'To Do', created: '2026-12-14T00:00:00Z', updated: '2026-12-14T00:00:00Z',
  }, NOW);
  assert.ok(r.findings.some((f) => f.rule === 'Q01'));
  assert.ok(r.findings.some((f) => f.rule === 'T02')); // unassigned
});

test('stale unassigned issue accumulates score', () => {
  const r = triageIssue({
    key: 'PROJ-5', summary: 'Export is slow, takes 2 minutes',
    description: 'CSV export timeout for the finance team report.',
    status: 'In Progress', created: '2026-11-01T00:00:00Z', updated: '2026-11-20T00:00:00Z',
  }, NOW);
  assert.ok(r.findings.some((f) => f.rule === 'T01'));
  assert.ok(r.staleDays >= 14);
});

test('queue ranks outage above typo', () => {
  const ranked = triageQueue([
    { key: 'A-1', summary: 'Typo in footer', description: 'cosmetic', status: 'To Do' },
    { key: 'A-2', summary: 'Checkout payment failing for customers', description: 'escalation', status: 'To Do' },
  ], NOW);
  assert.equal(ranked[0].key, 'A-2');
});

test('ADF description is flattened', () => {
  const adf = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Production outage, service down' }] }] };
  const r = triageIssue({ key: 'PROJ-6', summary: 'Help', description: adf, status: 'To Do' }, NOW);
  assert.ok(r.findings.some((f) => f.rule === 'U01'));
});

test('scanSecrets finds AWS key, ignores prose', () => {
  assert.deepEqual(scanSecrets('key AKIAIOSFODNN7EXAMPLE here'), ['AWS access key ID']);
  assert.deepEqual(scanSecrets('the password field is broken'), []);
});

test('formatTriage cites rules', () => {
  const r = triageIssue({ key: 'PROJ-7', summary: 'Login crash', description: 'stack trace attached', status: 'To Do' }, NOW);
  const text = formatTriage(r);
  assert.match(text, /PROJ-7/);
  assert.match(text, /U05|U06/);
});
