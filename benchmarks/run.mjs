import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { withChrome } from './chrome.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'benchmarks/results' },
    chrome: { type: 'string', default: 'google-chrome' },
    gpu: { type: 'string', default: 'swiftshader' },
    'idle-ms': { type: 'string', default: '12500' },
    screenshots: { type: 'boolean' },
    trace: { type: 'boolean' },
  },
});
if (!['swiftshader', 'intel-gl'].includes(values.gpu)) throw new Error('Use --gpu swiftshader or intel-gl');
const manifest = JSON.parse(await readFile(new URL('demos.json', import.meta.url), 'utf8'));
const demos = positionals.length
  ? positionals.map(id => {
      const demo = manifest.demos.find(entry => entry.id === id);
      if (!demo) throw new Error(`Unknown demo: ${id}`);
      return demo;
    })
  : manifest.demos;

const viewport = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
const idleMs = Number(values['idle-ms']);
if (!Number.isSafeInteger(idleMs) || idleMs < 1000 || idleMs > 60000) {
  throw new Error('--idle-ms must be an integer from 1000 to 60000');
}
const workload = { events: 24, wheelDelta: 84, spacingMs: 50, settleMs: 350, trials: 3, idleMs };
const report = {
  startedAt: new Date().toISOString(),
  machine: { cpu: cpus()[0]?.model, platform: platform(), release: release() },
  gpuMode: values.gpu, viewport, workload, results: [],
};

await mkdir(values.out, { recursive: true });
execFileSync('convert', ['-version']);
const destination = join(values.out, 'results.json');
for (const demo of demos) {
  const result = { ...demo };
  report.results.push(result);
  try {
    await withChrome(values.chrome, values.gpu, (call, on) => measureDemo(result, call, on));
    const verified = result.scroll.filter(trial => trial.moved && !trial.vanishedPids.length).length;
    console.log(`${demo.id}: catalog ready in ${result.readyMs.toFixed(1)} ms, ${verified}/${workload.trials} scroll trials verified`);
  } catch (error) {
    result.error = error.message;
    console.error(`${demo.id}: ${error.message}`);
    process.exitCode = 1;
  }
  await writeFile(destination, JSON.stringify(report, null, 2) + '\n');
}

function pixels(image, region) {
  return execFileSync('convert', ['png:-', '-crop', region, '+repage', '-colorspace', 'sRGB', '-depth', '8', 'rgb:-'], { input: image });
}

function hasCatalog(image, marker) {
  const rgb = pixels(image, marker);
  let green = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    if (rgb[i] > 130 && rgb[i + 1] > 185 && rgb[i + 2] < 175 && rgb[i + 1] > rgb[i]) green++;
  }
  return green > rgb.length / 6;
}

function changedFraction(before, after) {
  let changed = 0;
  for (let i = 0; i < before.length; i += 3) {
    const difference = Math.abs(before[i] - after[i]) +
      Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]);
    if (difference > 60) changed++;
  }
  return changed / (before.length / 3);
}

async function measureDemo(result, call, on) {
  const { readyMarker, readyTimeoutMs, scrollRegion, wheelPoint } = { ...manifest.defaults, ...result };
  const { targetInfos } = await call('Target.getTargets');
  const targetId = targetInfos.find(target => target.type === 'page').targetId;
  async function attach(id) {
    const { sessionId } = await call('Target.attachToTarget', { targetId: id, flatten: true });
    return (method, params) => call(method, params, sessionId);
  }
  const page = await attach(targetId);
  const evaluate = async expression => {
    const response = await page('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    return response.result.value;
  };
  const screenshot = async () => Buffer.from((await page('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  const save = async (label, image) => {
    if (values.screenshots) await writeFile(join(values.out, `${result.id}-${label}.png`), image);
  };
  await page('Page.enable');
  await page('Emulation.setDeviceMetricsOverride', viewport);
  result.browser = await call('Browser.getVersion');

  const start = performance.now();
  const navigation = await page('Page.navigate', { url: result.url });
  if (navigation.errorText) throw new Error(navigation.errorText);
  let catalog;
  let lastImage;
  while (performance.now() - start < readyTimeoutMs) {
    const observationStart = performance.now() - start;
    const image = await screenshot().catch(error => {
      if (!error.message.includes('active page')) throw error;
      return null;
    });
    if (image) lastImage = image;
    if (image && hasCatalog(image, readyMarker)) {
      result.readyMs = performance.now() - start;
      result.readySampleStartedMs = observationStart;
      catalog = image;
      break;
    }
    if (image) result.lastUnreadyMs = observationStart;
    await sleep(175);
  }
  const { gpu } = await call('SystemInfo.getInfo');
  result.gpu = { renderer: gpu.auxAttributes?.glRenderer, features: gpu.featureStatus };
  if (values.gpu === 'swiftshader' && !/SwiftShader/i.test(result.gpu.renderer ?? '')) {
    throw new Error(`Unexpected software GPU renderer: ${result.gpu.renderer}`);
  }
  if (values.gpu === 'intel-gl' && !/Intel/i.test(result.gpu.renderer ?? '')) {
    throw new Error(`Expected Intel graphics, received ${result.gpu.renderer}`);
  }

  if (!catalog) {
    if (lastImage) await save('not-ready', lastImage);
    throw new Error(`Catalog marker did not appear within ${readyTimeoutMs / 1000} s`);
  }
  await save('catalog', catalog);

  const snapshot = async () => (await call('SystemInfo.getProcessInfo')).processInfo;
  async function cpuWindow(work) {
    const before = new Map((await snapshot()).map(process => [process.id, process]));
    const begin = performance.now();
    const details = await work();
    const elapsedMs = performance.now() - begin;
    const after = await snapshot();
    const byProcess = {};
    for (const { id, type, cpuTime } of after) {
      byProcess[type] = (byProcess[type] ?? 0) + Math.max(0, cpuTime - (before.get(id)?.cpuTime ?? 0)) * 1000;
      before.delete(id);
    }
    const cpuMs = Object.values(byProcess).reduce((sum, time) => sum + time, 0);
    const vanishedProcesses = [...before.values()].map(({ id, type }) => ({ id, type }));
    return { elapsedMs, cpuMs, byProcess, vanishedPids: [...before.keys()], vanishedProcesses, ...details };
  }
  async function idleWindows(expected) {
    const windows = [];
    const maxWindows = expected === 'hidden' ? 5 : 3;
    for (let trial = 0; trial < maxWindows; trial++) {
      const window = await cpuWindow(async () => {
        const startState = await evaluate('document.visibilityState');
        await sleep(workload.idleMs);
        const endState = await evaluate('document.visibilityState');
        return { startState, endState, valid: startState === expected && endState === expected };
      });
      windows.push(window);
      // Chrome can retire spare processes after changing tab visibility.
      if (trial >= 1 && window.valid && !window.vanishedPids.length) break;
    }
    return windows;
  }

  await sleep(1500);
  result.visibleIdle = await idleWindows('visible');
  const { targetId: blank } = await call('Target.createTarget', { url: 'about:blank' });
  const other = await attach(blank);
  await other('Page.bringToFront');
  await sleep(2500);
  result.hiddenIdle = await idleWindows('hidden');
  await call('Target.closeTarget', { targetId: blank });
  await page('Page.bringToFront');
  await page('Input.dispatchMouseEvent', { type: 'mouseMoved', ...wheelPoint });
  await sleep(500);

  async function wheelBurst() {
    const begin = performance.now();
    for (let index = 0; index < workload.events; index++) {
      await sleep(Math.max(0, begin + index * workload.spacingMs - performance.now()));
      await page('Input.dispatchMouseEvent', {
        type: 'mouseWheel', ...wheelPoint, deltaX: 0, deltaY: workload.wheelDelta,
      });
    }
  }

  result.scroll = [];
  let verified = 0;
  for (let trial = 1; trial <= workload.trials + 1 && verified < workload.trials; trial++) {
    const before = await screenshot();
    const measurement = await cpuWindow(async () => {
      const probe = await page('Runtime.evaluate', {
        expression: `(() => {
          const probe = { active: true, frames: [] };
          function tick(time) {
            if (!probe.active) return;
            probe.frames.push(time);
            requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
          return probe;
        })()`,
        objectGroup: 'market-benchmark',
      });
      try {
        await wheelBurst();
        const { result: frames } = await page('Runtime.callFunctionOn', {
          objectId: probe.result.objectId,
          functionDeclaration: 'function() { this.active = false; return this.frames; }',
          returnByValue: true,
        });
        await sleep(workload.settleMs);
        return { gaps: frames.value.slice(1).map((time, index) => time - frames.value[index]) };
      } finally {
        await page('Runtime.releaseObjectGroup', { objectGroup: 'market-benchmark' });
      }
    });
    const after = await screenshot();
    const changed = changedFraction(pixels(before, scrollRegion), pixels(after, scrollRegion));
    const moved = changed >= 0.02;
    result.scroll.push({ ...measurement, changedFraction: changed, moved });
    if (moved && !measurement.vanishedPids.length) verified++;
    await save(`scroll-${trial}-before`, before);
    await save(`scroll-${trial}-after`, after);
  }

  if (values.trace) {
    const events = [];
    const stopCollecting = on('Tracing.dataCollected', ({ value }) => { for (const event of value) events.push(event); });
    let stopWaiting;
    const completed = new Promise(resolve => { stopWaiting = on('Tracing.tracingComplete', resolve); });
    try {
      await call('Tracing.start', { categories: 'devtools.timeline,gpu', transferMode: 'ReportEvents' });
      try {
        await wheelBurst();
        await sleep(workload.settleMs);
      } finally {
        await call('Tracing.end');
      }
      const timeout = new AbortController();
      try {
        await Promise.race([completed, sleep(30000, null, { signal: timeout.signal }).then(() => {
          throw new Error('Trace did not finish');
        })]);
      } finally {
        timeout.abort();
      }
      await writeFile(join(values.out, `${result.id}-scroll-trace.json`), JSON.stringify({ traceEvents: events }));
    } finally {
      stopCollecting();
      stopWaiting();
    }
  }

  // Read the AX tree after the timed workload because enabling accessibility can affect browser work.
  const { nodes } = await page('Accessibility.getFullAXTree');
  const controls = nodes.filter(node => !node.ignored &&
    ['button', 'link', 'textbox', 'searchbox', 'checkbox', 'combobox', 'spinbutton', 'slider', 'switch', 'radio']
      .includes(node.role?.value));
  result.accessibility = {
    controls: controls.length,
    namedControls: controls.filter(node => node.name?.value?.trim()).length,
    searchExposed: controls.some(node => ['textbox', 'searchbox'].includes(node.role?.value)),
  };
}
