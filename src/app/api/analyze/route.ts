import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs';
import { getBinariesStatus } from '@/lib/bin-manager';
import { runBinary } from '@/lib/cmd-runner';
import { mergeClips } from '@/lib/video-processor';
import { GoogleGenAI } from '@google/genai';

const TEMP_DIR = path.join(process.cwd(), 'temp');

// ─────────────────────────────────────────────────────────────────────────────
// Build the gaming highlight prompt based on game mode
// ─────────────────────────────────────────────────────────────────────────────
function buildGamingPrompt(
  totalDurationSecs: number,
  maxClips: number,
  gameMode: string,
  customPrompt?: string
): string {
  const durationMins = Math.floor(totalDurationSecs / 60);
  const durationRemSecs = Math.floor(totalDurationSecs % 60);

  // If user has a custom prompt, inject it with timestamp rules appended
  if (customPrompt && customPrompt.trim()) {
    return `${customPrompt.trim()}

The audio is ${durationMins} minutes ${durationRemSecs} seconds long (${totalDurationSecs} seconds total).

CRITICAL TIMESTAMP RULES:
- "start" and "end" MUST be whole INTEGER SECONDS from the start of the video.
- Example: 4 minutes 30 seconds = 270  (NOT 4.5 or "4:30")
- Example: 1 hour 2 min 15 sec = 3735  (NOT 62.15 or 62:15)
- Each clip: minimum 20 seconds, maximum 120 seconds long.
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
      ? 'Battle Royale game (e.g. PUBG, Warzone, Fortnite, Free Fire) — listen for final circles, squad wipes, vehicle chases, and clutch last-alive moments'
      : gameMode === 'casual'
      ? 'casual / variety gaming stream — listen for funny moments, fails, unexpected events, and hype reactions'
      : 'FPS / tactical shooter (e.g. Valorant, CS2, Apex Legends, COD) — listen for gunfights, ability usage, kill streaks, and clutch rounds';

  return `You are a WORLD-CLASS gaming highlight reel editor. Analyze this ${gameModeContext} audio and extract the ABSOLUTE BEST moments for a viral highlight reel.

Audio duration: ${durationMins} minutes ${durationRemSecs} seconds (${totalDurationSecs} total seconds).

════════════════════════════════════════════
🎯 PRIORITY HIGHLIGHT TYPES — SCAN ALL OF THESE:
════════════════════════════════════════════

🔫 MULTI-KILL MOMENTS  ← HIGHEST PRIORITY
• Double Kill — 2 rapid kills + player reacts
• Triple Kill — 3 kills in a row, voice goes CRAZY
• Quad Kill / 4K — player screams, teammates hype up
• ACE / Penta Kill — entire enemy team wiped, maximum energy
• Kill Streak — rapid consecutive kills, fast confirmation dings

🎯 CLUTCH PLAYS  ← VERY HIGH PRIORITY
• 1v2, 1v3, 1v4 — player outnumbered and WINS
• Last alive on team, clutching the round/match
• Defusing bomb / planting while outnumbered
• Comeback from near-death or impossible situations

⚡ CRAZY MOVEMENT & MECHANICAL SKILL
• Bunny hop or strafe while shooting accurately
• Quick-scope / no-scope sniper kills
• 360-degree flick shot or off-angle kill
• Jumping out a window mid-fight and still winning
• Lightning-fast reaction time kills on peeking enemies
• Knife kill, melee kill, or grenade kill during chaos

😂 FUNNIEST / MOST UNEXPECTED MOMENTS
• Accidental team kill — player laughs or apologizes
• Dying in the stupidest possible way right after a win
• Killing through a wall or object by accident
• Getting downed by fall damage after surviving a clutch
• Wasting an expensive ability / ult for zero effect
• Badly aimed grenade that backfires spectacularly
• Getting run over by a vehicle or environment kill
• Player rage-muting or arguing with a teammate
• Dying to the very last bullet in an enemy mag

🔥 HYPE / CELEBRATION MOMENTS
• Victory screen with player screaming or celebrating
• Eliminating the enemy MVP / most dangerous player
• Winning a ranked match in a high-stress clutch
• Player reading wild chat reactions during a hype moment
• First blood or early dominant kills

💥 INTENSE BATTLES & FIREFIGHTS
• Sustained firefight 15-40 seconds with constant gunshots
• Multiple enemies pushing from different angles at once
• Rapid call-outs: "He's A, he's B, two left!"
• Healing or reviving under intense fire
• High-stakes round with critical commentary

════════════════════════════════════════════
🔊 AUDIO SIGNALS TO DETECT:
════════════════════════════════════════════
• Kill confirmation ding/sound → potential multi-kill
• Voice pitch spikes upward → exciting moment
• Rapid-fire speech / call-outs → intense fight
• Genuine laughter (not forced) → funny moment
• Full-volume scream → extremely exciting or shocking
• Silence → sudden chaos = clutch build-up
• Teammate voices joining in → big moment
• Dense gunshots / rapid fire bursts → multi-kill sequence
• Ability activation sounds at key moments
• Chat/stream shoutouts during peak moments

════════════════════════════════════════════
⚠️  TIMESTAMP FORMAT — STRICTLY REQUIRED:
════════════════════════════════════════════
• "start" and "end" = WHOLE INTEGER SECONDS from video start
• 4 minutes 30 seconds → 270   ✓ CORRECT
• 4.5  or  "4:30"              ✗ WRONG — breaks the system
• 1 hour 15 min 45 sec → 4545  ✓ CORRECT
• Minimum clip duration: 20 seconds  (end - start >= 20)
• Maximum clip duration: 120 seconds (end - start <= 120)
• NO overlapping clips
• Sort by start time, earliest first
• Find AT LEAST ${maxClips} clips — scan the ENTIRE ${durationMins}-minute video, don't stop early
• Ensure VARIETY: find clutches AND multi-kills AND funny moments AND movement plays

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
  let uploadedFileName = '';
  let apiKeyToUse = '';

  try {
    const {
      url,
      apiKey,
      prompt,
      autoMerge = false,
      padding = 1,
      maxClips = 15,
      gameMode = 'fps',
    } = await request.json();

    if (!url) {
      return NextResponse.json({ error: 'YouTube URL is required' }, { status: 400 });
    }

    // 1. Verify binaries are ready
    const binStatus = await getBinariesStatus();
    if (!binStatus.isReady || !binStatus.ytDlp || !binStatus.ffmpeg) {
      return NextResponse.json(
        { error: 'Binary dependencies (yt-dlp or ffmpeg) are not ready. Please call the /api/setup endpoint.' },
        { status: 500 }
      );
    }

    // 2. Establish API Key
    apiKeyToUse = apiKey || process.env.GEMINI_API_KEY || '';
    if (!apiKeyToUse) {
      return NextResponse.json(
        { error: 'Gemini API Key is missing. Please provide it in the Settings panel.' },
        { status: 400 }
      );
    }

    // 3. Ensure temp directory exists
    if (!fs.existsSync(TEMP_DIR)) {
      fs.mkdirSync(TEMP_DIR, { recursive: true });
    }

    const jobId = Math.random().toString(36).substring(2, 9);
    tempAudioPath = path.join(TEMP_DIR, `${jobId}_audio.mp3`);

    // 4. Fetch metadata
    console.log(`[Job ${jobId}] Fetching metadata for ${url}...`);
    const metadataStr = await runBinary(binStatus.ytDlp, [
      '--dump-json',
      '--no-playlist',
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

    console.log(`[Job ${jobId}] Metadata: "${videoTitle}" | ${videoDuration}s (${Math.floor(videoDuration / 60)} min)`);

    // 5. Download audio track
    console.log(`[Job ${jobId}] Downloading audio track...`);
    await runBinary(binStatus.ytDlp, [
      '-f', 'ba[abr<=96]/ba',
      '-x',
      '--audio-format', 'mp3',
      '--ffmpeg-location', binStatus.ffmpeg,
      '-o', tempAudioPath,
      '--no-playlist',
      url,
    ]);

    if (!fs.existsSync(tempAudioPath)) {
      throw new Error('Failed to download audio track — file was not created');
    }

    const audioSizeMB = (fs.statSync(tempAudioPath).size / 1024 / 1024).toFixed(2);
    console.log(`[Job ${jobId}] Audio downloaded: ${audioSizeMB} MB`);

    // 6. Upload to Gemini Files API
    console.log(`[Job ${jobId}] Uploading audio to Gemini...`);
    const ai = new GoogleGenAI({ apiKey: apiKeyToUse });

    const uploadResult = await ai.files.upload({
      file: tempAudioPath,
      config: { mimeType: 'audio/mp3' },
    });
    uploadedFileName = uploadResult.name || '';
    console.log(`[Job ${jobId}] Uploaded: ${uploadedFileName}`);

    // 7. Wait for file to become ACTIVE
    console.log(`[Job ${jobId}] Waiting for file to become ACTIVE...`);
    let fileState = await ai.files.get({ name: uploadedFileName });
    let attempts = 0;
    while (fileState.state === 'PROCESSING' && attempts < 20) {
      console.log(`[Job ${jobId}] Still PROCESSING... attempt ${attempts + 1}/20`);
      await new Promise((r) => setTimeout(r, 2000));
      fileState = await ai.files.get({ name: uploadedFileName });
      attempts++;
    }

    if (fileState.state !== 'ACTIVE') {
      throw new Error(`Gemini file processing failed — state: ${fileState.state}`);
    }
    console.log(`[Job ${jobId}] File ACTIVE ✓`);

    // 8. Build prompt and run analysis
    const clampedMaxClips = Math.max(5, Math.min(25, maxClips));
    const aiPrompt = buildGamingPrompt(videoDuration, clampedMaxClips, gameMode, prompt);

    console.log(`[Job ${jobId}] Running AI analysis (maxClips=${clampedMaxClips}, gameMode=${gameMode})...`);
    const aiResponse = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          role: 'user',
          parts: [
            {
              fileData: {
                fileUri: uploadResult.uri,
                mimeType: uploadResult.mimeType || 'audio/mp3',
              },
            },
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

    const responseText = aiResponse.text || '[]';
    console.log(`[Job ${jobId}] AI response received — ${responseText.length} chars`);

    // 9. Parse JSON response
    type Highlight = { start: number; end: number; title: string; reason: string; type: string };
    let highlights: Highlight[] = [];

    try {
      const parsed = JSON.parse(responseText.trim());
      highlights = Array.isArray(parsed) ? parsed : [];
    } catch {
      console.warn(`[Job ${jobId}] Direct JSON parse failed — trying extraction...`);
      const match =
        responseText.match(/```json([\s\S]*?)```/) ||
        responseText.match(/```([\s\S]*?)```/) ||
        responseText.match(/(\[[\s\S]*?\])/);
      if (match) {
        try {
          const raw = (match[1] ?? match[0]).trim();
          const parsed = JSON.parse(raw);
          highlights = Array.isArray(parsed) ? parsed : [];
          console.log(`[Job ${jobId}] Extracted ${highlights.length} clips from wrapped JSON`);
        } catch {
          console.error(`[Job ${jobId}] JSON extraction failed. Preview: ${responseText.substring(0, 400)}`);
        }
      }
    }

    console.log(`[Job ${jobId}] Raw AI clips: ${highlights.length}`);

    // 10. Auto-fix timestamp units if AI returned minutes instead of seconds
    if (highlights.length > 0) {
      const maxTs = Math.max(...highlights.map((h) => h.end));
      const allTiny = highlights.every((h) => h.end - h.start < 2);

      if (allTiny || (videoDuration > 600 && maxTs < videoDuration / 30)) {
        console.log(`[Job ${jobId}] ⚠ Timestamp unit mismatch (maxTs=${maxTs}, vidDur=${videoDuration}). Auto-converting...`);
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

          if (e - s < 20) e = s + 25;
          if (e > videoDuration) { e = Math.floor(videoDuration) - 1; s = Math.max(0, e - 30); }
          return { ...h, start: s, end: e };
        });

        console.log(`[Job ${jobId}] Converted sample: ${highlights[0]?.start}s – ${highlights[0]?.end}s`);
      }
    }

    // 11. Round to integers
    highlights = highlights.map((h) => ({ ...h, start: Math.round(h.start), end: Math.round(h.end) }));

    // 12. Filter invalid clips
    const valid = highlights.filter((h) => {
      const dur = h.end - h.start;
      if (dur < 8) {
        console.log(`[Job ${jobId}] ✗ Too short: "${h.title}" (${h.start}–${h.end}, ${dur}s)`);
        return false;
      }
      if (h.start < 0 || h.end > videoDuration + 15) {
        console.log(`[Job ${jobId}] ✗ Out of bounds: "${h.title}" (${h.start}–${h.end})`);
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
        console.log(`[Job ${jobId}] ⚠ Overlap removed: "${clip.title}"`);
      } else {
        deduped.push(clip);
      }
    }

    highlights = deduped;

    console.log(`[Job ${jobId}] ✅ Final ${highlights.length} highlight clips:`);
    highlights.forEach((h, i) =>
      console.log(`  [${i + 1}] [${h.type?.toUpperCase()}] "${h.title}" @ ${h.start}s–${h.end}s (${h.end - h.start}s)`)
    );

    // 14. Auto-merge if requested
    let videoUrl = '';
    if (autoMerge && highlights.length > 0) {
      console.log(`[Job ${jobId}] Auto-Merge enabled — merging ${highlights.length} clips...`);
      videoUrl = await mergeClips(url, highlights, jobId, padding, {
        ffmpeg: binStatus.ffmpeg,
        ytDlp: binStatus.ytDlp,
      });
      console.log(`[Job ${jobId}] Merge complete: ${videoUrl}`);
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
    console.error('Analysis error:', error);
    return NextResponse.json({ error: error.message || 'Failed to analyze video' }, { status: 500 });
  } finally {
    // Cleanup local temp audio
    if (tempAudioPath && fs.existsSync(tempAudioPath)) {
      try {
        fs.unlinkSync(tempAudioPath);
        console.log(`Cleaned up temp audio: ${tempAudioPath}`);
      } catch (e) {
        console.error('Failed to delete temp audio:', e);
      }
    }

    // Cleanup Gemini uploaded file
    if (uploadedFileName && apiKeyToUse) {
      try {
        const ai = new GoogleGenAI({ apiKey: apiKeyToUse });
        await ai.files.delete({ name: uploadedFileName });
        console.log(`Cleaned up Gemini file: ${uploadedFileName}`);
      } catch (e) {
        console.error('Failed to delete Gemini file:', e);
      }
    }
  }
}
