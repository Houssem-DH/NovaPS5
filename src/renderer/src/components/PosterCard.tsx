import type { MouseEvent, ReactNode } from 'react'
import { Gamepad2 } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Columns of every poster grid in the app. */
export const POSTER_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-x-5 gap-y-7'

/** A game's box art with its name underneath. The whole card opens the game. */
export function PosterCard({
  title,
  subtitle,
  cover,
  badge,
  dimmed,
  percent,
  onOpen,
  onMenu,
  children
}: {
  title: string
  subtitle: string
  cover: string | null
  badge?: ReactNode
  /** For games that are not installed. */
  dimmed?: boolean
  /** Progress along the bottom of the art, 0..100. */
  percent?: number
  onOpen: () => void
  /** Right click. */
  onMenu?: (event: MouseEvent) => void
  /** Buttons at the bottom right of the art. */
  children?: ReactNode
}) {
  return (
    <article className="group relative" onContextMenu={onMenu}>
      <div className="relative aspect-[3/4] overflow-hidden rounded-xl bg-card ring-1 ring-white/10 transition duration-200 group-focus-within:ring-2 group-focus-within:ring-primary group-hover:ring-2 group-hover:ring-primary">
        {cover ? (
          <img
            src={cover}
            alt=""
            loading="lazy"
            draggable={false}
            className={cn(
              'h-full w-full object-cover transition duration-300',
              dimmed && 'opacity-55 saturate-50 group-hover:opacity-100 group-hover:saturate-100'
            )}
          />
        ) : (
          <div className="cover-fallback flex h-full w-full items-center justify-center">
            <Gamepad2 className="h-12 w-12 text-white/20" />
          </div>
        )}
        {percent !== undefined && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.max(2, percent)}%` }} />
          </div>
        )}
      </div>
      <h3 className="mt-3 truncate text-sm font-semibold" title={title}>
        {title}
      </h3>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>

      {/* Covers the card so all of it opens the game; the buttons below sit on top. */}
      <button
        aria-label={`Open ${title}`}
        onClick={onOpen}
        className="absolute inset-0 rounded-xl focus-visible:ring-0 focus-visible:ring-offset-0"
      />
      {badge && (
        <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-md bg-black/80 px-2 py-1 text-xs font-medium text-white">
          {badge}
        </span>
      )}
      {children && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex aspect-[3/4] items-end justify-end gap-2 p-2.5 [&>button]:pointer-events-auto">
          {children}
        </div>
      )}
    </article>
  )
}

const ACTION = {
  play: 'h-11 w-11 bg-primary text-primary-foreground hover:bg-white',
  quiet: 'h-9 w-9 bg-black/80 text-white hover:bg-white hover:text-black',
  danger: 'h-9 w-9 bg-black/80 text-white hover:bg-destructive'
}

/** Round button on a poster, shown on hover and keyboard focus. */
export function PosterAction({
  label,
  tone,
  disabled,
  onClick,
  children
}: {
  label: string
  tone: keyof typeof ACTION
  disabled?: boolean
  onClick: (event: MouseEvent) => void
  children: ReactNode
}) {
  return (
    <button
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex items-center justify-center rounded-full opacity-0 transition focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 disabled:hidden [&>svg]:h-4 [&>svg]:w-4',
        ACTION[tone]
      )}
    >
      {children}
    </button>
  )
}
