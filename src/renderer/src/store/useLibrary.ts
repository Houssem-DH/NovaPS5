import { create } from 'zustand'
import type {
  AppInfo,
  Game,
  GameCompatibility,
  GameGraphics,
  InstallProgress,
  LibraryScanResult,
  UpdateState
} from '@shared/types'
import { messageOf } from '@/lib/utils'

export type View = 'library' | 'store' | 'settings'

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
