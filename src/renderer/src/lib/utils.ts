import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/** Backend commands reject with a plain string, everything else with an Error. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
