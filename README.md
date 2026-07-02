# AI YouTube Gaming Video Highlight Cutter 🎮🎥

A full-stack, local-first Next.js application that accepts a YouTube gaming video URL, uses Google Gemini AI to analyze the audio and detect high-energy gaming highlights (screaming, laughter, action, commentary), extracts those clips in parallel, and merges them instantly using FFmpeg.

---

## How It Works Under the Hood

1. **Auto Binary Setup**: On load, the app automatically checks for and downloads its dependency `yt-dlp` to a local `./bin` directory.
2. **Audio Extraction**: When you paste a URL, the app downloads just the audio stream (low-bitrate to save ~95% bandwidth and time).
3. **Gemini AI Listening**: The audio is uploaded to the Google Gemini File API. Gemini 2.5 Flash analyzes the audio signals for excitement, scream, or humor spikes, returning a structured JSON list of timestamps.
4. **Parallel Video Clipping**: Only the selected timestamps are downloaded in parallel using `yt-dlp`'s section downloader.
5. **Instant FFmpeg Stitching**: The downloaded clips are merged instantly using FFmpeg's concat filter with stream copy (`-c copy`) codecs, preventing any re-encoding quality loss.

---

## How to Get a Google Gemini API Key

To analyze videos with AI, you need a Gemini API Key. It has a generous free tier:

1. Visit **[Google AI Studio](https://aistudio.google.com/)**.
2. Sign in with your Google account.
3. Click the **Get API Key** button in the top left.
4. Click **Create API Key**, select or create a Google Cloud Project, and copy your key.
5. You can configure this key in the application in two ways:
   - **Local Environment**: Create a file named `.env.local` in the root of this project and add `GEMINI_API_KEY=your_key_here`.
   - **Settings Panel**: Open the app in the browser, click the Settings cog icon in the top right, and paste your key (it will be saved securely in your browser's `localStorage`).

---

## Setup & Running the Application

### Prerequisites

- [Node.js](https://nodejs.org/) (v18.0.0 or higher)

### Run the App

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
3. Open **[http://localhost:3000](http://localhost:3000)** in your browser.
