'use client';

import React, { useState, useEffect, useRef } from 'react';
import { 
  Settings, Play, Pause, Trash2, Check, Download, 
  Video, Loader, ArrowRight, CheckCircle2, 
  AlertTriangle, RefreshCw, X, Sliders, Scissors, Save
} from 'lucide-react';

const Youtube = (props: React.SVGProps<SVGSVGElement>) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    {...props}
  >
    <path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17" />
    <polygon points="10 15 15 12 10 9" fill="currentColor" />
  </svg>
);

interface Highlight {
  start: number;
  end: number;
  title: string;
  reason: string;
  type?: 'clutch' | 'multikill' | 'movement' | 'funny' | 'hype' | 'battle' | 'skill' | 'other';
  selected?: boolean;
}

interface VideoMetadata {
  title: string;
  duration: number;
  thumbnail: string;
  channel: string;
}

const determineProgressFromLogs = (logs: string[], isMergeOrAutoMerge: boolean) => {
  if (!logs || logs.length === 0) return { step: 'fetching_meta', progress: 5 };

  const hasLog = (phrase: string) => logs.some(l => l.toLowerCase().includes(phrase.toLowerCase()));

  // 1. Check for final states
  if (hasLog('Stitch and merge completed') || hasLog('Merged highlight compilation ready')) {
    return { step: 'completed', progress: 100 };
  }

  // 2. Check for stitching / merging
  if (hasLog('Stitching all highlight segments') || hasLog('concat')) {
    return { step: 'merging_video', progress: 95 };
  }

  // 3. Check for individual clip downloading / processing
  const clippingLog = [...logs].reverse().find(l => l.toLowerCase().includes('clipping segment'));
  if (clippingLog) {
    const match = clippingLog.match(/clipping segment (\d+)\/(\d+)/i);
    if (match) {
      const current = parseInt(match[1], 10);
      const total = parseInt(match[2], 10);
      const percent = 70 + Math.floor((current / total) * 20); // 70% to 90%
      return { step: 'processing_clips', progress: percent };
    }
    return { step: 'processing_clips', progress: 80 };
  }

  if (hasLog('Source video downloaded successfully') || hasLog('All clips successfully cut')) {
    return { step: 'processing_clips', progress: 70 };
  }

  if (hasLog('Downloading full video in 480p')) {
    return { step: 'processing_clips', progress: 65 };
  }

  if (hasLog('Analysis complete') || hasLog('Successfully parsed') || hasLog('Auto-Merge active')) {
    return { step: 'processing_clips', progress: 60 };
  }

  // 4. Gemini Audio Analysis
  if (hasLog('Sending audio analysis request') || hasLog('Gemini analysis finished') || hasLog('gemini-3.5-flash') || hasLog('gemini-2.5-flash')) {
    return { step: 'ai_analyzing', progress: 50 };
  }

  if (hasLog('Waiting for Gemini media processor') || hasLog('Audio file status is PROCESSING')) {
    return { step: 'ai_analyzing', progress: 45 };
  }

  if (hasLog('Uploading audio track to Google Gemini') || hasLog('File uploaded to Gemini successfully')) {
    return { step: 'uploading_gemini', progress: 35 };
  }

  if (hasLog('Audio download finished')) {
    return { step: 'uploading_gemini', progress: 30 };
  }

  // 5. Downloading Audio
  if (hasLog('Downloading audio track')) {
    return { step: 'downloading_audio', progress: 15 };
  }

  // 6. Fetching Metadata
  if (hasLog('Fetching video metadata') || hasLog('Starting analysis job')) {
    return { step: 'fetching_meta', progress: 10 };
  }

  if (isMergeOrAutoMerge && (hasLog('Starting highlights merging') || hasLog('Downloading full video'))) {
    return { step: 'processing_clips', progress: 65 };
  }

  return { step: 'fetching_meta', progress: 5 };
};

export default function Dashboard() {
  // Binary Setup State
  const [binStatus, setBinStatus] = useState<{ ffmpeg: string | null; ytDlp: string | null; isReady: boolean; error?: string } | null>(null);
  const [isCheckingBins, setIsCheckingBins] = useState(true);

  // App Settings
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [clipPadding, setClipPadding] = useState(1);
  const [maxClips, setMaxClips] = useState(15);
  const [gameMode, setGameMode] = useState<'fps' | 'battle_royale' | 'casual'>('fps');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Form & Workflow States
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [autoMerge, setAutoMerge] = useState(false);
  const [statusStep, setStatusStep] = useState<'idle' | 'fetching_meta' | 'downloading_audio' | 'uploading_gemini' | 'ai_analyzing' | 'done_analysis' | 'processing_clips' | 'merging_video' | 'completed' | 'error'>('idle');
  const [progressPercent, setProgressPercent] = useState(0);
  const [statusError, setStatusError] = useState('');
  const [jobLogs, setJobLogs] = useState<string[]>([]);

  // Results State
  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [activePreviewClip, setActivePreviewClip] = useState<Highlight | null>(null);
  const [jobId, setJobId] = useState('');
  const [mergedVideoUrl, setMergedVideoUrl] = useState('');

  // Editing Clip States
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editStart, setEditStart] = useState(0);
  const [editEnd, setEditEnd] = useState(0);

  // Refs for polling and log window auto-scroll
  const loadingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pollingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const logTerminalEndRef = useRef<HTMLDivElement | null>(null);
  const logsRef = useRef<string[]>([]);
  const lastSeqRef = useRef<number>(0);

  // Auto-scroll log terminal when new logs arrive
  useEffect(() => {
    if (logTerminalEndRef.current) {
      logTerminalEndRef.current.scrollIntoView({ behavior: 'auto' });
    }
  }, [jobLogs]);

  // Clean up polling timer on unmount
  useEffect(() => {
    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
      }
    };
  }, []);

  const startPollingLogs = (targetJobId: string, isMergeJob = false) => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
    }
    logsRef.current = [];
    lastSeqRef.current = 0;
    setJobLogs([]);
    pollingIntervalRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/logs?jobId=${targetJobId}&since=${lastSeqRef.current}`);
        const data = await res.json();
        if (Array.isArray(data.logs) && data.logs.length > 0) {
          logsRef.current = [...logsRef.current, ...data.logs];
          lastSeqRef.current =
            typeof data.lastSeq === 'number'
              ? data.lastSeq
              : lastSeqRef.current + data.logs.length;
          setJobLogs(logsRef.current);
        }
        const { step, progress } = determineProgressFromLogs(logsRef.current, autoMerge || isMergeJob);

        setStatusStep(prev => {
          if (prev === 'completed' || prev === 'done_analysis' || prev === 'error' || prev === 'idle') {
            return prev;
          }
          return step as any;
        });
        setProgressPercent(prev => {
          if (prev >= 100) return prev;
          return progress;
        });
      } catch (err) {
        console.error('Failed to poll logs:', err);
      }
    }, 1500);
  };

  const stopPollingLogs = () => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }
  };

  // Reset all workflow state back to the initial idle screen
  const resetState = () => {
    stopPollingLogs();
    setStatusStep('idle');
    setProgressPercent(0);
    setStatusError('');
    setJobLogs([]);
    logsRef.current = [];
    lastSeqRef.current = 0;
    setJobId('');
    setVideoMeta(null);
    setHighlights([]);
    setActivePreviewClip(null);
    setMergedVideoUrl('');
    setEditingIndex(null);
  };

  // 1. Initial Load: Check binaries and load API Key
  useEffect(() => {
    // Load settings from localStorage
    const savedKey = localStorage.getItem('gemini_api_key') || '';
    const savedPrompt = localStorage.getItem('highlight_prompt') || '';
    const savedPadding = localStorage.getItem('clip_padding') || '1';
    const savedMaxClips = localStorage.getItem('max_clips') || '15';
    const savedGameMode = localStorage.getItem('game_mode') || 'fps';

    setApiKey(savedKey);
    setCustomPrompt(savedPrompt);
    setClipPadding(parseInt(savedPadding, 10));
    setMaxClips(parseInt(savedMaxClips, 10));
    setGameMode(savedGameMode as 'fps' | 'battle_royale' | 'casual');

    checkSetup();
  }, []);

  const checkSetup = async () => {
    setIsCheckingBins(true);
    try {
      const response = await fetch('/api/setup');
      const data = await response.json();
      setBinStatus(data);
      setHasApiKey(!!data.hasApiKey);
    } catch (e: any) {
      setBinStatus({
        ffmpeg: null,
        ytDlp: null,
        isReady: false,
        error: e.message || 'Setup check request failed',
      });
    } finally {
      setIsCheckingBins(false);
    }
  };

  // Save Settings to Local Storage
  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('gemini_api_key', apiKey);
    localStorage.setItem('highlight_prompt', customPrompt);
    localStorage.setItem('clip_padding', clipPadding.toString());
    localStorage.setItem('max_clips', maxClips.toString());
    localStorage.setItem('game_mode', gameMode);
    setIsSettingsOpen(false);
  };

  // Helper to extract YouTube Video ID
  const getYouTubeId = (url: string) => {
    try {
      const urlObj = new URL(url);
      
      // Handle youtu.be/VIDEO_ID
      if (urlObj.hostname === 'youtu.be') {
        const id = urlObj.pathname.slice(1);
        if (id.length === 11) return id;
      }
      
      // Handle youtube.com/shorts/VIDEO_ID, youtube.com/live/VIDEO_ID, or youtube.com/embed/VIDEO_ID
      if (urlObj.hostname.includes('youtube.com')) {
        const pathSegments = urlObj.pathname.split('/');
        
        if (pathSegments[1] === 'shorts' || pathSegments[1] === 'live' || pathSegments[1] === 'embed') {
          const id = pathSegments[2];
          if (id && id.length === 11) return id;
        }
        
        // Handle youtube.com/watch?v=VIDEO_ID
        if (urlObj.searchParams.has('v')) {
          const id = urlObj.searchParams.get('v');
          if (id && id.length === 11) return id;
        }
      }
    } catch (e) {
      // Ignore URL parsing errors and fallback to regex
    }
    
    // Fallback to regex for other URL variations
    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
    const match = url.match(regExp);
    return (match && match[2].length === 11) ? match[2] : null;
  };



  // 2. Submit URL for AI Analysis
  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!youtubeUrl) return;

    if (!apiKey && !hasApiKey) {
      setIsSettingsOpen(true);
      return;
    }

    const generatedJobId = Math.random().toString(36).substring(2, 9);
    setJobId(generatedJobId);

    setStatusStep('fetching_meta');
    setProgressPercent(5);
    setJobLogs(['Initializing job...']);
    startPollingLogs(generatedJobId, false);
    
    setStatusError('');
    setMergedVideoUrl('');
    setActivePreviewClip(null);

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: youtubeUrl,
          apiKey,
          prompt: customPrompt || undefined,
          autoMerge,
          padding: clipPadding,
          maxClips,
          gameMode,
          jobId: generatedJobId,
        }),
      });

      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Failed to analyze video');
      }

      stopPollingLogs();
      setVideoMeta(data.metadata);
      setJobId(data.jobId);
      
      // Default all clips to selected
      const loadedHighlights = data.highlights.map((h: Highlight) => ({
        ...h,
        selected: true
      }));
      setHighlights(loadedHighlights);

      if (autoMerge && data.videoUrl) {
        setMergedVideoUrl(data.videoUrl);
        setStatusStep('completed');
        setProgressPercent(100);
      } else {
        setStatusStep('done_analysis');
        setProgressPercent(100);
      }

    } catch (err: any) {
      stopPollingLogs();
      setStatusStep('error');
      setStatusError(err.message || 'An unexpected error occurred.');
    }
  };

  // 3. Submit clips for Merging
  const handleMergeClips = async () => {
    const selectedHighlights = highlights.filter(h => h.selected);
    if (selectedHighlights.length === 0) {
      alert('Please select at least one highlight clip to merge.');
      return;
    }

    const targetJobId = jobId || Math.random().toString(36).substring(2, 9);
    if (!jobId) setJobId(targetJobId);

    setStatusStep('processing_clips');
    setProgressPercent(15);
    setJobLogs(['Starting highlights merging...']);
    startPollingLogs(targetJobId, true);
    setStatusError('');

    try {
      const response = await fetch('/api/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: youtubeUrl,
          highlights: selectedHighlights,
          jobId: targetJobId,
          padding: clipPadding
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to process highlights');
      }

      setStatusStep('merging_video');
      setProgressPercent(90);
      
      setTimeout(() => {
        stopPollingLogs();
        setStatusStep('completed');
        setProgressPercent(100);
        setMergedVideoUrl(data.videoUrl);
      }, 1000);

    } catch (err: any) {
      stopPollingLogs();
      setStatusStep('error');
      setStatusError(err.message || 'An error occurred during video generation.');
    }
  };

  // Edit Clip Inline
  const startEditing = (index: number) => {
    setEditingIndex(index);
    setEditTitle(highlights[index].title);
    setEditStart(highlights[index].start);
    setEditEnd(highlights[index].end);
  };

  const saveEdit = (index: number) => {
    if (editStart < 0 || editEnd <= editStart) {
      alert('Invalid times. End time must be greater than start time.');
      return;
    }
    const updated = [...highlights];
    updated[index] = {
      ...updated[index],
      title: editTitle,
      start: editStart,
      end: editEnd
    };
    setHighlights(updated);
    setEditingIndex(null);
  };

  // Delete Clip
  const deleteClip = (index: number) => {
    const updated = highlights.filter((_, i) => i !== index);
    setHighlights(updated);
    if (activePreviewClip && highlights[index] && activePreviewClip.start === highlights[index].start) {
      setActivePreviewClip(null);
    }
  };

  // Toggle Clip Selection
  const toggleClipSelection = (index: number) => {
    const updated = [...highlights];
    updated[index].selected = !updated[index].selected;
    setHighlights(updated);
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const getEmbedUrl = (clip: Highlight) => {
    const vidId = getYouTubeId(youtubeUrl);
    if (!vidId) return '';
    // Use YouTube Embed API with start and end parameters
    return `https://www.youtube.com/embed/${vidId}?start=${Math.floor(clip.start)}&end=${Math.ceil(clip.end)}&autoplay=1&enablejsapi=1`;
  };

  const handleForceDownload = () => {
    if (!mergedVideoUrl) return;
    const filename = mergedVideoUrl.replace('/output/', '');
    window.open(`/api/download?file=${encodeURIComponent(filename)}`, '_blank');
  };

  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <header className="glass-card" style={{ borderRadius: '0', borderLeft: 'none', borderRight: 'none', borderTop: 'none', padding: '16px 24px', zIndex: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', maxWidth: '1400px', margin: '0 auto', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ background: 'linear-gradient(135deg, var(--primary), var(--secondary))', padding: '8px', borderRadius: '10px', boxShadow: 'var(--shadow-neon-primary)' }}>
              <Scissors style={{ color: 'white', width: '22px', height: '22px' }} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <span className="text-gradient-neon">Antigravity</span> Clips
              </h1>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>AI YouTube Gaming Video Highlighter</p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            {/* Dependency Status */}
            {isCheckingBins ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                <Loader className="spinning" style={{ width: '14px', height: '14px' }} /> Checking status...
              </div>
            ) : binStatus?.isReady ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--success)' }}>
                <CheckCircle2 style={{ width: '14px', height: '14px' }} /> Core Services Ready
              </div>
            ) : (
              <button onClick={checkSetup} className="btn" style={{ padding: '6px 12px', fontSize: '0.75rem', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: 'var(--error)', borderRadius: '6px' }}>
                <AlertTriangle style={{ width: '12px', height: '12px' }} /> Setup Required (Click)
              </button>
            )}

            {(hasApiKey || apiKey) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--accent)' }}>
                <CheckCircle2 style={{ width: '14px', height: '14px', color: 'var(--accent)' }} /> AI Key Connected
              </div>
            )}

            <button onClick={() => setIsSettingsOpen(true)} className="btn-icon" title="Settings">
              <Settings style={{ width: '18px', height: '18px' }} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Body */}
      <main className="app-container" style={{ flexGrow: 1 }}>
        
        {/* Step 1: Input URL Form */}
        {statusStep === 'idle' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '60px 20px', textAlign: 'center', maxWidth: '680px', margin: '0 auto', gap: '24px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '8px' }}>
                <Youtube style={{ width: '56px', height: '56px', color: 'var(--secondary)', filter: 'drop-shadow(0 0 10px rgba(236, 72, 153, 0.4))' }} />
              </div>
              <h2 style={{ fontSize: '2rem', fontWeight: 800, margin: 0 }} className="text-gradient">Highlight Your Gameplay Instantly</h2>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', maxWidth: '500px', margin: '0 auto' }}>
                Paste a YouTube URL. Our AI will analyze the audio to track hype levels, fights, and commentary to isolate the best moments.
              </p>
            </div>

            <form onSubmit={handleAnalyze} style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <input 
                type="url" 
                placeholder="https://www.youtube.com/watch?v=..." 
                required 
                className="neon-input" 
                value={youtubeUrl} 
                onChange={(e) => setYoutubeUrl(e.target.value)}
                style={{ fontSize: '1.05rem', padding: '16px' }}
              />

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', justifyContent: 'center', margin: '8px 0 8px 0' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer', gap: '8px', fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                  <input 
                    type="checkbox" 
                    className="custom-checkbox" 
                    checked={autoMerge} 
                    onChange={(e) => setAutoMerge(e.target.checked)}
                  />
                  <span>Auto-Merge Highlights (One-Click Auto-Pilot)</span>
                </label>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Active config:</span>
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(true)}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '5px',
                    fontSize: '0.72rem', fontWeight: 700, padding: '3px 10px', borderRadius: '20px',
                    background: 'rgba(99,102,241,0.12)', border: '1px solid rgba(99,102,241,0.3)',
                    color: 'var(--primary)', cursor: 'pointer',
                  }}
                >
                  {gameMode === 'fps' ? '🔫 FPS' : gameMode === 'battle_royale' ? '🪂 Battle Royale' : '🎲 Casual'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(true)}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '5px',
                    fontSize: '0.72rem', fontWeight: 700, padding: '3px 10px', borderRadius: '20px',
                    background: 'rgba(236,72,153,0.12)', border: '1px solid rgba(236,72,153,0.3)',
                    color: '#f472b6', cursor: 'pointer',
                  }}
                >
                  🎬 {maxClips} clips
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-primary pulsing-glow" style={{ fontSize: '1rem', padding: '14px 28px' }}>
                  {autoMerge ? 'Auto-Generate Highlight Video' : 'Analyze Highlights'} <ArrowRight style={{ width: '16px', height: '16px' }} />
                </button>
                <button type="button" onClick={() => setIsSettingsOpen(true)} className="btn btn-secondary">
                  Configure Rules
                </button>
              </div>
            </form>

            {!apiKey && !hasApiKey && (
              <div className="glass-card" style={{ padding: '12px 18px', display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(245, 158, 11, 0.08)', borderColor: 'rgba(245, 158, 11, 0.25)', borderRadius: '10px' }}>
                <AlertTriangle style={{ color: 'var(--warning)', width: '16px', height: '16px', flexShrink: 0 }} />
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'left', margin: 0 }}>
                  You need a <strong>Gemini API Key</strong> to analyze videos. Click 
                  <button onClick={() => setIsSettingsOpen(true)} style={{ background: 'none', border: 'none', color: 'var(--primary)', textDecoration: 'underline', padding: '0 4px', cursor: 'pointer', fontWeight: 600 }}>Settings</button> 
                  to add one. Get it free from Google AI Studio.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Loading Steps UI */}
        {(statusStep === 'fetching_meta' || 
          statusStep === 'downloading_audio' || 
          statusStep === 'uploading_gemini' || 
          statusStep === 'ai_analyzing' ||
          statusStep === 'processing_clips' ||
          statusStep === 'merging_video') && (
          <div className="glass-card" style={{ maxWidth: '600px', margin: '40px auto', padding: '32px', width: '100%', display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <Loader className="spinning" style={{ width: '36px', height: '36px', color: 'var(--primary)' }} />
              </div>
              <h3 style={{ fontSize: '1.25rem', marginTop: '12px' }}>Processing Your Video</h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>This can take a few minutes depending on the video length.</p>
            </div>

            {/* Stepper Display */}
            <div className="stepper-container" style={{ background: 'rgba(0, 0, 0, 0.2)', borderRadius: '12px', padding: '16px' }}>
              {autoMerge ? (
                <>
                  <div className={`step-item ${statusStep === 'fetching_meta' ? 'active' : 'completed'}`}>
                    <div className="step-indicator">1</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Fetching YouTube Metadata</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Retrieving info and thumbnail</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '14px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'downloading_audio' ? 'active' : (statusStep !== 'fetching_meta' ? 'completed' : '')}`}>
                    <div className="step-indicator">2</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Extracting Gameplay Audio</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Downloading low-bitrate MP3</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '14px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'uploading_gemini' ? 'active' : (statusStep !== 'fetching_meta' && statusStep !== 'downloading_audio' ? 'completed' : '')}`}>
                    <div className="step-indicator">3</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Uploading to Gemini AI</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Sending MP3 to File API</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '14px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'ai_analyzing' ? 'active' : (statusStep !== 'fetching_meta' && statusStep !== 'downloading_audio' && statusStep !== 'uploading_gemini' ? 'completed' : '')}`}>
                    <div className="step-indicator">4</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>AI Highlights Analysis</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Gemini analyzing audio track</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '14px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'processing_clips' ? 'active' : (statusStep === 'merging_video' ? 'completed' : '')}`}>
                    <div className="step-indicator">5</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Downloading Selected Clips</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Downloading high-res parts in parallel</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '14px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'merging_video' ? 'active' : ''}`}>
                    <div className="step-indicator">6</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Merging Clips via FFmpeg</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Stitching streams instantly</p>
                    </div>
                  </div>
                </>
              ) : statusStep === 'processing_clips' || statusStep === 'merging_video' ? (
                <>
                  <div className={`step-item ${statusStep === 'processing_clips' ? 'active' : 'completed'}`}>
                    <div className="step-indicator">1</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Downloading Selected Segments</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Extracting video sections in parallel</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '24px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'merging_video' ? 'active' : ''}`}>
                    <div className="step-indicator">2</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Merging Clips via FFmpeg</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Stitching streams instantaneously</p>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className={`step-item ${statusStep === 'fetching_meta' ? 'active' : 'completed'}`}>
                    <div className="step-indicator">1</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Fetching YouTube Metadata</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Retrieving info and thumbnail</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '20px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'downloading_audio' ? 'active' : (statusStep !== 'fetching_meta' ? 'completed' : '')}`}>
                    <div className="step-indicator">2</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Extracting Gameplay Audio</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Downloading low-bitrate MP3</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '20px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'uploading_gemini' ? 'active' : (statusStep !== 'fetching_meta' && statusStep !== 'downloading_audio' ? 'completed' : '')}`}>
                    <div className="step-indicator">3</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>Uploading to Gemini AI</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Sending audio to File API</p>
                    </div>
                  </div>
                  <div className="step-line" style={{ height: '20px', width: '2px', marginLeft: '15px' }} />
                  <div className={`step-item ${statusStep === 'ai_analyzing' ? 'active' : ''}`}>
                    <div className="step-indicator">4</div>
                    <div>
                      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>AI Highlights Analysis</p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Gemini analyzing audio track</p>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Progress Bar */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                <span>Progress</span>
                <span>{progressPercent}%</span>
              </div>
              <div style={{ height: '6px', background: 'rgba(255,255,255,0.05)', borderRadius: '3px', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${progressPercent}%`, background: 'linear-gradient(90deg, var(--primary), var(--secondary))', transition: 'width 0.4s ease', borderRadius: '3px' }} />
              </div>
            </div>

            {/* Live Terminal Log Viewer */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' }}>
              <p style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', background: '#10b981', animation: 'pulse 1.5s infinite' }} />
                Live Processing Terminal Logs
              </p>
              <div 
                style={{
                  background: '#090d16',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: '10px',
                  padding: '14px',
                  fontFamily: '"Fira Code", monospace, Courier, monospace',
                  fontSize: '0.75rem',
                  lineHeight: '1.4',
                  color: '#a5f3fc',
                  height: '160px',
                  overflowY: 'auto',
                  boxShadow: 'inset 0 2px 8px rgba(0,0,0,0.8)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                {jobLogs.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', margin: 0, fontStyle: 'italic' }}>Initializing job logs connection...</p>
                ) : (
                  jobLogs.map((log, idx) => (
                    <div key={idx} style={{ wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
                      <span style={{ color: 'var(--primary)' }}>&gt;</span> {log}
                    </div>
                  ))
                )}
                <div ref={logTerminalEndRef} />
              </div>
            </div>
          </div>
        )}

        {/* Error State */}
        {statusStep === 'error' && (
          <div className="glass-card" style={{ maxWidth: '600px', margin: '40px auto', padding: '32px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '20px', borderLeft: '4px solid var(--error)' }}>
            <div style={{ background: 'rgba(239, 68, 68, 0.1)', padding: '16px', borderRadius: '50%' }}>
              <AlertTriangle style={{ color: 'var(--error)', width: '36px', height: '36px' }} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.25rem', marginBottom: '8px' }}>Processing Failed</h3>
              <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', background: 'rgba(0,0,0,0.2)', padding: '12px 16px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)', wordBreak: 'break-word', fontFamily: 'monospace' }}>
                {statusError}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button onClick={resetState} className="btn btn-secondary">
                Go Back
              </button>
              <button onClick={handleAnalyze} className="btn btn-primary">
                <RefreshCw style={{ width: '16px', height: '16px' }} /> Retry Analysis
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Results Dashboard (Highlights List & Video Preview) */}
        {(statusStep === 'done_analysis' || statusStep === 'completed') && videoMeta && (
          <div className="grid-2">
            
            {/* Left Column: Video Preview and Timeline */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              
              {/* YouTube Video Details & Live Iframe Preview */}
              <div className="glass-card" style={{ padding: '20px', overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', marginBottom: '16px' }}>
                  <img 
                    src={videoMeta.thumbnail} 
                    alt="Thumbnail" 
                    style={{ width: '120px', height: '68px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--border-color)' }}
                  />
                  <div style={{ flexGrow: 1 }}>
                    <h3 style={{ fontSize: '1.1rem', margin: '0 0 4px 0', lineHeight: 1.3 }}>{videoMeta.title}</h3>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
                      Channel: <span style={{ color: '#ffffff', fontWeight: 600 }}>{videoMeta.channel}</span> • Duration: {formatTime(videoMeta.duration)}
                    </p>
                  </div>
                </div>

                {/* Player Area */}
                {statusStep === 'completed' && mergedVideoUrl ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ border: '2px solid var(--primary)', borderRadius: '12px', overflow: 'hidden', background: '#000000', aspectRatio: '16/9', position: 'relative', boxShadow: 'var(--shadow-neon-primary)' }}>
                      <video 
                        src={mergedVideoUrl} 
                        controls 
                        autoPlay
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '12px', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={handleForceDownload} className="btn btn-primary" style={{ padding: '10px 18px', fontSize: '0.85rem' }}>
                          <Download style={{ width: '16px', height: '16px' }} /> Download Highlight Video
                        </button>
                        <button onClick={() => setStatusStep('done_analysis')} className="btn btn-secondary" style={{ padding: '10px 16px', fontSize: '0.85rem' }}>
                          Edit Clips
                        </button>
                      </div>
                      <button onClick={resetState} className="btn btn-secondary" style={{ padding: '10px 16px', fontSize: '0.85rem' }}>
                        Start New Video
                      </button>
                    </div>
                  </div>
                ) : activePreviewClip ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ border: '1px solid var(--border-color)', borderRadius: '12px', overflow: 'hidden', background: '#000000', aspectRatio: '16/9', position: 'relative' }}>
                      <iframe 
                        src={getEmbedUrl(activePreviewClip)} 
                        allow="autoplay; encrypted-media" 
                        allowFullScreen
                        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 'none' }}
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '10px 16px', borderRadius: '8px' }}>
                      <div>
                        <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }} className="text-gradient-neon">{activePreviewClip.title}</p>
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>Previewing {formatTime(activePreviewClip.start)} - {formatTime(activePreviewClip.end)}</p>
                      </div>
                      <button onClick={() => setActivePreviewClip(null)} className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.75rem' }}>
                        Close Preview
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', aspectRatio: '16/9', border: '1px dashed var(--border-color)', borderRadius: '12px', background: 'rgba(0,0,0,0.15)', gap: '12px', color: 'var(--text-muted)' }}>
                    <Play style={{ width: '40px', height: '40px', opacity: 0.6 }} />
                    <p style={{ fontSize: '0.85rem' }}>Click the preview button on any clip to play it here</p>
                  </div>
                )}
              </div>

              {/* Visual Timeline Panel */}
              <div className="glass-card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <h4 style={{ fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sliders style={{ width: '16px', height: '16px', color: 'var(--primary)' }} /> Visual Video Timeline
                </h4>
                
                {/* Timeline bar */}
                <div className="timeline-track">
                  {highlights.map((clip, index) => {
                    if (!videoMeta || !videoMeta.duration) return null;
                    const leftPercent = (clip.start / videoMeta.duration) * 100;
                    const widthPercent = ((clip.end - clip.start) / videoMeta.duration) * 100;
                    
                    return (
                      <div 
                        key={index}
                        className={`timeline-clip-segment ${activePreviewClip?.start === clip.start ? 'active' : ''}`}
                        style={{ 
                          left: `${leftPercent}%`, 
                          width: `${widthPercent}%`,
                          opacity: clip.selected ? 1 : 0.2
                        }}
                        onClick={() => setActivePreviewClip(clip)}
                        title={`${clip.title} (${formatTime(clip.start)} - ${formatTime(clip.end)})`}
                      />
                    );
                  })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                  <span>00:00</span>
                  <span>{formatTime(videoMeta.duration)}</span>
                </div>
              </div>
            </div>

            {/* Right Column: Clip List & Actions */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              
              {/* Highlight Controls */}
              <div className="glass-card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h3 style={{ fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Scissors style={{ width: '18px', height: '18px', color: 'var(--secondary)' }} /> Identified Highlights
                    </h3>
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>
                      Selected: {highlights.filter(h => h.selected).length} / {highlights.length} clips
                    </p>
                  </div>
                  {statusStep !== 'completed' && (
                    <button 
                      onClick={handleMergeClips}
                      disabled={highlights.filter(h => h.selected).length === 0}
                      className="btn btn-primary pulsing-glow" 
                      style={{ padding: '10px 20px', fontSize: '0.85rem' }}
                    >
                      <Video style={{ width: '14px', height: '14px' }} /> Merge Highlight Video
                    </button>
                  )}
                </div>

                {/* Clips Scroll Container */}
                <div className="clips-list-scroll">
                  {highlights.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px 10px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                      No clips available. Add some manual timestamps or retry analysis.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {highlights.map((clip, index) => {
                        const isEditing = editingIndex === index;
                        const isActive = activePreviewClip?.start === clip.start;

                        return (
                          <div 
                            key={index} 
                            className="glass-card" 
                            style={{ 
                              padding: '14px', 
                              borderColor: isActive ? 'var(--primary)' : 'var(--border-color)',
                              background: isActive ? 'rgba(99, 102, 241, 0.08)' : '',
                              opacity: clip.selected ? 1 : 0.65
                            }}
                          >
                            {isEditing ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                <div>
                                  <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>Clip Title</label>
                                  <input 
                                    type="text" 
                                    className="neon-input" 
                                    value={editTitle}
                                    onChange={(e) => setEditTitle(e.target.value)}
                                    style={{ padding: '8px 12px', fontSize: '0.85rem' }}
                                  />
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                  <div>
                                    <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>Start Time (seconds)</label>
                                    <input 
                                      type="number" 
                                      className="neon-input" 
                                      value={editStart}
                                      onChange={(e) => setEditStart(parseFloat(e.target.value))}
                                      style={{ padding: '8px 12px', fontSize: '0.85rem' }}
                                    />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>End Time (seconds)</label>
                                    <input 
                                      type="number" 
                                      className="neon-input" 
                                      value={editEnd}
                                      onChange={(e) => setEditEnd(parseFloat(e.target.value))}
                                      style={{ padding: '8px 12px', fontSize: '0.85rem' }}
                                    />
                                  </div>
                                </div>
                                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '6px' }}>
                                  <button onClick={() => setEditingIndex(null)} className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.75rem' }}>Cancel</button>
                                  <button onClick={() => saveEdit(index)} className="btn btn-primary" style={{ padding: '6px 12px', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <Save style={{ width: '12px', height: '12px' }} /> Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                                {/* Checkbox */}
                                <input 
                                  type="checkbox" 
                                  className="custom-checkbox" 
                                  checked={clip.selected} 
                                  onChange={() => toggleClipSelection(index)}
                                  style={{ marginTop: '3px' }}
                                />

                                {/* Info */}
                                <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                                    <h4 style={{ fontSize: '0.9rem', margin: 0, cursor: 'pointer' }} onClick={() => setActivePreviewClip(clip)}>
                                      {clip.title}
                                    </h4>
                                    <span style={{ fontSize: '0.75rem', background: 'rgba(255,255,255,0.06)', padding: '2px 6px', borderRadius: '4px', fontFamily: 'monospace', color: 'var(--accent)', whiteSpace: 'nowrap' }}>
                                      {formatTime(clip.start)} - {formatTime(clip.end)}
                                    </span>
                                  </div>
                                  {clip.type && (() => {
                                    const typeMap: Record<string, { bg: string; color: string; border: string; icon: string }> = {
                                      clutch:    { bg: 'rgba(239,68,68,0.15)',   color: '#f87171', border: 'rgba(239,68,68,0.3)',   icon: '🎯' },
                                      multikill: { bg: 'rgba(168,85,247,0.15)',  color: '#c084fc', border: 'rgba(168,85,247,0.3)',  icon: '🔫' },
                                      movement:  { bg: 'rgba(6,182,212,0.15)',   color: '#22d3ee', border: 'rgba(6,182,212,0.3)',   icon: '⚡' },
                                      funny:     { bg: 'rgba(234,179,8,0.15)',   color: '#facc15', border: 'rgba(234,179,8,0.3)',   icon: '😂' },
                                      hype:      { bg: 'rgba(236,72,153,0.15)',  color: '#f472b6', border: 'rgba(236,72,153,0.3)',  icon: '🔥' },
                                      battle:    { bg: 'rgba(249,115,22,0.15)', color: '#fb923c', border: 'rgba(249,115,22,0.3)', icon: '💥' },
                                      skill:     { bg: 'rgba(99,102,241,0.15)',  color: '#818cf8', border: 'rgba(99,102,241,0.3)',  icon: '🏆' },
                                      other:     { bg: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)', border: 'rgba(255,255,255,0.1)', icon: '✨' },
                                    };
                                    const t = typeMap[clip.type] ?? typeMap.other;
                                    return (
                                      <span style={{
                                        display: 'inline-flex', alignItems: 'center', gap: '4px',
                                        fontSize: '0.68rem', fontWeight: 700, padding: '2px 8px', borderRadius: '12px',
                                        textTransform: 'uppercase', letterSpacing: '0.05em',
                                        background: t.bg, color: t.color, border: `1px solid ${t.border}`,
                                      }}>
                                        {t.icon} {clip.type}
                                      </span>
                                    );
                                  })()}
                                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>{clip.reason}</p>
                                  
                                  {/* Buttons */}
                                  <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
                                    <button 
                                      onClick={() => setActivePreviewClip(clip)} 
                                      className="btn" 
                                      style={{ padding: '4px 8px', fontSize: '0.7rem', background: 'none', border: 'none', color: 'var(--primary)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}
                                    >
                                      <Play style={{ width: '10px', height: '10px' }} /> Preview
                                    </button>
                                    <button 
                                      onClick={() => startEditing(index)} 
                                      className="btn" 
                                      style={{ padding: '4px 8px', fontSize: '0.7rem', background: 'none', border: 'none', color: 'var(--text-muted)', fontWeight: 600 }}
                                    >
                                      Edit Times
                                    </button>
                                    <button 
                                      onClick={() => deleteClip(index)} 
                                      className="btn" 
                                      style={{ padding: '4px 8px', fontSize: '0.7rem', background: 'none', border: 'none', color: 'rgba(239, 68, 68, 0.8)', fontWeight: 600, marginLeft: 'auto' }}
                                    >
                                      <Trash2 style={{ width: '12px', height: '12px' }} /> Remove
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
            
          </div>
        )}
      </main>

      {/* Settings Modal */}
      {isSettingsOpen && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--border-color)' }}>
              <h3 style={{ fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Settings style={{ width: '18px', height: '18px', color: 'var(--primary)' }} /> Application Settings
              </h3>
              <button onClick={() => setIsSettingsOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X style={{ width: '18px', height: '18px' }} />
              </button>
            </div>

            <form onSubmit={handleSaveSettings} style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', fontWeight: 600 }}>
                  <span>Gemini API Key</span>
                  {hasApiKey && <span style={{ color: 'var(--success)', fontSize: '0.7rem' }}>✓ Loaded from .env.local</span>}
                </label>
                <input 
                  type="password" 
                  placeholder={hasApiKey ? "•••••••••••••••• (Using server-side key)" : "AIzaSy..."} 
                  className="neon-input" 
                  value={apiKey} 
                  onChange={(e) => setApiKey(e.target.value)}
                  style={{ fontSize: '0.85rem' }}
                />
                <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  {hasApiKey 
                    ? "A Gemini API Key is active from your server configuration. You can override it here if needed." 
                    : "Stored locally in your browser. Get one from the Google AI Studio."}
                </p>
              </div>

              {/* Game Mode */}
              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: '8px', fontWeight: 600 }}>
                  🎮 Game Mode
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                  {([
                    { value: 'fps', label: '🔫 FPS / Tactical', desc: 'Valorant, CS2, Apex' },
                    { value: 'battle_royale', label: '🪂 Battle Royale', desc: 'PUBG, Warzone, Fortnite' },
                    { value: 'casual', label: '🎲 Casual / Variety', desc: 'Any game / stream' },
                  ] as const).map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setGameMode(mode.value)}
                      style={{
                        padding: '10px 8px',
                        borderRadius: '10px',
                        border: `2px solid ${gameMode === mode.value ? 'var(--primary)' : 'var(--border-color)'}`,
                        background: gameMode === mode.value ? 'rgba(99,102,241,0.15)' : 'rgba(255,255,255,0.02)',
                        color: gameMode === mode.value ? 'var(--primary)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        textAlign: 'center',
                        transition: 'all 0.2s',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                        alignItems: 'center',
                      }}
                    >
                      <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>{mode.label}</span>
                      <span style={{ fontSize: '0.65rem', opacity: 0.7 }}>{mode.desc}</span>
                    </button>
                  ))}
                </div>
                <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                  Tells the AI what to focus on — affects how kills, movement, and funny moments are detected.
                </p>
              </div>

              {/* Max Clips */}
              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontWeight: 600 }}>
                  <span>🎬 Max Highlights to Find</span>
                  <span style={{ color: 'var(--primary)', fontWeight: 800, fontSize: '0.9rem' }}>{maxClips} clips</span>
                </label>
                <input
                  type="range"
                  min="5"
                  max="25"
                  step="1"
                  value={maxClips}
                  onChange={(e) => setMaxClips(parseInt(e.target.value, 10))}
                  style={{ width: '100%', accentColor: 'var(--primary)', cursor: 'pointer' }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  <span>5 (quick reel)</span>
                  <span>15 (recommended)</span>
                  <span>25 (thorough)</span>
                </div>
                <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  More clips = AI scans deeper. Long videos benefit from higher values.
                </p>
              </div>

              {/* Custom Prompt */}
              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: '6px', fontWeight: 600 }}>
                  ✏️ Custom AI Instructions (Optional)
                </label>
                <textarea 
                  placeholder="e.g. Focus only on funny moments and knife kills, ignore regular gunfights" 
                  className="neon-input" 
                  value={customPrompt} 
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  style={{ fontSize: '0.85rem', minHeight: '80px', resize: 'vertical' }}
                />
                <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Overrides the default AI prompt. Leave blank to use the smart gaming prompt above.
                </p>
              </div>

              {/* Clip Padding */}
              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: '6px', fontWeight: 600 }}>
                  ⏱ Clip Padding (Seconds)
                </label>
                <input 
                  type="number" 
                  min="0" 
                  max="5"
                  className="neon-input" 
                  value={clipPadding} 
                  onChange={(e) => setClipPadding(parseFloat(e.target.value))}
                  style={{ fontSize: '0.85rem' }}
                />
                <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Adds extra seconds before and after each clip for smoother transitions.
                </p>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
                <button type="button" onClick={() => setIsSettingsOpen(false)} className="btn btn-secondary" style={{ padding: '8px 16px', fontSize: '0.85rem' }}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" style={{ padding: '8px 16px', fontSize: '0.85rem' }}>
                  Save Settings
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
