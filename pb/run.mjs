import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const isWindows = process.platform === 'win32';
const binaryName = isWindows ? 'pocketbase.exe' : 'pocketbase';
const binaryPath = join(__dirname, binaryName);

if (!existsSync(binaryPath)) {
  console.error(
    `PocketBase binary not found at: ${binaryPath}\n` +
      `Download the ${process.platform} (${process.arch}) release from https://pocketbase.io/docs/ and place "${binaryName}" in pb/.`
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const child = spawn(binaryPath, args, {
  stdio: 'inherit',
  shell: false,
});

child.on('error', (err) => {
  console.error(`Failed to start PocketBase: ${err.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
