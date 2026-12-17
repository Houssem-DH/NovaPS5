import { AlertTriangle, Gamepad2, Play, Trash2 } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { formatBytes } from '@/lib/format'

export function GameCard({ game }: { game: Game }) {
  const { select, launch, askRemove } = useLibrary()
  const cover = window.api.artUrl(game, game.cover)
  const blocked = game.status === 'error'

  return (
    <div className="group relative aspect-[3/4] overflow-hidden rounded-2xl border border-border/60 bg-card transition duration-200 hover:-translate-y-1 hover:border-primary/60 hover:shadow-2xl hover:shadow-black/50">
      {cover ? (
        <img
          src={cover}
          alt=""
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
      ) : (
        <div className="cover-fallback flex h-full w-full items-center justify-center">
          <Gamepad2 className="h-12 w-12 text-muted-foreground/30" />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-transparent" />

      <div className="absolute inset-x-0 bottom-0 p-3.5 pr-16">
        <div className="truncate text-sm font-semibold text-white">{game.name}</div>
        <div className="mt-0.5 text-[11px] text-white/65">{formatBytes(game.sizeBytes)}</div>
      </div>

      {(game.running || blocked) && (
        <span
          title={game.error}
          className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-lg bg-black/75 px-2 py-1 text-[11px] font-medium text-white"
        >
          {blocked ? (
            <AlertTriangle className="h-3 w-3 text-amber-300" />
          ) : (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
          {blocked ? 'Needs attention' : 'Running'}
        </span>
      )}

      {/* Covers the card so all of it opens the game; the buttons below sit on top. */}
      <button
        aria-label={`Open ${game.name}`}
        onClick={() => select(game.id)}
        className="absolute inset-0 rounded-2xl focus-visible:ring-inset focus-visible:ring-offset-0"
      />
      <button
        aria-label={`Remove ${game.name}`}
        disabled={game.running}
        onClick={() => askRemove(game.id)}
        className="absolute right-2.5 top-2.5 rounded-lg bg-black/75 p-2 text-white/80 opacity-0 transition hover:bg-destructive hover:text-white focus-visible:opacity-100 group-hover:opacity-100 disabled:hidden"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <button
        aria-label={`Play ${game.name}`}
        disabled={blocked || game.running}
        onClick={() => void launch(game.id)}
        className="gradient-play absolute bottom-3 right-3 flex h-11 w-11 items-center justify-center rounded-full text-white shadow-lg shadow-black/40 transition hover:scale-110 disabled:hidden"
      >
        <Play className="h-5 w-5 translate-x-px" fill="currentColor" />
      </button>
    </div>
  )
}
