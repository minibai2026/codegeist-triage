import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Text, Heading, Stack, Badge, Lozenge, Spinner, SectionMessage,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const severityAppearance = {
  critical: 'removed',
  high: 'inprogress',
  medium: 'moved',
  low: 'default',
  info: 'default',
};

const App = () => {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getTriage')
      .then(setResult)
      .catch((e) => setError(String(e && e.message ? e.message : e)));
  }, []);

  if (error) {
    return (
      <SectionMessage appearance="error" title="Triage Copilot could not load">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!result) return <Spinner label="Scoring this issue…" />;
  if (result.error) return <Text>{result.error}</Text>;

  return (
    <Stack space="space.150">
      <Heading as="h3">
        Score {result.score} · Suggested priority {result.suggestedPriority}
        {result.priorityMismatch ? ` (current: ${result.currentPriority})` : ''}
      </Heading>
      <Text>{result.verdict}</Text>
      {result.secretsFound.length > 0 && (
        <SectionMessage appearance="error" title="Credential exposed in issue text">
          <Text>
            Detected: {result.secretsFound.join(', ')}. Rotate it now and scrub
            the issue history — triage comes second.
          </Text>
        </SectionMessage>
      )}
      {result.suggestedLabels.length > 0 && (
        <Stack space="space.050">
          <Text>Suggested labels</Text>
          <Stack space="space.050" shouldWrap>
            {result.suggestedLabels.map((label) => (
              <Badge key={label}>{label}</Badge>
            ))}
          </Stack>
        </Stack>
      )}
      {result.findings.length > 0 && (
        <Stack space="space.100">
          <Text>Why — rules that fired</Text>
          {result.findings.map((f) => (
            <Stack key={f.rule} space="space.050">
              <Lozenge appearance={severityAppearance[f.severity] || 'default'}>
                {f.rule} · {f.severity}
              </Lozenge>
              <Text>{f.message}</Text>
            </Stack>
          ))}
        </Stack>
      )}
      <Stack space="space.050">
        <Text>Report readiness {result.readinessScore}/5</Text>
        {result.readiness.map((r) => (
          <Text key={r.key}>{r.present ? '✓' : '✗'} {r.label}</Text>
        ))}
      </Stack>
      <Text>
        Ask Rovo's Triage Copilot to apply this verdict, or rank the whole
        backlog from chat.
      </Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
