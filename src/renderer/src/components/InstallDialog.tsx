import { useEffect, useState } from 'react'
import {
  FolderOpen,
  FileArchive,
  Package,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  XCircle
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { useLibrary } from '@/store/useLibrary'
import type { DetectResult } from '@shared/types'
import { formatBytes } from '@/lib/format'
import { messageOf } from '@/lib/utils'

export function InstallDialog() {
  const { installOpen, installSource, installReplaces, closeInstall, installing, setInstalling, games, select, setView, setInstallName } =
    useLibrary()

  const [source, setSource] = useState<string | null>(null)
  const [detect, setDetect] = useState<DetectResult | null>(null)
  const [scanning, setScanning] = useState(false)
  /** Only what the user typed: the title inside the dump is used otherwise. */
  const [name, setName] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const running = installing?.status === 'running'
  const done = installing?.status === 'done'
  const failed = installing?.status === 'error'

  const reset = (): void => {
    setSource(null)
    setDetect(null)
    setName(null)
    setInstalling(null)
  }

  const handleOpenChange = (open: boolean): void => {
    if (open) return
    // An install keeps running in the background; the Downloads page shows its progress.
    if (!running) reset()
    closeInstall()
  }

  const inspect = async (path: string): Promise<void> => {
    setSource(path)
    setDetect(null)
    setName(null)
    setScanning(true)
    try {
      setDetect(await window.api.detect(path))
    } catch (error) {
      setDetect({ isDump: false, reason: messageOf(error) })
    } finally {
      setScanning(false)
    }
  }

  const pick = async (kind: 'folder' | 'archive'): Promise<void> => {
    const path = kind === 'folder' ? await window.api.selectFolder() : await window.api.selectArchive()
    if (path) await inspect(path)
  }

  useEffect(() => {
    if (installOpen && installSource) void inspect(installSource)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installOpen, installSource])

  const start = async (): Promise<void> => {
    if (!source) return
    setStarting(true)
    setInstallName(name?.trim() || detect?.name || 'New game')
    try {
      await window.api.install({ sourcePath: source, name: name?.trim() || undefined, gameId: installReplaces ?? undefined })
    } catch (error) {
      setDetect({ isDump: false, reason: messageOf(error) })
    } finally {
      setStarting(false)
    }
  }

  // The same choice the backend makes.
  const replaced = games.find((game) => game.id === installReplaces)
  const installed = !detect?.isDump
    ? undefined
    : ((detect.titleId && games.find((game) => game.titleId === detect.titleId)) ||
      (!detect.titleId || !replaced?.titleId ? replaced : undefined))
  const showProgress = installing && (running || done || failed)
  const works = done && installing?.launchState === 'works'
  const launchFailed = done && installing?.launchState === 'failed'
  const warningCount = detect?.checks?.filter((check) => check.status === 'warn').length ?? 0
  const readyWithNotes = !!detect?.compatible && warningCount > 0

  return (
    <Dialog open={installOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[86vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Install a game</DialogTitle>
          <DialogDescription>
            Choose a PS5 game dump you own. NovaPS5 converts it so it runs on this PC.
          </DialogDescription>
        </DialogHeader>

        {showProgress ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3">
              {done ? (
                launchFailed ? (
                  <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-400" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" />
                )
              ) : failed ? (
                <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-red-400" />
              ) : (
                <Loader2 className="mt-0.5 h-6 w-6 shrink-0 animate-spin text-primary" />
              )}
              <div className="min-w-0 flex-1">
                <p className="break-all text-sm font-medium leading-snug" title={installing?.message}>
                  {done
                    ? launchFailed
                      ? 'Installed, but the test start did not work'
                      : 'Installed and working'
                    : failed
                      ? 'The game could not be installed'
                      : installing?.message}
                </p>
                {installing?.gameName && done && (
                  <p className="break-words text-xs text-muted-foreground">{installing.gameName}</p>
                )}
                {launchFailed && (
                  <p className="mt-1 break-words text-xs text-muted-foreground">
                    Reason: {installing?.launchDetail}
                  </p>
                )}
                {works && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    The game started and is still running, so you can play right away.
                  </p>
                )}
                {failed && installing?.error && (
                  <p className="mt-1 break-all text-xs text-red-400/90">{installing.error}</p>
                )}
              </div>
              <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                {installing?.percent ?? 0}%
              </span>
            </div>

            <Progress value={installing?.percent ?? 0} className="h-3" />

            {!done && !failed && (
              <p className="text-xs text-muted-foreground">
                Large games take a few minutes. You can close this window; the install continues. At the end the game
                starts once to check that it works.
              </p>
            )}

            {done && (
              <div className="flex gap-2">
                <Button
                  className="flex-1"
                  onClick={() => {
                    setView('library')
                    select(installing?.gameId ?? null)
                    handleOpenChange(false)
                  }}
                >
                  Open game page
                </Button>
                <Button variant="outline" className="flex-1" onClick={() => handleOpenChange(false)}>
                  Close
                </Button>
              </div>
            )}
            {failed && (
              <Button variant="outline" className="w-full" onClick={reset}>
                Try again
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => pick('folder')}
                disabled={scanning}
                className="flex flex-col items-center gap-2 rounded-xl border border-border/60 bg-secondary/50 p-4 text-sm font-medium transition-colors hover:border-primary/50 hover:bg-accent disabled:opacity-60"
              >
                <FolderOpen className="h-5 w-5 text-primary" />
                Select dump folder
              </button>
              <button
                onClick={() => pick('archive')}
                disabled={scanning}
                className="flex flex-col items-center gap-2 rounded-xl border border-border/60 bg-secondary/50 p-4 text-sm font-medium transition-colors hover:border-primary/50 hover:bg-accent disabled:opacity-60"
              >
                <FileArchive className="h-5 w-5 text-primary" />
                Select .zip / .rar / .7z
              </button>
            </div>

            {scanning && (
              <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/50 p-3 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking…
              </div>
            )}

            {detect && !detect.isDump && (
              <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{detect.reason}</span>
              </div>
            )}

            {detect?.isDump && (
              <div className="space-y-3 rounded-xl border border-border/60 bg-card/50 p-4">
                <div className="min-w-0">
                  <div className="break-words font-medium">{detect.name}</div>
                  <div className="break-words text-xs text-muted-foreground">
                    {detect.titleId ? `${detect.titleId} · ` : ''}
                    {formatBytes(detect.sizeBytes ?? 0)}
                  </div>
                </div>
                <div>
                  <label htmlFor="install-name" className="mb-1.5 block text-sm font-medium">Name</label>
                  <Input id="install-name" value={name ?? (installed?.customName ? installed.name : detect.name) ?? ''} maxLength={90} onChange={(e) => setName(e.target.value)} />
                </div>
                {installed && (
                  <p className="text-xs text-muted-foreground">
                    {installed.running
                      ? 'This game is running. Close it before you reinstall it.'
                      : 'Already installed. Installing again replaces the game files and keeps your saves and settings.'}
                  </p>
                )}
              </div>
            )}

            {detect?.isDump && detect.checks && (
              <div className="space-y-2 rounded-xl border border-border/60 bg-card/50 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Compatibility</span>
                  <span
                    className={
                      !detect.compatible
                        ? 'rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-300'
                        : readyWithNotes
                          ? 'rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-300'
                          : 'rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300'
                    }
                  >
                    {!detect.compatible
                      ? 'Issues found'
                      : readyWithNotes
                        ? `Ready, ${warningCount} note${warningCount === 1 ? '' : 's'}`
                        : 'Ready to convert'}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {detect.checks.map((check) => (
                    <li key={check.id} className="flex items-start gap-2 text-xs">
                      {check.status === 'pass' ? (
                        <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : check.status === 'warn' ? (
                        <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-amber-400" />
                      ) : (
                        <XCircle className="mt-px h-3.5 w-3.5 shrink-0 text-red-400" />
                      )}
                      <span className="min-w-0 break-words leading-snug">
                        <span className="font-medium">{check.label}</span>{' '}
                        <span className="text-muted-foreground">{check.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {source && (
              <p className="truncate text-xs text-muted-foreground" title={source}>
                {source}
              </p>
            )}

            <Button
              className="w-full"
              size="lg"
              disabled={!detect?.isDump || scanning || starting || detect.compatible === false || installed?.running}
              onClick={start}
            >
              <Package className="h-4 w-4" /> {installed ? 'Reinstall' : 'Install'}
            </Button>
            {detect?.isDump && detect.compatible === false && (
              <p className="text-center text-xs text-red-300">
                Fix the issues above, then select the dump again.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
