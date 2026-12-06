# Jem All Converter

A responsive installable web app (PWA) for video and audio conversion using FFmpeg.wasm. Conversion takes place in the browser; media files are not uploaded to an application server.

## Features
- Extract audio from video and convert to MP3, WAV, M4A, AAC, FLAC or OGG.
- Convert video to MP4, WEBM or MOV.
- Batch queue, progress, stop-after-current-file, downloads and sharing.
- MP3 size controls: small-size mode targets about 3 MB, custom target size (MB), or manual bitrate/quality selection. The app estimates an MP3 bitrate from media duration; exact size is not guaranteed because bitrate has practical limits and codec/container overhead varies.
- Smaller-file video mode.
- Local conversion history, responsive UI and PWA install metadata.

## Run locally
Requirements: Node.js 18 or newer.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. For a production build:

```bash
npm run build
npm run preview
```

## Deploy
Import this folder/repository into Vercel or Netlify. Build command: `npm run build`. Output directory: `dist`.

## Important technical notes
- The FFmpeg core is bundled into the site build through the `@ffmpeg/core` dependency. The first online visit must load the app and its conversion engine.
- Use **Prepare for offline use** once while online. The service worker then caches the local app chunks and FFmpeg JavaScript/WASM assets on that device. After this setup, conversion can work offline in the same installed browser/PWA.
- The app processes files locally in the browser; selected media is not uploaded to an application server.
- Large files can exceed available browser memory, especially on iPhone. Start with shorter clips if conversion fails.
- Codec/container support depends on the FFmpeg core build and the input codecs. This is a browser app, not a substitute for a native desktop FFmpeg installation.
- Offline availability is per browser/device. Clear site data or uninstalling the PWA can remove cached assets; open online and prepare offline again.
- Do not close or refresh the tab during conversion.
