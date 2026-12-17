import { useState } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import { AlertTriangle, ArrowLeft, Check, FolderOpen, Gamepad2, Pencil, Play, Trash2 } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { formatBytes, playTime, timeAgo } from '@/lib/format'
import { messageOf } from '@/lib/utils'
import { GameGraphicsSettings } from './GameGraphics'
import { GameCompatibilitySettings } from './GameCompatibility'
import { SessionMetrics } from './SessionMetrics'

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-sm font-medium" title={value}>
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
      <h1 className="group flex items-center gap-2 text-3xl font-semibold tracking-tight text-white">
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
  const { select, launch, setLaunchError, askRemove } = useLibrary()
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
      <header className="relative -mx-8 -mt-8 overflow-hidden px-8 pb-7 pt-6">
        {hero && (
          <img src={hero} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover object-[50%_25%] [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[hsl(240_8%_4%)] via-[hsl(240_8%_4%/0.8)] to-[hsl(240_8%_4%/0.35)]" />

        <div className="relative">
          <Button variant="ghost" size="sm" onClick={() => select(null)} className="-ml-3 text-white">
            <ArrowLeft /> Library
          </Button>
          <div className="mt-24 flex items-end gap-6">
            <div className="h-36 w-36 shrink-0 overflow-hidden rounded-2xl border border-white/15 shadow-2xl shadow-black/50">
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
              </div>
              <Title key={game.id} game={game} />
              <div className="mt-4 flex flex-wrap gap-2.5">
                <Button
                  size="lg"
                  variant="play"
                  disabled={game.status === 'error' || game.running}
                  onClick={() => void launch(game.id)}
                >
                  <Play fill="currentColor" /> {game.running ? 'Running' : 'Play'}
                </Button>
                <Button
                  size="lg"
                  variant="secondary"
                  onClick={() => window.api.openFolder(game.id).catch((error) => setLaunchError(messageOf(error)))}
                >
                  <FolderOpen /> Open folder
                </Button>
                <Button size="lg" variant="secondary" disabled={game.running} onClick={() => askRemove(game.id)}>
                  <Trash2 /> Remove
                </Button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {problem && (
        <p className="mb-6 flex items-start gap-2.5 break-words rounded-xl border border-amber-500/25 bg-amber-500/[0.07] p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0">{problem}</span>
        </p>
      )}

      <Tabs.Root defaultValue="overview">
        <Tabs.List className="mb-6 flex gap-6 border-b border-border/60">
          {[
            ['overview', 'Overview'],
            ['graphics', 'Graphics'],
            ['compatibility', 'Compatibility']
          ].map(([value, label]) => (
            <Tabs.Trigger
              key={value}
              value={value}
              className="-mb-px border-b-2 border-transparent pb-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="overview" className="space-y-5">
          <dl className="panel grid grid-cols-2 gap-5 p-5 lg:grid-cols-4">
            <Fact label="Played" value={playTime(game.playTimeSeconds)} />
            <Fact label="Last played" value={timeAgo(game.lastPlayedAt)} />
            <Fact label="Size" value={formatBytes(game.sizeBytes)} />
            <Fact label="Installed" value={timeAgo(game.installedAt)} />
          </dl>
          <SessionMetrics game={game} />
        </Tabs.Content>
        <Tabs.Content value="graphics">
          <GameGraphicsSettings game={game} />
        </Tabs.Content>
        <Tabs.Content value="compatibility">
          <GameCompatibilitySettings game={game} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  )
}
