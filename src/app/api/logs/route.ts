import { NextResponse } from 'next/server';
import { getJobLogsSince } from '@/lib/log-manager';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get('jobId');

  if (!jobId) {
    return NextResponse.json({ error: 'Job ID is required' }, { status: 400 });
  }

  // `since` lets clients poll incrementally and only receive new logs
  const since = parseInt(searchParams.get('since') ?? '0', 10) || 0;
  const { logs, lastSeq } = getJobLogsSince(jobId, since);

  return NextResponse.json({ logs, lastSeq });
}
