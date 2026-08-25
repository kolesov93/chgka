import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import { compareSummaries } from './metrics.mjs';

function usage() {
  return 'Usage: npm run benchmark:compare -- <reference.json> <current.json>';
}

function format(value) {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

async function loadReport(file) {
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  if (parsed.schema_version !== 1 || !parsed.profiles) {
    throw new Error(`${file}: неизвестная схема performance report`);
  }
  return parsed;
}

async function main() {
  const [referencePath, currentPath, extra] = process.argv.slice(2);
  if (!referencePath || !currentPath || extra) throw new Error(usage());
  const [reference, current] = await Promise.all([
    loadReport(referencePath),
    loadReport(currentPath),
  ]);
  const profiles = Object.keys(reference.profiles)
    .filter((profile) => current.profiles[profile]);
  if (profiles.length === 0) throw new Error('В отчётах нет общих profiles');

  console.log(`# Performance comparison`);
  console.log(``);
  console.log(`Reference: ${path.resolve(referencePath)} (${reference.revision})`);
  console.log(`Current: ${path.resolve(currentPath)} (${current.revision})`);
  for (const profile of profiles) {
    console.log(`\n## ${profile}\n`);
    console.log('| Metric | Reference | Current | Raw delta | Improvement |');
    console.log('|---|---:|---:|---:|---:|');
    const rows = compareSummaries(
      reference.profiles[profile].median,
      current.profiles[profile].median,
    );
    for (const row of rows) {
      console.log(
        `| ${row.metric} | ${format(row.reference)} | ${format(row.current)} `
        + `| ${formatPercent(row.delta_percent)} | ${formatPercent(row.improvement_percent)} |`,
      );
    }
  }
}

main().catch((error) => {
  console.error(`Performance comparison failed: ${error.message}`);
  process.exitCode = 1;
});
