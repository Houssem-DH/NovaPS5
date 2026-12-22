import { useMemo } from 'react'
import type { Game, StoreEntry } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'

/** Every collection name in use, in alphabetical order. */
export function collectionNames(games: Game[]): string[] {
  return [...new Set(games.flatMap((game) => game.collections ?? []))].sort((a, b) => a.localeCompare(b))
}

export function matchesQuery(query: string, ...texts: (string | null | undefined)[]): boolean {
  const needle = query.trim().toLowerCase()
  return !needle || texts.some((text) => text?.toLowerCase().includes(needle))
}

/** Loose title key so store entries and installs of the same game line up. */
function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/\b(ps4|ps5)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Games saved from the catalog that are not on disk yet. An entry is left out
 * as soon as a matching install exists (by id, title id, or title).
 */
export function useNotInstalled(): StoreEntry[] {
  const games = useLibrary((state) => state.games)
  const entries = useStore((state) => state.entries)
  return useMemo(() => {
    const ids = new Set(games.map((game) => game.id))
    const titleIds = new Set(games.map((game) => game.titleId).filter(Boolean))
    const names = new Set(games.map((game) => normalizeName(game.name)))
    const seen = new Set<string>()
    return entries.filter(({ status, installedGameId, game }) => {
      if (status === 'installed' || (installedGameId && ids.has(installedGameId))) return false
      if (game.titleId && titleIds.has(game.titleId)) return false
      const name = normalizeName(game.name)
      if (name && names.has(name)) return false
      const key = game.titleId || name || game.id
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [entries, games])
}
