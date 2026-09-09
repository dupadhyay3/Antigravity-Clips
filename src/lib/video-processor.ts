import path from 'path';
import fs from 'fs';
import { runBinary } from '@/lib/cmd-runner';
import { logJob } from '@/lib/log-manager';
import { mapWithConcurrency } from '@/lib/concurrency';

const TEMP_DIR = path.join(process.cwd(), 'temp');
const PUBLIC_OUTPUT_DIR = path.join(process.cwd(), 'public', 'output');

const EXTRACT_PRECISE = false; // Keyframe stream copy (instant, zero quality loss). Set true only for frame-perfect cuts (slow, re-encodes)
const EXTRACTION_CONCURRENCY = 4; // number of clips to cut in parallel

export async function mergeClips(
  url: string,
  highlights: Array<{ start: number; end: number; title: string }>,
  jobId: string,
  padding: number,
  binStatus: { ffmpeg: string; ytDlp: string }
): Promise<string> {
  const localClipFiles: string[] = [];
  let manifestPath = '';
  const fullVideoPath = path.join(TEMP_DIR, `${jobId}_full.mp4`);

  // Setup directories
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
  if (!fs.existsSync(PUBLIC_OUTPUT_DIR)) {
    fs.mkdirSync(PUBLIC_OUTPUT_DIR, { recursive: true });
  }

  const outputFilename = `${jobId}_highlight.mp4`;
  const finalOutputPath = path.join(PUBLIC_OUTPUT_DIR, outputFilename);

  const paddedRanges = highlights.map((h) => ({
    start: Math.max(0, h.start - padding),
    end: Math.max(h.start - padding + 1, h.end + padding),
  }));

  // ── Primary path: download ONLY the needed ranges directly via yt-dlp ──
  //    Avoids downloading the entire full-length video, saving bandwidth & time.
  try {
    logJob(jobId, `Downloading ${highlights.length} selected ranges directly (skipping full-video download)...`);

    const sectionArgs = paddedRanges.flatMap((r) => [
      '--download-sections',
      `*${Math.floor(r.start)}-${Math.ceil(r.end)}`,
    ]);

    await runBinary(binStatus.ytDlp, [
      '-f', 'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best[ext=mp4]/best',
      '--ffmpeg-location', binStatus.ffmpeg,
      '--no-playlist',
      '--js-runtimes', 'node',
      ...sectionArgs,
      '-o', finalOutputPath,
      url,
    ]);

    if (fs.existsSync(finalOutputPath) && fs.statSync(finalOutputPath).size > 0) {
      logJob(jobId, `Merged highlight compilation ready at /output/${outputFilename}`);
      return `/output/${outputFilename}`;
    }
    throw new Error('Range download produced no output file');
  } catch (err) {
    logJob(jobId, `Range download failed (${err instanceof Error ? err.message : err}). Falling back to full-video download...`);
  }

  // ── Fallback path: full video + parallel clip extraction + concat ──
  try {
    logJob(jobId, `Downloading full video in up to 1080p HD format...`);

    // Download full video once (efficiently and bypassing throttling) at up to 1080p
    let videoDownloaded = false;
    const primaryVideoArgs = [
      '-f', 'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best[ext=mp4]/best',
      '--ffmpeg-location', binStatus.ffmpeg,
      '-o', fullVideoPath,
      '--no-playlist',
      '--js-runtimes', 'node',
      url,
    ];

    try {
      await runBinary(binStatus.ytDlp, primaryVideoArgs);
      if (fs.existsSync(fullVideoPath) && fs.statSync(fullVideoPath).size > 0) {
        videoDownloaded = true;
      }
    } catch (err) {
      logJob(jobId, `Primary video format failed, trying fallback...`);
    }

    if (!videoDownloaded) {
      logJob(jobId, `Fallback: trying any available video format...`);
      const fallbackVideoArgs = [
        '-f', 'bestvideo+bestaudio/best',
        '--ffmpeg-location', binStatus.ffmpeg,
        '-o', fullVideoPath,
        '--no-playlist',
        '--js-runtimes', 'node',
        url,
      ];
      await runBinary(binStatus.ytDlp, fallbackVideoArgs);
    }

    if (!fs.existsSync(fullVideoPath) || fs.statSync(fullVideoPath).size === 0) {
      throw new Error(`Failed to download full source video for highlights compilation`);
    }

    const fileSizeMB = (fs.statSync(fullVideoPath).size / 1024 / 1024).toFixed(2);
    logJob(jobId, `Source video downloaded successfully (${fileSizeMB} MB). Extracting clips with keyframe-accurate re-encoding...`);

    // Extract segments in parallel using keyframe-accurate stream copy (NO quality loss)
    const clipPaths = await mapWithConcurrency(
      highlights,
      EXTRACTION_CONCURRENCY,
      async (highlight, index) => {
        const rawStart = Math.max(0, highlight.start - padding);
        const rawEnd = highlight.end + padding;
        const duration = rawEnd - rawStart;

        const clipPath = path.join(TEMP_DIR, `${jobId}_clip_${index}.mp4`);
        localClipFiles.push(clipPath);

        logJob(jobId, `Clipping segment ${index + 1}/${highlights.length}: "${highlight.title}" (${rawStart.toFixed(3)}s to ${rawEnd.toFixed(3)}s)`);
        logJob(jobId, `  Extraction mode: ${EXTRACT_PRECISE ? 'Frame-accurate re-encode (libx264 CRF 18)' : 'Keyframe stream copy (instant)'}`);

        if (EXTRACT_PRECISE) {
          // Frame-accurate re-encode (preserves quality with high bitrate)
          await runBinary(binStatus.ffmpeg, [
            '-y',
            '-ss', rawStart.toFixed(3),
            '-t', duration.toFixed(3),
            '-i', fullVideoPath,
            '-c:v', 'libx264',
            '-crf', '18',
            '-preset', 'medium',
            '-c:a', 'aac',
            '-b:a', '192k',
            clipPath,
          ]);
        } else {
          // Keyframe-accurate stream copy (instant, zero quality loss)
          // -avoid_negative_ts make_zero fixes timestamp issues for concat
          await runBinary(binStatus.ffmpeg, [
            '-y',
            '-ss', rawStart.toFixed(3),
            '-t', duration.toFixed(3),
            '-i', fullVideoPath,
            '-c', 'copy',
            '-avoid_negative_ts', 'make_zero',
            clipPath,
          ]);
        }

        if (!fs.existsSync(clipPath)) {
          throw new Error(`Failed to extract clip segment ${index + 1}`);
        }
        return clipPath;
      }
    );

    logJob(jobId, `All clips successfully cut. Creating concatenation manifest...`);

    // Create FFmpeg concat manifest (ordered by clip sequence)
    manifestPath = path.join(TEMP_DIR, `${jobId}_manifest.txt`);
    const manifestLines = clipPaths.map((clipFile) => {
      const normalizedPath = clipFile.replace(/\\/g, '/');
      return `file '${normalizedPath}'`;
    });

    fs.writeFileSync(manifestPath, manifestLines.join('\n'));

    logJob(jobId, `Stitching all highlight segments together using FFmpeg concat...`);
    await runBinary(binStatus.ffmpeg, [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', manifestPath,
      '-c', 'copy',
      finalOutputPath,
    ]);

    if (!fs.existsSync(finalOutputPath)) {
      throw new Error('Merge completed but output file was not found');
    }

    logJob(jobId, `Merged highlight compilation ready at /output/${outputFilename}`);
    return `/output/${outputFilename}`;

  } finally {
    // Cleanup temporary full video
    if (fullVideoPath && fs.existsSync(fullVideoPath)) {
      try {
        fs.unlinkSync(fullVideoPath);
        logJob(jobId, `Cleaned up local source video storage.`);
      } catch (e) {
        console.error(`Failed to delete temporary full video ${fullVideoPath}:`, e);
      }
    }

    // Cleanup temporary clips and manifest
    for (const clipFile of localClipFiles) {
      if (fs.existsSync(clipFile)) {
        try {
          fs.unlinkSync(clipFile);
        } catch (e) {
          console.error(`Failed to delete temporary clip ${clipFile}:`, e);
        }
      }
    }

    if (manifestPath && fs.existsSync(manifestPath)) {
      try {
        fs.unlinkSync(manifestPath);
      } catch (e) {
        console.error('Failed to delete manifest file:', e);
      }
    }
  }
}
