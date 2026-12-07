import type { SessionMetrics } from './metrics.ts';
import { formatMs } from './metrics.ts';
import type { SessionResult } from './runner.ts';
import type { EngineSupportReport, LanguageCode } from './types.ts';

function mark(status: 'yes' | 'no' | 'unknown'): string {
  return status === 'yes' ? '✅' : status === 'no' ? '❌' : '❔';
}

/** Markdown table: one row per language, columns per engine (input / output). */
export function renderSupportTable(reports: readonly EngineSupportReport[], targets: readonly LanguageCode[], inputs: readonly LanguageCode[]): string {
  const codes = [...new Set([...targets, ...inputs])];
  const header = ['Language', ...reports.map((r) => `${r.engineLabel} input`), ...reports.map((r) => `${r.engineLabel} output`)];
  const rows = codes.map((code) => {
    const cells = [code];
    for (const r of reports) cells.push(mark(r.languages.find((l) => l.code === code)?.asInput ?? 'unknown'));
    for (const r of reports) cells.push(mark(r.languages.find((l) => l.code === code)?.asOutput ?? 'unknown'));
    return cells;
  });
  rows.push(['Source auto-detected', ...reports.map((r) => mark(r.sourceAutoDetect)), ...reports.map(() => '')]);
  rows.push(['Switch language mid-session', ...reports.map((r) => mark(r.midSessionSwitch)), ...reports.map(() => '')]);
  return table(header, rows);
}

export function renderSupportNotes(reports: readonly EngineSupportReport[]): string {
  return reports
    .map((r) => {
      const lines = [`### ${r.engineLabel}`, '', `- Target equals the spoken language: ${r.sameLanguageBehaviour}`];
      for (const l of r.languages) if (l.note) lines.push(`- ${l.code}: ${l.note}`);
      for (const n of r.notes) lines.push(`- ${n}`);
      lines.push(`- Docs: ${r.docsUrls.join(' , ')}`);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function renderMetricsTable(results: readonly SessionResult[]): string {
  const header = ['Engine', 'Target', 'First audio', 'Content lag median', 'Content lag p95', 'Tail lag', 'Drops / reconnects', 'Longest output gap', 'Output audio', 'Detected source', 'Est. $/h'];
  const rows = results.map((r) => {
    const m = r.metrics;
    return [
      r.engineId,
      r.target,
      formatMs(m.timeToFirstAudioMs),
      m.contentLag ? formatMs(m.contentLag.medianMs) : 'n/a',
      m.contentLag ? `${formatMs(m.contentLag.p95Ms)} (n=${String(m.contentLag.samples)})` : 'n/a',
      formatMs(m.tailLagMs),
      `${String(m.drops)} / ${String(m.reconnects)}`,
      m.longestOutputGap ? `${formatMs(m.longestOutputGap.gapMs)} (speaker talking ${(m.longestOutputGap.sourceSpeechFraction * 100).toFixed(0)}%)` : 'n/a',
      `${formatMs(m.outputAudioMs)} for ${formatMs(m.sourceSpeechMs)} of speech`,
      m.languages.length > 0 ? m.languages.map((l) => `${l.code}@${formatMs(l.atSourceMs)}`).join(' → ') : 'not reported',
      `$${r.cost.usdPerHour.toFixed(2)}`,
    ];
  });
  return table(header, rows);
}

export function renderCostDetails(results: readonly SessionResult[]): string {
  return results
    .map((r) => {
      const lines = [`- **${r.engineId} → ${r.target}**: $${r.cost.usdPerHour.toFixed(2)} per hour of source audio`];
      for (const l of r.cost.lines) lines.push(`  - ${l.label}: $${l.usd.toFixed(3)} (${l.detail})`);
      return lines.join('\n');
    })
    .join('\n');
}

export function describeLanguageBehaviour(m: SessionMetrics): string {
  if (m.languages.length === 0) return 'The engine did not report a detected source language.';
  if (m.languageSwitches === 0) return `Detected ${m.languages[0]?.code ?? '?'} throughout; no switch reported.`;
  return `Reported ${String(m.languageSwitches)} switch(es): ${m.languages.map((l) => `${l.code} from ${formatMs(l.atSourceMs)}`).join(', ')}.`;
}

export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const esc = (s: string): string => s.replaceAll('|', '\\|');
  const lines = [`| ${header.map(esc).join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (const r of rows) lines.push(`| ${r.map(esc).join(' | ')} |`);
  return lines.join('\n');
}
