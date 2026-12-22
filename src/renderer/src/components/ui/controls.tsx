import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface Option<T> {
  value: T
  label: string
}

/** One setting: what it is on the left, its control on the right. */
export function SettingRow({
  label,
  hint,
  children
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-3.5">
      <div className="min-w-0 max-w-md flex-1 basis-56">
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled
}: {
  label: string
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex w-fit gap-0.5 rounded-lg bg-secondary p-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
            value === option.value
              ? 'bg-foreground text-background'
              : 'text-muted-foreground enabled:hover:text-foreground'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Switch({
  label,
  checked,
  onChange
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex h-6 w-11 items-center rounded-full p-0.5 transition-colors',
        checked ? 'bg-primary' : 'bg-accent'
      )}
    >
      <span
        className={cn('h-5 w-5 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')}
      />
    </button>
  )
}

export function Select<T extends string | number>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={String(value)}
        onChange={(event) => {
          const picked = options.find((option) => String(option.value) === event.target.value)
          if (picked) onChange(picked.value)
        }}
        className="h-9 min-w-44 max-w-72 rounded-lg border border-input bg-popover px-3 text-[13px] font-medium"
      >
        {options.map((option) => (
          <option key={String(option.value)} value={String(option.value)}>
            {option.label}
          </option>
        ))}
      </select>
    </>
  )
}

/** Range input that reports a value once the user lets go, not on every step. */
export function Slider({
  label,
  value,
  max,
  step,
  show,
  onCommit
}: {
  label: string
  value: number
  max: number
  step: number
  show: (value: number) => string
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = (): void => {
    if (draft !== value) onCommit(draft)
  }
  return (
    <div className="flex w-64 items-center gap-3">
      <input
        type="range"
        aria-label={label}
        aria-valuetext={show(draft)}
        min={0}
        max={max}
        step={step}
        value={draft}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="w-full accent-[hsl(var(--primary))]"
      />
      <span className="w-11 text-right text-sm tabular-nums text-muted-foreground">{show(draft)}</span>
    </div>
  )
}
