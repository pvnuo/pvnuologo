# All Updates Logo Studio

A mobile-friendly watermark editor and standalone logo compressor for [@pvnuo](https://t.me/pvnuo) and [@coolmocoupdates](https://t.me/coolmocoupdates). The website is in English. No Telegram bot, API keys, database or npm packages are required.

## Start on Windows

1. Extract the entire ZIP. In VS Code, open the **All-Updates-Logo-Studio** folder containing `server.js`.
2. Use Node.js 24, FFmpeg and FFprobe. If they are already available, skip installation. Check with `node -v`, `ffmpeg -version` and `ffprobe -version`. Use a full FFmpeg build with libx264, AAC, libwebp, libvpx and libopus.
3. Double-click **START-WINDOWS.cmd** for CPU mode. For an NVIDIA graphics card, try **START-NVIDIA.cmd**. It tries NVENC for watermark exports and falls back to CPU if encoding fails.
4. The launcher opens [the local studio](http://127.0.0.1:3000). Keep the terminal open. Press Ctrl+C there to stop the app.

If commands are missing, install only the missing tools, then close and reopen VS Code. With Windows Package Manager you can use these commands.

```powershell
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Gyan.FFmpeg -e
```

The launchers also look in a local `bin` folder for ffmpeg.exe and ffprobe.exe. For debugging, press F5 in VS Code with Node and FFmpeg on PATH. You can also run `node server.js` from the extracted project directory. The terminal prints the URL. Always use the same browser, hostname and port for saved settings. Do not open index.html directly.

## Make a Reel

1. Select **Watermark** and **Replace**. Choose an image or an animated logo. A bundled example lets you try the tool immediately.
2. The sample starts at **9:16** with the logo at the upper center. Drag the logo, pull its corners, or use the grid and sliders. Position is a fraction of the available travel so it stays inside different frames. Size is a percentage of frame width, limited by the available height. With keyboard focus on the logo, use arrow keys or Shift + arrows.
3. Keep **Remove background** off for the original. Turn it on for a solid background. Check the selected color, then adjust tolerance. This removes matching colors everywhere, including inside letters. Use a transparent PNG or alpha video if the background is detailed.
4. For video logos choose **Play once**, **Loop audio** or **Mute logo**. The visual loops. The first audio tracks of the video and logo are mixed for the source video’s duration. The preview starts muted. Unmute to listen. A still preview is used for logos the browser cannot decode, while the server renders the uploaded original.
5. Under **Export**, choose **Fast** or **High quality**. Click **Save placement**. This saves the actual logo and settings in IndexedDB in the current browser and turns on automatic start. Reset clears the saved preset. Changes after saving switch back to manual start until you save again.
6. Select **Choose videos** and pick 1 to 20 originals from Files or Photos. On a phone, use the file picker if the photo app converts uploads. You can also drag files from a computer. For manual review, uncheck automatic start, select files and use the eye next to any clip before pressing **Watermark videos**.
7. Download each MP4 or use **ZIP** for up to 20 recent ready files in the active tool. A ZIP only includes files that are ready when you click. Keep the page open until all uploads have finished. **Download before each timer reaches zero.** Early files in a long batch can expire before later files finish.

The sample ratio selector only changes the preview. Uploaded videos take their own frame shape. 1080 × 1920 stays 1080 × 1920. Frame timing is taken from the input, including normal 30 and 60 fps clips. Rotation metadata is applied. Odd dimensions receive one padding pixel where H.264 needs even dimensions. Output is H.264 MP4, 8-bit 4:2:0 for SDR. Watermarking re-encodes the video and can change file size and image quality. HDR is not preserved. The original file on the device is untouched. Source AAC is copied when no audio mix is needed. Other audio is encoded as AAC. Extra audio languages and subtitle tracks are not included in watermark exports.

## Compress and download a logo without a video

1. Open **Compress logo** and choose **Lossless** or **Smaller file**.
2. Click **Choose logos**, select up to 20 logo files, then click **Compress logos**.
3. Select **Download** next to each result or **ZIP** for multiple ready logos. The percentage shown reflects the actual size change.

Lossless repacks supported static PNG files without changing the pixel stream. It can remux compatible MP4 streams without re-encoding and may remove container metadata. For other formats, very large PNGs or results with no savings, the original is returned. Lossless cannot guarantee savings on previously compressed files.

Smaller file can produce WebP for stills, MP4 for opaque video, or VP9 WebM with alpha for supported transparent animation. It may alter picture or sound quality. WebM playback support varies by device. The original is returned if the new version is larger. Compression does not apply the watermark or remove a background.

## Formats and limits

- Videos can be MP4, MOV, M4V, WebM, AVI or MKV with a supported video codec. Default video file limit is 512 MiB.
- Logos can be PNG, JPG, static WebP, GIF or a supported video. Default logo limit is 100 MiB. Use PNG for transparent stills and VP9 WebM or a compatible alpha MOV for transparent video. Animated WebP, APNG and platform-specific HEVC alpha are not supported.
- Up to 180 seconds per clip, 120 fps, 9 megapixels per video frame and 24 megapixels for stills. Browser playback and server decoding can differ. Use MP4 with H.264/AAC for the broadest preview support.
- Presets are per device and browser profile. Browser storage can be unavailable in private sessions. Clearing site data removes the preset and the cookie used to retrieve recent results.

## Deploy on Railway

1. Create a GitHub repository with the **contents** of the project folder at the root. Keep the Dockerfile, railway.json, package.json, server.js, public, lib and licenses together. No secrets are included.
2. In Railway, create a project from that GitHub repository and deploy one service. If the folder itself is nested, set the service root directory to the folder containing Dockerfile. The image installs FFmpeg and starts the Node server. No custom start command is necessary.
3. In the service settings, open Networking and generate a domain. Open the generated HTTPS address and check `/health`. A healthy server returns `{"ok":true}`.
4. Start with one service replica. Test a 10-second Reel, an animated logo and a multi-user batch before sharing. Check CPU, memory and temporary storage during the largest planned workload. Adjust the settings below and redeploy as needed.

Railway references: [Dockerfiles](https://docs.railway.com/builds/dockerfiles), [Public networking](https://docs.railway.com/networking/public-networking), [Configuration as code](https://docs.railway.com/config-as-code/reference).

## Resource settings

Set variables in the hosting dashboard or the shell before running the server. No .env loader is needed.

| Variable | Default | Purpose |
| --- | --- | --- |
| PORT | 3000 | Uses the port supplied by the host |
| HOST | 0.0.0.0 | The Windows launchers use 127.0.0.1 |
| WORKERS | 2 | Parallel media tasks. Use 1 for a small CPU or memory allocation |
| FFMPEG_THREADS | 3 | Threads for an encoder or decoder |
| QUEUE_LIMIT | 80 | Shared active job ceiling |
| MAX_VIDEO_MB | 512 | Maximum bytes per video in MiB |
| MAX_LOGO_MB | 100 | Maximum bytes per logo in MiB |
| TEMP_BUDGET_MB | 4096 | Soft budget across input and output files in MiB |
| FREE_SPACE_MB | 256 | Free disk space reserve in MiB |
| TEMP_ROOT | OS temporary directory | Parent folder for temporary media |
| USE_NVENC | 0 | Set to 1 only on an NVIDIA host with compatible FFmpeg and drivers |
| FFMPEG_PATH / FFPROBE_PATH | System PATH | Optional executable paths |

A fair queue rotates between browser sessions. Each browser uploads at most two files simultaneously and holds back new uploads while several jobs are in flight. Logos are reused within a batch. The server cleans inputs after processing. Results expire independently 15 minutes after each is ready. An active download can finish before physical deletion. Unused temporary logo copies expire after 15 minutes. ZIP downloads stream without staging a second archive on disk. Low storage may delay or reject uploads. Download and delete finished files to reclaim space. Fit the budget to the actual host disk and leave room for work in progress.

Session ownership and jobs are in memory. Files are on that instance’s temporary disk. A restart or redeploy invalidates pending downloads. Multiple replicas would require shared job state, queue and storage. This build is intended for one instance serving multiple visitors. An open URL allows anyone with the link to spend processing resources. Use an access gateway or rate limits if the audience grows. Run with current FFmpeg updates. Speed depends on upload bandwidth, content, CPU/GPU and simultaneous demand.

## Test the project

Run these commands in the extracted folder. No package installation is needed.

```console
node --test test/studio.test.js
npm run check
```

The tests create synthetic media in a temporary folder. They check audio mixing, color removal, repeated sound, placement, session separation, downloads, ZIP generation, invalid inputs, video duration, concurrent batches, accelerated expiry, mobile playback ranges, 60 fps, PNG pixel equality and transparent video with sound. The production timer is 15 minutes. When unzip is available, setting CHECK_ZIP=1 also checks archive integrity.

The artwork, sample files and fonts are local. See the licenses folder for DM Sans, Manrope and Lucide license notices.
