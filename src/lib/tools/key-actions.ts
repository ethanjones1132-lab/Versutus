import { looksDestructive } from './buttons';
export function keyAction({
  editing,
  missing,
  running,
  unread,
}: {
  editing?: boolean;
  missing?: boolean;
  running?: boolean;
  unread?: boolean;
}) {
  return editing || missing ? 'edit' : running || unread ? 'open' : 'run';
}
export const shouldConfirm = (command: string, choice?: boolean) => choice ?? looksDestructive(command);
export const columnsFor = (scale: number) => (scale >= 1.5 ? 1 : 2);
