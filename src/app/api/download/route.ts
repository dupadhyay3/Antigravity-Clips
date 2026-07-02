import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs';

const PUBLIC_OUTPUT_DIR = path.join(process.cwd(), 'public', 'output');

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const filename = searchParams.get('file');

    if (!filename) {
      return NextResponse.json({ error: 'Filename is required' }, { status: 400 });
    }

    // Security check: prevent directory traversal
    const safeFilename = path.basename(filename);
    const filePath = path.join(PUBLIC_OUTPUT_DIR, safeFilename);

    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ error: 'File not found' }, { status: 404 });
    }

    const fileBuffer = fs.readFileSync(filePath);
    const fileStats = fs.statSync(filePath);

    // Create a response with the file buffer and headers to force download
    const response = new NextResponse(fileBuffer);
    
    response.headers.set('Content-Type', 'video/mp4');
    response.headers.set('Content-Disposition', `attachment; filename="${safeFilename}"`);
    response.headers.set('Content-Length', fileStats.size.toString());

    return response;
  } catch (error: any) {
    console.error('Download error:', error);
    return NextResponse.json({ error: 'Failed to download file' }, { status: 500 });
  }
}
