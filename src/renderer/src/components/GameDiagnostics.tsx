import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import type { Game, GameDiagnostics as Diagnostics, RunReport } from '@shared/types'
import { Button } from '@/components/ui/button'
import { cn, messageOf } from '@/lib/utils'

/** How far a run got, in the order the runtime goes through them. */
const STAGES = [
  { id: 'loads', label: 'Files loaded' },
  { id: 'starts', label: 'Game code started' },
  { id: 'first-draw', label: 'First drawing' },
  { id: 'presents', label: 'Picture on screen' }
]

const EXIT = {
  clean: 'Closed normally',
  crash: 'Crashed',
  abort: 'Stopped by the engine',
  killed: 'Was closed from outside'
}

const number = (value?: number | null): string => (value == null ? 'Unknown' : value.toLocaleString())

function Report({ report }: { report: RunReport }) {
  const { run, shaders, stop } = report
  const reached = STAGES.findIndex((stage) => stage.id === run?.stage)
  const missing = report.missing?.functions ?? []

  return (
    <section className="panel p-6">
      <h2 className="text-lg font-semibold">{run?.exit ? EXIT[run.exit] : 'Unknown result'}</h2>
      {stop?.message && <p className="mt-1.5 break-words text-sm text-muted-foreground">{stop.message}</p>}

      <ol className="mt-6 grid gap-3 sm:grid-cols-4">
        {STAGES.map((stage, index) => (
          <li key={stage.id} className={cn('text-sm', index > reached && 'text-muted-foreground')}>
            <span className={cn('mb-2.5 block h-1.5 rounded-full', index <= reached ? 'bg-primary' : 'bg-accent')} />
            <span className="flex items-center gap-1.5 font-medium">
              {index <= reached && <Check className="h-3.5 w-3.5 text-primary" />}
              {stage.label}
              <span className="sr-only">{index <= reached ? ', reached' : ', not reached'}</span>
            </span>
          </li>
        ))}
      </ol>

      <dl className="mt-6 grid grid-cols-2 gap-5 border-t border-border/50 pt-5 text-sm lg:grid-cols-4">
        {[
          ['Frames shown', number(run?.framesPresented)],
          ['Average FPS', run?.averageFps == null ? 'Unknown' : run.averageFps.toFixed(1)],
          ['Shaders built', number(shaders?.compiled)],
          ['Shaders failed', number(shaders?.failed)]
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {missing.length > 0 && (
        <div className="mt-6 border-t border-border/50 pt-5">
          <h3 className="text-sm font-semibold">System functions AnyPS5 does not have yet</h3>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto font-mono text-xs text-muted-foreground">
            {missing.map((one) => (
              <li key={`${one.library}/${one.name}`} className="break-all">
                {one.library} {one.name}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** What happened the last time the game ran, for finding out why it does not work. */
export function GameDiagnostics({ game }: { game: Game }) {
  const [data, setData] = useState<Diagnostics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(() => {
    window.api.diagnostics(game.id).then(
      (next) => {
        setData(next)
        setError(null)
      },
      (caught) => setError(messageOf(caught))
    )
  }, [game.id])
  useEffect(load, [load, game.running])

  const threads = `https://github.com/boykopovar/AnyPS5/discussions/categories/game-bring-up?discussions_q=${encodeURIComponent(
    game.titleId ?? game.name
  )}`

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Other players share what works for each game in AnyPS5&apos;s discussions.
        </p>
        <Button variant="outline" onClick={() => void window.api.openExternal(threads)}>
          <ExternalLink /> Find this game
        </Button>
      </div>

      {error && <p className="text-sm text-red-300">{error}</p>}
      {data?.report ? (
        <Report report={data.report} />
      ) : (
        data && (
          <p className="panel p-6 text-sm text-muted-foreground">
            {game.running
              ? 'The engine writes its report when the game closes.'
              : data.log
                ? 'The last run left no report. That happens when a game crashes or is closed by force. The log below may say why.'
                : 'Play the game once to see how the run went.'}
          </p>
        )
      )}

      {data?.log && (
        <section className="panel overflow-hidden">
          <header className="flex items-center justify-between gap-3 border-b border-border/50 py-3 pl-6 pr-3">
            <h2 className="text-sm font-semibold">
              Log{data.logTruncated && <span className="font-normal text-muted-foreground">, latest part</span>}
            </h2>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={load}>
                <RefreshCw /> Refresh
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  navigator.clipboard.writeText(data.log).then(
                    () => {
                      setCopied(true)
                      setTimeout(() => setCopied(false), 2000)
                    },
                    (caught) => setError(messageOf(caught))
                  )
                }
              >
                {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </header>
          <pre tabIndex={0} aria-label="Game log" className="max-h-96 overflow-auto whitespace-pre-wrap break-words px-6 py-4 font-mono text-xs leading-relaxed text-foreground/85">
            {data.log}
          </pre>
          {data.logPath && (
            <p className="break-all border-t border-border/50 px-6 py-3 text-xs text-muted-foreground">{data.logPath}</p>
          )}
        </section>
      )}
    </div>
  )
}
