# Changelog

All notable changes to Versutus are recorded here. This project follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries are written for the person using the app. The commit history holds the rest.

## [Unreleased]

### Added

- **A dead relay link is noticed.** After the PC slept or changed networks, its
  link to the relay could look fine and reach nothing. It is now checked every
  20 seconds and dialled again, and the app starts over with the new link.
- **No beep during a call.** The old send sound still played on a call through
  your PC; it is now the same tap you feel on the other kind.
- **The call voice stops naming signs.** Emoji, arrows, slashes, `#`, `~` and
  stray markdown are no longer read out as "right arrow" or "backslash".
- **The first word after a pause is no longer cut off** on a call through your PC.
- **Calls work through the relay.** A phone paired that way could not open the
  call's audio link at all.
- **A reopened Grok or Antigravity chat no longer says "Today".** Those tools
  replay a chat without times, so it now has no day line.
- **The Approvals switch no longer says every Bot asks.** Whether a tool asks is
  its own rule.
- **A Bot's soul and memory are read from its own tool.** Opening a Claude Code,
  Codex or OpenCode Bot asked Hermes, so the soul "could not be read".
- **OpenCode has a Bot of its own,** like Claude Code and Codex. Chats run by its
  `build`, `explore` and other helpers sit under it, not under made-up Bots, and
  Activity gives every chat its tool's Bot in place of a two-letter circle.
- **The glows fade out.** The light behind a tab was cut flat along the bar's top,
  and the results line showed a box round its halo.
- **The model list names the Bot in front.** After a Grok Build chat, the Hermes
  Bot's list said it was what Grok Build thinks with.
- **Delete tells the truth for Grok and Antigravity.** It said the chat would be
  deleted from your PC; those tools keep their copy.
- **Earlier Grok and Antigravity chats are back.** After a restart on the PC
  only chats made since were listed. The empty chat the PC opens to read the
  model list no longer shows as "Untitled". A chat you delete stays deleted.
- **The model list names the tool.** Grok and Antigravity models sat under an
  internal id, "Acp:grok Local".
- **A reopened reply keeps its paragraphs.** Words written before and after a
  tool ran came back glued together.
- **Back closes the + menu.** It left the chat and carried the menu to the next
  screen. The menu now closes on Back, and whenever the chat under it changes.
- **Voice settings no longer report "Last error: unspecified."** A call that
  ended with no reason given is not an error.
- **Long Bot names fit in the drawer.** "Antigravity" broke as "Antigravit" and
  "y" under its gem.
- **A long message no longer turns the composer into an oval.** The box keeps
  its corners as it grows, and **+** stays inside it.
- **Reopened Antigravity chats read as you typed them.** A message sent on
  Planning came back with "/plan" in front of it.
- **A reopened chat no longer repeats itself.** After a restart on the PC, the
  next reply from Antigravity or Grok could begin with every earlier answer.
- **Antigravity can run commands.** Every command failed with "%AppData% is not
  defined". Tools on Windows now get the two AppData folder paths.
- **The glow on the opening is whole.** The big figure's light and floor
  reflection were cut off in a faint square around it.
- **OpenCode Bots no longer go missing.** A list read while OpenCode was still
  starting came back without them, with no warning. The Gate now waits for it to
  finish loading. Needs the Gate restarted.
- **Antigravity.** Each chat is on Planning, where it starts, or Auto. It has no
  Ask: in its asking mode it wrote files without asking. Its "% left" beside a
  model is read from that model's limits. Needs the Gate restarted.
- **Made today, on Tools.** Files that changed while a Bot or tool was working, with
  who and when. Open a picture or text file and share it. The Gate keeps the name,
  who and when for a week, never the contents. A Bot reports no folder of its own,
  so for one only My folders are looked in. Needs the Gate restarted.
- **Send to PC, on Tools.** A photo or file from the phone into one of My folders,
  up to 25 MB. A file with the same name is kept and yours gets a number. Needs the
  Gate restarted.
- **This PC, on Tools.** Processor, memory, graphics card and the three programs
  using the most memory, read every few seconds while the page is open. Nothing
  is stored. Needs the Gate restarted.
- A Versutus Plans widget for the Android home screen: what is left on each AI plan your PC reads,
  when each refills, and when the numbers were read. A tap opens Usage. It shows the reading the
  app last had, so it is only as new as your last look at Versutus.
- A new look for every page, with a cut-stone gem for each Bot that is the same everywhere.
- The app opens on your default Bot, ready to talk to. Tabs run along the bottom, and the drawer
  lists your recent chats under the Bot they belong to, up to three each.
- Routines: build a routine or a workflow on the phone, choose when it runs, start or stop it, and
  read its results. A ring shows the day's routines as they happen. The page says when Hermes is
  down, and which routines failed, were missed or have stopped running.
- Alerts: your phone hears when Hermes stops or comes back, and when a routine fails, misses its
  time or, for the ones you choose, finishes. The app says when Hermes is down and can start it
  again, by itself if you allow it (ADR 0022).
- Change the model without losing the chat. A thin line marks where the new model took over, and the
  app says so when a different model had to answer (ADR 0023).
- Results puts the findings from every routine on one line through the day, with the reason a run
  failed and repeated failures grouped together. Choose which Hermes routines to ask for a short
  headline at the start of their answers (ADR 0024).
- PC work: the Gate lists chats from every folder you switch on for chats, across Claude Code,
  Codex and OpenCode, and checks what is open at the desk before every send. A chat open at the
  desk is offered as a copy so two programs never write over each other (ADR 0025).
- On the phone: a card on the opening for work running or open at your desk, those chats on top of
  All chats, a folder button on the message box that remembers your choice for each Bot, a
  "Chats can work here" switch in My folders, and the command to carry a chat on at the desk.
- Ask, Auto or Planning for each chat, in This chat. Auto edits files in the chat's folder and runs
  commands without asking; Planning reads and plans and changes nothing. New chats start on Ask, and
  the header says when a chat is on Auto or Planning. The same for every coding tool, OpenCode 2
  included. A thin line under each reply shows what Auto ran or edited and what Planning stopped
  (ADR 0028).
- Morning brief: one page of what waits for you, what ran since 6 PM yesterday and what is due
  today, opened from Activity. Turn on a notice for it under Settings, Each morning, and choose the
  time. The PC writes it from its own records, with no model (ADR 0029).
- Review code changes: tap a line in Changes to comment on it, and send every comment to the agent
  as one message. Discard a file's changes after a confirmation; a copy stays on your PC for 7 days
  and Bring it back restores it, unless the file changed again since (ADR 0027).
- A chat in one of My folders reopens in that folder after a restart, New chat says which folder it
  will use, a message waiting for a chat your desk has open no longer holds back other chats', and
  the header says when the desk is working in the chat.
- Usage: how much is left on your ChatGPT, Claude, OpenCode Go, Grok and Antigravity plans and when
  each refills. Five plans stand on two shelves in a fixed order, and Antigravity's groups each show
  their five-hour and weekly limits. When a plan runs out in a chat, carry on with another plan,
  model and effort.
- Coding tools: Grok Build and Antigravity connect from one button on the Gateway setup page, with
  their own marks, chats, approvals, routines and plans. Both always ask before they act — a tool
  that changes something without asking stops the turn and waits for Connect again (ADR 0026). The
  live asking trials and Antigravity's `agy` install are still open.
- Chat: replies show tables and pictures, an agent's work folds into one line, the next message can
  be lined up while a reply is running, and effort can be set where the model supports it.
- Attach photos and files in chats with Claude Code, Codex, OpenCode and ACP agents.
- When an OpenCode agent stops to ask you something, answer from the chat, Activity or the notice.
- Tools: shells that wait 30 minutes for your phone, your own buttons for PC commands and Bot jobs,
  Council answers side by side, workflows, recent files and the folders you choose (ADR 0021).
- Search every chat by word or by Bot.
- First launch is three steps and the camera, and Gateways is one page that shows which part of the
  connection broke.
- Any Agent Client Protocol agent (Gemini CLI, Goose and others) can be added as a CLI
  environment and appears on the roster as a Bot under its own name. Its requests to run
  tools wait in the approval inbox (ADR 0017).
- Reach your Gate from any network without Tailscale or an open port. Deploy the small relay
  in `relay/` to your own free Cloudflare account, set `VERSUTUS_RELAY_URL`, and pair from the
  PC's pairing page: scan the QR code, then type the 6-digit code your phone shows. Everything
  through the relay is end-to-end encrypted, and Tailscale and same-Wi-Fi keep working (ADR 0018).
- The Changes review now works for Claude Code, Codex and ACP agents, not only OpenCode. These
  runtimes keep no per-session diff, so the Gate reads the agent folder's uncommitted changes from
  git (edited, added, deleted, renamed and new files, with binaries marked) and the app labels the
  review as the folder's. git runs with repository-configured helper programs turned off.
- The Shell tab is a real terminal when the PC can run one: full-screen programs like vim, htop
  and an agent's own TUI work, with colour, a cursor, resizing to fit the phone, scrollback, and a
  key bar for Esc, Ctrl, Tab and the arrows. Run `npm install` in the repo to add the two optional
  packages; without them the Shell tab keeps its line mode (ADR 0019).
- Tools has a Files view: browse the agents' folders on the PC, read text files with colouring,
  edit and save them, and make new ones. Nothing outside those folders can be reached, and a file
  the agent changed while you were editing is never overwritten; you are offered a reload (ADR 0020).

### Changed

- Runs is gone. Its work moved to Routines and Activity, and old links lead there.
- Spend is now Usage, and shows what is left rather than what is used.
- Session, model, backend and connection choices open in lit sheets that rise from the bottom.

### Fixed

- With four or more plans on Usage, a long label on the top shelf is no longer cut off.
- Grok Build no longer stops a chat for running a harmless command, and saying no to it ends the
  reply instead of showing an error. Needs the Gate restarted.
- **Claude Code and Codex requests now show in the chat.** Under Ask, a command waited
  only on the Activity tab, so from the chat it sat unseen until it expired. The chat now
  asks there with Approve and Deny, and shows the whole command (it was cut at 160
  characters). Needs the Gate restarted for the whole command.
- On a direct or Tailscale connection, an answer from the Gate can be read when the
  request could be stopped. A reply whose record was gone could switch off picking
  replies back up. Found in a test, not seen on a phone.
- A photo or file in chat can be sent over the relay. Anything over about 48 KB was
  refused on the phone as too large; it now goes in pieces. Needs only the new app.
- Codex asks on Ask even when the PC’s own Codex settings say never to. Auto answers
  for you inside the chat’s folder and Planning changes nothing. Routines and
  automations still run on Codex’s own settings. Needs the Gate restarted.
- Files has the header and colour wash the other pages have, and a long routine name on Activity gets two lines.
- Voice calls use the chat’s effort setting, as typed messages do. Needs the Gate restarted.
- When a plan is out, the sheet also says where else you have room, and on which tool. It does
  not move the chat there.
- The model picker shows provider names, not ids such as "github-copilot" or "custom:…". Search
  puts the closest name first, and words can be typed apart.
- Activity opens without waiting on Hermes. The PC shows the chats it already holds, says it is
  still reading, and fills in the newer ones a few seconds later. Needs the Gate restarted.
- "Out before it refills" goes by the last few days, not the whole period: a quiet stretch no
  longer warns you, and a busy one does. Where a day is missing from the PC’s record, it goes by
  the whole period as before. The warning sent to your phone follows the same rule.
- Your plan numbers are there as soon as the app opens. They are from the last time it read them,
  and say when that was.
- The opening reads your Bots again by itself once Hermes is back.
- The terminal opens with the keyboard up.
- A Bot’s sheet and page name the model you last picked for it, not the one set on the PC.
- If the PC cannot read its saved alerts, the app now says alerts have stopped instead of showing
  switches that do nothing.
- A model typed by its own name, such as `/model gpt-5`, is now found, and sends on it no
  longer wait while the PC reads its model list. If two providers offer the name, the app asks
  which. A model typed that way before this fix needs picking once more.
- A Bot no longer drops off the list when one backend is slow to answer.
- The "Could not reach the gateway" card clears itself once the connection is back.
- With the keyboard open, Back closes the keyboard first and keeps the sheet.

## [1.0.0]

This is the version in `package.json`. No v1.0.0 release tag or GitHub release exists yet, so these are
the candidate notes for the first public release.

### Added

- OpenCode agents can sit on the roster as Bots next to Hermes profiles, with the same
  Bot Chat. Only free models are offered, and a roster row is tagged with its runtime once
  more than one runtime answers (ADR 0016).
- Gate: an OpenCode 2.x server is detected and spoken to in its own dialect.

### Changed

- Chat rooms: a Bot's lamp colour keeps clear of the red, amber and mint status hues, so
  a room can no longer read as an error or a connection state.
- A Bot reply queued behind one that is still being spoken keeps its own voice options
  instead of borrowing the speaking reply's.
- Terminal: output full of control sequences is consumed without rescanning the plain
  lines before it, so a long Shell history stays responsive.
- A slow provider-catalogue read no longer shortens another request's own timeout.

### Fixed

- Home-screen widget: a push that carries only a work line or an approval count is kept
  instead of being merged away while another widget write is queued.
- Terminal JSON viewer: nested nodes with identical keys expand independently, and an
  empty string value is shown as an empty value rather than vanishing.
- Activity: a failed routine run says it failed instead of reading "completed"; the
  routine filter stops hiding rows once the list falls to three or fewer; single
  approve/deny is disabled while a batch decision is running.
- Voice: recovered speech is held until the merged composer draft is saved, so a failed
  save cannot lose it.
- Hands-free replies wait for punctuation before reading a decimal prefix aloud, instead
  of speaking the wrong number mid-sentence.
