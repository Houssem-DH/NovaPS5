import { create } from 'zustand'
import type {
  AppInfo,
  Game,
  GameCompatibility,
  GameDetails,
  GameGraphics,
  InstallProgress,
  LibraryScanResult,
  UpdateState
} from '@shared/types'
import { messageOf } from '@/lib/utils'

export type View = 'library' | 'store' | 'activity' | 'downloads' | 'settings'

interface LibraryState {
  games: Game[]
  loading: boolean
  appInfo: AppInfo | null
  installing: InstallProgress | null
  selectedId: string | null
  view: View
  installOpen: boolean
  /** Dump to look at as soon as the install dialog opens. */
  installSource: string | null
  /** Game being reinstalled. */
  installReplaces: string | null
  /** Game waiting for the user to confirm its removal. */
  removingId: string | null
  /** Name of the dump being installed; the backend only reports it at the end. */
  installName: string | null
  /** Text typed in the library's search box. */
  query: string
  /** Game waiting for the user to confirm closing it. */
  stoppingId: string | null
  /** Game whose new collection is being named. */
  collectingId: string | null
  /** Right-click menu of a game, at a point in the window. */
  menu: { id: string; x: number; y: number } | null
  bigPicture: boolean
  /** False until the runtime bootstrap checklist finishes successfully. */
  bootstrapped: boolean
  update: UpdateState
  /** Something that went wrong, shown until dismissed or the next launch. */
  launchError: string | null

  load: () => Promise<void>
  refreshInfo: () => Promise<void>
  scan: () => Promise<LibraryScanResult>
  select: (id: string | null) => void
  setView: (view: View) => void
  openInstall: (reinstall?: Game) => void
  closeInstall: () => void
  setInstalling: (progress: InstallProgress | null) => void
  setBootstrapped: (bootstrapped: boolean) => void
  setLaunchError: (message: string | null) => void
  launch: (id: string) => Promise<void>
  askRemove: (id: string | null) => void
  askStop: (id: string | null) => void
  stop: (id: string) => Promise<void>
  askCollection: (id: string | null) => void
  setDetails: (id: string, patch: GameDetails) => Promise<void>
  openMenu: (menu: LibraryState['menu']) => void
  setQuery: (query: string) => void
  setInstallName: (name: string) => void
  setBigPicture: (on: boolean) => void
  remove: (id: string) => Promise<void>
  rename: (id: string, name: string) => Promise<void>
  setGraphics: (id: string, patch: Partial<GameGraphics>) => Promise<void>
  setCompatibility: (id: string, patch: Partial<GameCompatibility>) => Promise<void>
  checkUpdates: () => Promise<void>
}

export const useLibrary = create<LibraryState>((set) => {
  const replace = (updated: Game): void =>
    set((state) => ({
      games: state.games.map((game) => (game.id === updated.id ? { ...game, ...updated } : game))
    }))

  return {
    games: [],
    loading: true,
    appInfo: null,
    installing: null,
    selectedId: null,
    view: 'library',
    installOpen: false,
    installSource: null,
    installReplaces: null,
    removingId: null,
    installName: null,
    query: '',
    stoppingId: null,
    collectingId: null,
    menu: null,
    bigPicture: false,
    bootstrapped: false,
    update: { status: 'idle' },
    launchError: null,

    load: async () => {
      try {
        set({ games: await window.api.list(), loading: false })
      } catch (error) {
        set({ launchError: messageOf(error), loading: false })
      }
    },
    refreshInfo: async () => set({ appInfo: await window.api.appInfo() }),
    scan: async () => {
      const result = await window.api.scan()
      set({ games: await window.api.list() })
      return result
    },

    select: (selectedId) => set({ selectedId }),
    setView: (view) => set({ view, selectedId: null }),
    openInstall: (reinstall) =>
      set((state) => ({
        installOpen: true,
        installSource: reinstall?.sourcePath || null,
        installReplaces: reinstall?.id ?? null,
        // A finished install must not hide the one asked for now.
        installing: state.installing?.status === 'running' ? state.installing : null
      })),
    closeInstall: () => set({ installOpen: false, installSource: null, installReplaces: null }),
    setInstalling: (installing) => set({ installing }),
    setBootstrapped: (bootstrapped) => set({ bootstrapped }),
    setLaunchError: (launchError) => set({ launchError }),

    launch: async (id) => {
      set({ launchError: null })
      try {
        await window.api.launch(id)
      } catch (error) {
        set({ launchError: messageOf(error) })
      }
    },
    askRemove: (removingId) => set({ removingId }),
    askStop: (stoppingId) => set({ stoppingId }),
    stop: async (id) => {
      set({ stoppingId: null })
      try {
        await window.api.stop(id)
      } catch (error) {
        set({ launchError: messageOf(error) })
      }
    },
    askCollection: (collectingId) => set({ collectingId }),
    setDetails: async (id, patch) => replace(await window.api.setDetails(id, patch)),
    openMenu: (menu) => set({ menu }),
    setQuery: (query) => set({ query }),
    setInstallName: (installName) => set({ installName }),
    setBigPicture: (bigPicture) => {
      set({ bigPicture })
      window.api.setFullscreen(bigPicture).catch((error) => set({ launchError: messageOf(error) }))
    },
    remove: async (id) => {
      await window.api.remove(id)
      set((state) => ({
        games: state.games.filter((game) => game.id !== id),
        selectedId: state.selectedId === id ? null : state.selectedId
      }))
    },
    rename: async (id, name) => replace(await window.api.rename(id, name)),
    setGraphics: async (id, patch) => replace(await window.api.setGameGraphics(id, patch)),
    setCompatibility: async (id, patch) => replace(await window.api.setGameCompatibility(id, patch)),

    checkUpdates: async () => {
      set({ update: { status: 'checking' } })
      try {
        set({ update: await window.api.checkForUpdates() })
      } catch (error) {
        set({ update: { status: 'error', detail: messageOf(error) } })
      }
    }
  }
})
