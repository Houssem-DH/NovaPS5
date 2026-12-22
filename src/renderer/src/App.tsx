import { useEffect, useState } from 'react'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { Sidebar } from '@/components/Sidebar'
import { LibraryRail } from '@/components/LibraryRail'
import { LibraryView } from '@/components/LibraryView'
import { GameDetail } from '@/components/GameDetail'
import { SettingsView } from '@/components/SettingsView'
import { ActivityView } from '@/components/ActivityView'
import { DownloadsView } from '@/components/DownloadsView'
import { BigPicture } from '@/components/BigPicture'
import { GameMenu } from '@/components/GameMenu'
import { StopDialog } from '@/components/StopDialog'
import { CollectionDialog } from '@/components/CollectionDialog'
import { StoreView } from '@/components/StoreView'
import { StoreGameDialog } from '@/components/StoreGameDialog'
import { InstallDialog } from '@/components/InstallDialog'
import { UpdateButton } from '@/components/UpdateButton'
import { RemoveDialog } from '@/components/RemoveDialog'
import { CommandPalette } from '@/components/CommandPalette'
import { BootstrapScreen } from '@/components/BootstrapScreen'
import { invoke } from '@tauri-apps/api/core'
import { AlertTriangle, Minus, Search, Square, Tv, X } from 'lucide-react'

/** Frameless-window title bar: drags the window; the OS controls sit on top-right. */
function TitleBar({ onSearch }: { onSearch: () => void }) {
  return (
    <div
      data-tauri-drag-region
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) void invoke('window_start_dragging')
      }}
      className="drag-region grid h-12 shrink-0 grid-cols-[1fr_minmax(0,26rem)_1fr] items-center gap-4 pl-5 pr-2"
    >
      <img src="logo.png" alt="NovaPS5" draggable={false} className="pointer-events-none h-5 w-auto select-none" />
      <button
        onClick={onSearch}
        className="flex h-8 items-center gap-2.5 rounded-lg bg-card px-3 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Search className="h-3.5 w-3.5" /> Find a game or page
        <kbd className="ml-auto font-sans">Ctrl K</kbd>
      </button>
      <div className="no-drag flex items-center gap-1 justify-self-end">
        <button
          title="Big Picture: full screen, made for a controller (F11)"
          onClick={() => useLibrary.getState().setBigPicture(true)}
          className="flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Tv className="h-3.5 w-3.5" /> Big Picture
        </button>
        <UpdateButton />
        <span className="w-1" />
        <button aria-label="Minimize window" onClick={() => void invoke('window_minimize')} className="rounded-md p-1.5 text-muted-foreground transition hover:bg-white/10 hover:text-foreground"><Minus className="h-3.5 w-3.5" /></button>
        <button aria-label="Maximize window" onClick={() => void invoke('window_toggle_maximize')} className="rounded-md p-1.5 text-muted-foreground transition hover:bg-white/10 hover:text-foreground"><Square className="h-3 w-3" /></button>
        <button aria-label="Close window" onClick={() => void invoke('window_close')} className="rounded-md p-1.5 text-muted-foreground transition hover:bg-red-500/80 hover:text-white"><X className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  )
}

export default function App() {
  const {
    view,
    games,
    selectedId,
    load,
    refreshInfo,
    setInstalling,
    bootstrapped,
    setBootstrapped,
    checkUpdates,
    launchError,
    setLaunchError,
    bigPicture,
    setBigPicture
  } = useLibrary()

  const [paletteOpen, setPaletteOpen] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
      } else if (event.key === 'F11' && useLibrary.getState().bootstrapped) {
        event.preventDefault()
        setPaletteOpen(false)
        setBigPicture(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setBigPicture])

  useEffect(() => {
    // Library IO waits for the runtime bootstrap — the checklist screen owns
    // the window until the tooling is guaranteed present.
    if (!bootstrapped) return

    void load()
    void refreshInfo()
    void checkUpdates()
    const refreshStore = (): void => void useStore.getState().refreshLibrary().catch(() => {})
    refreshStore()

    const subscriptions = [
      window.api.onLibraryChanged(() => void load()),
      window.api.onInstallProgress((progress) => {
        setInstalling(progress)
        if (progress.status === 'done') void load()
      }),
      window.api.onGameFailed(setLaunchError),
      window.api.onStoreProgress((progress) => {
        useStore.getState().setProgress(progress)
        if (progress.status !== 'running') refreshStore()
        if (progress.status === 'done') void load()
      })
    ]
    // A game that outlived an earlier NovaPS5 window ends without an event.
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    subscriptions.push(() => window.removeEventListener('focus', onFocus))
    return () => subscriptions.forEach((unsubscribe) => unsubscribe())
  }, [bootstrapped, load, refreshInfo, checkUpdates, setInstalling, setLaunchError])

  if (!bootstrapped) {
    return <BootstrapScreen onDone={() => setBootstrapped(true)} />
  }

  const selected = games.find((game) => game.id === selectedId)

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <TitleBar onSearch={() => setPaletteOpen(true)} />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-tl-2xl border-l border-t border-border/50">
          {view === 'library' && games.length > 0 && <LibraryRail />}
          <main className="relative min-w-0 flex-1 overflow-y-auto">
            {/* Remounting on navigation starts every page at its top. */}
            <div key={`${view}/${selectedId}`} className="pb-14 duration-200 animate-in fade-in-0">
              {view === 'library' && (selected ? <GameDetail game={selected} /> : <LibraryView />)}
              {view === 'store' && <StoreView />}
              {view === 'activity' && <ActivityView />}
              {view === 'downloads' && <DownloadsView />}
              {view === 'settings' && <SettingsView />}
            </div>
          </main>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <InstallDialog />
      <StoreGameDialog />
      <RemoveDialog />
      <StopDialog />
      <CollectionDialog />
      <GameMenu />
      {bigPicture && <BigPicture />}
      {launchError && !bigPicture && (
        <div
          role="alert"
          className="pointer-events-auto fixed bottom-6 left-1/2 z-[100] flex w-full max-w-xl -translate-x-1/2 items-start gap-3 rounded-xl border border-red-500/40 bg-card p-4 text-sm shadow-2xl"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span className="min-w-0 flex-1 break-words">{launchError}</span>
          <button
            aria-label="Dismiss"
            onClick={() => setLaunchError(null)}
            className="rounded-md p-1 text-muted-foreground transition hover:bg-white/10 hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
