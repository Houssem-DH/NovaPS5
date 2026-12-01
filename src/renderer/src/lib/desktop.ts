import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type { LibraryApi } from '@shared/types'

const unavailable = <T>(): Promise<T> =>
  Promise.reject(new Error('This feature is still being migrated to the Rust desktop backend.'))

const subscribe = <T>(event: string, callback: (value: T) => void): (() => void) => {
  let dispose: (() => void) | undefined
  void listen<T>(event, (message) => callback(message.payload)).then((off) => { dispose = off })
  return () => dispose?.()
}

export const desktopApi: LibraryApi = {
  appInfo: () => invoke('app_info'),
  displays: () => invoke('app_displays'),
  selectFolder: async () => (await open({ directory: true, multiple: false })) as string | null,
  selectArchive: async () => (await open({ multiple: false, filters: [{ name: 'PS5 dump archive', extensions: ['zip', 'rar', '7z', 'tar', 'tgz', 'gz', 'xz'] }] })) as string | null,
  detect: (sourcePath) => invoke('game_detect', { sourcePath }),
  list: () => invoke('library_list'),
  scan: () => unavailable(),
  install: (req) => invoke('install_start', { req }),
  launch: (id) => invoke('game_launch', { id }),
  remove: (id) => invoke('game_remove', { id }),
  setGameGraphics: (id, patch) => invoke('game_set_graphics', { id, patch }),
  setGameCompatibility: (id, patch) => invoke('game_set_compatibility', { id, patch }),
  trophyPackage: (id) => invoke('game_trophy_package', { id }),
  clearShaderCache: (id) => invoke('game_clear_shader_cache', { id }),
  session: (id) => invoke('game_session', { id }),
  performance: (id) => invoke('game_performance', { id }),
  onInstallProgress: (callback) => subscribe('install:progress', callback),
  coverUrl: (game) => game.cover ? convertFileSrc(`${game.installPath}/${game.cover}`) : null,
  runBootstrap: () => invoke('runtime_bootstrap'),
  onBootstrapStep: (callback) => subscribe('bootstrap:step', callback),
  getSettings: () => invoke('settings_get'),
  setGamesDir: (dir) => invoke('settings_set_games_dir', { dir }),
  onOpenInstall: () => () => {},
  updateState: async () => ({ status: 'idle', currentVersion: '0.1.3' }),
  checkForUpdates: () => unavailable(),
  installUpdate: () => unavailable(),
  onUpdateState: () => () => {},
  whatsNew: async () => null,
  dismissWhatsNew: async () => {},
  openExternal: (url) => invoke('open_external', { url }),
  openDisplaySettings: () => unavailable(),
  storeRegions: () => invoke('store_regions'),
  storeSettings: () => invoke('store_settings_get'),
  storeSetSettings: (patch) => invoke('store_settings_set', { patch }),
  storeBrowse: (query) => invoke('store_browse', { query }),
  storeSearch: (query) => invoke('store_search', { query }),
  storeFeatured: () => invoke('store_featured'),
  storeLibrary: () => invoke('store_library'),
  storeAdd: (game) => invoke('store_add', { game }),
  storeRemove: (id) => invoke('store_remove', { id }),
  storeSetDownload: (id, url) => invoke('store_set_download', { id, url }),
  storeDownload: (id, url) => invoke('store_download', { id, url }),
  storeInstallLocal: (id, sourcePath) => invoke('store_install_local', { id, sourcePath }),
  storeCancelDownload: (jobId) => invoke('store_cancel', { jobId }),
  onStoreProgress: (callback) => subscribe('store:progress', callback)
}

declare global { interface Window { api: LibraryApi } }
if (typeof window !== 'undefined') window.api = desktopApi

export function onDesktopEvent<T>(event: string, callback: (payload: T) => void): () => void {
  return subscribe(event, callback)
}
