import { useEffect, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { DEFAULT_GAME_GRAPHICS } from '@shared/types'
import type { Game, GameGraphics, OverlayPosition, PresentMode } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Segmented, Select, SettingRow, Slider, Switch } from '@/components/ui/controls'
import type { Option } from '@/components/ui/controls'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'
import { RunningNotice, SaveFooter, useGraphics } from './useGraphics'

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

/** Starting points; each only sets what its description says. */
const PRESETS: { name: string; detail: string; patch: Partial<GameGraphics> }[] = [
  {
    name: 'Best picture',
    detail: 'Borderless, FSR sharpening, no tearing',
    patch: { upscaler: 'fsr', fsrSharpness: 0.2, windowMode: 'borderless', presentMode: 'fifo', fpsLimit: 0 }
  },
  {
    name: 'Fast response',
    detail: 'Frames appear at once, may tear',
    patch: { upscaler: 'off', windowMode: 'fullscreen', presentMode: 'immediate', fpsLimit: 0 }
  },
  {
    name: 'Cool and quiet',
    detail: '30 FPS for laptops and older cards',
    patch: { upscaler: 'fsr', fsrSharpness: 0.2, windowMode: 'borderless', presentMode: 'fifo', fpsLimit: 30 }
  }
]

/** Everything on this page, so a reset leaves sound and controls alone. */
const { volume: _v, rumble: _r, padStatus: _p, muteInBackground: _m, language: _l, ...PICTURE_DEFAULTS } =
  DEFAULT_GAME_GRAPHICS

export function GameGraphicsSettings({ game }: { game: Game }) {
  const { graphics, save, run, note } = useGraphics(game)
  const [gpus, setGpus] = useState<string[]>([])

  useEffect(() => {
    void window.api.gpus().then(setGpus, () => {})
  }, [])

  const limits = [...new Set([...FPS_LIMITS, graphics.fpsLimit])].sort((a, b) => a - b)
  const gpuNames = [...new Set([...gpus, ...(graphics.gpu ? [graphics.gpu] : [])])]

  return (
    <div className="space-y-5">
      <RunningNotice game={game} />

      <div role="group" aria-label="Presets" className="grid gap-3 sm:grid-cols-3">
        {PRESETS.map((preset) => {
          const active = Object.entries(preset.patch).every(
            ([key, value]) => graphics[key as keyof GameGraphics] === value
          )
          return (
            <button
              key={preset.name}
              aria-pressed={active}
              onClick={() => save(preset.patch)}
              className={cn(
                'panel p-4 text-left transition-colors hover:bg-accent',
                active && 'border-primary bg-primary/10 hover:bg-primary/10'
              )}
            >
              <span className="flex items-center justify-between text-sm font-semibold">
                {preset.name}
                {active && <Check className="h-4 w-4 text-primary" />}
              </span>
              <span className="mt-1 block text-[13px] text-muted-foreground">{preset.detail}</span>
            </button>
          )
        })}
      </div>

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
            onChange={(upscaler) => save({ upscaler })}
          />
        </SettingRow>
        {graphics.upscaler === 'fsr' && (
          <SettingRow
            label="FSR sharpness"
            hint={graphics.windowMode === 'windowed' && 'FSR shows most in Borderless or Fullscreen.'}
          >
            {/* The runtime counts down from sharpest; people expect right to mean more. */}
            <Slider
              label="FSR sharpness"
              value={Math.round((2 - graphics.fsrSharpness) * 10) / 10}
              max={2}
              step={0.1}
              show={(value) => `${Math.round(value * 50)}%`}
              onCommit={(value) => save({ fsrSharpness: Math.round((2 - value) * 10) / 10 })}
            />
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
            onChange={(windowMode) => save({ windowMode })}
          />
        </SettingRow>
        <SettingRow label="Picture shape" hint="Fill the window on an ultrawide screen, or keep black bars.">
          <Segmented
            label="Picture shape"
            value={graphics.aspect}
            options={[
              { value: 'keep', label: 'Original' },
              { value: 'stretch', label: 'Stretch' }
            ]}
            onChange={(aspect) => save({ aspect })}
          />
        </SettingRow>
        <SettingRow
          label="VSync"
          hint="Stops the picture from tearing. Some graphics cards lack the other modes; choose On if a game stops starting."
        >
          <Select
            label="VSync"
            value={graphics.presentMode}
            options={SYNC}
            onChange={(presentMode) => save({ presentMode })}
          />
        </SettingRow>
        <SettingRow label="FPS limit" hint="A lower limit keeps the PC cooler and quieter.">
          <Select
            label="FPS limit"
            value={graphics.fpsLimit}
            options={limits.map((value) => ({ value, label: value ? `${value} FPS` : 'No limit' }))}
            onChange={(fpsLimit) => save({ fpsLimit })}
          />
        </SettingRow>
        <SettingRow label="FPS counter" hint="Shown on top of the game. F10 changes it while you play.">
          <Select
            label="FPS counter"
            value={graphics.overlay ? graphics.overlayPosition : 'off'}
            options={CORNERS}
            onChange={(corner) =>
              save(corner === 'off' ? { overlay: false } : { overlay: true, overlayPosition: corner })
            }
          />
        </SettingRow>
      </section>

      <details className="panel group px-5">
        <summary className="flex cursor-pointer list-none items-center justify-between py-4 text-sm font-semibold">
          What about DLSS, FSR 4, XeSS and frame generation?
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="max-w-prose space-y-3 pb-5 text-sm leading-relaxed text-muted-foreground">
          <p>
            They are not available for these games. All of them need motion and depth data from inside the game, and
            AnyPS5 only upscales the finished picture. FSR 1.0 works that way, which is why it is the one you can
            choose.
          </p>
          <p>
            Mods such as OptiScaler and dlssg-to-fsr3 replace an upscaler or frame generation that a PC game already
            has. Converted PS5 games have neither, so the mods find nothing to replace.
          </p>
        </div>
      </details>

      <details className="panel group px-5">
        <summary className="flex cursor-pointer list-none items-center justify-between py-4 text-sm font-semibold">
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
              onChange={(gpu) => save({ gpu: gpu || null })}
            />
          </SettingRow>
          <SettingRow
            label="Resolution reported to the game"
            hint="A game may draw fewer pixels, and run faster, when told the screen is 1080p."
          >
            <Select
              label="Resolution reported to the game"
              value={graphics.outputResolution}
              options={[
                { value: 'auto', label: 'Same as the display' },
                { value: '1080p', label: '1080p' },
                { value: '2160p', label: '4K' }
              ]}
              onChange={(outputResolution) => save({ outputResolution })}
            />
          </SettingRow>
          <SettingRow label="Detailed FPS counter" hint="Shows AnyPS5's full page of numbers when the counter is on.">
            <Switch
              label="Detailed FPS counter"
              checked={graphics.overlayDetailed}
              onChange={(overlayDetailed) => save({ overlayDetailed })}
            />
          </SettingRow>
          <SettingRow label="FPS history" hint="Records the frame rate for the Overview page.">
            <Switch
              label="FPS history"
              checked={graphics.telemetry}
              onChange={(telemetry) => save({ telemetry })}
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
                onChange={(shaderCache) => save({ shaderCache })}
              />
            </div>
          </SettingRow>
          <SettingRow label="GPU timing" hint="Adds detail to the FPS counter. Slows the game a little.">
            <Switch
              label="GPU timing"
              checked={graphics.gpuProfile}
              onChange={(gpuProfile) => save({ gpuProfile })}
            />
          </SettingRow>
          <SettingRow label="Driver timing" hint="Adds detail to the FPS counter. Slows the game a little.">
            <Switch
              label="Driver timing"
              checked={graphics.drawProfile}
              onChange={(drawProfile) => save({ drawProfile })}
            />
          </SettingRow>
        </div>
      </details>

      <SaveFooter note={note} onReset={() => save(PICTURE_DEFAULTS)} />
    </div>
  )
}
