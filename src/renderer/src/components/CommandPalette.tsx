import { useEffect, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ChartColumn, Compass, Download, Gamepad2, LayoutGrid, Plus, Search, Settings, Tv } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useLibrary } from '@/store/useLibrary'
import { cn } from '@/lib/utils'

interface Item {
  id: string
  label: string
  detail: string
  icon: LucideIcon
  art?: string | null
  run: () => void
}

/** Ctrl+K: jump to any installed game or page. */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { games, select, setView, openInstall, setBigPicture } = useLibrary()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (open) setQuery('')
  }, [open])
  useEffect(() => setActive(0), [query, open])

  const items: Item[] = [
    ...games.map((game) => ({
      id: game.id,
      label: game.name,
      detail: game.running ? 'Running' : (game.titleId ?? 'Game'),
      icon: Gamepad2,
      art: window.api.artUrl(game, game.cover),
      run: () => {
        setView('library')
        select(game.id)
      }
    })),
    { id: ':install', label: 'Install a game', detail: 'Action', icon: Plus, run: () => openInstall() },
    { id: ':big', label: 'Big Picture', detail: 'Full screen', icon: Tv, run: () => setBigPicture(true) },
    { id: ':library', label: 'Library', detail: 'Page', icon: LayoutGrid, run: () => setView('library') },
    { id: ':store', label: 'Catalog', detail: 'Page', icon: Compass, run: () => setView('store') },
    { id: ':activity', label: 'Activity', detail: 'Page', icon: ChartColumn, run: () => setView('activity') },
    { id: ':downloads', label: 'Downloads', detail: 'Page', icon: Download, run: () => setView('downloads') },
    { id: ':settings', label: 'Settings', detail: 'Page', icon: Settings, run: () => setView('settings') }
  ]
  const needle = query.trim().toLowerCase()
  const matches = items
    .filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(needle))
    .slice(0, 8)

  const pick = (item?: Item): void => {
    if (!item) return
    onOpenChange(false)
    item.run()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">Go to</DialogTitle>
        <DialogDescription className="sr-only">Type to find a game or page, then press Enter.</DialogDescription>
        <div className="flex items-center gap-3 border-b border-border/60 px-5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            aria-activedescendant={matches[active] ? `palette-${active}` : undefined}
            aria-label="Find a game or page"
            placeholder="Find a game or page"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
              if (step && matches.length) {
                event.preventDefault()
                setActive((active + step + matches.length) % matches.length)
              } else if (event.key === 'Enter') {
                event.preventDefault()
                pick(matches[active])
              }
            }}
            className="h-14 w-full bg-transparent text-[15px] placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
          />
        </div>
        <ul id="palette-list" role="listbox" aria-label="Results" className="p-2">
          {matches.map((item, index) => (
            <li
              key={item.id}
              id={`palette-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseMove={() => setActive(index)}
              onClick={() => pick(item)}
              className={cn('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2', index === active && 'bg-accent')}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary">
                {item.art ? (
                  <img src={item.art} alt="" className="h-full w-full object-cover" />
                ) : (
                  <item.icon className="h-4 w-4 text-muted-foreground" />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.label}</span>
              <span className="text-xs text-muted-foreground">{item.detail}</span>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches “{query}”.</li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
