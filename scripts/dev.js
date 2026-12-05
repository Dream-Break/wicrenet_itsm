const { spawn } = require('node:child_process');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const procs = [
  { name: 'SERVER', color: '\x1b[36m', args: ['--prefix', 'server', 'run', 'start'] },
  { name: 'CONSOLE', color: '\x1b[34m', args: ['--prefix', 'apps/console', 'run', 'dev'] },
  { name: 'PORTAL', color: '\x1b[32m', args: ['--prefix', 'apps/portal', 'run', 'dev'] },
];

const children = [];
const reset = '\x1b[0m';

for (const p of procs) {
  const child = spawn(npmCmd, p.args, {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
  children.push(child);

  const prefixLine = (chunk, isErr = false) => {
    const lines = chunk.toString().split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      const out = `${p.color}[${p.name}]${reset} ${line}\n`;
      (isErr ? process.stderr : process.stdout).write(out);
    }
  };
  child.stdout.on('data', (c) => prefixLine(c, false));
  child.stderr.on('data', (c) => prefixLine(c, true));
  child.on('exit', (code) => {
    process.stdout.write(`${p.color}[${p.name}]${reset} exited with code ${code}\n`);
  });
}

function shutdown() {
  for (const c of children) {
    try { c.kill(); } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
