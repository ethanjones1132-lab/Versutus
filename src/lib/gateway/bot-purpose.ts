import { botRowSubtitle, type PublicBot } from './bots';
import { botReportedRoutable } from './roster-tap';

/**
 * What a Bot is for, in one line: the first sentence of its description, else
 * what it runs on. One that needs setup always says so instead.
 */
export function botPurpose(bot: PublicBot): string {
  const description = bot.description?.trim();
  if (!description || !botReportedRoutable(bot)) return botRowSubtitle(bot);
  // A dot inside a name ("api.example.com") ends no sentence. A job title reads
  // without its full stop; a question or exclamation keeps its mark.
  const first = description.match(/^.*?(?:[.!?](?=\s|$)|$)/)?.[0] ?? description;
  return first.trim().replace(/\.$/, '');
}
