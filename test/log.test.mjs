import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('output, errors, stops are logged; login values are not', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'yoto-log-'));
  const run = (code, stop) => new Promise((done) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e',
      `import {startLog} from ${JSON.stringify(path.resolve(import.meta.dirname, '../log.mjs'))}; startLog(${JSON.stringify(root)}, 'yoto test'); ${code}`]);
    if (stop) p.stdout.once('data', () => p.kill('SIGINT'));
    p.on('close', done);
  });
  try {
    assert.equal(await run(`console.log('hei\\nПривет'); console.log('https://x/?code=SECRET1&state=SECRET2'); throw new Error('boom')`), 1);
    assert.equal(await run(`console.log('waiting'); setInterval(()=>{}, 1000)`, true), 130);
    const log = await readFile(path.join(root, 'logs', 'yoto.log'), 'utf8');
    for (const s of ['START yoto test', 'INFO  hei', 'INFO  Привет', 'ERROR Error: boom', 'exit code 1', 'SIGINT']) assert.ok(log.includes(s), s);
    assert.ok(!log.includes('SECRET'));
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
