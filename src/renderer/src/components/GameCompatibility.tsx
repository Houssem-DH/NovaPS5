import { useEffect, useState } from 'react'
import { normalizeGameCompatibility } from '@shared/types'
import type { Game, TrophyDataMode, TrophyPackageInfo } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { Button } from '@/components/ui/button'
import { Segmented, SettingRow } from '@/components/ui/controls'
import { messageOf } from '@/lib/utils'

export function GameCompatibilitySettings({ game }: { game: Game }) {
  const setCompatibility = useLibrary((state) => state.setCompatibility)
  const openInstall = useLibrary((state) => state.openInstall)
  const runtimeVersion = useLibrary((state) => state.appInfo?.runtimeVersion)
  const mode = normalizeGameCompatibility(game.compatibility).trophyData

  const [trophies, setTrophies] = useState<TrophyPackageInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    setError(null)
    window.api.trophyPackage(game.id).then(
      (info) => current && setTrophies(info),
      (caught) => current && setError(messageOf(caught))
    )
    return () => {
      current = false
    }
  }, [game.id, game.installedAt])

  const choose = async (next: TrophyDataMode): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await setCompatibility(game.id, { trophyData: next })
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setBusy(false)
    }
  }

  const outdated = !!game.runtimeVersion && !!runtimeVersion && game.runtimeVersion !== runtimeVersion
  const converted = game.runtimeVersion
    ? `Converted with AnyPS5 ${game.runtimeVersion}.`
    : 'The AnyPS5 version this game was converted with is unknown.'

  return (
    <div className="space-y-5">
      <section className="panel divide-y divide-border/50 px-5 py-1.5">
        <SettingRow
          label="Conversion"
          hint={`${converted}${outdated ? ` Version ${runtimeVersion} is installed and may run it better.` : ''} Reinstalling keeps your saves and settings.`}
        >
          <Button
            size="sm"
            variant={outdated ? 'default' : 'outline'}
            disabled={game.running}
            onClick={() => openInstall(game)}
          >
            Reinstall
          </Button>
        </SettingRow>
        <SettingRow
          label="Trophies"
          hint={
            trophies?.files.length === 0
              ? 'This game has no trophy data of its own, so placeholders are always used.'
              : 'Choose placeholders if the game closes while starting because of a trophy. You can switch back at any time.'
          }
        >
          <Segmented
            label="Trophies"
            value={mode}
            disabled={busy || game.running || !trophies?.files.length}
            options={[
              { value: 'package', label: "Game's own" },
              { value: 'placeholders', label: 'Placeholders' }
            ]}
            onChange={(next) => void choose(next)}
          />
        </SettingRow>
      </section>
      {error && (
        <p role="alert" className="px-1 text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}
