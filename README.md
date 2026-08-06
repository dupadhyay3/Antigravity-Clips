# AI YouTube Gaming Video Highlight Cutter 🎮🎥

A local-first Next.js application that transforms long YouTube gaming videos into concise highlight reels using AI-powered audio analysis and FFmpeg-based video processing.

This repository includes the frontend UI, backend API routes, and video processing logic needed to detect exciting moments, cut clips, merge them, and serve a downloadable result.

---

## Project Overview

This app is built for gamers, streamers, and video editors who want to automatically generate highlight compilations from YouTube content.

It uses:

- **Google Gemini AI** via `@google/genai` to analyze audio and identify highlight-worthy timestamps
- **`ffmpeg-static`** to extract and merge video clips locally
- **`yt-dlp`** for YouTube video download and segment handling
- **Next.js 16 + React 19** for the web UI and API endpoints
- **Tailwind CSS** (via PostCSS plugin) for styling

---

## How It Works

1. **Enter a YouTube URL** in the web UI.
2. The app fetches video metadata and prepares the processing job.
3. It downloads the video audio and uploads it to Gemini for analysis.
4. Gemini returns a list of timestamps for exciting or notable moments.
5. The server downloads the source video and extracts each highlight segment using FFmpeg.
6. Selected clips are concatenated into a single MP4 file with zero-quality-loss stream copy.
7. The final highlight reel is saved to `public/output/` and made available for download.

---

## Features

- AI-driven highlight detection
- YouTube video support via `yt-dlp`
- Local FFmpeg clip extraction and concat merging
- Real-time job progress and logs
- Configurable clip padding and maximum number of highlights
- Automatic binary setup for required tools

---

## Installation

### Prerequisites

- Node.js v18 or newer

### Install dependencies

```bash
npm install
```

### Run the app

```bash
npm run dev
```

Then open `http://localhost:3000` in your browser.

---

## Configuration

### Google Gemini API Key

To enable AI analysis, add a Gemini API key.

#### Option 1: `.env.local`

Create a `.env.local` file in the repository root:

```env
GEMINI_API_KEY=your_key_here
```

#### Option 2: Browser settings

Open the app in the browser and paste your Gemini key into the settings panel. The app stores it locally in browser storage.

---

## Usage

1. Start the app with `npm run dev`.
2. Open `http://localhost:3000`.
3. Paste a YouTube gaming video URL into the input field.
4. Adjust settings such as clip padding and maximum highlights.
5. Submit the job and monitor progress in the log panel.
6. Download the finished highlight reel from the output section.

---

## Directory Layout

- `src/app/page.tsx`: main React UI and job management
- `src/app/api/analyze/route.ts`: AI analysis API endpoint
- `src/app/api/process/route.ts`: video clip extraction and merge endpoint
- `src/app/api/logs/route.ts`: real-time log polling endpoint
- `src/app/api/download/route.ts`: output delivery endpoint
- `src/lib/video-processor.ts`: FFmpeg clip extraction and merge logic
- `bin/`: local binaries used by the app
- `public/output/`: final merged highlight video files

---

## Output

Merged highlight videos are written to:

```text
public/output/<jobId>_highlight.mp4
```

You can download the result from the browser once processing completes.

---

## Notes

- `ffmpeg-static` bundles FFmpeg, so no system FFmpeg install is required.
- `yt-dlp` is downloaded automatically at runtime and stored under `bin/`.
- The app is designed for local development and processing; it does not depend on external hosting for video manipulation.

---

## Dependencies

- `next` 16.2.6
- `react` 19.2.4
- `react-dom` 19.2.4
- `@google/genai` ^2.6.0
- `ffmpeg-static` ^5.3.0
- `lucide-react` ^1.16.0

## Dev Dependencies

- `typescript` ^5
- `eslint` ^9
- `eslint-config-next` 16.2.6
- `tailwindcss` ^4
- `@tailwindcss/postcss` ^4

---

## License

This project is configured as a private repository and intended for experimentation and local development.
