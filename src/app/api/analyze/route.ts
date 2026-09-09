import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs';
import { getBinariesStatus } from '@/lib/bin-manager';
import { runBinary } from '@/lib/cmd-runner';
import { mergeClips } from '@/lib/video-processor';
import { logJob } from '@/lib/log-manager';
import { mapWithConcurrency } from '@/lib/concurrency';
import { GoogleGenAI } from '@google/genai';

const TEMP_DIR = path.join(process.cwd(), 'temp');

// ─────────────────────────────────────────────────────────────────────────────
// Retry helper for transient network failures (ECONNRESET, rate limits, etc.)
// ─────────────────────────────────────────────────────────────────────────────
async function withRetry<T>(
  fn: () => Promise<T>,
  label: string,
  maxRetries = 3
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const isRetryable =
        err instanceof Error &&
        (err.message.includes('ECONNRESET') ||
          err.message.includes('ETIMEDOUT') ||
          err.message.includes('socket hang up') ||
          err.message.includes('429') || // rate limit
          err.message.includes('fetch failed'));
      if (!isRetryable || attempt === maxRetries) throw err;
      const backoffMs = 2000 * attempt; // 2s, 4s, 6s
      console.log(`[Retry ${attempt}/${maxRetries}] ${label}: ${(err as Error).message}. Retrying in ${backoffMs}ms...`);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw lastError;
}

// ─────────────────────────────────────────────────────────────────────────────
// Build the gaming highlight prompt based on game mode
// ─────────────────────────────────────────────────────────────────────────────
function buildGamingPrompt(
  totalDurationSecs: number,
  maxClips: number,
  gameMode: string,
  minClipDuration: number,
  customPrompt?: string,
  chunkOffsetSecs?: number,
  chunkDurationSecs?: number
): string {
  const durationMins = Math.floor(totalDurationSecs / 60);
  const durationRemSecs = Math.floor(totalDurationSecs % 60);

  // Chunked analysis anchor — tells the model exactly where this audio slice sits
  const chunkAnchor =
    chunkOffsetSecs !== undefined && chunkDurationSecs !== undefined
      ? `════════════════════════════════════════════
⚠️  TIMESTAMP BASE — READ THIS FIRST:
════════════════════════════════════════════
• This audio is a SLICE of a longer video. It starts at exactly ${Math.floor(chunkOffsetSecs / 60)} min ${Math.floor(chunkOffsetSecs % 60)} sec (= ${chunkOffsetSecs} seconds) into the FULL video, and is ${chunkDurationSecs} seconds long.
• Report all "start" and "end" as seconds RELATIVE TO THIS AUDIO SLICE (0 to ${chunkDurationSecs}), NOT the full video.
• Example: a moment 2 minutes into this slice → start = 120. The system adds the ${chunkOffsetSecs}s offset automatically.

`
      : '';

  // If user has a custom prompt, inject it with timestamp rules appended
  if (customPrompt && customPrompt.trim()) {
    return `${customPrompt.trim()}

${chunkAnchor}The audio is ${durationMins} minutes ${durationRemSecs} seconds long (${totalDurationSecs} seconds total).

CRITICAL TIMESTAMP RULES:
- "start" and "end" MUST be whole INTEGER SECONDS from the start of the video.
- Example: 4 minutes 30 seconds = 270  (NOT 4.5 or "4:30")
- Example: 1 hour 2 min 15 sec = 3735  (NOT 62.15 or 62:15)
- Each clip: minimum ${minClipDuration} seconds, maximum 120 seconds long.
- Clips must NOT overlap. Sort by start time.
- Find between ${Math.max(5, Math.floor(maxClips * 0.6))} and ${maxClips} highlights.

Return ONLY a raw JSON array — no markdown, no explanations:
[
  {
    "start": 270,
    "end": 315,
    "title": "Punchy clip title",
    "reason": "Why this is a highlight",
    "type": "clutch"
  }
]
Valid types: clutch, multikill, movement, funny, skill, battle, hype, other`;
  }

  const gameModeContext =
    gameMode === 'battle_royale'
      ? 'Battle Royale game (specifically Call of Duty: Warzone, Apex Legends, PUBG) — listen for announcer voices ("squad wiped", "gulag: survive to redeploy", "fire sale is active", "loadout drop incoming"), the distinctive guitar riff / chime on a kill/down, shield cracking / armor plates break sound, squad wipes, final circles, and intense squad communication'
      : gameMode === 'casual'
      ? 'casual / variety gaming stream — listen for funny moments, fails, funny reactions, and unexpected events'
      : 'FPS / tactical shooter (e.g. Call of Duty: Warzone, Valorant, CS2, Apex) — listen for intense firefights, kill streaks, sniper headshots, slide-canceling, and clutch outplays';

  return `You are a WORLD-CLASS gaming highlight reel editor. Analyze this ${gameModeContext} audio and extract the ABSOLUTE BEST moments for a viral highlight reel.

${chunkAnchor}Audio duration: ${durationMins} minutes ${durationRemSecs} seconds (${totalDurationSecs} total seconds).

════════════════════════════════════════════
🎯 PRIORITY HIGHLIGHT TYPES — SCAN ALL OF THESE:
════════════════════════════════════════════

🔫 MULTI-KILL / TEAM WIPE MOMENTS  ← HIGHEST PRIORITY
• Double Kill — 2 rapid kills + player reacts
• Triple Kill — 3 kills in a row, voice goes CRAZY
• Quad Kill / 4K — player screams, teammates hype up
• ACE / Squad Wipe / Penta Kill — entire enemy team or squad wiped, maximum energy
• Kill Streak — rapid consecutive kills, fast confirmation dings, guitar chime riffs

🎯 CLUTCH PLAYS  ← VERY HIGH PRIORITY
• 1v2, 1v3, 1v4 — player outnumbered and WINS
• Last alive on team, clutching the round/match
• Gulag fights in Warzone (winning the Gulag to redeploy)
• Defusing bomb / planting while outnumbered
• Comeback from near-death or impossible situations (e.g., getting armor cracked and still winning)

⚡ CRAZY MOVEMENT & MECHANICAL SKILL
• Bunny hop, slide-canceling, or strafe while shooting accurately
• Quick-scope / no-scope sniper kills
• 360-degree flick shot or off-angle kill
• Jumping out a window or off a roof mid-fight and still winning
• Lightning-fast reaction time kills on peeking enemies
• Knife kill, melee kill, or grenade kill during chaos

😂 FUNNIEST / MOST UNEXPECTED MOMENTS
• Accidental team kill — player laughs or apologizes
• Dying in the stupidest possible way right after a win
• Killing through a wall or object by accident
• Getting downed by fall damage or from your own parachute after surviving a clutch
• Wasting an expensive ability / loadout / killstreak for zero effect
• Badly aimed grenade that backfires spectacularly
• Getting run over by a vehicle or environment kill
• Player rage-muting or arguing with a teammate
• Dying to the very last bullet in an enemy mag

🔥 HYPE / CELEBRATION MOMENTS
• Victory screen / Warzone Victory Banner with player screaming or celebrating
• Eliminating the enemy MVP / most dangerous player
• Winning a ranked match in a high-stress clutch
• Player reading wild chat reactions during a hype moment
• First blood or early dominant kills

💥 INTENSE BATTLES & FIREFIGHTS
• Sustained firefight 15-40 seconds with constant gunshots and shield cracks
• Multiple squads fighting in the same area (chaotic third-party fights)
• Rapid call-outs: "He's armor cracked!", "He's one shot!", "Right on me, right on me!"
• Healing, plating up, or reviving under intense fire
• High-stakes final circle rotations with gas collapsing

════════════════════════════════════════════
🔊 AUDIO SIGNALS TO DETECT:
════════════════════════════════════════════
• Kill confirmation chime / guitar riff → potential squad wipe or kill
• Shield crack / armor plate breaking sound → high damage fight
• Warzone announcer voice-overs (e.g., "gulag", "loadout drop", "squad wiped", "fire sale")
• Voice pitch spikes upward → exciting moment
• Rapid-fire speech / call-outs → intense fight
• Genuine laughter (not forced) → funny moment
• Full-volume scream → extremely exciting or shocking
• Silence → sudden chaos = clutch build-up
• Teammate voices joining in → big moment
• Dense gunshots / rapid fire bursts → multi-kill sequence
• Ability activation / killstreak (UAV, Precision Airstrike) sounds at key moments

════════════════════════════════════════════
⚠️  CRITICAL: VERIFY TIMESTAMPS BY LISTENING
════════════════════════════════════════════
• Do NOT guess timestamps — listen to the audio and note exact moments
• Count seconds from video start for EACH highlight independently
• If unsure, prefer LATER timestamps (conservative) over earlier
• Re-play the audio segment mentally: "At 270s I hear X, at 310s it ends"

════════════════════════════════════════════
📝 TIMESTAMP FORMAT EXAMPLES (memorize these):
════════════════════════════════════════════
• 0:30   → 30
• 1:45   → 105
• 4:30   → 270
• 10:00  → 600
• 25:15  → 1515
• 1:02:30 → 3750

WRONG FORMATS (will break the system):
• "4:30", "4.5", "04:30", "4m30s", "4 min 30 sec"

════════════════════════════════════════════
⚠️  TIMESTAMP FORMAT — STRICTLY REQUIRED:
════════════════════════════════════════════
• "start" and "end" = WHOLE INTEGER SECONDS from video start
• 4 minutes 30 seconds → 270   ✓ CORRECT
• 4.5  or  "4:30"              ✗ WRONG — breaks the system
• 1 hour 15 min 45 sec → 4545  ✓ CORRECT
• Minimum clip duration: ${minClipDuration} seconds  (end - start >= ${minClipDuration})
• Maximum clip duration: 120 seconds (end - start <= 120)
• NO overlapping clips
• Sort by start time, earliest first
• Find AT LEAST ${maxClips} clips — scan the ENTIRE ${durationMins}-minute video, don't stop early
• Ensure VARIETY: find clutches AND multi-kills AND funny moments AND movement plays
• Prefer highlights with CLEAR AUDIO SIGNALS (kill sounds, voice reactions, announcer)
• Avoid "silent" visual-only moments — audio is your only signal

════════════════════════════════════════════
OUTPUT FORMAT — RAW JSON ONLY:
════════════════════════════════════════════
Return ONLY the JSON array below. No markdown. No explanation. No code fences. Just the array:
[
  {
    "start": 270,
    "end": 310,
    "title": "INSANE 1v4 CLUTCH 🎯",
    "reason": "Player is last alive vs 4 enemies, takes them all out in rapid succession while teammates scream",
    "type": "clutch"
  },
  {
    "start": 540,
    "end": 575,
    "title": "Hilarious Friendly Fire 😂",
    "reason": "Player accidentally kills teammate with grenade, bursts out laughing",
    "type": "funny"
  }
]

Valid type values: clutch, multikill, movement, funny, skill, battle, hype, other

FINAL REMINDER: start/end are INTEGERS in SECONDS. Find at least ${maxClips} clips. Scan ALL ${totalDurationSecs} seconds of audio.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/analyze
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(request: Request) {
  let tempAudioPath = '';
  const uploadedFileNames: string[] = [];
  let apiKeyToUse = '';
  let jobId = '';

  try {
    const {
      url,
      apiKey,
      prompt,
      autoMerge = false,
      padding = 1,
      maxClips = 15,
      gameMode = 'fps',
      jobId: clientJobId,
    } = await request.json();

    if (!url) {
      return NextResponse.json({ error: 'YouTube URL is required' }, { status: 400 });
    }

    jobId = clientJobId || Math.random().toString(36).substring(2, 9);
    tempAudioPath = path.join(TEMP_DIR, `${jobId}_audio.mp3`);

    logJob(jobId, `Starting analysis job for URL: ${url}`);

    // 1. Verify binaries are ready
    const binStatus = await getBinariesStatus();
    if (!binStatus.isReady || !binStatus.ytDlp || !binStatus.ffmpeg) {
      logJob(jobId, `ERROR: Core binaries yt-dlp or ffmpeg are not configured.`);
      return NextResponse.json(
        { error: 'Binary dependencies (yt-dlp or ffmpeg) are not ready. Please call the /api/setup endpoint.' },
        { status: 500 }
      );
    }

    // 2. Establish API Key
    apiKeyToUse = apiKey || process.env.GEMINI_API_KEY || '';
    if (!apiKeyToUse) {
      logJob(jobId, `ERROR: Gemini API Key is missing.`);
      return NextResponse.json(
        { error: 'Gemini API Key is missing. Please provide it in the Settings panel.' },
        { status: 400 }
      );
    }

    // 3. Ensure temp directory exists
    if (!fs.existsSync(TEMP_DIR)) {
      fs.mkdirSync(TEMP_DIR, { recursive: true });
    }

    // 4. Fetch metadata
    logJob(jobId, `Fetching video metadata from YouTube...`);
    const metadataStr = await runBinary(binStatus.ytDlp, [
      '--dump-json',
      '--no-playlist',
      '--js-runtimes', 'node',
      url,
    ]);
    const metadata = JSON.parse(metadataStr);

    const videoTitle = metadata.title || 'Unknown Video';
    const videoDuration: number = metadata.duration || 0;
    const videoThumbnail =
      metadata.thumbnail ||
      (metadata.thumbnails && metadata.thumbnails.length > 0
        ? metadata.thumbnails[metadata.thumbnails.length - 1].url
        : '');
    const videoChannel = metadata.uploader || metadata.channel || 'Unknown Channel';

    logJob(jobId, `Video Title: "${videoTitle}"`);
    logJob(jobId, `Video Duration: ${videoDuration} seconds (${Math.floor(videoDuration / 60)} minutes)`);
    logJob(jobId, `Channel: ${videoChannel}`);

    // 5. Download audio track
    logJob(jobId, `Downloading audio track (extracting ba[abr<=96] to save bandwidth)...`);
    let audioDownloaded = false;
    
    // Try primary format first (low bandwidth)
    const primaryAudioArgs = [
      '-f', 'ba[abr<=96]/ba',
      '-x',
      '--audio-format', 'mp3',
      '--ffmpeg-location', binStatus.ffmpeg,
      '-o', tempAudioPath,
      '--no-playlist',
      '--js-runtimes', 'node',
      url,
    ];

    try {
      await runBinary(binStatus.ytDlp, primaryAudioArgs);
      if (fs.existsSync(tempAudioPath) && fs.statSync(tempAudioPath).size > 0) {
        audioDownloaded = true;
      }
    } catch (err) {
      logJob(jobId, `Primary audio format failed, trying fallback...`);
    }

    // Fallback: try any available audio format
    if (!audioDownloaded) {
      logJob(jobId, `Fallback: trying any available audio format...`);
      const fallbackAudioArgs = [
        '-f', 'ba/bestaudio',
        '-x',
        '--audio-format', 'mp3',
        '--ffmpeg-location', binStatus.ffmpeg,
        '-o', tempAudioPath,
        '--no-playlist',
        '--js-runtimes', 'node',
        url,
      ];
      await runBinary(binStatus.ytDlp, fallbackAudioArgs);
    }

    if (!fs.existsSync(tempAudioPath) || fs.statSync(tempAudioPath).size === 0) {
      throw new Error('Failed to download audio track — file was not created or is empty');
    }

    const audioSizeMB = (fs.statSync(tempAudioPath).size / 1024 / 1024).toFixed(2);
    logJob(jobId, `Audio download finished. File size: ${audioSizeMB} MB`);

    // 6. Determine dynamic minimum clip duration and max clips based on video length
    let minClipDuration = 25;
    let clampedMaxClips = Math.max(5, Math.min(25, maxClips));

    if (videoDuration < 60) {
      minClipDuration = 8;
      clampedMaxClips = Math.max(1, Math.min(maxClips, Math.floor(videoDuration / 10)));
    } else if (videoDuration < 180) {
      minClipDuration = 12;
      clampedMaxClips = Math.max(2, Math.min(maxClips, Math.floor(videoDuration / 20)));
    } else if (videoDuration < 300) {
      minClipDuration = 18;
      clampedMaxClips = Math.max(3, Math.min(maxClips, Math.floor(videoDuration / 30)));
    }

    // 7. Chunked AI analysis — split long audio into 10-minute slices with 30s overlap.
    //    LLMs localize timestamps accurately within short windows but drift badly on
    //    hour-long audio. Each chunk gets an explicit offset anchor in the prompt.
    const CHUNK_SECS = 600;
    const OVERLAP_SECS = 30;
    type Highlight = { start: number; end: number; title: string; reason: string; type: string };
    const ai = new GoogleGenAI({ apiKey: apiKeyToUse });
    let highlights: Highlight[] = [];

    const tryParseHighlights = (rawText: string): Highlight[] => {
      try {
        const parsed = JSON.parse(rawText.trim());
        if (Array.isArray(parsed)) {
          return parsed;
        } else if (parsed && typeof parsed === 'object') {
          const potentialArray = parsed.highlights || parsed.clips || parsed.data || Object.values(parsed).find(Array.isArray);
          if (Array.isArray(potentialArray)) {
            return potentialArray;
          }
        }
      } catch {
        // Fall through to regex extraction
      }
      return [];
    };

    const parseWithRegex = (responseText: string): Highlight[] => {
      let result = tryParseHighlights(responseText);
      if (result.length === 0) {
        const match =
          responseText.match(/```json([\s\S]*?)```/) ||
          responseText.match(/```([\s\S]*?)```/) ||
          responseText.match(/(\[[\s\S]*?\])/) ||
          responseText.match(/(\{[\s\S]*?\})/);
        if (match) {
          result = tryParseHighlights((match[1] ?? match[0]).trim());
        }
      }
      return result;
    };

    // Split audio into chunk files with ffmpeg (fast seek + re-encode at low bitrate)
    const chunkFiles: string[] = [];
    const chunkStarts: number[] = [];
    const numChunks = Math.max(1, Math.ceil(videoDuration / CHUNK_SECS));

    if (numChunks === 1) {
      // Short video — analyze the full audio as a single chunk, no splitting needed
      chunkFiles.push(tempAudioPath);
      chunkStarts.push(0);
      logJob(jobId, `Short video (${videoDuration}s) — single-chunk analysis.`);
    } else {
      logJob(jobId, `Splitting ${Math.floor(videoDuration / 60)}-minute audio into ${numChunks} × 10-minute chunks for accurate AI timestamp localization...`);
      for (let i = 0; i < numChunks; i++) {
        const chunkStart = i * CHUNK_SECS;
        const chunkLen = Math.min(CHUNK_SECS + (i < numChunks - 1 ? OVERLAP_SECS : 0), videoDuration - chunkStart);
        if (chunkLen <= 0) break;

        const chunkPath = path.join(TEMP_DIR, `${jobId}_chunk_${i}.mp3`);
        logJob(jobId, `Extracting chunk ${i + 1}/${numChunks}: ${chunkStart}s – ${chunkStart + chunkLen}s`);
        await runBinary(binStatus.ffmpeg, [
          '-y',
          '-ss', chunkStart.toFixed(1),
          '-t', chunkLen.toFixed(1),
          '-i', tempAudioPath,
          '-ac', '1',
          '-ar', '16000',
          '-b:a', '64k',
          chunkPath,
        ]);

        if (!fs.existsSync(chunkPath) || fs.statSync(chunkPath).size === 0) {
          throw new Error(`Failed to extract audio chunk ${i + 1}`);
        }
        chunkFiles.push(chunkPath);
        chunkStarts.push(chunkStart);
      }
      logJob(jobId, `Prepared ${chunkFiles.length} audio chunks.`);
    }

    const perChunkClips = numChunks === 1
      ? clampedMaxClips
      : Math.max(3, Math.ceil(clampedMaxClips / numChunks) + 2);

    // 8. Upload & analyze chunks concurrently (bounded to respect rate limits)
    const ANALYSIS_CONCURRENCY = 3;

    const generateChunkHighlights = (
      model: string,
      fileUri: string | undefined,
      mimeType: string,
      aiPrompt: string
    ) =>
      ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { fileData: { fileUri, mimeType: mimeType || 'audio/mp3' } },
              { text: aiPrompt },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: {
            thinkingBudget: 8000,
          },
        },
      });

    const analyzeChunk = async (chunkPath: string, index: number) => {
      const chunkStart = chunkStarts[index];
      const chunkDur = fs.existsSync(chunkPath)
        ? Math.min(CHUNK_SECS + OVERLAP_SECS, videoDuration - chunkStart)
        : CHUNK_SECS;

      logJob(jobId, `[Chunk ${index + 1}/${chunkFiles.length}] Uploading to Gemini (covers ${chunkStart}s – ${chunkStart + chunkDur}s of video)...`);

      const uploadResult = await withRetry(
        () => ai.files.upload({ file: chunkPath, config: { mimeType: 'audio/mp3' } }),
        `Chunk ${index + 1} upload`
      );
      const name = uploadResult.name || '';
      if (name) uploadedFileNames.push(name);

      // Wait for ACTIVE
      let fileState = await ai.files.get({ name });
      let attempts = 0;
      while (fileState.state === 'PROCESSING' && attempts < 20) {
        logJob(jobId, `[Chunk ${index + 1}] Audio status is PROCESSING. Waiting 2s (attempt ${attempts + 1}/20)...`);
        await new Promise((r) => setTimeout(r, 2000));
        fileState = await ai.files.get({ name });
        attempts++;
      }
      if (fileState.state !== 'ACTIVE') {
        throw new Error(`Gemini file processing failed for chunk ${index + 1} — state: ${fileState.state}`);
      }

      const aiPrompt = buildGamingPrompt(
        chunkDur,
        perChunkClips,
        gameMode,
        minClipDuration,
        prompt,
        numChunks > 1 ? chunkStart : undefined,
        numChunks > 1 ? chunkDur : undefined
      );

      let aiResponse;
      try {
        logJob(jobId, `[Chunk ${index + 1}/${chunkFiles.length}] Analyzing with gemini-3.5-flash...`);
        aiResponse = await withRetry(
          () => generateChunkHighlights('gemini-3.5-flash', uploadResult.uri, uploadResult.mimeType || 'audio/mp3', aiPrompt),
          `Chunk ${index + 1} gemini-3.5-flash`
        );
      } catch (err: any) {
        logJob(jobId, `[Chunk ${index + 1}] gemini-3.5-flash failed (${err.message || err}). Falling back to gemini-2.5-flash...`);
        aiResponse = await withRetry(
          () => generateChunkHighlights('gemini-2.5-flash', uploadResult.uri, uploadResult.mimeType || 'audio/mp3', aiPrompt),
          `Chunk ${index + 1} gemini-2.5-flash`
        );
      }

      const responseText = aiResponse.text || '[]';
      const chunkHighlights = parseWithRegex(responseText);
      logJob(jobId, `[Chunk ${index + 1}] Parsed ${chunkHighlights.length} highlights.`);

      // Cleanup Gemini file for this chunk immediately to save quota
      try {
        await ai.files.delete({ name });
      } catch (e) {
        console.error(`Failed to delete chunk ${index} Gemini file:`, e);
      }

      return { chunkStart, chunkHighlights };
    };

    const analyzedChunks = await mapWithConcurrency(chunkFiles, ANALYSIS_CONCURRENCY, analyzeChunk);

    // Convert chunk-relative timestamps to absolute video timestamps (in chunk order)
    for (const { chunkStart, chunkHighlights } of analyzedChunks) {
      for (const h of chunkHighlights) {
        highlights.push({
          ...h,
          start: h.start + chunkStart,
          end: h.end + chunkStart,
        });
      }
    }

    // Cleanup chunk files (keep original temp audio for finally-block cleanup)
    for (const chunkPath of chunkFiles) {
      if (chunkPath !== tempAudioPath && fs.existsSync(chunkPath)) {
        try {
          fs.unlinkSync(chunkPath);
        } catch (e) {
          console.error(`Failed to delete chunk file ${chunkPath}:`, e);
        }
      }
    }

    if (highlights.length === 0) {
      logJob(jobId, `WARNING: Gemini returned 0 highlights across all chunks.`);
    } else {
      logJob(jobId, `Aggregated ${highlights.length} raw highlights from ${chunkFiles.length} chunk(s).`);
    }

    // 10. Auto-fix timestamp units if AI returned minutes instead of seconds
    if (highlights.length > 0) {
      const maxTs = Math.max(...highlights.map((h) => h.end));
      const allTiny = highlights.every((h) => h.end - h.start < 2);

      // Only auto-convert if BOTH conditions met: all clips <2s AND max timestamp suspiciously small
      // This prevents false triggers on videos where highlights cluster early
      const suspiciousRatio = videoDuration > 600 && maxTs < videoDuration / 10;
      if (allTiny && suspiciousRatio) {
        logJob(jobId, `WARNING: Timestamp mismatch detected (maxTs=${maxTs}s but videoDuration=${videoDuration}s). Auto-converting minutes to seconds...`);
        const scale = videoDuration / maxTs;

        highlights = highlights.map((h) => {
          let s: number, e: number;

          if (String(h.start).includes('.') || String(h.end).includes('.')) {
            // Decimal-minutes: 4.48 → 4 min 48 sec = 288s
            const toSec = (v: number) => {
              const m = Math.floor(v);
              const d = v - m;
              return m * 60 + (d > 0.59 ? Math.round(d * 100) : Math.round(d * 60));
            };
            s = toSec(h.start);
            e = toSec(h.end);
          } else {
            s = Math.round(h.start * scale);
            e = Math.round(h.end * scale);
          }

          if (e - s < minClipDuration) e = s + minClipDuration;
          if (e > videoDuration) { e = Math.floor(videoDuration) - 1; s = Math.max(0, e - minClipDuration); }
          return { ...h, start: s, end: e };
        });

        logJob(jobId, `Converted timestamp sample: [${highlights[0]?.start}s – ${highlights[0]?.end}s]`);
      }
    }

    // 11. Round timestamps to integers
    highlights = highlights.map((h) => ({ ...h, start: Math.round(h.start), end: Math.round(h.end) }));

    // Enforce MINIMUM clip duration for smooth gaming context
    highlights = highlights.map((h) => {
      let s = h.start;
      let e = h.end;
      const currentDuration = e - s;

      if (currentDuration < minClipDuration) {
        const needed = minClipDuration - currentDuration;
        // Shift start back by 60% of padding, shift end forward by 40%
        const padStart = Math.floor(needed * 0.6);
        const padEnd = needed - padStart;

        s = Math.max(0, s - padStart);
        e = Math.min(Math.floor(videoDuration), e + padEnd);

        // Re-adjust boundaries
        if (s === 0) {
          e = Math.min(Math.floor(videoDuration), minClipDuration);
        }
        if (e === Math.floor(videoDuration)) {
          s = Math.max(0, e - minClipDuration);
        }
      }
      return { ...h, start: s, end: e };
    });

    logJob(jobId, `Enforced minimum ${minClipDuration}s highlight durations. Normalizing clip list...`);

    // 12. Filter out invalid clips
    const valid = highlights.filter((h) => {
      const dur = h.end - h.start;
      if (dur < 8) {
        logJob(jobId, `Discarding invalid clip "${h.title}" (too short: ${dur}s)`);
        return false;
      }
      if (h.start < 0 || h.end > videoDuration + 15) {
        logJob(jobId, `Discarding out-of-bounds clip "${h.title}" (${h.start}s-${h.end}s)`);
        return false;
      }
      return true;
    });

    // 13. Remove overlapping clips (keep longer one)
    const sorted = [...valid].sort((a, b) => a.start - b.start);
    const deduped: Highlight[] = [];
    for (const clip of sorted) {
      const prev = deduped[deduped.length - 1];
      if (prev && clip.start < prev.end) {
        if (clip.end - clip.start > prev.end - prev.start) {
          deduped[deduped.length - 1] = clip;
        }
        logJob(jobId, `De-duplicated overlap: Keeping longer clip between "${prev.title}" and "${clip.title}"`);
      } else {
        deduped.push(clip);
      }
    }

    highlights = deduped;

    logJob(jobId, `Analysis complete. Found ${highlights.length} premium highlights:`);
    highlights.forEach((h, i) =>
      logJob(jobId, `  [Clip ${i + 1}] [${h.type?.toUpperCase()}] "${h.title}" (${h.start}s – ${h.end}s, dur: ${h.end - h.start}s)`)
    );

    // 14. Auto-merge if requested
    let videoUrl = '';
    if (autoMerge && highlights.length > 0) {
      logJob(jobId, `Auto-Merge active. Handing off to keyframe-accurate FFmpeg process...`);
      videoUrl = await mergeClips(url, highlights, jobId, padding, {
        ffmpeg: binStatus.ffmpeg,
        ytDlp: binStatus.ytDlp,
      });
      logJob(jobId, `Stitch and merge completed successfully! Merged clip URL: ${videoUrl}`);
    }

    return NextResponse.json({
      metadata: {
        title: videoTitle,
        duration: videoDuration,
        thumbnail: videoThumbnail,
        channel: videoChannel,
      },
      highlights,
      jobId,
      videoUrl,
    });
  } catch (error: any) {
    logJob(jobId, `FATAL ERROR during analysis: ${error.message || error}`);
    console.error('Analysis error:', error);
    return NextResponse.json({ error: error.message || 'Failed to analyze video' }, { status: 500 });
  } finally {
    // Cleanup local temp audio
    if (tempAudioPath && fs.existsSync(tempAudioPath)) {
      try {
        fs.unlinkSync(tempAudioPath);
        logJob(jobId, `Cleaned up local temporary audio file.`);
      } catch (e) {
        console.error('Failed to delete temp audio:', e);
      }
    }

    // Cleanup any remaining Gemini uploaded files (safety net)
    if (uploadedFileNames.length > 0 && apiKeyToUse) {
      try {
        const ai = new GoogleGenAI({ apiKey: apiKeyToUse });
        const uniqueNames = [...new Set(uploadedFileNames)];
        for (const name of uniqueNames) {
          try {
            await ai.files.delete({ name });
          } catch (e) {
            console.error('Failed to delete Gemini file:', e);
          }
        }
        logJob(jobId, `Cleaned up Gemini server-side file cache.`);
      } catch (e) {
        console.error('Failed to delete Gemini file:', e);
      }
    }
  }
}



