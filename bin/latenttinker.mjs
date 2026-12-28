#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { startServer } from '../scripts/serve.mjs';

function printHelp() {
  console.log(`LatentTinker — a tiny JEPA world-model lab in your browser

Usage:
  npx latenttinker [options]
  npm start

Options:
  --port <n>     port to use (default: 4173; tries following ports if busy)
  --host <host>  interface to bind (default: 127.0.0.1)
  --no-open      do not open a browser automatically
  -h, --help     show this message
  -v, --version  print the version

The page is static. No data leaves your machine.
`);
}

function parseArgs(argv) {
  const out = { port: 4173, host: '127.0.0.1', open: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-open') out.open = false;
    else if (arg === '-h' || arg === '--help') out.help = true;
    else if (arg === '-v' || arg === '--version') out.version = true;
    else if (arg === '--port') out.port = Number(argv[++i]);
    else if (arg.startsWith('--port=')) out.port = Number(arg.split('=')[1]);
    else if (arg === '--host') out.host = argv[++i];
    else if (arg.startsWith('--host=')) out.host = arg.split('=')[1];
    else if (arg === '--') break;
  }
  return out;
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin'
    ? ['open', [url]]
    : process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch (error) {
    // Headless machines simply keep the printed URL.
  }
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  printHelp();
  process.exit(0);
}
if (args.version) {
  console.log('0.1.0');
  process.exit(0);
}
if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) {
  console.error('latenttinker: --port needs an integer between 1 and 65535');
  process.exit(2);
}

let started;
let lastError;
for (let attempt = 0; attempt < 20; attempt++) {
  try {
    started = await startServer({ port: args.port + attempt, host: args.host });
    break;
  } catch (error) {
    lastError = error;
    if (error && error.code !== 'EADDRINUSE') break;
  }
}
if (!started) {
  console.error(`latenttinker: could not start a server${lastError ? ` (${lastError.code || lastError.message})` : ''}`);
  process.exit(1);
}

console.log('');
console.log('  LatentTinker is running');
console.log(`  ${started.url}`);
console.log('  Press Ctrl+C to stop.');
console.log('');
if (args.open) openBrowser(started.url);

const shutdown = () => {
  started.server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
