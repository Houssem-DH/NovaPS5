import type { LucideIcon } from 'lucide-react'
import { Library, Settings, Plus, Gamepad2, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'

function NavItem({
  icon: Icon,
  label,
  active,
  onClick,
  badge
}: {
  icon: LucideIcon
  label: string
  active: boolean
  onClick: () => void
  badge?: number
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
        active
          ? 'bg-primary/10 text-primary shadow-[inset_0_1px_0_0_hsl(var(--primary)/0.15)]'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
      )}
    >
      <span
        className={cn(
          'absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-primary transition-opacity duration-200',
          active ? 'opacity-100' : 'opacity-0'
        )}
      />
      <Icon className={cn('h-4 w-4 transition-transform duration-200', !active && 'group-hover:scale-105')} />
      {label}
      {badge ? (
        <span className="ml-auto rounded-full bg-secondary px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
          {badge}
        </span>
      ) : null}
    </button>
  )
}

export function Sidebar() {
  const { view, setView, openInstall, appInfo, installing } = useLibrary()
  const storeCount = useStore((state) => state.entries.length)
  const toolsReady = !!appInfo && appInfo.relinkerPresent && appInfo.libsPresent && !!appInfo.pythonPath

  return (
    <aside className="relative flex w-56 shrink-0 flex-col border-r border-border/60 bg-card/40">
      <nav className="flex flex-1 flex-col gap-1 p-3 pt-4">
        <NavItem icon={Library} label="Library" active={view === 'library'} onClick={() => setView('library')} />
        <NavItem
          icon={Gamepad2}
          label="Games"
          active={view === 'store'}
          onClick={() => setView('store')}
          badge={storeCount}
        />
        <NavItem icon={Settings} label="Settings" active={view === 'settings'} onClick={() => setView('settings')} />
      </nav>

      <div className="space-y-3 border-t border-border/60 p-3">
        {installing?.status === 'running' ? (
          <button
            onClick={() => openInstall()}
            className="w-full rounded-xl border border-border/60 bg-secondary/60 p-3 text-left transition-colors hover:bg-accent"
          >
            <span className="flex items-center gap-2 text-xs font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> Installing… {installing.percent}%
            </span>
            <Progress value={installing.percent} className="mt-2.5 h-1.5" />
          </button>
        ) : (
          <Button size="lg" className="w-full rounded-xl" onClick={() => openInstall()}>
            <Plus className="h-4 w-4" /> Install game
          </Button>
        )}
        {appInfo && !toolsReady && (
          <button
            onClick={() => setView('settings')}
            className="flex w-full items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-200"
          >
            Setup needed
          </button>
        )}
      </div>
    </aside>
  )
}
