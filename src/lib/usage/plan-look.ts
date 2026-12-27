import type { StageRoom } from '@/lib/stage/lamp';
import type { PlanId } from '@/lib/usage/types';

/** One colour per plan, as rgb channels. The glasses and the effort row share it. */
export type PlanInk = { lit: string; deep: string };

const LOOK: Record<PlanId, PlanInk> = {
  chatgpt: { lit: '143 155 255', deep: '43 50 168' },
  claude: { lit: '238 142 108', deep: '142 54 24' },
  'opencode-go': { lit: '241 235 220', deep: '107 99 80' },
  grok: { lit: '150 206 232', deep: '26 66 92' },
  antigravity: { lit: '126 214 164', deep: '18 82 56' },
};

export function planLook(id: PlanId): PlanInk {
  return LOOK[id];
}

function channels(spec: string): [number, number, number] {
  const [r, g, b] = spec.split(' ').map((part) => Number(part));
  return [r ?? 0, g ?? 0, b ?? 0];
}

/** `rgba(r, g, b, a)` for a plan colour. The web parser refuses `rgb(r g b / a)`. */
export function planRgb(id: PlanId, alpha = 1): string {
  const [r, g, b] = channels(LOOK[id].lit);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** A plan's page stands in that plan's light, hung by the stage every page has. */
export function planRoom(id: PlanId): StageRoom {
  return { kind: 'tone', id, ...planInkHex(id) };
}

/** The same two colours as hex, for the liquid. */
export function planInkHex(id: PlanId): { from: string; to: string } {
  return { from: hex(LOOK[id].lit), to: hex(LOOK[id].deep) };
}

function hex(spec: string): string {
  return `#${channels(spec).map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

const EFFORT_NAMES: Record<string, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  'extra high': 'Extra high',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

/** The words on a stop. Known levels keep their names. Anything else is tidied. */
export function effortLabel(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (EFFORT_NAMES[key]) return EFFORT_NAMES[key];
  if (!key) return '';
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** At most eight stops. An empty list draws nothing. */
export function effortStops(list: readonly string[] | undefined): string[] {
  if (!list || list.length === 0) return [];
  return list.slice(0, 8);
}

/** The command that tool already tells a person to run on the PC. */
export function signInCommand(id: PlanId): string {
  switch (id) {
    case 'chatgpt':
      return 'codex login';
    case 'claude':
      return 'claude auth login';
    case 'opencode-go':
      return 'opencode auth login';
    case 'grok':
      return 'grok login';
    case 'antigravity':
      return 'agy login';
    default: {
      const neverId: never = id;
      return neverId;
    }
  }
}

export function signInNote(id: PlanId, pcName: string): string {
  const pc = pcName.trim() || 'your PC';
  if (id === 'claude') {
    return `It opens the Claude page in the browser on ${pc}. Your password never goes through Versutus.`;
  }
  return `Run it on ${pc}. Your password never goes through Versutus.`;
}
