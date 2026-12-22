import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { CheckCircle2, Cpu, FolderOpen, HardDrive, Loader2, MemoryStick, Monitor, Package, RefreshCw, ShieldCheck, Sparkles, Terminal, Wrench, XCircle } from 'lucide-react'
import { useLibrary } from '@/store/useLibrary'
import { Button } from '@/components/ui/button'
import { UpdateButton } from '@/components/UpdateButton'
import type { SystemSpecs } from '@shared/types'
import { formatBytes } from '@/lib/format'
import { cn, messageOf } from '@/lib/utils'

function Section({
  title,
  description,
  children
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section className="mb-10">
      <div className="mb-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  )
}

function Row({
  icon: Icon,
  label,
  value,
  ok,
  badge,
  action
}: {
  icon: typeof FolderOpen
  label: string
  value: string
  ok?: boolean
  badge?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="panel flex items-start gap-3.5 p-4 transition-colors hover:border-border">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary/70">
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {label}
          {badge}
          {ok !== undefined &&
            (ok ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 text-red-400" />
            ))}
        </div>
        <div className="mt-1 break-words text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{value}</div>
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  )
}

function Pill({ tone, children }: { tone: 'ok' | 'warn'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-xs font-medium',
        tone === 'ok' && 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
        tone === 'warn' && 'border-amber-500/30 bg-amber-500/10 text-amber-300'
      )}
    >
      {children}
    </span>
  )
}

/** Whether converted games can run on this PC. Only the processor can rule them out for certain. */
function ThisPc({ specs }: { specs: SystemSpecs }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Row
        icon={Cpu}
        label="Processor"
        value={
          specs.cpuMissing.length > 0
            ? `${specs.cpu} lacks ${specs.cpuMissing.join(', ')}. Converted games cannot run without it.`
            : `${specs.cpu || 'Unknown'}. Has every instruction PS5 games use.`
        }
        ok={specs.cpuMissing.length === 0}
      />
      <Row
        icon={Monitor}
        label="Graphics"
        value={specs.gpus.join(', ') || 'No graphics card was found.'}
        ok={specs.gpus.length > 0}
      />
      <Row
        icon={MemoryStick}
        label="Memory"
        value={specs.memoryBytes ? formatBytes(specs.memoryBytes) : 'Unknown'}
      />
      <Row
        icon={HardDrive}
        label="Free space for games"
        value={specs.freeBytes === null ? 'Unknown' : formatBytes(specs.freeBytes)}
      />
    </div>
  )
}

export function SettingsView() {
  const { appInfo, refreshInfo, load } = useLibrary()
  const [specs, setSpecs] = useState<SystemSpecs | null>(null)
  const [specsError, setSpecsError] = useState<string | null>(null)
  const [updating, setUpdating] = useState(false)
  const [moving, setMoving] = useState(false)
  const [runtimeMsg, setRuntimeMsg] = useState<string | null>(null)
  const [gamesMsg, setGamesMsg] = useState<string | null>(null)

  useEffect(() => {
    void refreshInfo()
    window.api.system().then(setSpecs, (caught) => setSpecsError(messageOf(caught)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const updateRuntime = async (): Promise<void> => {
    setUpdating(true)
    setRuntimeMsg(null)
    try {
      const result = await window.api.runBootstrap()
      setRuntimeMsg(
        result.ok
          ? result.updated
            ? `Updated to version ${result.runtimeVersion}. Reinstall a game to convert it with the new version.`
            : result.error
              ? `The update did not work: ${result.error}`
              : 'You already have the newest version.'
          : (result.error ?? 'The update failed.')
      )
      await refreshInfo()
    } catch (error) {
      setRuntimeMsg(messageOf(error))
    } finally {
      setUpdating(false)
    }
  }

  const changeGamesDir = async (): Promise<void> => {
    const dir = await window.api.selectFolder()
    if (!dir || dir === appInfo?.gamesDir) return
    setMoving(true)
    setGamesMsg(null)
    try {
      const { moved } = await window.api.setGamesDir(dir)
      setGamesMsg(`Games folder changed. ${moved === 1 ? '1 game was' : `${moved} games were`} moved.`)
    } catch (error) {
      setGamesMsg(messageOf(error))
    } finally {
      // Games that did move before an error are already saved at their new place.
      await Promise.all([refreshInfo(), load()])
      setMoving(false)
    }
  }

  const pythonOk = !!appInfo?.pythonPath
  const toolsOk = !!appInfo?.relinkerPresent && !!appInfo?.libsPresent
  const partsOk = pythonOk && toolsOk
  const cpuOk = !specs?.cpuMissing.length
  const allOk = partsOk && cpuOk

  return (
    <div className="mx-auto max-w-4xl px-10 pt-10">
      <h1 className="mb-7 text-3xl font-bold tracking-tight">Settings</h1>

      <div
        className={cn(
          'mb-10 flex items-center gap-3 rounded-2xl p-5 text-sm font-medium',
          allOk
            ? 'bg-emerald-500/10 text-emerald-200'
            : 'bg-amber-500/10 text-amber-200'
        )}
      >
        {allOk ? <ShieldCheck className="h-5 w-5 shrink-0" /> : <XCircle className="h-5 w-5 shrink-0" />}
        <span>
          {allOk
            ? 'Everything is ready. You can install and play games.'
            : partsOk
              ? 'This PC cannot run converted games. Its processor is too old for them.'
              : 'Something is missing. Games cannot be installed until it is fixed below.'}
        </span>
      </div>

      <Section title="This PC">
        {specs ? <ThisPc specs={specs} /> : specsError && <p className="text-sm text-red-300">{specsError}</p>}
      </Section>

      <Section title="Game engine" description="AnyPS5 converts and runs the games. NovaPS5 looks for a new version each time it starts.">
        <Row
          icon={Package}
          label="AnyPS5"
          value={
            appInfo?.runtimeVersion
              ? `Version ${appInfo.runtimeVersion}`
              : 'Not installed'
          }
          badge={toolsOk ? <Pill tone="ok">Installed</Pill> : <Pill tone="warn">Not installed</Pill>}
          action={
            <Button variant="outline" size="sm" onClick={updateRuntime} disabled={updating}>
              {updating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {updating ? 'Checking…' : toolsOk ? 'Check for update' : 'Install'}
            </Button>
          }
        />
        {runtimeMsg && (
          <p className="px-1 text-xs text-muted-foreground" role="status">
            {runtimeMsg}
          </p>
        )}
      </Section>

      <Section title="Storage" description="Where installed games are kept.">
        <Row
          icon={FolderOpen}
          label="Games folder"
          value={appInfo?.gamesDir ?? '…'}
          action={
            <Button variant="outline" size="sm" onClick={changeGamesDir} disabled={moving}>
              {moving && <Loader2 className="h-4 w-4 animate-spin" />}
              {moving ? 'Moving games…' : 'Change…'}
            </Button>
          }
        />
        {gamesMsg && (
          <p className="px-1 text-xs text-muted-foreground" role="status">
            {gamesMsg}
          </p>
        )}
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">
          Changing the folder moves your installed games there. Moving to another drive can take a while; keep NovaPS5 open.
        </p>
      </Section>

      {!partsOk && (
        <Section title="Missing parts">
          {!toolsOk && (
            <Row icon={Wrench} label="AnyPS5" value="Not complete. Use the Install button above." ok={false} />
          )}
          {!pythonOk && (
            <Row icon={Terminal} label="Python" value="Missing from the app. Reinstall NovaPS5." ok={false} />
          )}
        </Section>
      )}

      <Section title="App updates">
        <Row
          icon={Sparkles}
          label="NovaPS5"
          value={appInfo ? `Version ${appInfo.appVersion}` : '…'}
          action={<UpdateButton />}
        />
      </Section>

      <Section title="About">
        <div className="panel space-y-3 p-5 text-sm leading-relaxed text-muted-foreground">
          <p>
            NovaPS5 is made by <span className="text-foreground">Nova Crafted</span>. Games are converted on this PC and
            nothing is uploaded.
          </p>
          <p>
            <a
              href="https://github.com/boykopovar/AnyPS5"
              onClick={(event) => {
                event.preventDefault()
                void window.api.openExternal('https://github.com/boykopovar/AnyPS5')
              }}
              className="text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary"
            >
              AnyPS5
            </a>{' '}
            by <span className="text-foreground">boykopovar</span> converts and runs the
            games. Please support that project.
          </p>
          <p className="text-muted-foreground">
            NovaPS5 v{appInfo?.appVersion ?? '…'} · GPL-2.0-or-later · includes AnyPS5 (GPL-2.0)
          </p>
        </div>
      </Section>
    </div>
  )
}
