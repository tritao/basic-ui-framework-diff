import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function withChrome(executable, gpuMode, run) {
  const profile = await mkdtemp(join(tmpdir(), 'market-benchmark-'));
  const graphics = gpuMode === 'intel-gl'
    ? ['--ozone-platform=x11', '--use-gl=angle', '--use-angle=gl', '--disable-software-rasterizer',
       '--ignore-gpu-blocklist']
    : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
       '--enable-unsafe-webgpu'];
  const chrome = spawn(executable, [
    '--headless', ...graphics,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-extensions', '--remote-debugging-pipe', '--user-data-dir=' + profile,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });

  const pending = new Map();
  const events = new Map();
  let nextId = 0;
  let buffer = '';
  let failure;
  const disconnect = error => {
    failure = error;
    for (const request of pending.values()) request.finish(error);
  };
  chrome.on('error', disconnect);
  chrome.on('exit', (code, signal) => disconnect(new Error(`Chrome exited (${code ?? signal})`)));
  chrome.stdio[3].on('error', disconnect);
  chrome.stdio[4].on('error', disconnect);
  chrome.stdio[4].setEncoding('utf8');
  chrome.stdio[4].on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) !== -1) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id) {
        const error = message.error && new Error(message.error.message);
        pending.get(message.id)?.finish(error, message.result);
      } else {
        for (const listener of events.get(message.method) ?? []) listener(message.params);
      }
    }
  });

  function call(method, params = {}, sessionId) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const finish = (error, result) => {
        pending.delete(id);
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve(result);
      };
      const timeout = setTimeout(() => finish(new Error(`${method} timed out`)), 30000);
      pending.set(id, { finish });
      chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  const on = (method, listener) => {
    if (!events.has(method)) events.set(method, new Set());
    events.get(method).add(listener);
    return () => events.get(method).delete(listener);
  };

  try {
    await run(call, on);
  } finally {
    if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
      const closed = once(chrome, 'exit');
      chrome.kill();
      await closed;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(error => {
      console.error(`Could not remove Chrome profile ${profile}: ${error.message}`);
    });
  }
}
