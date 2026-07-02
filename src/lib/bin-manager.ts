import path from 'path';
import fs from 'fs';
import https from 'https';
import { execSync } from 'child_process';

const BIN_DIR = path.join(process.cwd(), 'bin');

export interface BinaryStatus {
  ffmpeg: string | null;
  ytDlp: string | null;
  isReady: boolean;
  error?: string;
}

// Helper to handle redirects during downloading
function downloadWithRedirects(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = (targetUrl: string) => {
      https.get(targetUrl, (response) => {
        if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          // Handle redirect
          request(response.headers.location);
          return;
        }

        if (response.statusCode !== 200) {
          reject(new Error(`Failed to download: Status Code ${response.statusCode}`));
          return;
        }

        const file = fs.createWriteStream(destPath);
        response.pipe(file);

        file.on('finish', () => {
          file.close();
          resolve();
        });

        file.on('error', (err) => {
          file.close();
          if (fs.existsSync(destPath)) {
            try { fs.unlinkSync(destPath); } catch (e) {}
          }
          reject(err);
        });
      }).on('error', (err) => {
        reject(err);
      });
    };

    request(url);
  });
}

export async function getBinariesStatus(): Promise<BinaryStatus> {
  let ffmpegPath: string | null = null;
  let ytDlpPath: string | null = null;

  const isWindows = process.platform === 'win32';
  const ffmpegFilename = isWindows ? 'ffmpeg.exe' : 'ffmpeg';
  const manualFfmpegPath = path.join(process.cwd(), 'node_modules', 'ffmpeg-static', ffmpegFilename);

  // 1. Try to find ffmpeg
  // Check manual path first to bypass Next.js bundling issues
  if (fs.existsSync(manualFfmpegPath)) {
    ffmpegPath = manualFfmpegPath;
  } else {
    try {
      const ffmpegStatic = require('ffmpeg-static');
      if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
        ffmpegPath = ffmpegStatic;
      }
    } catch (e) {
      // Ignore and try system fallback
    }
  }

  // System fallback for ffmpeg
  if (!ffmpegPath) {
    try {
      execSync('ffmpeg -version', { stdio: 'ignore', timeout: 5000 });
      ffmpegPath = 'ffmpeg'; // Use global ffmpeg
    } catch (e) {
      // Not installed globally or timed out (Windows Store shim)
    }
  }

  // 2. Check for yt-dlp
  const ytDlpFilename = isWindows ? 'yt-dlp.exe' : 'yt-dlp';
  const localYtDlp = path.join(BIN_DIR, ytDlpFilename);

  if (fs.existsSync(localYtDlp)) {
    ytDlpPath = localYtDlp;
  } else {
    // Check if installed globally
    try {
      execSync('yt-dlp --version', { stdio: 'ignore', timeout: 5000 });
      ytDlpPath = 'yt-dlp'; // Use global yt-dlp
    } catch (e) {
      // Not installed globally or timed out (Windows Store shim)
    }
  }

  return {
    ffmpeg: ffmpegPath,
    ytDlp: ytDlpPath,
    isReady: ffmpegPath !== null && ytDlpPath !== null,
  };
}

export async function ensureBinaries(): Promise<BinaryStatus> {
  // Ensure bin directory exists
  if (!fs.existsSync(BIN_DIR)) {
    fs.mkdirSync(BIN_DIR, { recursive: true });
  }

  const status = await getBinariesStatus();
  if (status.isReady) {
    return status;
  }

  // Download yt-dlp if missing
  if (!status.ytDlp) {
    const isWindows = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    
    let downloadUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
    if (isWindows) {
      downloadUrl += '.exe';
    } else if (isMac) {
      downloadUrl += '_macos';
    }

    const ytDlpFilename = isWindows ? 'yt-dlp.exe' : 'yt-dlp';
    const localYtDlp = path.join(BIN_DIR, ytDlpFilename);

    console.log(`Downloading yt-dlp from ${downloadUrl}...`);
    try {
      await downloadWithRedirects(downloadUrl, localYtDlp);
      
      // Make executable on unix systems
      if (!isWindows) {
        fs.chmodSync(localYtDlp, 0o755);
      }
      
      status.ytDlp = localYtDlp;
      console.log(`[BinManager] Successfully downloaded yt-dlp to ${localYtDlp}`);
    } catch (error: any) {
      console.error('Failed to download yt-dlp:', error);
      status.error = `Failed to download yt-dlp: ${error.message}`;
    }
  }

  status.isReady = status.ffmpeg !== null && status.ytDlp !== null;
  return status;
}
