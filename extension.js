'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const media = require('./lib/media');
const { MediaServer } = require('./lib/server');

const VIEW_TYPE = 'videohop.player';
const POSITIONS_KEY = 'positions';
const MAX_POSITIONS = 200;
const EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ogv'];

async function activate(context) {
  const cacheDir = path.join(context.globalStorageUri.fsPath, 'converted');
  const server = new MediaServer();
  await server.start();
  context.subscriptions.push(server);
  media.pruneCache(cacheDir).catch((err) => console.error('VideoHop: cache cleanup failed', err));

  function savePosition(input, time) {
    const { [input]: _old, ...rest } = context.globalState.get(POSITIONS_KEY, {});
    const entries = Object.entries(rest).slice(-(MAX_POSITIONS - 1));
    if (time > 0) entries.push([input, time]);
    return context.globalState.update(POSITIONS_KEY, Object.fromEntries(entries));
  }

  /** Shows `input` (absolute path or http(s) URL) in a webview panel. */
  async function play(panel, input) {
    const abort = new AbortController();
    const config = vscode.workspace.getConfiguration('videohop');
    let served;
    let info;
    let mode;
    let tools;

    const post = (message) => {
      if (!abort.signal.aborted) panel.webview.postMessage(message);
    };
    const load = async (source) => {
      served?.dispose();
      served = undefined;
      let url = source;
      if (!media.isUrl(source)) {
        served = server.add(source);
        url = (await vscode.env.asExternalUri(vscode.Uri.parse(served.url))).toString(true);
      }
      post({
        type: 'load',
        url,
        time: context.globalState.get(POSITIONS_KEY, {})[input] || 0,
        autoplay: config.get('autoplay'),
      });
    };
    const convertAndLoad = async () => {
      const label = mode === 'remux' ? 'Preparing sound' : 'Converting video';
      post({ type: 'status', text: `${label}...` });
      const file = await media.convert(tools, info, input, mode, cacheDir, {
        signal: abort.signal,
        onProgress: (p) => post({ type: 'status', text: `${label}... ${Math.round(p * 100)}%`, progress: p }),
      });
      if (!abort.signal.aborted) await load(file);
    };
    const guard = async (work) => {
      try {
        await work();
      } catch (err) {
        if (!abort.signal.aborted) post({ type: 'error', text: `Cannot play this video. ${err.message}` });
      }
    };
    const begin = async () => {
      tools = media.findFfmpeg(config.get('ffmpegPath'));
      if (!tools) {
        mode = 'direct';
        post({ type: 'notice', text: 'ffmpeg was not found, so many videos will have no sound. Install it (brew install ffmpeg) and reopen the video.' });
        return load(input);
      }
      post({ type: 'status', text: 'Opening...' });
      info = await media.probe(tools, input, abort.signal);
      mode = media.planPlayback(info);
      return mode === 'direct' ? load(input) : convertAndLoad();
    };
    // The browser refused the file: fall back to a full conversion once.
    const recover = async (reason) => {
      if (!tools || mode === 'transcode') throw new Error(reason || 'The format is not supported.');
      mode = 'transcode';
      return convertAndLoad();
    };

    panel.webview.onDidReceiveMessage((message) => {
      if (message.type === 'ready') guard(begin);
      else if (message.type === 'failed') guard(() => recover(message.reason));
      else if (message.type === 'position') savePosition(input, message.time);
      // Webviews cannot go full screen themselves; Zen Mode fills the screen with the editor.
      else if (message.type === 'fullscreen') vscode.commands.executeCommand('workbench.action.toggleZenMode');
      else if (message.type === 'fillWidth') {
        const centered = vscode.workspace.getConfiguration('zenMode').get('centerLayout');
        if (centered && vscode.window.tabGroups.all.length === 1) {
          vscode.commands.executeCommand('workbench.action.toggleCenteredLayout');
        }
      }
    });
    panel.onDidDispose(() => {
      abort.abort();
      served?.dispose();
    });

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
    };
    const origin = await vscode.env.asExternalUri(vscode.Uri.parse(server.origin));
    panel.webview.html = html(panel.webview, context.extensionUri, `${origin.scheme}://${origin.authority}`);
  }

  function openUrl(url) {
    const name = path.posix.basename(new URL(url).pathname) || 'Video';
    const panel = vscode.window.createWebviewPanel('videohop.url', name, vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    return play(panel, url);
  }

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      VIEW_TYPE,
      {
        openCustomDocument: (uri) => ({ uri, dispose() {} }),
        resolveCustomEditor: (document, panel) => {
          if (document.uri.scheme !== 'file') {
            panel.webview.html = '<p>VideoHop can only play videos saved on disk.</p>';
            return;
          }
          return play(panel, document.uri.fsPath);
        },
      },
      { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }
    ),
    vscode.commands.registerCommand('videohop.openFile', async () => {
      const picked = await vscode.window.showOpenDialog({ filters: { Videos: EXTENSIONS }, openLabel: 'Play' });
      if (picked) await vscode.commands.executeCommand('vscode.openWith', picked[0], VIEW_TYPE);
    }),
    vscode.commands.registerCommand('videohop.openToSide', (uri) =>
      vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, vscode.ViewColumn.Beside)
    ),
    vscode.commands.registerCommand('videohop.openUrl', async (given) => {
      const url =
        given ||
        (await vscode.window.showInputBox({
          prompt: 'Direct link to a video file or .m3u8 playlist',
          placeHolder: 'https://example.com/video.mp4',
          validateInput: (v) => (media.isUrl(v.trim()) && URL.canParse(v.trim()) ? undefined : 'Enter an http or https link'),
        }));
      if (url) await openUrl(url.trim());
    }),
    vscode.commands.registerCommand('videohop.clearCache', async () => {
      await media.pruneCache(cacheDir, 0);
      vscode.window.showInformationMessage('VideoHop: converted videos deleted.');
    })
  );
}

function html(webview, extensionUri, serverOrigin) {
  const asset = (name) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', name));
  const nonce = crypto.randomBytes(16).toString('hex');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src ${serverOrigin} https: http:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${asset('player.css')}">
<title>VideoHop</title>
</head>
<body>
${fs.readFileSync(path.join(extensionUri.fsPath, 'media', 'player.html'), 'utf8')}
<script nonce="${nonce}" src="${asset('player.js')}"></script>
</body>
</html>`;
}

module.exports = { activate };
