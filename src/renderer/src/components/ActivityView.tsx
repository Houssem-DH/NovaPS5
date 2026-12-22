import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Gamepad2 } from 'lucide-react'
import type { ActivityOverview, Game, PlaySession } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { playTime, timeAgo } from '@/lib/format'
import { cn, messageOf } from '@/lib/utils'
import { GradeMark, Meter, TrophyImage } from './GameTrophies'

const DAYS = 14

interface Day {
  date: Date
  seconds: number
  games: string[]
}

/** The last two weeks, one entry per day. A run counts for the day it started. */
function lastDays(sessions: PlaySession[]): Day[] {
  const today = new Date()
  return Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DAYS - 1 - index))
    const runs = sessions.filter((run) => new Date(run.startedAt).toDateString() === date.toDateString())
    return {
      date,
      seconds: runs.reduce((sum, run) => sum + run.seconds, 0),
      games: [...new Set(runs.map((run) => run.name))]
    }
  })
}

/** A round axis top, in hours, that splits into two even steps. */
function axisTop(seconds: number): number {
  const hours = seconds / 3600
  return [0.5, 1, 2, 4, 6, 8, 12, 16, 24].find((top) => top >= hours) ?? Math.ceil(hours / 2) * 2
}

const hoursLabel = (hours: number): string => (hours === 0 ? '0' : hours < 1 ? `${hours * 60} min` : `${hours} h`)

function PlayedChart({ days }: { days: Day[] }) {
  const [active, setActive] = useState<number | null>(null)
  const top = axisTop(Math.max(...days.map((day) => day.seconds)))
  const day = active === null ? null : days[active]
  const label = (date: Date): string => date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    <figure className="relative">
      <div className="flex h-64 gap-3" onMouseLeave={() => setActive(null)}>
        <div aria-hidden className="relative w-10 text-right text-xs tabular-nums text-muted-foreground">
          {[top, top / 2, 0].map((hours, index) => (
            <span key={index} className="absolute right-0 -translate-y-1/2" style={{ top: `${index * 50}%` }}>
              {hoursLabel(hours)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {[0, 50, 100].map((at) => (
            <div key={at} className="absolute inset-x-0 h-px bg-border" style={{ top: `${at}%` }} />
          ))}
          <div className="absolute inset-0 flex">
            {days.map((one, index) => (
              <button
                key={one.date.getTime()}
                aria-label={`${label(one.date)}: ${one.seconds ? playTime(one.seconds) : 'not played'}`}
                onMouseEnter={() => setActive(index)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
                className={cn('flex flex-1 items-end justify-center rounded transition-colors', active === index && 'bg-white/5')}
              >
                <span
                  className="w-3/5 max-w-6 rounded-t bg-[hsl(var(--chart))]"
                  style={{ height: one.seconds ? `max(3px, ${(one.seconds / 3600 / top) * 100}%)` : 0 }}
                />
              </button>
            ))}
          </div>
          {day && active !== null && (
            <div
              className="pointer-events-none absolute bottom-full z-10 mb-1 w-48 -translate-x-1/2 rounded-lg border border-border bg-popover p-3 text-xs shadow-xl"
              style={{ left: `clamp(5rem, ${((active + 0.5) / DAYS) * 100}%, calc(100% - 5rem))` }}
            >
              <p className="text-muted-foreground">{label(day.date)}</p>
              <p className="mt-0.5 text-sm font-semibold">{day.seconds ? playTime(day.seconds) : 'Not played'}</p>
              {day.games.length > 0 && <p className="mt-1 text-muted-foreground">{day.games.join(', ')}</p>}
            </div>
          )}
        </div>
      </div>
      <div aria-hidden className="mt-2 flex pl-[3.25rem] text-xs tabular-nums text-muted-foreground">
        {days.map((one, index) => (
          <span key={index} className="flex-1 text-center">
            {index % 2 === 1 ? (index === DAYS - 1 ? 'Today' : one.date.getDate()) : ''}
          </span>
        ))}
      </div>
    </figure>
  )
}

function Cover({ game, className }: { game?: Game; className?: string }) {
  const art = game && window.api.artUrl(game, game.cover)
  return (
    <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary', className)}>
      {art ? (
        <img src={art} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <Gamepad2 className="h-4 w-4 text-muted-foreground" />
      )}
    </span>
  )
}

function Panel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('panel min-w-0 p-6', className)}>
      <h2 className="mb-5 font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export function ActivityView() {
  const { games, setView, select } = useLibrary()
  const [data, setData] = useState<ActivityOverview | null>(null)
  const [error, setError] = useState<string | null>(null)

  // `games` changes when one starts, ends or is removed.
  useEffect(() => {
    window.api.activity().then(setData, (caught) => setError(messageOf(caught)))
  }, [games])

  const open = (id: string): void => {
    setView('library')
    select(id)
  }
  const byId = new Map(games.map((game) => [game.id, game]))
  const played = games
    .filter((game) => game.playTimeSeconds)
    .sort((a, b) => (b.playTimeSeconds ?? 0) - (a.playTimeSeconds ?? 0))
  const total = played.reduce((sum, game) => sum + (game.playTimeSeconds ?? 0), 0)
  const longest = played[0]?.playTimeSeconds ?? 0

  const header = <h1 className="mb-7 text-3xl font-bold tracking-tight">Activity</h1>
  if (!data) {
    return (
      <div className="page pt-10">
        {header}
        {error && <p className="text-sm text-red-300">{error}</p>}
      </div>
    )
  }

  const days = lastDays(data.sessions)
  const recentSeconds = days.reduce((sum, day) => sum + day.seconds, 0)
  const earned = data.trophies.reduce((sum, one) => sum + one.unlocked, 0)
  const possible = data.trophies.reduce((sum, one) => sum + one.total, 0)
  const runs = data.sessions.slice(-8).reverse()

  return (
    <div className="page pt-10">
      {header}
      {error && <p className="mb-5 text-sm text-red-300">{error}</p>}
      <dl className="mb-5 grid grid-cols-2 gap-5 xl:grid-cols-4">
        {[
          ['Played in total', total ? playTime(total) : 'Nothing yet'],
          ['Last 2 weeks', recentSeconds ? playTime(recentSeconds) : 'Nothing yet'],
          ['Games played', `${played.length} of ${games.length}`],
          ['Trophies earned', possible ? `${earned} of ${possible}` : 'None yet']
        ].map(([label, value]) => (
          <div key={label} className="panel p-5">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1.5 text-2xl font-bold tracking-tight">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-5 xl:grid-cols-[3fr_2fr]">
        <Panel title="Time played, last 2 weeks">
          {recentSeconds > 0 ? (
            <PlayedChart days={days} />
          ) : (
            <p className="py-12 text-center text-sm text-muted-foreground">
              Play a game and your days show up here. Time from before this version is only in the totals.
            </p>
          )}
        </Panel>

        <Panel title="Newest trophies">
          {data.recentTrophies.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">Trophies you earn while playing show up here.</p>
          ) : (
            <ul className="space-y-4">
              {data.recentTrophies.slice(0, 5).map(({ gameId, trophy }) => (
                <li key={`${gameId}/${trophy.set}/${trophy.id}`} className="flex items-center gap-3.5">
                  <TrophyImage trophy={trophy} className="h-11 w-11" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{trophy.name}</p>
                    <button onClick={() => open(gameId)} className="block max-w-full truncate rounded text-[13px] text-muted-foreground hover:text-foreground">
                      {byId.get(gameId)?.name}
                    </button>
                  </div>
                  <div className="shrink-0 text-right">
                    <GradeMark grade={trophy.grade} />
                    <p className="mt-0.5 text-xs text-muted-foreground">{timeAgo(trophy.unlockedAt ?? undefined)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Most played">
          {played.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing played yet.</p>
          ) : (
            <ul className="space-y-4">
              {played.slice(0, 6).map((game) => {
                const trophies = data.trophies.find((one) => one.gameId === game.id)
                return (
                  <li key={game.id}>
                    <button onClick={() => open(game.id)} className="flex w-full items-center gap-3.5 rounded-lg text-left">
                      <Cover game={game} />
                      <span className="min-w-0 flex-1">
                        <span className="mb-2 flex items-baseline justify-between gap-4 text-sm">
                          <span className="truncate font-semibold">{game.name}</span>
                          <span className="shrink-0 text-[13px] text-muted-foreground">
                            {trophies && `${trophies.unlocked}/${trophies.total} trophies, `}
                            {playTime(game.playTimeSeconds)}
                          </span>
                        </span>
                        <Meter value={game.playTimeSeconds ?? 0} max={longest} label={`Time played, ${game.name}`} />
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <Panel title="Recent sessions">
          {runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sessions yet.</p>
          ) : (
            <ul className="space-y-3">
              {runs.map((run) => (
                <li key={`${run.gameId}/${run.startedAt}`} className="flex items-center gap-3.5 text-sm">
                  <Cover game={byId.get(run.gameId)} className="h-9 w-9" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{byId.get(run.gameId)?.name ?? run.name}</span>
                    <span className="text-[13px] text-muted-foreground">
                      {timeAgo(run.startedAt)}
                      {!byId.has(run.gameId) && ', no longer installed'}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{playTime(run.seconds || 1)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}
