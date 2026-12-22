import type { ComponentProps, MouseEvent } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronRight, EyeOff, FolderOpen, Layers, Play, Plus, Settings2, Square, Star, Trash2 } from 'lucide-react'
import { useLibrary } from '@/store/useLibrary'
import { collectionNames } from '@/lib/collections'
import { cn, messageOf } from '@/lib/utils'

const PANEL =
  'z-[70] min-w-56 rounded-xl border border-border bg-popover p-1.5 text-sm shadow-2xl shadow-black/60 animate-in fade-in-0'
const ROW =
  'flex cursor-default select-none items-center gap-3 rounded-lg px-3 py-2 outline-none focus-visible:ring-0 focus-visible:ring-offset-0 data-[disabled]:opacity-40 data-[highlighted]:bg-accent data-[state=open]:bg-accent [&>svg]:h-4 [&>svg]:w-4 [&>svg]:text-muted-foreground'

function Item({ className, ...props }: ComponentProps<typeof Menu.Item>) {
  return <Menu.Item className={cn(ROW, className)} {...props} />
}

/** Opens the menu of a game where the mouse was right-clicked. */
export function menuAt(id: string) {
  return (event: MouseEvent): void => {
    event.preventDefault()
    useLibrary.getState().openMenu({ id, x: event.clientX, y: event.clientY })
  }
}

/** The one right-click menu of the app, for whichever game asked for it. */
export function GameMenu() {
  const { games, menu, openMenu, launch, askStop, askRemove, askCollection, setDetails, setView, select, setLaunchError } =
    useLibrary()
  const game = games.find((one) => one.id === menu?.id)
  if (!menu || !game) return null

  const fail = (error: unknown): void => setLaunchError(messageOf(error))
  const save = (patch: Parameters<typeof setDetails>[1]): void => void setDetails(game.id, patch).catch(fail)
  const mine = game.collections ?? []

  return (
    <Menu.Root key={`${menu.id}/${menu.x}/${menu.y}`} open onOpenChange={(open) => !open && openMenu(null)}>
      <Menu.Trigger asChild>
        <span aria-hidden className="pointer-events-none fixed h-0 w-0" style={{ left: menu.x, top: menu.y }} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={2}
          collisionPadding={8}
          aria-label={game.name}
          className={PANEL}
          // The trigger is not focusable, and an item may just have opened a dialog.
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {game.running ? (
            <Item onSelect={() => askStop(game.id)}>
              <Square /> Close game
            </Item>
          ) : (
            <Item disabled={game.status === 'error'} onSelect={() => void launch(game.id)} className="font-semibold">
              <Play className="!text-primary" fill="currentColor" /> Play
            </Item>
          )}
          <Item
            onSelect={() => {
              setView('library')
              select(game.id)
            }}
          >
            <Settings2 /> Game page
          </Item>
          <Menu.Separator className="my-1.5 h-px bg-border" />
          <Item onSelect={() => save({ favorite: !game.favorite })}>
            <Star className={cn(game.favorite && '!text-primary')} fill={game.favorite ? 'currentColor' : 'none'} />
            {game.favorite ? 'Remove from favourites' : 'Add to favourites'}
          </Item>
          <Menu.Sub>
            <Menu.SubTrigger className={ROW}>
              <Layers /> Collections <ChevronRight className="ml-auto" />
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent sideOffset={6} collisionPadding={8} className={PANEL}>
                {collectionNames(games).map((name) => (
                  <Menu.CheckboxItem
                    key={name}
                    checked={mine.includes(name)}
                    onCheckedChange={(on) =>
                      save({ collections: on ? [...mine, name] : mine.filter((other) => other !== name) })
                    }
                    className={cn(ROW, 'pl-9 relative')}
                  >
                    <Menu.ItemIndicator className="absolute left-3">
                      <Check className="h-4 w-4 text-primary" />
                    </Menu.ItemIndicator>
                    {name}
                  </Menu.CheckboxItem>
                ))}
                <Item onSelect={() => askCollection(game.id)}>
                  <Plus /> New collection…
                </Item>
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>
          <Item onSelect={() => save({ hidden: !game.hidden })}>
            <EyeOff /> {game.hidden ? 'Show in library again' : 'Hide from library'}
          </Item>
          <Menu.Separator className="my-1.5 h-px bg-border" />
          <Item onSelect={() => void window.api.openFolder(game.id).catch(fail)}>
            <FolderOpen /> Open folder
          </Item>
          <Item disabled={game.running} onSelect={() => askRemove(game.id)}>
            <Trash2 /> Remove…
          </Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
