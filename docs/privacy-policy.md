# Versutus privacy policy

**Effective:** [date of first Play release]
**Publisher:** Ethan Jones
**Contact:** [support email]

Versutus is a phone app that connects to AI agents running on a computer you own. This
policy says what the app does with your information. The engineering record behind it,
with file references, is `docs/release/PRIVACY.md` in this repository.

## The short version

- Versutus has **no account** and **no server of its own**. The publisher does not
  receive your chats, files, voice or usage, except a reply you choose to report by email.
- The app talks to **your** computer, where you run the Versutus Gate or another agent
  gateway. Everything you send goes there.
- There are **no ads, no analytics and no tracking**.

## What the app sends, and where

| What | Where it goes | When |
|---|---|---|
| Your messages, the tasks you give, your answers to an agent's requests | Your own computer | When you send them |
| Photos, camera pictures and files you attach | Your own computer | Only when you pick them |
| Voice on a hands-free call | Either your phone's speech service (Google on Android), or your own computer, depending on the voice setting | Only during a call or while you hold to talk |
| A notification token | Expo's push service and Google's Firebase Cloud Messaging, so your computer can send you notifications | Only if you turn notifications on |
| A reply you report, and what you write about it | The publisher, by email from your own mail app | Only if you tap Report on a reply and then send the email |

Your computer may pass your messages on to the AI services you set it up to use, such
as Anthropic, OpenAI or others. That traffic is between your computer and those
services, under their own policies. Versutus does not choose those services or receive
that traffic.

### Connecting from away from home

You can reach your computer over your Wi-Fi, over Tailscale, or through a relay that
**you** deploy on your own Cloudflare account. Traffic through the relay is end-to-end
encrypted between your phone and your computer, so the relay cannot read it. The relay
keeps only a daily byte count and when it was last used. The publisher runs no relay for
you.

On your home network the app can also connect without encryption if your gateway does not
offer it. Use an encrypted connection when you can.

## What stays on your phone

- The addresses and access keys of the computers you connect to, stored in Android's
  secure storage.
- Recent chats, settings, and the figures the widgets show, such as what is left on each
  AI plan.
- Nothing from your phone is backed up to Google by the app.

Uninstalling the app, or clearing its storage in Android settings, removes all of it.
Removing a computer in the app asks that computer to stop sending you notifications.

## Permissions

- **Microphone:** for voice input and hands-free calls, only while you use them.
- **Notifications:** so your computer can tell you when an agent needs you or finishes.
- **Foreground service:** keeps a hands-free call going while the screen is off, with an
  ongoing notification you can end it from.
- **Photos, camera and files:** only through Android's own picker, when you attach
  something.

The app does not ask for your location, contacts or call history.

## Children

Versutus is meant for adults who run AI agents on their own computers. It is not
directed at children under 13, and it collects no information from anyone.

## Deleting your information

The publisher holds no information about you, apart from any report email you sent. To
have a report deleted, email the address below. To remove what the app stores, uninstall it or clear its storage. What your own
computer and the AI services you use keep is under your control there.

## Changes

If this policy changes, the new version is posted at this address with a new effective
date.

## Contact

Questions about this policy: [support email].
