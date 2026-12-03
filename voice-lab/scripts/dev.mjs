import {spawn} from 'node:child_process';
import {createVoiceScanner} from './voice-catalog.mjs';
import {refreshVoices} from './discover-voices.mjs';

// Polling also works for copied folders and network-mounted workspaces on Windows/Linux/macOS.
const scan = createVoiceScanner();
await refreshVoices(scan);
const child = spawn(process.platform === 'win32' ? 'vinext.cmd' : 'vinext', ['dev', ...process.argv.slice(2)], {stdio: 'inherit', shell: process.platform === 'win32'});
let stopped = false, timer;
async function tick() {
  try { await refreshVoices(scan); } catch (error) { console.error('[voices]', error.message); }
  if (!stopped) timer = setTimeout(tick, 2000);
}
timer = setTimeout(tick, 2000);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopped = true; clearTimeout(timer); child.kill(signal); });
child.on('error', error => { stopped = true; clearTimeout(timer); console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { stopped = true; clearTimeout(timer); process.exitCode = code ?? 0; });
