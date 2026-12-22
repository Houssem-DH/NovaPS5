import { useState } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import { AlertTriangle, ArrowLeft, Check, Gamepad2, MoreHorizontal, Pencil, Star } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { formatBytes, playTime, timeAgo } from '@/lib/format'
import { cn, messageOf } from '@/lib/utils'
import { GameGraphicsSettings } from './GameGraphics'
import { GameCompatibilitySettings } from './GameCompatibility'
import { GameControlsSettings } from './GameControls'
import { GameDiagnostics } from './GameDiagnostics'
import { GameNotes } from './GameNotes'
import { GameSaves } from './GameSaves'
import { GameScreenshots } from './GameScreenshots'
import { GameTrophies, TrophySummary, useTrophies } from './GameTrophies'
import { PlayButton } from './PlayButton'
import { SessionMetrics } from './SessionMetrics'

const TABS = [
  ['overview', 'Overview'],
  ['trophies', 'Trophies'],
  ['graphics', 'Graphics'],
  ['controls', 'Sound and controls'],
  ['screenshots', 'Screenshots'],
  ['saves', 'Saves'],
  ['compatibility', 'Compatibility'],
  ['lastrun', 'Last run']
]

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-lg font-semibold" title={value}>
        {value}
      </dd>
    </div>
  )
}

function Title({ game }: { game: Game }) {
  const rename = useLibrary((state) => state.rename)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (draft === null) {
    return (
      <h1 className="group flex items-center gap-2 text-4xl font-bold leading-tight tracking-tight text-white">
        <span className="min-w-0 break-words">{game.name}</span>
        <button
          aria-label="Rename game"
          onClick={() => setDraft(game.name)}
          className="rounded-md p-1.5 text-white/60 transition hover:bg-white/10 hover:text-white"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </h1>
    )
  }
  return (
    <form
      className="max-w-md"
      onSubmit={(event) => {
        event.preventDefault()
        rename(game.id, draft).then(
          () => {
            setDraft(null)
            setError(null)
          },
          (caught) => setError(messageOf(caught))
        )
      }}
    >
      <div className="flex gap-2">
        <Input
          autoFocus
          aria-label="Game name"
          value={draft}
          maxLength={90}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && setDraft(null)}
          className="bg-background/80"
        />
        <Button type="submit" size="icon" aria-label="Save name">
          <Check />
        </Button>
      </div>
      {error && <p className="mt-1.5 text-xs text-red-300">{error}</p>}
    </form>
  )
}

export function GameDetail({ game }: { game: Game }) {
  const { select, setDetails, setLaunchError, openMenu } = useLibrary()
  const { trophies, error: trophyError } = useTrophies(game)
  const [tab, setTab] = useState('overview')
  const cover = window.api.artUrl(game, game.cover)
  const hero = window.api.artUrl(game, game.hero) ?? cover
  const problem =
    game.status === 'error'
      ? game.error
      : game.launchState === 'failed' && !game.playTimeSeconds
        ? `The test after installing did not succeed: ${game.launchDetail}`
        : null

  return (
    <div>
      <header className="relative">
        <div className="absolute inset-0 overflow-hidden">
          {hero ? (
            <img src={hero} alt="" draggable={false} className="h-full w-full object-cover object-[50%_25%]" />
          ) : (
            <div className="cover-fallback h-full w-full" />
          )}
          <div className="art-fade absolute inset-0" />
        </div>

        <div className="page relative pb-8 pt-6">
          <Button variant="ghost" size="sm" onClick={() => select(null)} className="-ml-3 text-white">
            <ArrowLeft /> Library
          </Button>
          <div className="mt-28 flex items-end gap-7">
            <div className="h-48 w-36 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/20">
              {cover ? (
                <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />
              ) : (
                <div className="cover-fallback flex h-full w-full items-center justify-center">
                  <Gamepad2 className="h-10 w-10 text-muted-foreground/40" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap gap-2">
                {game.running ? (
                  <Badge variant="success">Running</Badge>
                ) : game.status === 'error' ? (
                  <Badge variant="destructive">Needs attention</Badge>
                ) : null}
                {game.titleId && <Badge variant="secondary">{game.titleId}</Badge>}
                {game.collections?.map((name) => (
                  <Badge key={name} variant="secondary">
                    {name}
                  </Badge>
                ))}
              </div>
              <Title key={game.id} game={game} />
              <div className="mt-4 flex flex-wrap gap-2.5">
                <PlayButton game={game} />
                <Button
                  size="lg"
                  variant="secondary"
                  aria-pressed={!!game.favorite}
                  onClick={() =>
                    void setDetails(game.id, { favorite: !game.favorite }).catch((error) => setLaunchError(messageOf(error)))
                  }
                >
                  <Star className={cn(game.favorite && 'text-primary')} fill={game.favorite ? 'currentColor' : 'none'} />
                  Favourite
                </Button>
                <Button
                  size="lg"
                  variant="secondary"
                  aria-label="More"
                  className="px-4"
                  onClick={(event) => {
                    const { left, bottom } = event.currentTarget.getBoundingClientRect()
                    openMenu({ id: game.id, x: left, y: bottom + 4 })
                  }}
                >
                  <MoreHorizontal />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="page">
        {problem && (
          <div className="mb-7 flex flex-wrap items-center gap-3 rounded-xl bg-amber-500/10 px-5 py-4 text-sm text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <p className="min-w-0 flex-1 basis-64 break-words">{problem}</p>
            {game.status !== 'error' && (
              <Button size="sm" variant="secondary" onClick={() => setTab('lastrun')}>
                See what happened
              </Button>
            )}
          </div>
        )}

        <Tabs.Root value={tab} onValueChange={setTab}>
          <Tabs.List className="no-scrollbar mb-7 flex gap-3.5 overflow-x-auto xl:gap-6 border-b border-border/60">
            {TABS.map(([value, label]) => (
              <Tabs.Trigger
                key={value}
                value={value}
                className="shrink-0 rounded-t focus-visible:ring-inset focus-visible:ring-offset-0 border-b-2 border-transparent pb-3 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="overview" className="space-y-5">
            <dl className="panel grid grid-cols-2 gap-5 p-6 lg:grid-cols-4">
              <Fact label="Played" value={playTime(game.playTimeSeconds)} />
              <Fact label="Last played" value={timeAgo(game.lastPlayedAt)} />
              <Fact label="Size" value={formatBytes(game.sizeBytes)} />
              <Fact label="Installed" value={timeAgo(game.installedAt)} />
            </dl>
            <div className={cn('grid gap-5', !!trophies?.length && 'lg:grid-cols-2')}>
              {!!trophies?.length && <TrophySummary trophies={trophies} onOpen={() => setTab('trophies')} />}
              <GameNotes game={game} />
            </div>
            <SessionMetrics game={game} />
          </Tabs.Content>
          <Tabs.Content value="trophies">
            <GameTrophies game={game} trophies={trophies} error={trophyError} />
          </Tabs.Content>
          <Tabs.Content value="saves">
            <GameSaves game={game} />
          </Tabs.Content>
          <Tabs.Content value="graphics">
            <GameGraphicsSettings game={game} />
          </Tabs.Content>
          <Tabs.Content value="controls">
            <GameControlsSettings game={game} />
          </Tabs.Content>
          <Tabs.Content value="screenshots">
            <GameScreenshots game={game} />
          </Tabs.Content>
          <Tabs.Content value="compatibility">
            <GameCompatibilitySettings game={game} />
          </Tabs.Content>
          <Tabs.Content value="lastrun">
            <GameDiagnostics game={game} />
          </Tabs.Content>
        </Tabs.Root>
      </div>
    </div>
  )
}
