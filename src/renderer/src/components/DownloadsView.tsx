import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Download, Gamepad2, Package, X } from 'lucide-react'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { formatBytes, timeAgo } from '@/lib/format'
import { messageOf } from '@/lib/utils'

interface Job {
  id: string
  name: string
  art?: string | null
  message: string
  percent: number
  status: 'running' | 'done' | 'error'
  bytes?: string
  /** Only while downloading: a conversion cannot be interrupted. */
  cancel?: () => void
  open?: () => void
}

/** How many installs and downloads are going on. */
export function useActiveJobs(): number {
  const installing = useLibrary((state) => state.installing?.status === 'running')
  const downloads = useStore((state) => Object.values(state.progress).filter((one) => one.status === 'running').length)
  return downloads + (installing ? 1 : 0)
}

function Art({ src }: { src?: string | null }): ReactNode {
  return (
    <span className="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary">
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <Gamepad2 className="h-6 w-6 text-muted-foreground" />}
    </span>
  )
}

export function DownloadsView() {
  const { installing, installName, games, openInstall, setView, select, setLaunchError } = useLibrary()
  const { progress, entries } = useStore()

  const openGame = (id?: string) =>
    id
      ? () => {
          setView('library')
          select(id)
        }
      : undefined
  const art = (id?: string): string | null => {
    const game = games.find((one) => one.id === id)
    return game ? window.api.artUrl(game, game.cover) : null
  }

  const jobs: Job[] = Object.values(progress).map((one) => ({
    id: one.jobId,
    name: one.gameName,
    art: entries.find((entry) => entry.game.id === one.gameId)?.game.coverUrl,
    message: one.error ?? one.message,
    percent: one.percent,
    status: one.status,
    bytes:
      one.status === 'running' && one.receivedBytes
        ? `${formatBytes(one.receivedBytes)}${one.totalBytes ? ` of ${formatBytes(one.totalBytes)}` : ''}`
        : undefined,
    cancel:
      one.step === 'downloading' || one.step === 'queued'
        ? () => void window.api.storeCancelDownload(one.jobId).catch((error) => setLaunchError(messageOf(error)))
        : undefined,
    open: openGame(one.installedGameId)
  }))
  if (installing) {
    jobs.unshift({
      id: installing.jobId,
      name: installing.gameName ?? installName ?? 'New game',
      art: art(installing.gameId),
      message:
        installing.status === 'done' && installing.launchState === 'failed'
          ? 'Installed, but it did not start in the test'
          : (installing.error ?? installing.message),
      percent: installing.percent,
      status: installing.status,
      open: openGame(installing.gameId)
    })
  }
  const running = jobs.filter((job) => job.status === 'running')
  const finished = jobs.filter((job) => job.status !== 'running')
  const recent = [...games]
    .filter((game) => !finished.some((job) => job.name === game.name))
    .sort((a, b) => b.installedAt - a.installedAt)
    .slice(0, 6)

  return (
    <div className="mx-auto max-w-5xl px-10 pt-10">
      <div className="mb-7 flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Downloads</h1>
        <Button onClick={() => openInstall()}>
          <Package /> Install a game
        </Button>
      </div>

      <section className="mb-10">
        <h2 className="mb-3 font-semibold">In progress</h2>
        {running.length === 0 ? (
          <div className="panel flex flex-col items-center gap-2 px-6 py-14 text-center">
            <Download className="h-8 w-8 text-muted-foreground" />
            <p className="mt-2 text-sm text-muted-foreground">Nothing is downloading or installing.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {running.map((job) => (
              <li key={job.id} className="panel flex items-center gap-5 p-5">
                <Art src={job.art} />
                <div className="min-w-0 flex-1">
                  <div className="mb-3 flex items-baseline justify-between gap-4">
                    <h3 className="truncate text-lg font-semibold">{job.name}</h3>
                    <span className="text-lg font-semibold tabular-nums">{Math.round(job.percent)}%</span>
                  </div>
                  <Progress value={job.percent} aria-label={`Progress of ${job.name}`} />
                  <p className="mt-2.5 flex justify-between gap-4 text-[13px] text-muted-foreground">
                    <span className="truncate">{job.message}</span>
                    <span className="shrink-0 tabular-nums">{job.bytes}</span>
                  </p>
                </div>
                {job.cancel && (
                  <Button size="icon" variant="ghost" aria-label={`Cancel ${job.name}`} onClick={job.cancel}>
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {finished.length + recent.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Recently installed</h2>
          <ul className="panel divide-y divide-border/50">
            {finished.map((job) => (
              <li key={job.id} className="flex items-center gap-4 px-5 py-3.5">
                {job.status === 'error' ? (
                  <AlertTriangle className="h-5 w-5 shrink-0 text-red-400" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{job.name}</p>
                  <p className="mt-0.5 break-words text-[13px] text-muted-foreground">{job.message}</p>
                </div>
                {job.open && (
                  <Button size="sm" variant="outline" onClick={job.open}>
                    Game page
                  </Button>
                )}
              </li>
            ))}
            {recent.map((game) => (
              <li key={game.id} className="flex items-center gap-4 px-5 py-3.5">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{game.name}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {formatBytes(game.sizeBytes)}, installed {timeAgo(game.installedAt).toLowerCase()}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={openGame(game.id)}>
                  Game page
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
