'use strict';
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const media = require('../lib/media');
const { MediaServer, parseRange } = require('../lib/server');

const h264 = { codec_name: 'h264', pix_fmt: 'yuv420p' };
const plan = (video, audio, container) =>
  media.planPlayback({ video, audio: audio && { codec_name: audio }, container });

test('chooses the cheapest way to play', () => {
  assert.equal(plan(h264, undefined, 'mov,mp4'), 'direct');
  assert.equal(plan(h264, 'mp3', 'mov,mp4'), 'direct');
  assert.equal(plan(h264, 'aac', 'mov,mp4'), 'remux');
  assert.equal(plan(h264, 'mp3', 'matroska,webm'), 'remux');
  assert.equal(plan({ codec_name: 'vp9', pix_fmt: 'yuv420p' }, 'opus', 'matroska,webm'), 'transcode');
  assert.equal(plan({ codec_name: 'h264', pix_fmt: 'yuv422p10le' }, 'aac', 'mov,mp4'), 'transcode');
});

test('parses byte ranges', () => {
  assert.deepEqual(parseRange('bytes=0-', 10), { start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=2-99', 10), { start: 2, end: 9 });
  assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.equal(parseRange('bytes=10-', 10), null);
  assert.equal(parseRange(undefined, 10), undefined);
});

test('serves only registered files, with ranges', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'videohop-'));
  const server = new MediaServer();
  await server.start();
  t.after(() => { server.dispose(); fs.rmSync(dir, { recursive: true }); });
  const file = path.join(dir, 'a.mp4');
  fs.writeFileSync(file, '0123456789');
  const item = server.add(file);
  const part = await fetch(item.url, { headers: { Range: 'bytes=3-5' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 3-5/10');
  assert.equal(await part.text(), '345');
  assert.equal((await fetch(server.origin + '/nope')).status, 404);
  item.dispose();
  assert.equal((await fetch(item.url)).status, 404);
});

const tools = media.findFfmpeg('');
test('converts, reports progress and reuses the cache', { skip: !tools && 'ffmpeg not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'videohop-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const src = path.join(dir, "it's a clip.mkv");
  execFileSync(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=160x120', '-f', 'lavfi', '-i', 'sine=d=2',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
  const info = await media.probe(tools, src);
  const cache = path.join(dir, 'cache');
  let progress = 0;
  const out = await media.convert(tools, info, src, 'remux', cache, { onProgress: (p) => (progress = p) });
  const after = await media.probe(tools, out);
  assert.equal(after.video.codec_name, 'h264');
  assert.equal(after.audio.codec_name, 'mp3');
  assert.ok(progress > 0.9);
  progress = 0;
  assert.equal(await media.convert(tools, info, src, 'remux', cache, { onProgress: (p) => (progress = p) }), out);
  assert.equal(progress, 0);
  assert.deepEqual(fs.readdirSync(cache), [path.basename(out)]);

  const abort = new AbortController();
  abort.abort();
  await assert.rejects(media.convert(tools, info, src, 'transcode', cache, { signal: abort.signal }));
  assert.equal(fs.readdirSync(cache).length, 1);
});
