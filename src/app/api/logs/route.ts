import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get('jobId');

  if (!jobId) {
    return NextResponse.json({ error: 'Job ID is required' }, { status: 400 });
  }

  // Retrieve logs from global store (persists across requests)
  const globalLogStore = (global as any).logStore || {};
  const logs = globalLogStore[jobId] || [];

  return NextResponse.json({ logs });
}
