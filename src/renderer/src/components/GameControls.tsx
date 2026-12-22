import { DEFAULT_GAME_GRAPHICS } from '@shared/types'
import type { Game } from '@shared/types'
import type { Option } from '@/components/ui/controls'
import { Select, SettingRow, Slider, Switch } from '@/components/ui/controls'
import { RunningNotice, SaveFooter, useGraphics } from './useGraphics'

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

/** AnyPS5's built-in keys. */
const KEYS = [
  ['F1', 'Reload the button mapping'],
  ['F2', 'Borderless window'],
  ['F5 / F6', 'Volume down / up'],
  ['F7', 'Mouse moves the stick'],
  ['F8', 'Mute'],
  ['F9', 'Controller status'],
  ['F10', 'Performance overlay'],
  ['F11', 'Fullscreen'],
  ['F12', 'Take a screenshot']
]

const percent = (value: number): string => `${value}%`

export function GameControlsSettings({ game }: { game: Game }) {
  const { graphics, save, note } = useGraphics(game)
  const { volume, muteInBackground, rumble, padStatus, language } = DEFAULT_GAME_GRAPHICS

  return (
    <div className="space-y-5">
      <RunningNotice game={game} />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_22rem]">
        <section className="panel divide-y divide-border/50 px-5 py-1.5">
          <SettingRow label="Volume" hint="Where the game starts. F5 and F6 change it while you play.">
            <Slider label="Volume" value={graphics.volume} max={100} step={5} show={percent} onCommit={(value) => save({ volume: value })} />
          </SettingRow>
          <SettingRow label="Mute in background" hint="Silences the game while another window is in front.">
            <Switch
              label="Mute in background"
              checked={graphics.muteInBackground}
              onChange={(value) => save({ muteInBackground: value })}
            />
          </SettingRow>
          <SettingRow label="Controller vibration" hint="Applies to every connected controller.">
            <Slider label="Controller vibration" value={graphics.rumble} max={100} step={5} show={percent} onCommit={(value) => save({ rumble: value })} />
          </SettingRow>
          <SettingRow label="Controller messages" hint="Shows when a controller connects, disconnects or runs low on battery.">
            <Switch
              label="Controller messages"
              checked={graphics.padStatus}
              onChange={(value) => save({ padStatus: value })}
            />
          </SettingRow>
          <SettingRow label="Game language" hint="Used by games that follow the console's language.">
            <Select
              label="Game language"
              value={graphics.language ?? -1}
              options={LANGUAGE_OPTIONS}
              onChange={(value) => save({ language: value < 0 ? null : value })}
            />
          </SettingRow>
        </section>

        <section className="panel p-5">
          <h2 className="text-sm font-semibold">Keys while you play</h2>
          <dl className="mt-3 space-y-2 text-sm">
            {KEYS.map(([key, action]) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">{action}</dt>
                <dd className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold">{key}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <SaveFooter note={note} onReset={() => save({ volume, muteInBackground, rumble, padStatus, language })} />
    </div>
  )
}
