// The contract between the React UI and the Rust backend.

export type GameStatus = 'ready' | 'error'

/** AnyPS5 swapchain present mode (ANYPS5_PRESENT_MODE). */
export type PresentMode = 'fifo' | 'fifo_latest_ready' | 'mailbox' | 'immediate'

/** Corner used by the AnyPS5 performance overlay (ANYPS5_OVERLAY_POS). */
export type OverlayPosition = 'tl' | 'tr' | 'bl' | 'br'

/** AnyPS5 ships AMD FSR 1.0 (ANYPS5_UPSCALE). It has no DLSS. */
export type Upscaler = 'off' | 'fsr'

/** How the game window opens (ANYPS5_FULLSCREEN, ANYPS5_WINDOW_MODE). */
export type WindowMode = 'windowed' | 'borderless' | 'fullscreen'

/** Keep the game's shape with black bars, or fill the window (ANYPS5_ASPECT). */
export type Aspect = 'keep' | 'stretch'

/** Display class the game is told it has (APS5_OUTPUT_RESOLUTION). */
export type OutputResolution = 'auto' | '1080p' | '2160p'

/**
 * Per-game AnyPS5 runtime settings applied when NovaPS5 starts the game.
 * Only controls the runtime really has; launch.rs turns them into its
 * environment variables and checks every value again.
 */
export interface GameGraphics {
  upscaler: Upscaler
  /** FSR sharpening, 0 (sharpest) to 2 (softest). */
  fsrSharpness: number
  windowMode: WindowMode
  aspect: Aspect
  outputResolution: OutputResolution
  /** Frames per second, 0 for no limit. */
  fpsLimit: number
  /** PS5 system language number (ANYPS5_LANGUAGE), null for the runtime's default. */
  language: number | null
  muteInBackground: boolean
  /** Game volume, 0 to 100 (ANYPS5_VOLUME). */
  volume: number
  /** Controller vibration strength, 0 to 100 (ANYPS5_RUMBLE). */
  rumble: number
  /** Show a panel when a controller connects or its battery runs low (ANYPS5_PAD_STATUS). */
  padStatus: boolean
  presentMode: PresentMode
  /** Part of a Vulkan device name, or null to let AnyPS5 choose. */
  gpu: string | null
  overlay: boolean
  /** The overlay's second page, with far more numbers. */
  overlayDetailed: boolean
  overlayPosition: OverlayPosition
  /** False sets ANYPS5_NO_SHADER_CACHE=1. */
  shaderCache: boolean
  /** True sets APS5_PROFILE_GPU=1 so the overlay can show GPU time. */
  gpuProfile: boolean
  /** True sets APS5_PROFILE_DRAW=1 so the overlay can show driver time. */
  drawProfile: boolean
  /** True sets APS5_VIDEOOUT_TELEMETRY_DIR for the NovaPS5 session monitor. */
  telemetry: boolean
}

export const DEFAULT_GAME_GRAPHICS: GameGraphics = {
  upscaler: 'off',
  fsrSharpness: 0.2,
  windowMode: 'windowed',
  aspect: 'keep',
  outputResolution: 'auto',
  fpsLimit: 0,
  language: null,
  muteInBackground: false,
  volume: 100,
  rumble: 100,
  padStatus: false,
  presentMode: 'fifo',
  gpu: null,
  overlay: false,
  overlayDetailed: false,
  overlayPosition: 'tl',
  shaderCache: true,
  gpuProfile: false,
  drawProfile: false,
  telemetry: true
}

/**
 * Clamp persisted or hand-edited settings to values AnyPS5 understands. The
 * runtime rejects an unknown present mode/overlay corner, so a stale library
 * entry must not be able to break every launch of that game.
 */
export function normalizeGameGraphics(value?: Partial<GameGraphics> | null): GameGraphics {
  const presentMode: PresentMode =
    value?.presentMode === 'fifo' ||
    value?.presentMode === 'fifo_latest_ready' ||
    value?.presentMode === 'mailbox' ||
    value?.presentMode === 'immediate'
      ? value.presentMode
      : DEFAULT_GAME_GRAPHICS.presentMode

  const overlayPosition: OverlayPosition =
    value?.overlayPosition === 'tl' ||
    value?.overlayPosition === 'tr' ||
    value?.overlayPosition === 'bl' ||
    value?.overlayPosition === 'br'
      ? value.overlayPosition
      : DEFAULT_GAME_GRAPHICS.overlayPosition

  const inRange = (number: unknown, min: number, max: number): number | null =>
    typeof number === 'number' && number >= min && number <= max ? number : null

  return {
    upscaler: value?.upscaler === 'fsr' ? 'fsr' : 'off',
    fsrSharpness: inRange(value?.fsrSharpness, 0, 2) ?? DEFAULT_GAME_GRAPHICS.fsrSharpness,
    windowMode:
      value?.windowMode === 'borderless' || value?.windowMode === 'fullscreen'
        ? value.windowMode
        : 'windowed',
    aspect: value?.aspect === 'stretch' ? 'stretch' : 'keep',
    outputResolution:
      value?.outputResolution === '1080p' || value?.outputResolution === '2160p'
        ? value.outputResolution
        : 'auto',
    fpsLimit: inRange(value?.fpsLimit, 0, 1000) ?? 0,
    language: inRange(value?.language, 0, 30),
    muteInBackground: value?.muteInBackground === true,
    volume: Math.round(inRange(value?.volume, 0, 100) ?? 100),
    rumble: Math.round(inRange(value?.rumble, 0, 100) ?? 100),
    padStatus: value?.padStatus === true,
    presentMode,
    gpu: typeof value?.gpu === 'string' && value.gpu.trim() ? value.gpu.trim() : null,
    overlay: value?.overlay === true,
    overlayDetailed: value?.overlayDetailed === true,
    overlayPosition,
    shaderCache: value?.shaderCache !== false,
    gpuProfile: value?.gpuProfile === true,
    drawProfile: value?.drawProfile === true,
    telemetry: value?.telemetry !== false
  }
}

/**
 * How NovaPS5 feeds the game's `app0/sce_sys/trophy2/*.ucp` to AnyPS5.
 *
 * `package` uses the title's own trophy data. AnyPS5 throws from
 * `sceNpTrophy2GetTrophyInfo` when a title probes a trophy id the package does
 * not define, which aborts the guest process; a missing package makes the same
 * runtime answer with placeholders and return success instead.
 */
export type TrophyDataMode = 'package' | 'placeholders'

export interface GameCompatibility {
  trophyData: TrophyDataMode
}

export const DEFAULT_GAME_COMPATIBILITY: GameCompatibility = { trophyData: 'package' }

export function normalizeGameCompatibility(
  value?: Partial<GameCompatibility> | null
): GameCompatibility {
  return {
    trophyData: value?.trophyData === 'placeholders' ? 'placeholders' : 'package'
  }
}

export interface Game {
  id: string
  name: string
  titleId: string | null
  /** Original dump the game was installed from (kept for reference). */
  sourcePath: string
  /** Absolute path of the installed game folder (contains the exe + app0). */
  installPath: string
  /** Absolute path of the converted Windows executable. */
  exePath: string
  /** Size of installed content in bytes. */
  sizeBytes: number
  /** Relative (to installPath) cover image, e.g. "cover.png". */
  cover: string | null
  /** Relative (to installPath) wide art, when the dump has any. */
  hero?: string | null
  status: GameStatus
  error?: string
  installedAt: number
  lastPlayedAt?: number
  playTimeSeconds?: number
  /** True while a copy started by NovaPS5 is running. */
  running?: boolean
  /** True when the user chose the name; a reinstall then keeps it. */
  customName?: boolean
  /** AnyPS5 version the game was converted with. */
  runtimeVersion?: string | null
  /** Post-install launch test outcome ('works' | 'failed'), untested when absent. */
  launchState?: 'works' | 'failed'
  /** Human-readable detail from the launch test (exit code, fault info). */
  launchDetail?: string
  /** Per-game runtime settings applied before launch. Absent = defaults. */
  graphics?: GameGraphics
  /** Per-game workarounds for runtime behaviour that aborts a title. */
  compatibility?: GameCompatibility
  favorite?: boolean
  /** Left out of the library unless the player asks for hidden games. */
  hidden?: boolean
  collections?: string[]
  notes?: string
}

/** How the player files a game. Only the fields that are sent change. */
export type GameDetails = Pick<Game, 'favorite' | 'hidden' | 'collections' | 'notes'>

export type TrophyGrade = 'platinum' | 'gold' | 'silver' | 'bronze'

export interface Trophy {
  /** Number of the trophy file it is from; ids are only unique within one. */
  set: number
  id: number
  name: string
  detail: string
  grade: TrophyGrade
  /** The game asks not to reveal it before it is earned. */
  hidden: boolean
  unlockedAt: number | null
  /** For trophies that count towards a number. */
  progress: { value: number; target: number } | null
  /** Data URL. */
  icon: string | null
}

/** One run of a game. The game may have been removed since. */
export interface PlaySession {
  gameId: string
  name: string
  startedAt: number
  seconds: number
}

export interface ActivityOverview {
  /** Oldest first. */
  sessions: PlaySession[]
  /** Installed games that have trophies. */
  trophies: { gameId: string; total: number; unlocked: number }[]
  /** Newest first. */
  recentTrophies: { gameId: string; trophy: Trophy }[]
}

export interface SaveBackup {
  name: string
  createdAt: number
  automatic: boolean
  sizeBytes: number
}

export interface SavesInfo {
  hasSaves: boolean
  sizeBytes: number
  /** Folder the backups are kept in. */
  dir: string
  /** Newest first. */
  backups: SaveBackup[]
}

export interface ClearShaderCacheResult {
  ok: boolean
  freedBytes?: number
  error?: string
}

export type InstallStep =
  | 'validating'
  | 'preparing'
  | 'copying'
  | 'unwrapping-eboot'
  | 'preparing-modules'
  | 'relinking'
  | 'building-layout'
  | 'finalizing'
  | 'launch-test'
  | 'done'

export type InstallStatus = 'running' | 'done' | 'error'

export interface InstallProgress {
  jobId: string
  step: InstallStep
  /** Human-readable description of what is happening right now. */
  message: string
  /** 0..100 */
  percent: number
  status: InstallStatus
  gameId?: string
  gameName?: string
  error?: string
  /** Post-install launch test outcome (set on the done report). */
  launchState?: 'works' | 'failed'
  launchDetail?: string
}

export interface ImportRequest {
  /** Path to a dump folder, or a .zip/.rar/.7z archive containing one. */
  sourcePath: string
  /** Optional override for the display name. */
  name?: string
  /** Installed game this replaces, for dumps without a title ID. */
  gameId?: string
}

// ---- Compatibility ----------------------------------------------------------

export type CompatStatus = 'pass' | 'warn' | 'fail'

export interface CompatCheck {
  id: string
  /** Short display name, e.g. "Executable", "Modules". */
  label: string
  status: CompatStatus
  /** One-line human explanation. */
  detail: string
}

export interface DetectResult {
  isDump: boolean
  /** Set when isDump is true. */
  name?: string
  titleId?: string | null
  hasCover?: boolean
  /** Estimated content size in bytes (data + sce_sys + eboot), best-effort. */
  sizeBytes?: number
  reason?: string
  /** Compatibility report — present when isDump is true. */
  checks?: CompatCheck[]
  /** True when no check failed; installation should stay disabled otherwise. */
  compatible?: boolean
}

export interface AppInfo {
  toolsDir: string
  /** Version of this app (from package.json). */
  appVersion: string
  relinkerPresent: boolean
  libsPresent: boolean
  pythonPath: string | null
  /** True when the interpreter ships with the app (no system Python needed). */
  pythonBundled: boolean
  libraryRoot: string
  /** Absolute path of the folder where new games are installed. */
  gamesDir: string
  /** Version of the installed conversion runtime, null when never installed. */
  runtimeVersion: string | null
  /** "owner/repo" queried for runtime releases. */
  runtimeRepo: string
  /** "owner/repo" of this app, used for its release notes and links. */
  appRepo: string
}

// ---- First-run bootstrap / runtime updates --------------------------------

export interface RuntimeManifest {
  version: string
  installedAt: number
  source: string
}

export type BootstrapStepId = 'check' | 'download' | 'extract' | 'install' | 'ready'

export type BootstrapStepStatus = 'pending' | 'active' | 'done' | 'warn' | 'error'

export interface BootstrapStep {
  id: BootstrapStepId
  label: string
  status: BootstrapStepStatus
  /** 0..100 download progress. */
  percent?: number
  detail?: string
}

export interface BootstrapResult {
  ok: boolean
  /** Installed runtime version after the run (null when nothing installed). */
  runtimeVersion: string | null
  /** True when a new runtime was downloaded and installed. */
  updated: boolean
  error?: string
}

// ---- Settings -------------------------------------------------------------

export interface SetGamesDirResult {
  ok: boolean
  moved: number
  error?: string
}

/** What a library scan changed, so the UI can report it. */
export interface LibraryScanSummary {
  added: number
  missing: number
  repaired: number
}

export interface LibraryScanResult {
  games: Game[]
  summary: LibraryScanSummary
}

// ---- Application updates ---------------------------------------------------

export type UpdateStatus = 'idle' | 'checking' | 'current' | 'available' | 'error'

export interface UpdateState {
  status: UpdateStatus
  currentVersion?: string
  /** Version offered by the update, when one was found. */
  version?: string
  /** Why the check failed. */
  detail?: string
}

// ---- Store -----------------------------------------------------------------

/** Where a store entry's metadata came from. */
export type StoreSource = 'psn' | 'catalog'

export interface StoreGame {
  /** Stable key, e.g. "psn:UP9000-PPSA21564_00-…" or "catalog:my-game". */
  id: string
  source: StoreSource
  name: string
  /** PS5 title id derived from the product id (e.g. "PPSA21564"). */
  titleId: string | null
  publisher: string | null
  genres: string[]
  /** ISO date, best effort. */
  releaseDate: string | null
  /** Box art (type 10 image) — an https or embedded data URL. */
  coverUrl: string | null
  /** Wide hero art (type 12/13 image) — an https or embedded data URL. */
  heroUrl: string | null
  /** Installed size of the PS5 package, when the store exposes it. */
  sizeBytes: number | null
  /**
   * Download URL for a game the user hosts themselves (self-hosted catalog or
   * an attached URL). PS Store metadata entries never carry this — NovaPS5
   * does not download game content from Sony or third-party game sources.
   */
  downloadUrl: string | null
  /** Optional SHA-256 of the archive, verified before installing. */
  sha256: string | null
  /** Canonical PlayStation Store listing, for reference. */
  storeUrl: string | null
}

export interface StoreSearchQuery {
  text?: string
  /** PS Store genre key, e.g. "action". */
  genre?: string
  offset?: number
  size?: number
}

export interface StoreSearchResult {
  games: StoreGame[]
  /** Total matches known to the source (may exceed the returned page). */
  total: number
  offset: number
  size: number
  hasMore: boolean
  /** Region the page was fetched for. */
  region: string
  /** Non-fatal issue, e.g. the PS Store could not be reached. */
  error?: string
}

export interface StoreRegion {
  code: string
  language: string
  label: string
}

export interface StoreSettings {
  /** PS Store region, e.g. "GB". */
  region: string
  /** PS Store language, e.g. "en". */
  language: string
  /** Optional self-hosted catalog (https URL or a local file path). */
  catalogUrl: string | null
}

export type StoreEntryStatus = 'wishlist' | 'downloading' | 'downloaded' | 'installed'

/** A game the user added to their store library. */
export interface StoreEntry {
  game: StoreGame
  addedAt: number
  status: StoreEntryStatus
  /** Reserved for a local archive path; not used by the current pipeline. */
  localPath?: string
  /** Library id of the installed game, when status is "installed". */
  installedGameId?: string
}

export type StoreDownloadStep =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'done'
  | 'error'

export interface StoreDownloadProgress {
  jobId: string
  gameId: string
  gameName: string
  step: StoreDownloadStep
  message: string
  /** 0..100 across download + install. */
  percent: number
  receivedBytes?: number
  totalBytes?: number
  status: 'running' | 'done' | 'error'
  error?: string
  installedGameId?: string
}

/** An active or most-recent AnyPS5 run, as observed by NovaPS5. */
export interface GameSessionSample {
  /** Runtime steady-clock timestamp in milliseconds (ordering only). */
  t: number
  fps: number
}

export interface GameSession {
  active: boolean
  pid?: number
  startedAt?: number
  endedAt?: number
  /** False when telemetry was disabled or the runtime could not open it. */
  telemetry: boolean
  /** Newest last; the runtime emits one sample every 30 presented frames. */
  samples: GameSessionSample[]
  /** Number of telemetry samples the runtime had to drop. */
  dropped: number
  /** Wall-clock time the sample list last grew. */
  lastSampleAt?: number
}

/**
 * What the installed game's own metadata says about high-frame-rate output.
 * AnyPS5 only lets a title request its 119.88 Hz output mode when the display
 * is 120 Hz or faster AND the title's `attribute3` has bit 0x40 set; otherwise
 * the runtime's vblank/flip clock stays at 59.94 Hz.
 */
export interface GamePerformanceProfile {
  /** `attribute3` from app0/sce_sys/param.json, null when it cannot be read. */
  attribute3: number | null
  /** True when the 120 Hz output flag is set; null when metadata is unreadable. */
  highFrameRate: boolean | null
  /** Metadata file the value came from, or "none" when none could be read. */
  source: 'param.json' | 'none'
  /** Why the value is unknown, when it is. */
  detail?: string
}

/** What decides whether converted games can run on this PC. */
export interface SystemSpecs {
  cpu: string
  /** PS5 processor instructions this PC lacks; games refuse to start unless it is empty. */
  cpuMissing: string[]
  gpus: string[]
  memoryBytes: number | null
  /** Free space on the drive of the games folder. */
  freeBytes: number | null
}

/** A picture taken with F12 while playing. */
export interface Screenshot {
  /** Relative to the game's install folder. */
  file: string
  name: string
  takenAt: number
}

/** The parts NovaPS5 shows of AnyPS5's anyps5-report.json, version 1. */
export interface RunReport {
  anyps5?: { release?: string | null }
  run?: {
    seconds?: number | null
    exit?: 'clean' | 'crash' | 'abort' | 'killed'
    stage?: 'unknown' | 'loads' | 'starts' | 'first-draw' | 'presents'
    framesPresented?: number | null
    averageFps?: number | null
  }
  missing?: { functions?: { library: string; name: string; calls: number }[] }
  shaders?: { compiled?: number | null; failed?: number | null; cacheHits?: number | null }
  stop?: { kind?: string; message?: string | null }
}

export interface GameDiagnostics {
  /** Null when the last run crashed, is still going, or never happened. */
  report: RunReport | null
  /** End of the game's own output. */
  log: string
  logTruncated: boolean
  logPath: string | null
}

/** A host display; used for read-only refresh info. */
export interface DisplayInfo {
  id: number
  label: string
  /** Physical pixels. */
  width: number
  height: number
  /** Hz as reported by the OS. */
  refreshRate: number
  primary: boolean
}

/** One trophy set file in app0/sce_sys/trophy2, as the runtime sees it. */
export interface TrophyPackageFile {
  /** File name on disk, e.g. trophy00.ucp or trophy00.ucp.disabled. */
  file: string
  /** Name the runtime opens, e.g. trophy00.ucp. */
  packageName: string
  /** True when NovaPS5 hid this file for the placeholder workaround. */
  disabled: boolean
  sizeBytes: number
  /** Trophy definitions in tropconf.json, null when the file cannot be read. */
  trophyCount: number | null
  /** First/last trophy id as written in the package (e.g. "0000"–"0034"). */
  idRange: [string, string] | null
}

export interface TrophyPackageInfo {
  /** Absolute path of app0/sce_sys/trophy2. */
  dir: string
  files: TrophyPackageFile[]
  /** Set when the folder or a package could not be read. */
  error?: string
}

/** The Rust commands and events the UI uses, available as window.api. */
export interface LibraryApi {
  appInfo: () => Promise<AppInfo>
  selectFolder: () => Promise<string | null>
  selectArchive: () => Promise<string | null>
  detect: (sourcePath: string) => Promise<DetectResult>
  list: () => Promise<Game[]>
  /** Re-read the library from disk and adopt installs missing from the index. */
  scan: () => Promise<LibraryScanResult>
  /** Fires when a game starts, exits or is otherwise changed by the backend. */
  onLibraryChanged: (callback: () => void) => () => void
  install: (req: ImportRequest) => Promise<{ jobId: string }>
  onInstallProgress: (callback: (progress: InstallProgress) => void) => () => void
  /** Rejects with a readable reason when the game cannot be started. */
  launch: (id: string) => Promise<void>
  /** Ask a running game to close; it is ended if it does not. */
  stop: (id: string) => Promise<void>
  setDetails: (id: string, patch: GameDetails) => Promise<Game>
  /** Every trophy, in the game's own order. Empty when the game has none. */
  trophies: (id: string) => Promise<Trophy[]>
  activity: () => Promise<ActivityOverview>
  saves: (id: string) => Promise<SavesInfo>
  /** False when nothing changed since the newest backup. */
  backUpSaves: (id: string) => Promise<boolean>
  /** Replaces the current saves, which are backed up first. */
  restoreSaves: (id: string, name: string) => Promise<void>
  deleteSaveBackup: (id: string, name: string) => Promise<void>
  setFullscreen: (on: boolean) => Promise<void>
  /** Fires with a readable reason when a launched game dies while starting. */
  onGameFailed: (callback: (message: string) => void) => () => void
  rename: (id: string, name: string) => Promise<Game>
  openFolder: (id: string) => Promise<void>
  /** Deletes the game's files, its saves included. */
  remove: (id: string) => Promise<void>
  displays: () => Promise<DisplayInfo[]>
  /** Names of the graphics cards games can run on. */
  gpus: () => Promise<string[]>
  system: () => Promise<SystemSpecs>
  /** Live metrics for a game's current or most recent run. */
  session: (id: string) => Promise<GameSession>
  /** Report and log of the game's last run. */
  diagnostics: (id: string) => Promise<GameDiagnostics>
  /** Newest first. */
  screenshots: (id: string) => Promise<Screenshot[]>
  /** The game's own 120 Hz output flag, read from its installed metadata. */
  performance: (id: string) => Promise<GamePerformanceProfile>
  /** Merge per-game AnyPS5 runtime settings and return the saved game. */
  setGameGraphics: (id: string, patch: Partial<GameGraphics>) => Promise<Game>
  /** Merge per-game compatibility workarounds and apply them on disk. */
  setGameCompatibility: (id: string, patch: Partial<GameCompatibility>) => Promise<Game>
  /** The game's trophy2 packages and whether NovaPS5 hid them. */
  trophyPackage: (id: string) => Promise<TrophyPackageInfo>
  /** Delete the game's shader/pipeline cache (safe; rebuilt on next launch). */
  clearShaderCache: (id: string) => Promise<ClearShaderCacheResult>
  /** URL of an image inside the game's install folder. */
  artUrl: (game: Game, file: string | null | undefined) => string | null

  /** Check for a runtime release and install it when missing/outdated. */
  runBootstrap: () => Promise<BootstrapResult>
  /** Streamed checklist progress while runBootstrap is executing. */
  onBootstrapStep: (callback: (step: BootstrapStep) => void) => () => void
  /** Point new installs at another folder, relocating installed games. */
  setGamesDir: (dir: string) => Promise<SetGamesDirResult>
  /** Ask GitHub whether a newer NovaPS5 release exists. */
  checkForUpdates: () => Promise<UpdateState>
  /** Open an http(s) link in the user's browser. */
  openExternal: (url: string) => Promise<void>
  openDisplaySettings: () => Promise<void>

  // ---- Store ----------------------------------------------------------------
  /** Regions the store UI offers. */
  storeRegions: () => Promise<StoreRegion[]>
  storeSettings: () => Promise<StoreSettings>
  /** Change the region or the self-hosted catalog source. */
  storeSetSettings: (patch: Partial<StoreSettings>) => Promise<StoreSettings>
  /** Browse or search the PS Store metadata and the user's own catalog. */
  storeSearch: (query: StoreSearchQuery) => Promise<StoreSearchResult>
  /** Titles for the store's hero area. */
  storeFeatured: () => Promise<StoreGame[]>
  /** Games the user added to their store library. */
  storeLibrary: () => Promise<StoreEntry[]>
  storeAdd: (game: StoreGame) => Promise<StoreEntry[]>
  storeRemove: (id: string) => Promise<StoreEntry[]>
  /** Attach (or clear) a download URL for a game the user hosts themselves. */
  storeSetDownload: (id: string, url: string | null) => Promise<StoreEntry[]>
  /** Install from a URL or local path; defaults to the entry's download URL. */
  storeInstall: (id: string, target?: string) => Promise<{ jobId: string }>
  storeCancelDownload: (jobId: string) => Promise<{ ok: boolean }>
  onStoreProgress: (callback: (progress: StoreDownloadProgress) => void) => () => void
}
