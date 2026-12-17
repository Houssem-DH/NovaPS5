import { useEffect } from 'react'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { Sidebar } from '@/components/Sidebar'
import { LibraryView } from '@/components/LibraryView'
import { GameDetail } from '@/components/GameDetail'
import { SettingsView } from '@/components/SettingsView'
import { StoreView } from '@/components/StoreView'
import { StoreGameDialog } from '@/components/StoreGameDialog'
import { InstallDialog } from '@/components/InstallDialog'
import { UpdateButton } from '@/components/UpdateButton'
import { RemoveDialog } from '@/components/RemoveDialog'
import { BootstrapScreen } from '@/components/BootstrapScreen'
import { invoke } from '@tauri-apps/api/core'
import { AlertTriangle, Minus, Square, X } from 'lucide-react'

/** Frameless-window title bar: drags the window; the OS controls sit on top-right. */
function TitleBar() {
  return (
    <div
      data-tauri-drag-region
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) void invoke('window_start_dragging')
      }}
      className="drag-region flex h-10 shrink-0 items-center gap-2.5 border-b border-border/60 bg-card/40 px-4"
    >
      <img src="icon.png" alt="" draggable={false} className="h-[18px] w-[18px] shrink-0 select-none rounded-[5px]" />
      <span className="text-xs font-semibold tracking-tight">
        Nova<span className="text-primary">PS5</span>
      </span>
      <div className="ml-auto">
        <UpdateButton />
      </div>
      <div className="no-drag ml-1 flex h-full items-center gap-1">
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
    setLaunchError
  } = useLibrary()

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
      <TitleBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <main className="app-bg relative flex-1 overflow-y-auto">
          {/* Remounting on navigation starts every page at its top. */}
          <div key={`${view}/${selectedId}`} className="mx-auto max-w-6xl px-8 py-8">
            {view === 'library' && (selected ? <GameDetail game={selected} /> : <LibraryView />)}
            {view === 'store' && <StoreView />}
            {view === 'settings' && <SettingsView />}
          </div>
        </main>
      </div>
      <InstallDialog />
      <StoreGameDialog />
      <RemoveDialog />
      {launchError && (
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
