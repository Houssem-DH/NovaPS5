import { useEffect, useMemo, useState } from 'react'
import { Play, RefreshCw, Search } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { GameCard } from './GameCard'
import { WishlistGameCard } from './WishlistGameCard'
import { EmptyState } from './EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Segmented, Select } from '@/components/ui/controls'
import { playTime, timeAgo } from '@/lib/format'
import { cn, messageOf } from '@/lib/utils'

type Filter = 'all' | 'installed' | 'wishlist'
type Sort = 'played' | 'name' | 'installed' | 'size'

const ORDER: Record<Sort, (a: Game, b: Game) => number> = {
  played: (a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0),
  name: (a, b) => a.name.localeCompare(b.name),
  installed: (a, b) => b.installedAt - a.installedAt,
  size: (a, b) => b.sizeBytes - a.sizeBytes
}

const GRID = 'grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'

/** Loose title key so store entries and installs of the same game line up. */
function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/\b(ps4|ps5)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function LibraryView() {
  const { games, loading, scan } = useLibrary()
  const entries = useStore((state) => state.entries)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('played')
  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState<string | null>(null)

  useEffect(() => {
    // Keep the "not installed" shelf in sync if it changed elsewhere.
    void useStore.getState().refreshLibrary().catch(() => {})
  }, [])

  // Games saved in the catalog library that are not on disk yet. An entry is
  // hidden as soon as a matching install exists (by id, title id, or title).
  const wishlist = useMemo(() => {
    const installedIds = new Set(games.map((game) => game.id))
    const installedTitleIds = new Set(
      games.map((game) => game.titleId).filter((value): value is string => Boolean(value))
    )
    const installedNames = new Set(games.map((game) => normalizeName(game.name)))
    const seen = new Set<string>()

    return entries.filter((entry) => {
      if (entry.status === 'installed') return false
      if (entry.installedGameId && installedIds.has(entry.installedGameId)) return false

      const titleId = entry.game.titleId
      if (titleId && installedTitleIds.has(titleId)) return false

      const nameKey = normalizeName(entry.game.name)
      if (nameKey && installedNames.has(nameKey)) return false

      const key = titleId || nameKey || entry.game.id
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [entries, games])

  const needle = query.trim().toLowerCase()

  const installed = useMemo(
    () =>
      games
        .filter(
          (game) =>
            game.name.toLowerCase().includes(needle) || (game.titleId ?? '').toLowerCase().includes(needle)
        )
        .sort(ORDER[sort]),
    [games, needle, sort]
  )

  const recent = useMemo(
    () => games.filter((game) => game.lastPlayedAt && game.status === 'ready').sort(ORDER.played)[0],
    [games]
  )

  const pending = useMemo(() => {
    if (!needle) return wishlist
    return wishlist.filter(
      (entry) =>
        entry.game.name.toLowerCase().includes(needle) ||
        (entry.game.titleId ?? '').toLowerCase().includes(needle) ||
        (entry.game.publisher ?? '').toLowerCase().includes(needle)
    )
  }, [wishlist, needle])

  const showInstalled = filter !== 'wishlist' ? installed : []
  const showPending = filter !== 'installed' ? pending : []
  const visible = showInstalled.length + showPending.length

  const runScan = async (): Promise<void> => {
    setScanning(true)
    setScanMsg(null)
    try {
      const { summary } = await scan()
      const parts: string[] = []
      if (summary.added > 0) parts.push(`${summary.added} new`)
      if (summary.repaired > 0) parts.push(`${summary.repaired} restored`)
      if (summary.missing > 0) parts.push(`${summary.missing} with missing files`)
      setScanMsg(
        parts.length > 0 ? `Scan finished: ${parts.join(', ')}.` : 'Scan finished. Nothing has changed.'
      )
    } catch (error) {
      setScanMsg(messageOf(error))
    }
    setScanning(false)
  }

  const header = (
    <Header
      installedCount={games.length}
      wishlistCount={wishlist.length}
      loading={loading}
      query={query}
      onQuery={setQuery}
      onScan={runScan}
      scanning={scanning}
      scanMsg={scanMsg}
      filter={filter}
      onFilter={setFilter}
      sort={sort}
      onSort={setSort}
    />
  )

  if (loading) {
    return (
      <div>
        {header}
        <div className={GRID}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-2xl" />
          ))}
        </div>
      </div>
    )
  }

  if (games.length === 0 && wishlist.length === 0) {
    return (
      <div>
        {header}
        <EmptyState />
      </div>
    )
  }

  return (
    <div>
      {recent && !needle && filter !== 'wishlist' && <ContinuePlaying game={recent} />}
      {header}

      {visible === 0 ? (
        <div className="panel flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-sm text-muted-foreground">
            {needle
              ? `No games match “${query}”.`
              : filter === 'installed'
                ? 'Nothing installed yet — games you save from the catalog will show here as not installed.'
                : 'Every game in your library is installed.'}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery('')
              setFilter('all')
            }}
          >
            Show all games
          </Button>
        </div>
      ) : (
        <div className={GRID}>
          {showInstalled.map((game) => (
            <GameCard key={game.id} game={game} />
          ))}
          {showPending.map((entry, index) => (
            <WishlistGameCard key={entry.game.id} entry={entry} index={showInstalled.length + index} />
          ))}
        </div>
      )}
    </div>
  )
}

/** The game played last, one click away. */
function ContinuePlaying({ game }: { game: Game }) {
  const { launch, select } = useLibrary()
  const art = window.api.artUrl(game, game.hero ?? game.cover)
  return (
    <section className="relative mb-9 overflow-hidden rounded-3xl border border-border/60 bg-card">
      {art && (
        <img src={art} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover object-[50%_25%]" />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/55 to-transparent" />
      <div className="relative flex min-h-64 max-w-xl flex-col justify-end p-8">
        <p className="text-sm text-white/75">{game.running ? 'Playing now' : 'Continue playing'}</p>
        <h2 className="mt-1 break-words text-3xl font-semibold tracking-tight text-white">{game.name}</h2>
        <p className="mt-2 text-sm text-white/75">
          {timeAgo(game.lastPlayedAt)}
          {game.playTimeSeconds ? ` · ${playTime(game.playTimeSeconds)} played` : ''}
        </p>
        <div className="mt-5 flex gap-2.5">
          <Button size="lg" variant="play" disabled={game.running} onClick={() => void launch(game.id)}>
            <Play fill="currentColor" /> {game.running ? 'Running' : 'Play'}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => select(game.id)}>
            Details
          </Button>
        </div>
      </div>
    </section>
  )
}

function Header({
  installedCount,
  wishlistCount,
  loading,
  query,
  onQuery,
  onScan,
  scanning,
  scanMsg,
  filter,
  onFilter,
  sort,
  onSort
}: {
  installedCount: number
  wishlistCount: number
  loading: boolean
  query: string
  onQuery: (value: string) => void
  onScan: () => void
  scanning: boolean
  scanMsg: string | null
  filter: Filter
  onFilter: (filter: Filter) => void
  sort: Sort
  onSort: (sort: Sort) => void
}) {
  return (
    <header className="mb-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="text-sm text-muted-foreground">
            {loading
              ? 'Loading your games…'
              : `${installedCount} installed${
                  wishlistCount > 0 ? ` · ${wishlistCount} not installed` : ''
                }`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              aria-label="Search your games"
              placeholder="Search your games"
              className="pl-9"
            />
          </div>
          <Button variant="outline" onClick={onScan} disabled={scanning} title="Look for games added or removed outside the app">
            <RefreshCw className={cn('h-4 w-4', scanning && 'animate-spin')} />
            {scanning ? 'Scanning…' : 'Scan'}
          </Button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Show"
          value={filter}
          options={[
            { value: 'all', label: `All ${installedCount + wishlistCount}` },
            { value: 'installed', label: `Installed ${installedCount}` },
            { value: 'wishlist', label: `Not installed ${wishlistCount}` }
          ]}
          onChange={onFilter}
        />
        <Select
          label="Sort by"
          value={sort}
          options={[
            { value: 'played', label: 'Recently played' },
            { value: 'installed', label: 'Recently installed' },
            { value: 'name', label: 'Name' },
            { value: 'size', label: 'Size' }
          ]}
          onChange={onSort}
        />
      </div>

      {scanMsg && (
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {scanMsg}
        </p>
      )}
    </header>
  )
}
