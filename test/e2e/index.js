'use strict';
// Runs inside a real VS Code window and drives the player over the DevTools protocol.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { MediaServer } = require('../../lib/server');

const dir = process.env.VIDEOHOP_CLIPS;
const port = process.env.VIDEOHOP_PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('DevTools connection failed')); });
  let id = 0;
  const pending = new Map();
  const contexts = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context.id);
    if (m.id) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => { pending.set(++id, (m) => resolve(m.result || {})); ws.send(JSON.stringify({ id, method, params })); });
  return { send, contexts, close: () => ws.close() };
}
const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();

async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last && last.ok) return last;
    await sleep(150);
  }
  throw new Error(`${what}: timed out, last state ${JSON.stringify(last)}`);
}

const STATE = `(() => { const v = document.getElementById('video'); if (!v) return null;
  const box = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, b.width]; };
  return { t: v.currentTime, dur: v.duration, w: v.videoWidth, audio: v.webkitAudioDecodedByteCount, paused: v.paused, muted: v.muted,
    vol: v.volume, rate: v.playbackRate, status: document.getElementById('status').hidden ? '' : document.getElementById('status-text').textContent,
    width: innerWidth, height: innerHeight, overflow: document.querySelector('.row').scrollWidth - document.querySelector('.row').clientWidth,
    play: box('play'), seek: box('seek'), mute: box('mute'), speed: box('speed'), fullscreen: box('fullscreen'), menu: !document.getElementById('speed-menu').hidden }; })()`;

/** Finds the frame holding the player and returns its state. */
async function playerState(expression = STATE) {
  for (const target of (await targets()).filter((t) => t.url.startsWith('vscode-webview:'))) {
    const c = await connect(target);
    try {
      await c.send('Runtime.enable');
      for (const contextId of c.contexts) {
        const { result } = await c.send('Runtime.evaluate', { contextId, expression, returnByValue: true });
        if (result && result.value) return result.value;
      }
    } finally { c.close(); }
  }
  return undefined;
}

exports.run = async () => {
  const lines = [];
  const web = new MediaServer();
  let page;
  try {
    page = await connect((await targets()).find((t) => t.type === 'page' && t.url.includes('workbench')));
    // Without these, the window stops receiving clicks once another window covers it.
    await page.send('Page.bringToFront');
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const shot = async (name) => {
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      if (process.env.VIDEOHOP_SHOTS && data) fs.writeFileSync(path.join(process.env.VIDEOHOP_SHOTS, name), Buffer.from(data, 'base64'));
    };
    const click = async (x, y) => {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    };
    const origin = async () => (await page.send('Runtime.evaluate', { returnByValue: true,
      expression: `(() => { const f = [...document.querySelectorAll('iframe.webview')].find((f) => f.getBoundingClientRect().width > 0 && getComputedStyle(f).visibility !== 'hidden'); if (!f) return null; const b = f.getBoundingClientRect(); return [b.x, b.y]; })()` })).result.value;
    const press = async (control) => {
      const [ox, oy] = await origin();
      const [x, y] = (await playerState())[control];
      await click(ox + x, oy + y);
    };
    const closeAll = async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await until('closing', async () => ({ ok: !(await playerState()) }));
    };
    // Chromium only allows autoplay with sound shortly after a click, which opening a file normally is.
    const open = async (command, arg) => {
      await click(400, 12);
      await vscode.commands.executeCommand(command, arg);
    };
    const expectPlaying = async (name) => {
      const loaded = await until(`${name} loading`, async () => {
        const s = await playerState();
        return s && { ...s, ok: s.w > 0 && !s.status };
      });
      await sleep(300);
      if ((await playerState()).paused) {
        lines.push(`   (${name}: autoplay refused, pressing the big play button)`);
        const [ox, oy] = await origin();
        await click(ox + loaded.width / 2, oy + loaded.height / 2);
      }
      return until(name, async () => {
        const s = await playerState();
        return s && { ...s, ok: s.audio > 0 && s.t > 0.4 && !s.paused };
      });
    };

    for (const name of ['old.avi', 'hevc.mov', 'vp9.webm', 'h264.mkv', 'aac.mp4']) {
      const uri = vscode.Uri.file(path.join(dir, name));
      await open('vscode.open', uri);
      const s = await expectPlaying(name);
      lines.push(`ok ${name} plays with picture ${s.w}px and sound (${s.audio} bytes decoded)`);
      if (name !== 'aac.mp4') await closeAll();
    }

    await shot('wide.png');
    await press('play');
    await until('pause button', async () => { const s = await playerState(); return { ...s, ok: s.paused }; });
    await press('seek');
    await until('seek bar', async () => { const s = await playerState(); return { ...s, ok: Math.abs(s.t - s.dur / 2) < 0.5 }; });
    await press('mute');
    await until('mute button', async () => { const s = await playerState(); return { ...s, ok: s.muted }; });
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ']', text: ']' });
    await until('speed key', async () => { const s = await playerState(); return { ...s, ok: s.rate === 1.25 }; });
    await press('speed');
    await until('speed menu', async () => { const s = await playerState(); return { ...s, ok: s.menu }; });
    await sleep(400);
    await shot('speed-menu.png');
    await playerState(`document.querySelector('[data-speed="2"]')?.click() ?? !!document.getElementById('video')`);
    await until('speed choice', async () => { const s = await playerState(); return { ...s, ok: s.rate === 2 && !s.menu }; });
    const toasts = (await page.send('Runtime.evaluate', { returnByValue: true, expression: `document.querySelector('.notifications-toasts')?.innerText || ''` })).result.value;
    assert.ok(!toasts.includes('multiple default editors'), toasts);
    const before = (await playerState()).width;
    await press('fullscreen');
    await until('full screen', async () => { const s = await playerState(); return { ...s, ok: s && s.width > before + 400 }; }, 6000);
    await sleep(500);
    await shot('fullscreen.png');
    await press('fullscreen');
    await until('leaving full screen', async () => { const s = await playerState(); return { ...s, ok: s && s.width <= before + 5 }; });
    await sleep(1500);
    assert.ok(Math.abs((await playerState()).width - before) <= 5, 'layout was not restored');
    lines.push('ok full screen on and off, no editor conflict popup');
    lines.push('ok pause, seek, mute and speed controls');

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const aac = vscode.Uri.file(path.join(dir, 'aac.mp4'));
    await open('vscode.open', aac);
    for (let i = 0; i < 3; i++) await vscode.commands.executeCommand('workbench.action.newGroupRight');
    await sleep(500);
    const narrow = await playerState();
    await shot('narrow.png');
    assert.ok(narrow.overflow <= 0, `controls overflow at ${narrow.width}px by ${narrow.overflow}px`);
    lines.push(`ok controls fit at ${narrow.width}px wide`);
    await vscode.commands.executeCommand('workbench.action.joinAllGroups');
    await closeAll();

    await web.start();
    await open('videohop.openUrl', web.add(path.join(dir, 'aac.mp4')).url);
    await expectPlaying('url');
    lines.push('ok video URL plays');
    lines.push('PASS');
  } catch (err) {
    lines.push('FAIL ' + err.stack);
    throw err;
  } finally {
    page?.close();
    web.dispose();
    fs.writeFileSync(path.join(dir, 'result.txt'), lines.join('\n') + '\n');
  }
};
