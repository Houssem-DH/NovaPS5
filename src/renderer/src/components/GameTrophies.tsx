import { useEffect, useState } from 'react'
import { Lock, Trophy as TrophyIcon } from 'lucide-react'
import type { Game, Trophy, TrophyGrade } from '@shared/types'
import { Segmented } from '@/components/ui/controls'
import { cn, messageOf } from '@/lib/utils'

const GRADES: { grade: TrophyGrade; label: string; color: string }[] = [
  { grade: 'platinum', label: 'Platinum', color: 'text-sky-200' },
  { grade: 'gold', label: 'Gold', color: 'text-yellow-400' },
  { grade: 'silver', label: 'Silver', color: 'text-zinc-300' },
  { grade: 'bronze', label: 'Bronze', color: 'text-orange-400' }
]

export function GradeMark({ grade }: { grade: TrophyGrade }) {
  const { label, color } = GRADES.find((one) => one.grade === grade)!
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <TrophyIcon className={cn('h-3.5 w-3.5', color)} /> {label}
    </span>
  )
}

export function TrophyImage({ trophy, className }: { trophy: Trophy; className?: string }) {
  const earned = trophy.unlockedAt !== null
  const secret = trophy.hidden && !earned
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary', className)}>
      {trophy.icon && !secret ? (
        <img src={trophy.icon} alt="" draggable={false} className={cn('h-full w-full object-cover', !earned && 'opacity-40 grayscale')} />
      ) : (
        <Lock className="h-4 w-4 text-muted-foreground" />
      )}
    </span>
  )
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="h-1.5 overflow-hidden rounded-full bg-primary/20"
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </div>
  )
}

/** The game's trophies, read again after each run. `null` while loading. */
export function useTrophies(game: Game): { trophies: Trophy[] | null; error: string | null } {
  const [trophies, setTrophies] = useState<Trophy[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const language = game.graphics?.language
  useEffect(() => {
    let current = true
    const load = (): void => {
      window.api.trophies(game.id).then(
        (list) => {
          if (!current) return
          setTrophies(list)
          setError(null)
        },
        (caught) => current && setError(messageOf(caught))
      )
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      current = false
      window.removeEventListener('focus', load)
    }
  }, [game.id, game.running, game.installedAt, language])
  return { trophies, error }
}

type Show = 'all' | 'earned' | 'locked'

export function GameTrophies({ game, trophies, error }: { game: Game; trophies: Trophy[] | null; error: string | null }) {
  const [show, setShow] = useState<Show>('all')
  if (error) return <p className="text-sm text-red-300">{error}</p>
  if (!trophies) return null
  if (trophies.length === 0) {
    return (
      <div className="panel flex flex-col items-center gap-2 px-6 py-16 text-center">
        <TrophyIcon className="h-8 w-8 text-muted-foreground" />
        <h2 className="mt-2 font-semibold">This game has no trophies</h2>
        <p className="text-sm text-muted-foreground">Its files do not contain a trophy list.</p>
      </div>
    )
  }

  const earned = trophies.filter((trophy) => trophy.unlockedAt !== null)
  const listed = trophies
    .filter((trophy) => show === 'all' || (trophy.unlockedAt !== null) === (show === 'earned'))
    // Newest first, then the ones still to earn in the game's own order.
    .sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0))

  return (
    <div className="space-y-5">
      <section className="panel flex flex-wrap items-center gap-x-10 gap-y-5 p-6">
        <div className="min-w-60 flex-1">
          <p className="mb-3 text-lg font-semibold">
            {earned.length} of {trophies.length} earned
          </p>
          <Meter value={earned.length} max={trophies.length} label="Trophies earned" />
        </div>
        <dl className="flex gap-7">
          {GRADES.map(({ grade, label, color }) => {
            const all = trophies.filter((trophy) => trophy.grade === grade)
            if (all.length === 0) return null
            return (
              <div key={grade} className="text-center">
                <dt className="text-xs text-muted-foreground">
                  <TrophyIcon className={cn('mx-auto mb-1.5 h-5 w-5', color)} />
                  {label}
                </dt>
                <dd className="mt-0.5 text-sm font-semibold">
                  {all.filter((trophy) => trophy.unlockedAt !== null).length}/{all.length}
                </dd>
              </div>
            )
          })}
        </dl>
      </section>

      {game.compatibility?.trophyData === 'placeholders' && (
        <p className="rounded-xl bg-amber-500/10 px-5 py-3.5 text-sm text-amber-200">
          This game runs with placeholder trophies, so it may not record new ones. You can change that under
          Compatibility.
        </p>
      )}

      <Segmented
        label="Show"
        value={show}
        options={[
          { value: 'all', label: `All ${trophies.length}` },
          { value: 'earned', label: `Earned ${earned.length}` },
          { value: 'locked', label: `Not earned ${trophies.length - earned.length}` }
        ]}
        onChange={setShow}
      />

      {listed.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {show === 'earned' ? 'Nothing earned yet. Trophies you earn while playing show up here.' : 'You earned every trophy.'}
        </p>
      )}
      <ul className="grid gap-3 xl:grid-cols-2">
        {listed.map((trophy) => {
          const secret = trophy.hidden && trophy.unlockedAt === null
          return (
            <li key={`${trophy.set}/${trophy.id}`} className="panel flex items-center gap-4 p-3.5">
              <TrophyImage trophy={trophy} className="h-14 w-14" />
              <div className="min-w-0 flex-1">
                <h3 className={cn('truncate text-sm font-semibold', trophy.unlockedAt === null && 'text-foreground/75')}>
                  {secret ? 'Hidden trophy' : trophy.name}
                </h3>
                <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">
                  {secret ? 'The game keeps this one a secret until you earn it.' : trophy.detail}
                </p>
                {trophy.progress && trophy.unlockedAt === null && !secret && (
                  <div className="mt-2 flex items-center gap-3">
                    <div className="flex-1">
                      <Meter value={trophy.progress.value} max={trophy.progress.target} label={`Progress of ${trophy.name}`} />
                    </div>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {trophy.progress.value.toLocaleString()} / {trophy.progress.target.toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
              <div className="shrink-0 space-y-1 text-right">
                <GradeMark grade={trophy.grade} />
                {trophy.unlockedAt !== null && (
                  <p className="text-xs text-muted-foreground">{new Date(trophy.unlockedAt).toLocaleDateString()}</p>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Trophy progress on the overview, with the newest ones. */
export function TrophySummary({ trophies, onOpen }: { trophies: Trophy[]; onOpen: () => void }) {
  const earned = trophies
    .filter((trophy) => trophy.unlockedAt !== null)
    .sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0))
  const shown = [...earned, ...trophies.filter((trophy) => trophy.unlockedAt === null && !trophy.hidden)].slice(0, 6)
  return (
    <section className="panel p-6">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="font-semibold">Trophies</h2>
        <button onClick={onOpen} className="rounded text-sm font-medium text-primary hover:underline">
          See all {trophies.length}
        </button>
      </div>
      <Meter value={earned.length} max={trophies.length} label="Trophies earned" />
      <p className="mt-2 text-sm text-muted-foreground">
        {earned.length} of {trophies.length} earned
      </p>
      <ul className="mt-4 flex max-h-12 flex-wrap gap-2.5 overflow-hidden">
        {shown.map((trophy) => (
          <li key={`${trophy.set}/${trophy.id}`} title={`${trophy.name}${trophy.unlockedAt === null ? ', not earned' : ''}`}>
            <TrophyImage trophy={trophy} className="h-12 w-12" />
          </li>
        ))}
      </ul>
    </section>
  )
}
