import { NextResponse } from 'next/server';
import { getJobLogs } from '@/lib/log-manager';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get('jobId');

  if (!jobId) {
    return NextResponse.json({ error: 'Job ID is required' }, { status: 400 });
  }

  const logs = getJobLogs(jobId);

  return NextResponse.json({ logs });
}
