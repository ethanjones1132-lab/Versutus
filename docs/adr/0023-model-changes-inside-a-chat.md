# 0023 — Model changes inside a chat

2026-12-26.

## Decision

Picking a model keeps the open chat. The next message goes to the same chat on the new model, and a line above it says where the change happened. This replaces the older rule, that a Hermes chat's model is fixed when it is created and a pick must therefore start a new chat.

## What Hermes does

Measured against the installed Hermes with stand-in models:

- A streamed reply runs on the model and provider named in its request, with every earlier message in view, whatever the chat was opened on.
- A model named without its provider is ignored. The default model answers, and the reply is labelled with the one asked for.
- A whole (not streamed) reply keeps the chat's first model unless the request sets `require_model_lock`.
- When a fallback answers, only the `hermes.status` event says so. The reply's own `model` field repeats the request.
- An earlier picture reaches a model that takes no pictures as a written description.

## The Gate

`hermes.mjs` always sends a provider with a model. Given a bare name, it looks for the one provider that offers it. A provider that is signed out does not count while another is signed in. With none or several it refuses with `model_needs_provider` and asks for the model to be picked again. Whole replies set the lock. `turn-runner.mjs` reads the fallback event, and nothing else, to report which model answered.

Claude Code, Codex and OpenCode already took a model with each message.

## The app

`keepsChat` is the one rule. A Gate keeps the chat. A direct Hermes keeps it when the model's provider is known, and otherwise starts a new chat and says so; the next message then never goes back to the old one. It sends the bare model name beside the provider, because Hermes strips the prefix only for some. OpenClaw sets its model in its own config and is unchanged. The saved provider follows every pick, so a new model never goes out under the last one's provider (`withPickedModel`).

A chat is resumed after a reconnect whatever model it began on. Changing the agent or the Bot still opens its own chat.

## The line

A change is recorded when the PC takes a message, not when a model is picked: three picks and one message make one line, and a message that was refused makes none. The record is on the phone, by PC and chat, up to 20 changes in each of 50 chats. It is never written to the chat's history, sent to a model, copied or shared.

The phone times the change and the PC times the messages, so the line goes above the nearest message you sent. Clocks may differ by 30 seconds. Recording never delays a message.

## Limits

- Another phone does not show this phone's lines.
- A chat changed on another device can show its line late, because Hermes lists a chat under its first model.
- A wrong or missing record costs a line, never a message.
