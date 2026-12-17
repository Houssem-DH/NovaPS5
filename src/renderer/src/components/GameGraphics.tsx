import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { DEFAULT_GAME_GRAPHICS, normalizeGameGraphics } from '@shared/types'
import type { Game, GameGraphics, OverlayPosition, PresentMode } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { Button } from '@/components/ui/button'
import { Segmented, Select, SettingRow, Switch } from '@/components/ui/controls'
import type { Option } from '@/components/ui/controls'
import { formatBytes } from '@/lib/format'
import { messageOf } from '@/lib/utils'

const SYNC: Option<PresentMode>[] = [
  { value: 'fifo', label: 'On' },
  { value: 'mailbox', label: 'On, lower delay' },
  { value: 'fifo_latest_ready', label: 'On, newest frame' },
  { value: 'immediate', label: 'Off (may tear)' }
]

const CORNERS: Option<OverlayPosition | 'off'>[] = [
  { value: 'off', label: 'Off' },
  { value: 'tl', label: 'Top left' },
  { value: 'tr', label: 'Top right' },
  { value: 'bl', label: 'Bottom left' },
  { value: 'br', label: 'Bottom right' }
]

const FPS_LIMITS = [0, 30, 40, 60, 90, 120]

/** PS5 system languages in the order of their numbers. */
const LANGUAGES = [
  'Japanese', 'English (US)', 'French', 'Spanish', 'German', 'Italian', 'Dutch',
  'Portuguese (Portugal)', 'Russian', 'Korean', 'Chinese (Traditional)', 'Chinese (Simplified)',
  'Finnish', 'Swedish', 'Danish', 'Norwegian', 'Polish', 'Portuguese (Brazil)', 'English (UK)',
  'Turkish', 'Spanish (Latin America)', 'Arabic', 'French (Canada)', 'Czech', 'Hungarian', 'Greek',
  'Romanian', 'Thai', 'Vietnamese', 'Indonesian', 'Ukrainian'
]

const LANGUAGE_OPTIONS: Option<number>[] = [
  { value: -1, label: 'Default' },
  ...LANGUAGES.map((label, value) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))
]

/** Per-game settings. Every change is saved at once and used the next time the game starts. */
export function GameGraphicsSettings({ game }: { game: Game }) {
  const setGraphics = useLibrary((state) => state.setGraphics)
  const graphics = normalizeGameGraphics(game.graphics)
  const [gpus, setGpus] = useState<string[]>([])
  const [sharpness, setSharpness] = useState(graphics.fsrSharpness)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    void window.api.gpus().then(setGpus, () => {})
  }, [])
  useEffect(() => setSharpness(graphics.fsrSharpness), [graphics.fsrSharpness])

  const run = async (action: () => Promise<string | null>): Promise<void> => {
    try {
      setNote(await action())
    } catch (error) {
      setNote(messageOf(error))
    }
  }
  const save = (patch: Partial<GameGraphics>): Promise<void> =>
    run(async () => {
      await setGraphics(game.id, patch)
      return null
    })
  const commitSharpness = (): void => {
    if (sharpness !== graphics.fsrSharpness) void save({ fsrSharpness: sharpness })
  }

  const limits = [...new Set([...FPS_LIMITS, graphics.fpsLimit])].sort((a, b) => a - b)
  const gpuNames = [...new Set([...gpus, ...(graphics.gpu ? [graphics.gpu] : [])])]

  return (
    <div className="space-y-5">
      {game.running && (
        <p className="rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-xs text-amber-200">
          The game is running. Changes apply the next time you start it.
        </p>
      )}

      <section className="panel divide-y divide-border/50 px-5 py-1.5">
        <SettingRow
          label="Upscaling"
          hint="AMD FSR makes the picture sharper when the game draws fewer pixels than your window has. It works on every graphics card."
        >
          <Segmented
            label="Upscaling"
            value={graphics.upscaler}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'fsr', label: 'FSR 1.0' }
            ]}
            onChange={(upscaler) => void save({ upscaler })}
          />
        </SettingRow>
        {graphics.upscaler === 'fsr' && (
          <SettingRow
            label="FSR sharpness"
            hint={graphics.windowMode === 'windowed' && 'FSR shows most in Borderless or Fullscreen.'}
          >
            <div className="flex w-56 items-center gap-3">
              <input
                type="range"
                aria-label="FSR sharpness"
                min={0}
                max={2}
                step={0.1}
                // The runtime counts down from sharpest; people expect right to mean more.
                value={2 - sharpness}
                onChange={(event) => setSharpness(Math.round((2 - Number(event.target.value)) * 10) / 10)}
                onPointerUp={commitSharpness}
                onKeyUp={commitSharpness}
                onBlur={commitSharpness}
                className="w-full accent-[hsl(var(--primary))]"
              />
              <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
                {Math.round((2 - sharpness) * 50)}%
              </span>
            </div>
          </SettingRow>
        )}
        <SettingRow label="Window" hint="You can also press F11 in the game to switch fullscreen.">
          <Segmented
            label="Window"
            value={graphics.windowMode}
            options={[
              { value: 'windowed', label: 'Windowed' },
              { value: 'borderless', label: 'Borderless' },
              { value: 'fullscreen', label: 'Fullscreen' }
            ]}
            onChange={(windowMode) => void save({ windowMode })}
          />
        </SettingRow>
        <SettingRow label="VSync" hint="Stops the picture from tearing.">
          <Select
            label="VSync"
            value={graphics.presentMode}
            options={SYNC}
            onChange={(presentMode) => void save({ presentMode })}
          />
        </SettingRow>
        <SettingRow label="FPS limit" hint="A lower limit keeps the PC cooler and quieter.">
          <Select
            label="FPS limit"
            value={graphics.fpsLimit}
            options={limits.map((value) => ({ value, label: value ? `${value} FPS` : 'No limit' }))}
            onChange={(fpsLimit) => void save({ fpsLimit })}
          />
        </SettingRow>
        <SettingRow label="FPS counter" hint="Shown on top of the game. F10 changes it while you play.">
          <Select
            label="FPS counter"
            value={graphics.overlay ? graphics.overlayPosition : 'off'}
            options={CORNERS}
            onChange={(corner) =>
              void save(corner === 'off' ? { overlay: false } : { overlay: true, overlayPosition: corner })
            }
          />
        </SettingRow>
      </section>

      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        DLSS is not available: the AnyPS5 engine that runs the games does not support it.
      </p>

      <details className="panel group px-5">
        <summary className="flex cursor-pointer list-none items-center justify-between py-4 text-sm font-medium">
          Advanced
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="divide-y divide-border/50 border-t border-border/50 pb-1.5">
          <SettingRow label="Graphics card">
            <Select
              label="Graphics card"
              value={graphics.gpu ?? ''}
              options={[
                { value: '', label: 'Automatic' },
                ...gpuNames.map((name) => ({ value: name, label: name }))
              ]}
              onChange={(gpu) => void save({ gpu: gpu || null })}
            />
          </SettingRow>
          <SettingRow label="Game language" hint="Used by games that follow the console's language.">
            <Select
              label="Game language"
              value={graphics.language ?? -1}
              options={LANGUAGE_OPTIONS}
              onChange={(language) => void save({ language: language < 0 ? null : language })}
            />
          </SettingRow>
          <SettingRow label="Mute in background" hint="Silences the game while another window is in front.">
            <Switch
              label="Mute in background"
              checked={graphics.muteInBackground}
              onChange={(muteInBackground) => void save({ muteInBackground })}
            />
          </SettingRow>
          <SettingRow label="FPS history" hint="Records the frame rate for the Overview page.">
            <Switch
              label="FPS history"
              checked={graphics.telemetry}
              onChange={(telemetry) => void save({ telemetry })}
            />
          </SettingRow>
          <SettingRow
            label="Shader cache"
            hint="Makes later starts smoother. Clear it if the picture breaks after a driver update."
          >
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                variant="outline"
                disabled={game.running}
                onClick={() =>
                  void run(async () => {
                    const { freedBytes } = await window.api.clearShaderCache(game.id)
                    return freedBytes ? `Shader cache cleared (${formatBytes(freedBytes)}).` : 'The shader cache was already empty.'
                  })
                }
              >
                Clear
              </Button>
              <Switch
                label="Shader cache"
                checked={graphics.shaderCache}
                onChange={(shaderCache) => void save({ shaderCache })}
              />
            </div>
          </SettingRow>
          <SettingRow label="GPU timing" hint="Adds detail to the FPS counter. Slows the game a little.">
            <Switch
              label="GPU timing"
              checked={graphics.gpuProfile}
              onChange={(gpuProfile) => void save({ gpuProfile })}
            />
          </SettingRow>
          <SettingRow label="Driver timing" hint="Adds detail to the FPS counter. Slows the game a little.">
            <Switch
              label="Driver timing"
              checked={graphics.drawProfile}
              onChange={(drawProfile) => void save({ drawProfile })}
            />
          </SettingRow>
        </div>
      </details>

      <div className="flex items-center justify-between gap-4 px-1">
        <p className="text-xs text-muted-foreground" role="status">
          {note ?? 'Changes are saved automatically.'}
        </p>
        <Button size="sm" variant="ghost" onClick={() => void save(DEFAULT_GAME_GRAPHICS)}>
          Reset to defaults
        </Button>
      </div>
    </div>
  )
}
