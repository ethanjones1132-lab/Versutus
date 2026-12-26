# Documents

What to read, and what is only history. Last sorted 2026-12-26.

## Current

| Question | Document |
|---|---|
| What is Versutus, and how do I run it? | [README](../README.md) |
| What do the words mean? | [CONTEXT](../CONTEXT.md) |
| What comes next, and what still needs a check? | [FUTURE-ITEMS](../FUTURE-ITEMS.md) |
| What has shipped? | [CHANGELOG](../CHANGELOG.md) |
| Why was it built this way? | [adr/](adr/) |
| How is it kept safe? | [SECURITY](../SECURITY.md) |

**Building it**

- [portal-architecture.md](portal-architecture.md): how the app talks to any gateway
- [provider-interface-v1.md](provider-interface-v1.md) and
  [cli-environment-interface-v1.md](cli-environment-interface-v1.md): the Gate's two contracts
- [opencode-backend-contract.md](opencode-backend-contract.md): what OpenCode sends and accepts
- [design/durable-turns.md](design/durable-turns.md): how a reply survives a lost connection
- [superpowers/specs/](superpowers/specs/): designs the code still cites

**Running it**

- [provider-setup.md](provider-setup.md), [cli-environments.md](cli-environments.md) and the
  [relay guide](../relay/README.md)

**How it looks and speaks**

- [visual-direction-2026-09.md](visual-direction-2026-09.md),
  [design-language-nocturne-2026-09.md](design-language-nocturne-2026-09.md) and
  [voice.md](voice.md)

**Measuring and releasing**

- [perf/README.md](perf/README.md): frame times on a real phone, with the raw readings
- [release/RELEASE-PLAN.md](release/RELEASE-PLAN.md): the steps to Google Play and a GitHub release
- [plans/](plans/): plans still in use, which are the hands-free call and the change list

## History

[archive/](archive/) holds finished plans, audits and handoffs in their old layout. They say what
was true on their date. Do not take work from them: anything still open was moved to
[FUTURE-ITEMS](../FUTURE-ITEMS.md).
