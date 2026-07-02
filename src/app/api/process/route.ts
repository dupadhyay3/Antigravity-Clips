import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs';
import { getBinariesStatus } from '@/lib/bin-manager';
import { mergeClips } from '@/lib/video-processor';

const PUBLIC_OUTPUT_DIR = path.join(process.cwd(), 'public', 'output');

// Helper to clean up old merged videos (older than 1 hour) to save space
function cleanOldOutputFiles() {
  try {
    if (!fs.existsSync(PUBLIC_OUTPUT_DIR)) return;

    const files = fs.readdirSync(PUBLIC_OUTPUT_DIR);
    const now = Date.now();
    const oneHour = 60 * 60 * 1000;

    for (const file of files) {
      const filePath = path.join(PUBLIC_OUTPUT_DIR, file);
      const stat = fs.statSync(filePath);
      if (now - stat.mtimeMs > oneHour) {
        fs.unlinkSync(filePath);
        console.log(`Cleaned up old output file: ${file}`);
      }
    }
  } catch (e) {
    console.error('Error cleaning old files:', e);
  }
}

export async function POST(request: Request) {
  try {
    const { url, highlights, jobId: providedJobId, padding = 1 } = await request.json();

    if (!url || !highlights || !Array.isArray(highlights) || highlights.length === 0) {
      return NextResponse.json({ error: 'YouTube URL and selected highlights are required' }, { status: 400 });
    }

    // 1. Verify binaries
    const binStatus = await getBinariesStatus();
    if (!binStatus.isReady || !binStatus.ytDlp || !binStatus.ffmpeg) {
      return NextResponse.json(
        { error: 'Binary dependencies are not ready. Please call the /api/setup endpoint.' },
        { status: 500 }
      );
    }

    // Clean up old files in public directory to save storage
    cleanOldOutputFiles();

    const jobId = providedJobId || Math.random().toString(36).substring(2, 9);
    
    // Call the shared mergeClips helper
    const videoUrl = await mergeClips(
      url, 
      highlights, 
      jobId, 
      padding, 
      { ffmpeg: binStatus.ffmpeg!, ytDlp: binStatus.ytDlp! }
    );

    return NextResponse.json({
      success: true,
      videoUrl,
      jobId,
    });

  } catch (error: any) {
    console.error('Processing error:', error);
    return NextResponse.json({ error: error.message || 'Failed to process and merge video' }, { status: 500 });
  }
}
