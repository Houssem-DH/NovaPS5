import { useEffect, useId, useState } from 'react'
import { Activity, AlertTriangle, Gauge, Info, Loader2, Play } from 'lucide-react'
import type {
  DisplayInfo,
  Game,
  GamePerformanceProfile,
  GameSession
} from '@shared/types'
import { cn, messageOf } from '@/lib/utils'

function showRate(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  return value >= 10 ? value.toFixed(1) : value.toFixed(2)
}

function showMs(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  return `${value.toFixed(1)} ms`
}

interface FpsStats {
  latest: number
  average: number
  minimum: number
  maximum: number
  onePercentLow: number
  frameMs: number
}

function fpsStats(session: GameSession | null): FpsStats | null {
  if (!session || session.samples.length === 0) return null
  const values = session.samples.map((sample) => sample.fps).filter((fps) => fps > 0)
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const worstCount = Math.max(1, Math.ceil(sorted.length * 0.01))
  const worst = sorted.slice(0, worstCount)
  const latest = values[values.length - 1]
  return {
    latest,
    average: values.reduce((sum, fps) => sum + fps, 0) / values.length,
    minimum: sorted[0],
    maximum: sorted[sorted.length - 1],
    onePercentLow: worst.reduce((sum, fps) => sum + fps, 0) / worst.length,
    frameMs: latest > 0 ? 1000 / latest : 0
  }
}

function refreshLabel(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return 'unknown refresh'
  return Number.isInteger(hz) ? `${hz} Hz` : `${hz.toFixed(2)} Hz`
}

type VerdictTone = 'good' | 'warn' | 'info'

interface FramerateVerdict {
  label: string
  detail: string
  tone: VerdictTone
}

/**
 * Turn a stable plateau in the sampled average into a plain-language reason.
 * The runtime can only pace presents at 59.94 or 119.88 Hz, so those two
 * averages have specific causes worth spelling out.
 */
function framerateVerdict(
  stats: FpsStats | null,
  display: DisplayInfo | undefined,
  profile: GamePerformanceProfile | null
): FramerateVerdict | null {
  if (!stats) return null
  const average = stats.average
  const refresh = display?.refreshRate ?? 0
  const belowHighFrameRate = refresh > 0 && Math.round(refresh) < 120
  const near = (target: number, tolerance: number): boolean =>
    Math.abs(average - target) <= tolerance

  if (near(59.94, 1.6)) {
    if (belowHighFrameRate && profile?.highFrameRate === false) {
      return {
        tone: 'warn',
        label: '≈60 FPS — display and game limits',
        detail: `The display runs at ${refreshLabel(refresh)} and this game has no 120 Hz mode, so it stays at 60. A faster display alone will not change that.`
      }
    }
    if (belowHighFrameRate) {
      return {
        tone: 'warn',
        label: '≈60 FPS — display limited',
        detail: `The display runs at ${refreshLabel(refresh)}. Set it to 120 Hz or more in Windows display settings to allow more than 60 FPS.`
      }
    }
    if (profile?.highFrameRate === false) {
      return {
        tone: 'warn',
        label: '≈60 FPS — game-side cap',
        detail:
          'This game has no 120 Hz mode, so 60 FPS is its maximum.'
      }
    }
    if (profile?.highFrameRate === true) {
      return {
        tone: 'info',
        label: '≈60 FPS — in-game limit',
        detail:
          'Your display and this game both allow 120 Hz, so the game itself is holding 60 FPS. Look for a performance mode in its own settings.'
      }
    }
    return {
      tone: 'info',
      label: '≈60 FPS',
      detail:
        'This is the normal maximum for games without a 120 Hz mode.'
    }
  }

  if (near(29.97, 1.5)) {
    return {
      tone: 'info',
      label: '≈30 FPS',
      detail:
        'About 30 FPS is normally the game’s quality mode or an internal cap; check its display/performance settings.'
    }
  }

  if (near(119.88, 2.2)) {
    return {
      tone: 'good',
      label: '≈120 FPS',
      detail: 'The game is using its 120 Hz mode.'
    }
  }

  return null
}

function Sparkline({ session }: { session: GameSession }) {
  const gradientId = useId().replace(/:/g, '')
  const fps = session.samples.map((sample) => sample.fps)
  if (fps.length < 2) {
    return (
      <div className="flex h-[72px] items-center justify-center rounded-lg border border-border/50 bg-background/40 text-[11px] text-muted-foreground">
        Waiting for more frames…
      </div>
    )
  }

  const width = 320
  const height = 72
  const padding = 3
  const ceiling = Math.max(60, ...fps) * 1.08
  const guide = ceiling > 62 ? 60 : null
  const guideY =
    guide === null
      ? null
      : height - padding - (guide / ceiling) * (height - padding * 2)
  const step = (width - padding * 2) / (fps.length - 1)
  const point = (value: number, index: number): string => {
    const x = padding + index * step
    const y = height - padding - (Math.min(value, ceiling) / ceiling) * (height - padding * 2)
    return `${x.toFixed(2)},${y.toFixed(2)}`
  }
  const points = fps.map(point).join(' ')
  const area = `${padding},${height - padding} ${points} ${width - padding},${height - padding}`

  return (
    <div className="rounded-lg border border-border/50 bg-background/40 p-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-[72px] w-full text-emerald-400"
        role="img"
        aria-label="Frames per second over the last telemetry samples"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {guideY !== null ? (
          <line
            x1={padding}
            y1={guideY}
            x2={width - padding}
            y2={guideY}
            stroke="currentColor"
            strokeOpacity="0.18"
            strokeDasharray="3 4"
          />
        ) : null}
        <polygon points={area} fill={`url(#${gradientId})`} />
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      {guide !== null ? (
        <div className="mt-1 text-right text-[9px] leading-none text-muted-foreground/70">
          dashed line: 60 FPS
        </div>
      ) : null}
    </div>
  )
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-lg border border-border/50 bg-secondary/20 px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{label}</div>
      <div
        className={cn(
          'mt-0.5 font-mono text-sm font-semibold tabular-nums',
          accent ? 'text-emerald-300' : 'text-foreground/90'
        )}
      >
        {value}
      </div>
    </div>
  )
}

/**
 * Frame rate of the current or last run. The runtime reports one sample every
 * 30 frames, so the chart is a trend line, not a full frame trace.
 */
export function SessionMetrics({ game }: { game: Game }) {
  const telemetryEnabled = game.graphics?.telemetry !== false
  const [display, setDisplay] = useState<DisplayInfo>()
  const [profile, setProfile] = useState<GamePerformanceProfile | null>(null)
  const [session, setSession] = useState<GameSession | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api.displays().then((all) => setDisplay(all.find((one) => one.primary) ?? all[0]), () => {})
    window.api.performance(game.id).then(setProfile, () => setProfile(null))
  }, [game.id])

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined

    const poll = async (): Promise<void> => {
      // Minimized or hidden: nothing to draw, so skip the work; the next visible tick catches up.
      if (document.hidden) return
      try {
        const next = await window.api.session(game.id)
        if (!cancelled) {
          setSession(next)
          setError(null)
        }
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught))
      }
    }

    void poll()
    timer = window.setInterval(() => void poll(), 1000)
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [game.id])

  const stats = fpsStats(session)
  const verdict = framerateVerdict(stats, display, profile)
  const hasSamples = (session?.samples.length ?? 0) > 0
  const live = session?.active === true

  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-muted-foreground" />
          <div>
            <h2 className="text-sm font-medium">Frame rate</h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!telemetryEnabled ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              Monitoring off
            </span>
          ) : live ? (
            <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              Live
            </span>
          ) : hasSamples ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              Last session
            </span>
          ) : (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              Waiting
            </span>
          )}
        </div>
      </div>

      {!telemetryEnabled ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border/50 bg-background/40 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
          <Gauge className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>FPS history is off for this game. Turn it on under Graphics, Advanced.</span>
        </div>
      ) : error ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300">
          <span className="min-w-0 flex-1">{error}</span>
        </div>
      ) : live && !hasSamples ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-border/50 bg-background/40 px-3 py-2.5 text-[11px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          The game is running. Waiting for its first frames…
        </div>
      ) : session && hasSamples ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="FPS" value={showRate(stats?.latest ?? 0)} accent />
            <Stat label="Frame" value={showMs(stats?.frameMs ?? 0)} />
            <Stat label="Average" value={showRate(stats?.average ?? 0)} />
            <Stat label="1% low" value={showRate(stats?.onePercentLow ?? 0)} />
          </div>
          {verdict ? (
            <div
              className={cn(
                'mt-2 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed',
                verdict.tone === 'good' && 'border-emerald-500/25 bg-emerald-500/[0.06]',
                verdict.tone === 'warn' && 'border-amber-500/25 bg-amber-500/[0.06]',
                verdict.tone === 'info' && 'border-sky-500/20 bg-sky-500/[0.06]'
              )}
            >
              {verdict.tone === 'warn' ? (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
              ) : verdict.tone === 'good' ? (
                <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
              ) : (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
              )}
              <div className="min-w-0">
                <span className="font-medium text-foreground/90">{verdict.label}</span>{' '}
                <span className="text-muted-foreground">{verdict.detail}</span>
              </div>
            </div>
          ) : null}
          <div className="mt-2">
            <Sparkline session={session} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
            <span>
              Min <span className="font-mono text-foreground/80">{showRate(stats?.minimum ?? 0)}</span>
            </span>
            <span>
              Max <span className="font-mono text-foreground/80">{showRate(stats?.maximum ?? 0)}</span>
            </span>
            {session.dropped > 0 ? (
              <span className="flex items-center gap-1 text-amber-300">
                <AlertTriangle className="h-3 w-3" />
                {session.dropped} readings missed
              </span>
            ) : null}
          </div>
        </>
      ) : session?.startedAt && !session.telemetry ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-border/50 bg-background/40 px-3 py-2.5 text-[11px] text-muted-foreground">
          <Gauge className="h-3.5 w-3.5" />
          The last session was not recorded.
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-border/50 bg-background/40 px-3 py-2.5 text-[11px] text-muted-foreground">
          <Play className="h-3.5 w-3.5" />
          Play the game to see its frame rate here.
        </div>
      )}

    </section>
  )
}
