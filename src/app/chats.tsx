import { ChatsPage } from '@/components/chat/chats-page';
import { BotRosterProvider } from '@/context/bot-roster-provider';

export default function ChatsScreen() {
  return (
    <BotRosterProvider>
      <ChatsPage />
    </BotRosterProvider>
  );
}
