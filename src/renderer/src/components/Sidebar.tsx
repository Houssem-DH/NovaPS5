import type { LucideIcon } from 'lucide-react'
import { AlertTriangle, ChartColumn, Compass, Download, LayoutGrid, Plus, Settings } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLibrary } from '@/store/useLibrary'
import type { View } from '@/store/useLibrary'
import { useActiveJobs } from './DownloadsView'

const PAGES: { view: View; label: string; icon: LucideIcon }[] = [
  { view: 'library', label: 'Library', icon: LayoutGrid },
  { view: 'store', label: 'Catalog', icon: Compass },
  { view: 'activity', label: 'Activity', icon: ChartColumn },
  { view: 'downloads', label: 'Downloads', icon: Download },
  { view: 'settings', label: 'Settings', icon: Settings }
]

const ITEM = 'flex w-full flex-col items-center gap-1.5 rounded-xl py-3 text-xs font-medium transition-colors'

export function Sidebar() {
  const { view, setView, openInstall, appInfo, installing } = useLibrary()
  const toolsReady = !!appInfo && appInfo.relinkerPresent && appInfo.libsPresent && !!appInfo.pythonPath
  const jobs = useActiveJobs()
  const percent = installing?.status === 'running' ? installing.percent : null

  return (
    <aside className="flex w-24 shrink-0 flex-col items-center justify-between px-2.5 pb-4 pt-2">
      <nav className="w-full space-y-1.5" aria-label="Main">
        {PAGES.map(({ view: page, label, icon: Icon }) => (
          <button
            key={page}
            aria-current={view === page ? 'page' : undefined}
            aria-label={page === 'downloads' && jobs > 0 ? `Downloads, ${jobs} in progress` : undefined}
            onClick={() => setView(page)}
            className={cn(
              ITEM,
              view === page ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-card hover:text-foreground'
            )}
          >
            <span className="relative">
              <Icon className={cn('h-5 w-5', view === page && 'text-primary')} />
              {page === 'downloads' && jobs > 0 && (
                <span className="absolute -right-3 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">
                  {jobs}
                </span>
              )}
            </span>
            {label}
          </button>
        ))}
      </nav>

      <div className="w-full space-y-1.5">
        {appInfo && !toolsReady && (
          <button onClick={() => setView('settings')} className={cn(ITEM, 'text-amber-200 hover:bg-card')}>
            <AlertTriangle className="h-5 w-5" /> Setup
          </button>
        )}
        <button
          onClick={() => openInstall()}
          aria-label={percent === null ? 'Install a game' : `Installing, ${percent}%`}
          className={cn(ITEM, 'text-foreground hover:bg-card')}
        >
          <span
            className="flex h-12 w-12 items-center justify-center rounded-full p-[3px]"
            style={{
              background:
                percent === null
                  ? 'hsl(var(--primary))'
                  : `conic-gradient(hsl(var(--primary)) ${percent}%, hsl(var(--accent)) 0)`
            }}
          >
            {percent === null ? (
              <Plus className="h-6 w-6 text-primary-foreground" />
            ) : (
              <span className="flex h-full w-full items-center justify-center rounded-full bg-background text-xs font-semibold tabular-nums">
                {percent}%
              </span>
            )}
          </span>
          {percent === null ? 'Install' : 'Installing'}
        </button>
      </div>
    </aside>
  )
}
