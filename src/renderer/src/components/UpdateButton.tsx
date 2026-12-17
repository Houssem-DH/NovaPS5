import { AlertTriangle, CheckCircle2, Download, RefreshCw } from 'lucide-react'
import { useLibrary } from '@/store/useLibrary'
import { cn } from '@/lib/utils'

/** Update status, doubling as the "check now" and "get it" button. */
export function UpdateButton() {
  const { update, checkUpdates, appInfo } = useLibrary()
  const { status, version } = update

  const look = {
    idle: { icon: RefreshCw, label: 'Check for updates', tone: 'text-muted-foreground' },
    checking: { icon: RefreshCw, label: 'Checking…', tone: 'text-muted-foreground' },
    current: { icon: CheckCircle2, label: 'Up to date', tone: 'text-muted-foreground' },
    available: { icon: Download, label: `Get version ${version}`, tone: 'text-primary' },
    error: { icon: AlertTriangle, label: 'Update check failed', tone: 'text-amber-400' }
  }[status]

  return (
    <button
      type="button"
      disabled={status === 'checking'}
      title={update.detail ?? (status === 'available' ? 'Opens the download page' : 'Check for a new NovaPS5 version')}
      onClick={() =>
        status === 'available'
          ? void window.api.openExternal(`https://github.com/${appInfo?.appRepo}/releases/tag/v${version}`)
          : void checkUpdates()
      }
      className={cn(
        'flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-card px-2.5 text-[11px] font-medium transition-colors hover:bg-accent',
        look.tone
      )}
    >
      <look.icon className={cn('h-3.5 w-3.5', status === 'checking' && 'animate-spin')} />
      {look.label}
    </button>
  )
}
