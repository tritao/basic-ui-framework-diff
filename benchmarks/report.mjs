import { readFile } from 'node:fs/promises';

const file = process.argv[2] ?? 'benchmarks/results/results.json';
const run = JSON.parse(await readFile(file, 'utf8'));
const round = value => value == null ? '—' : value.toFixed(1);
const sorted = values => [...values].sort((a, b) => a - b);
function median(values) {
  const ordered = sorted(values);
  if (!ordered.length) return null;
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function idleRate(windows) {
  const window = windows?.at(-1);
  return window?.valid && !window.vanishedPids.length ? window.cpuMs * 60000 / window.elapsedMs : null;
}

function metrics(result) {
  const scroll = (result.scroll ?? []).filter(trial => trial.moved && !trial.vanishedPids.length);
  const gaps = sorted(scroll.flatMap(trial => trial.gaps));
  return {
    ...result,
    verified: scroll.length,
    visible: idleRate(result.visibleIdle),
    hidden: idleRate(result.hiddenIdle),
    scrollCpu: median(scroll.map(trial => trial.cpuMs)),
    p95: gaps.length ? gaps[Math.ceil(gaps.length * 0.95) - 1] : null,
    longGaps: gaps.length ? 100 * gaps.filter(gap => gap > 25).length / gaps.length : null,
  };
}

const weights = { longGaps: 4, scrollCpu: 3, readyMs: 2, visible: 1 };
const results = run.results.map(metrics);
console.log('# Market benchmark');
console.log(`\n${run.startedAt} · ${run.machine.cpu} · ${run.gpuMode}`);
console.log(`\n${run.workload.events} wheel events per burst · ${run.workload.idleMs} ms per idle window`);
for (const context of new Set(results.filter(result => result.gpu).map(result =>
  `${result.browser.product} · ${result.gpu.renderer}`))) console.log(`\n${context}`);

for (const renderer of new Set(results.map(result => result.renderer))) {
  const group = results.filter(result => result.renderer === renderer);
  const eligible = group.filter(result => !result.error && result.verified === run.workload.trials &&
    Object.keys(weights).every(key => Number.isFinite(result[key])));
  for (const result of eligible) {
    result.score = Object.entries(weights).reduce((sum, [key, weight]) => {
      const ahead = eligible.filter(other => other[key] < result[key]).length;
      return sum + weight * (ahead + 1);
    }, 0) / 10;
  }
  group.sort((a, b) => (a.score ?? Infinity) - (b.score ?? Infinity) || a.label.localeCompare(b.label));

  console.log(`\n## ${renderer}\n`);
  console.log('| Rank | Demo | Catalog ready (ms) | Visible idle CPU (ms/min) | Hidden idle CPU (ms/min) | Scroll CPU (ms/burst) | rAF gap p95 (ms) | Gaps >25 ms (%) | Verified bursts |');
  console.log('|---:|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const result of group) {
    const rank = result.score == null ? '—' : eligible.filter(other => other.score < result.score).length + 1;
    console.log(`| ${rank} | ${result.label} | ${round(result.readyMs)} | ${round(result.visible)} | ${round(result.hidden)} | ${round(result.scrollCpu)} | ${round(result.p95)} | ${round(result.longGaps)} | ${result.verified}/${run.workload.trials} |`);
  }
}

console.log('\n## Default accessibility tree\n');
console.log('| Demo | Named controls | Controls exposed | Named controls (%) | Search field exposed |');
console.log('|---|---:|---:|---:|---|');
for (const { label, accessibility } of results) {
  if (!accessibility) continue;
  console.log(`| ${label} | ${accessibility.namedControls} | ${accessibility.controls} | ${round(accessibility.controls ? 100 * accessibility.namedControls / accessibility.controls : null)} | ${accessibility.searchExposed ? 'Yes' : 'No'} |`);
}
const incompleteIdle = results.flatMap(result => [
  ['visible', result.visibleIdle, result.visible],
  ['hidden', result.hiddenIdle, result.hidden],
].filter(([, windows, rate]) => windows?.length && rate == null).map(([label, windows]) => {
  const settled = windows.slice(1);
  const causes = new Set(settled.flatMap(window => {
    const reasons = [];
    if (!window.valid) reasons.push(`unexpected tab visibility (${window.startState} → ${window.endState})`);
    if (window.vanishedPids.length) {
      const types = [...new Set(window.vanishedProcesses?.map(process => process.type))];
      reasons.push(types.length ? `Chrome process exited (${types.join(', ')})` : 'Chrome process exited');
    }
    return reasons;
  }));
  return `- ${result.label} — ${label} idle CPU unavailable after ${settled.length} settled samples (${[...causes].join(', ') || 'no complete sample'}).`;
}));
if (incompleteIdle.length) {
  console.log('\n## Incomplete idle measurements\n');
  for (const note of incompleteIdle) console.log(note);
}

const failures = results.filter(result => result.error);
if (failures.length) {
  console.log('\n## Run errors\n');
  for (const result of failures) console.log(`- ${result.label} — ${result.error.replaceAll('\n', ' ')}`);
}
