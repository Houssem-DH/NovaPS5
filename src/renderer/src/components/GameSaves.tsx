import { useCallback, useEffect, useState } from 'react'
import { Loader2, RotateCcw, Save, Trash2 } from 'lucide-react'
import type { Game, SaveBackup, SavesInfo } from '@shared/types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { messageOf } from '@/lib/utils'

const when = (backup: SaveBackup): string =>
  new Date(backup.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function GameSaves({ game }: { game: Game }) {
  const [info, setInfo] = useState<SavesInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)
  const [asking, setAsking] = useState<{ action: 'restore' | 'delete'; backup: SaveBackup } | null>(null)

  const load = useCallback(async () => {
    try {
      setInfo(await window.api.saves(game.id))
    } catch (caught) {
      setMessage({ text: messageOf(caught), failed: true })
    }
  }, [game.id])
  useEffect(() => void load(), [load, game.running])

  const run = async (work: () => Promise<string>): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      setMessage({ text: await work(), failed: false })
    } catch (caught) {
      setMessage({ text: messageOf(caught), failed: true })
    }
    await load()
    setBusy(false)
  }

  if (!info) return message && <p className="text-sm text-red-300">{message.text}</p>

  return (
    <div className="space-y-5">
      <section className="panel flex flex-wrap items-center justify-between gap-5 p-6">
        <div className="min-w-0 max-w-xl flex-1 basis-72">
          <h2 className="font-semibold">{info.hasSaves ? `Current saves, ${formatBytes(info.sizeBytes)}` : 'No saves yet'}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            NovaPS5 copies your saves each time you close the game and they have changed. The 5 newest automatic copies are
            kept. Copies you make stay until you delete them.
          </p>
        </div>
        <Button
          disabled={busy || game.running || !info.hasSaves}
          onClick={() =>
            void run(async () =>
              (await window.api.backUpSaves(game.id)) ? 'Backup made.' : 'Your newest backup already has these saves.'
            )
          }
        >
          {busy ? <Loader2 className="animate-spin" /> : <Save />} Back up now
        </Button>
      </section>

      {message && (
        <p role={message.failed ? 'alert' : 'status'} className={message.failed ? 'text-sm text-red-300' : 'text-sm text-muted-foreground'}>
          {message.text}
        </p>
      )}

      {info.backups.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Backups</h2>
          <ul className="panel divide-y divide-border/50">
            {info.backups.map((backup) => (
              <li key={backup.name} className="flex items-center gap-4 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{when(backup)}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {backup.automatic ? 'Automatic' : 'Made by you'}, {formatBytes(backup.sizeBytes)}
                  </p>
                </div>
                <Button size="sm" variant="outline" disabled={busy || game.running} onClick={() => setAsking({ action: 'restore', backup })}>
                  <RotateCcw /> Restore
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Delete backup from ${when(backup)}`}
                  disabled={busy}
                  onClick={() => setAsking({ action: 'delete', backup })}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-3 break-all text-xs text-muted-foreground">Kept in {info.dir}</p>
        </section>
      )}

      <Dialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        {asking && (
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="pr-6 leading-snug">
                {asking.action === 'restore' ? 'Restore' : 'Delete'} the backup from {when(asking.backup)}?
              </DialogTitle>
              <DialogDescription className="leading-relaxed">
                {asking.action === 'restore'
                  ? 'It replaces your current saves. They are backed up first, so you can go back.'
                  : 'This cannot be undone. Your current saves are not touched.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                variant={asking.action === 'restore' ? 'default' : 'destructive'}
                onClick={() => {
                  const { action, backup } = asking
                  setAsking(null)
                  void run(async () => {
                    if (action === 'delete') {
                      await window.api.deleteSaveBackup(game.id, backup.name)
                      return 'Backup deleted.'
                    }
                    await window.api.restoreSaves(game.id, backup.name)
                    return `Saves from ${when(backup)} restored.`
                  })
                }}
              >
                {asking.action === 'restore' ? 'Restore' : 'Delete backup'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
