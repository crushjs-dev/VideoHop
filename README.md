# VideoHop

Plays videos inside VS Code, with sound. Click a video in the Explorer to open it.

![A sunset video playing in a VS Code tab, with the player controls below it](screenshots/player.png)

Plays MP4, M4V, MOV, WebM, MKV, AVI, WMV, FLV, MPG, 3GP and OGV.

## Screenshots

Watch next to your code with **Play Video to the Side**:

![A code file on the left and the video playing on the right](screenshots/side.png)

Change the speed from 0.25x to 3x:

![The speed menu open above the player controls](screenshots/speed.png)

## ffmpeg

VS Code itself can only play H.264 video with MP3 or FLAC sound, so most videos would be silent or blank.
VideoHop uses [ffmpeg](https://ffmpeg.org) to convert them when needed: `brew install ffmpeg`.
Often only the sound needs converting, which is quick. Other formats are converted in full before they play.

Your original files are never changed. Converted copies are deleted after 7 days without use,
or straight away with **VideoHop: Clear Converted Video Cache**.

## Commands

- **VideoHop: Open Video File...**
- **VideoHop: Open Video URL...** plays a direct link to a video file or `.m3u8` playlist (not YouTube pages or live streams)
- **Play Video to the Side** in the Explorer's right-click menu

## Keys

| Key | Action |
| --- | --- |
| Space or K | Play / pause |
| J / L | Back / forward 10 seconds |
| Left / Right | Back / forward 5 seconds |
| Up / Down | Volume |
| M | Mute |
| [ / ] | Slower / faster |
| R | Repeat |
| P | Picture in Picture |
| F or double-click | Full screen (VS Code Zen Mode) |

## Development

`npm test` runs the quick tests, `npm run test:e2e` plays clips in a temporary VS Code window (macOS), and `npm run package` builds the `.vsix`.
