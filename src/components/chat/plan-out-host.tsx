import { useCallback } from 'react';

import { PlanOut, type CarryChoice, type CarryResult } from '@/components/chat/plan-out';
import { useGateway } from '@/context/gateway-provider';
import { usePlanReading } from '@/hooks/use-plan-reading';
import type { ChatMessage } from '@/lib/gateway/types';
import { notificationsBlocked } from '@/lib/notifications/push-registration';
import { latestOutage } from '@/lib/usage/carry';
import type { OutOfPlan } from '@/lib/usage/quota';

export type PlanOutHostProps = {
  outage: OutOfPlan;
  botId: string | undefined;
  botName?: string;
  backendId: string | undefined;
  /** The model this chat runs on, for a failure that names none. */
  model: string | undefined;
  focused: boolean;
  blocked: boolean;
  ask: number;
  /** Nothing else is running in this chat, so it can be sent again. */
  canResume: boolean;
  /** The transcript as it is at the moment of the tap. */
  messages: () => readonly ChatMessage[];
  /** The chat's own Send again. */
  onResume: (message: ChatMessage) => void;
};

/** Joins the plan sheet to this chat: the shared reading, the Bot's models, and Send again. */
export function PlanOutHost({
  outage, botId, botName, backendId, model, focused, blocked, ask, canResume, messages, onResume,
}: PlanOutHostProps) {
  const { activeGateway, chatModel, activityFeed, backends } = useGateway();
  const view = usePlanReading(true);
  const rows = chatModel?.rows;
  const loadRows = useCallback(async () => (rows ? await rows() : []), [rows]);
  const toolName = (id: string) => backends?.find((backend) => backend.id === id)?.label ?? id;
  const gatewayId = activeGateway?.id;
  if (!gatewayId || !chatModel) return null;

  const stillHere = () => {
    const current = latestOutage(messages());
    return current?.outage.turnId === outage.turnId ? current.message : null;
  };

  async function carryOn(choice: CarryChoice): Promise<CarryResult> {
    if (!canResume || !stillHere()) return 'gone';
    if (!(await chatModel.keep(choice))) return 'failed';
    const message = stillHere();
    if (!message) return 'gone';
    onResume(message);
    return 'sent';
  }

  async function tellMe(): Promise<string> {
    if (await notificationsBlocked()) {
      return 'Notifications are off for Versutus in the system settings — allow them, then try again.';
    }
    try {
      const alerts = await activityFeed.readUsageAlerts();
      await activityFeed.saveUsageAlerts({ ...alerts, refilled: true });
      return 'You’ll be told when a full plan refills.';
    } catch {
      return 'That could not be saved. Try again.';
    }
  }

  return (
    <PlanOut
      outage={{ ...outage, model: outage.model ?? model }}
      gatewayId={gatewayId}
      botId={botId}
      botName={botName}
      backendId={backendId}
      reading={view.reading}
      ready={view.status === 'ready' && !view.busy}
      loadRows={loadRows}
      toolName={toolName}
      keptEffort={chatModel.effort}
      focused={focused}
      blocked={blocked}
      ask={ask}
      onCarryOn={carryOn}
      onTellMe={tellMe}
    />
  );
}
