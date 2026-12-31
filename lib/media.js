'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Measured in VS Code 1.151 on macOS: only 8-bit H.264 in MP4/MOV gives a picture, and
// only MP3 or FLAC gives sound. AAC and Opus play silently, HEVC, VP9 and AV1 have no
// picture, and WebM and MKV do not open at all.
const AUDIO_OK = new Set(['mp3', 'flac']);
const PIX_OK = new Set(['yuv420p', 'yuvj420p']);
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const isUrl = (input) => /^https?:\/\//i.test(input);

function findFfmpeg(configured) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const candidates = configured
    ? [configured]
    : [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
        .filter(Boolean)
        .map((dir) => path.join(dir, 'ffmpeg' + exe));
  for (const ffmpeg of candidates) {
    const ffprobe = path.join(path.dirname(ffmpeg), 'ffprobe' + exe);
    if (fs.existsSync(ffmpeg) && fs.existsSync(ffprobe)) return { ffmpeg, ffprobe };
  }
  return undefined;
}

// ffmpeg prints a cascade of errors; the first is the cause. Drops its "[mov @ 0x...]" prefix.
const firstLine = (text) => text.trim().split('\n')[0].replace(/^(\[[^\]]*\]\s*)+/, '');

function run(cmd, args, { signal, onStdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (onStdout ? onStdout(d) : (out += d)));
    child.stderr.setEncoding('utf8').on('data', (d) => (err = (err + d).slice(-4000)));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(firstLine(err) || `${path.basename(cmd)} exited with code ${code}`))
    );
  });
}

// Restricting protocols stops a crafted local file from making ffmpeg use the network.
const inputArgs = (input) =>
  isUrl(input)
    ? ['-protocol_whitelist', 'http,https,tcp,tls,crypto', '-i', input]
    : ['-protocol_whitelist', 'file', '-i', 'file:' + input];

async function probe(tools, input, signal) {
  const json = await run(
    tools.ffprobe,
    ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', ...inputArgs(input)],
    { signal }
  );
  const { streams = [], format = {} } = JSON.parse(json);
  const video = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  if (!video) throw new Error('This file has no video track.');
  return {
    video,
    audio: streams.find((s) => s.codec_type === 'audio'),
    container: format.format_name || '',
    duration: Number(format.duration) || 0,
  };
}

/** 'direct' = play as is, 'remux' = keep picture and convert sound, 'transcode' = convert both. */
function planPlayback({ video, audio, container }) {
  if (video.codec_name !== 'h264' || !PIX_OK.has(video.pix_fmt)) return 'transcode';
  const soundOk = !audio || AUDIO_OK.has(audio.codec_name);
  return soundOk && container.includes('mp4') ? 'direct' : 'remux';
}

// Apple's hardware encoder is several times faster than libx264.
const H264_ENCODER =
  process.platform === 'darwin' && process.arch === 'arm64'
    ? ['-c:v', 'h264_videotoolbox', '-q:v', '65']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];

function convertArgs(info, input, mode, output) {
  const picture =
    mode === 'remux'
      ? ['-c:v', 'copy']
      : [...H264_ENCODER, '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'];
  const sound = info.audio
    ? ['-map', `0:${info.audio.index}`, '-c:a', 'libmp3lame', '-q:a', '2', '-ac', '2']
    : [];
  return ['-y', '-nostdin', '-v', 'error', '-progress', 'pipe:1', ...inputArgs(input),
    '-map', `0:${info.video.index}`, ...picture, ...sound,
    '-movflags', '+faststart', '-f', 'mp4', output];
}

async function cacheKey(input, mode) {
  let id = input;
  if (!isUrl(input)) {
    const st = await fs.promises.stat(input);
    id += `|${st.size}|${st.mtimeMs}`;
  }
  return crypto.createHash('sha256').update(`${id}|${mode}`).digest('hex').slice(0, 32);
}

/** Converts into cacheDir and returns the path, reusing an earlier result if the source is unchanged. */
async function convert(tools, info, input, mode, cacheDir, { signal, onProgress } = {}) {
  if (!info.duration && isUrl(input)) throw new Error('Live streams are not supported.');
  await fs.promises.mkdir(cacheDir, { recursive: true });
  const output = path.join(cacheDir, `${await cacheKey(input, mode)}.mp4`);
  if (fs.existsSync(output)) {
    const now = new Date();
    await fs.promises.utimes(output, now, now);
    return output;
  }
  const partial = `${output}.${crypto.randomBytes(4).toString('hex')}.part`;
  try {
    await run(tools.ffmpeg, convertArgs(info, input, mode, partial), {
      signal,
      onStdout: (text) => {
        const times = [...text.matchAll(/out_time_us=(\d+)/g)];
        if (times.length && info.duration && onProgress) {
          onProgress(Math.min(1, Number(times[times.length - 1][1]) / 1e6 / info.duration));
        }
      },
    });
    await fs.promises.rename(partial, output);
    return output;
  } finally {
    await fs.promises.rm(partial, { force: true });
  }
}

async function pruneCache(cacheDir, maxAge = CACHE_MAX_AGE_MS) {
  const names = await fs.promises.readdir(cacheDir).catch(() => []);
  for (const name of names) {
    const file = path.join(cacheDir, name);
    const st = await fs.promises.stat(file).catch(() => undefined);
    if (st && Date.now() - st.mtimeMs >= maxAge) await fs.promises.rm(file, { force: true });
  }
}

module.exports = { isUrl, findFfmpeg, probe, planPlayback, convert, pruneCache };
