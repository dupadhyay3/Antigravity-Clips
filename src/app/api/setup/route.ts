import { NextResponse } from 'next/server';
import { getBinariesStatus, ensureBinaries } from '@/lib/bin-manager';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = await getBinariesStatus();
    const hasApiKey = !!process.env.GEMINI_API_KEY;
    
    // Start download in background if not ready, without blocking the request
    if (!status.isReady) {
      console.log('Binaries are not ready. Triggering background download...');
      ensureBinaries().catch((err) => {
        console.error('Background binary download failed:', err);
      });
    }
    
    return NextResponse.json({ ...status, hasApiKey });
  } catch (error: any) {
    return NextResponse.json(
      { isReady: false, error: error.message || 'Unknown error occurred during setup', hasApiKey: !!process.env.GEMINI_API_KEY },
      { status: 500 }
    );
  }
}
