# 0018 — Reach the Gate through a relay, without Tailscale

Tailscale and same-Wi-Fi access stay exactly as they are. This adds a third way in.

## Decision

A small relay, deployed by the operator to their own Cloudflare account (`relay/`), joins the Gate and the phone. Both **dial out** to it over WebSocket, so the PC opens no inbound port and needs nothing installed beyond the Gate. Everything that crosses the relay is end-to-end encrypted with `Noise_XK_25519_ChaChaPoly_BLAKE2s`: the phone is the initiator and already holds the Gate's long-term key from the pairing QR code; the relay holds no key and only moves opaque frames between the two sockets of a room.

Inside the channel the phone sends what it would have sent over the network (method, path, headers, body), and the Gate replays it to itself on `127.0.0.1`. Every route keeps its own device-token check and scopes, so the relay adds a path, not a new kind of access.

The Gate turns it on only when `VERSUTUS_RELAY_URL` names a relay.

## Shape

- **Rooms.** A room id is SHA-256 of a fixed label, the Gate's public key and a random pairing id. Only the QR code carries those, so a room cannot be found by guessing. One Durable Object per room, one socket per side, a newer socket replaces an older one, and the WebSocket Hibernation API keeps idle rooms free.
- **Pairing.** The PC page shows a QR code (`versutus://relay?r=&k=&p=&c=`) that the phone's camera opens in Versutus. After the handshake both ends derive a 6-digit code from the handshake hash; the phone shows it and the operator **types** it on the PC. The page never shows the Gate's own copy, so the operator has to compare, and a man in the middle produces a different code. Three wrong codes end the window. The first phone to join holds the window; another key is refused until the operator cancels.
- **After pairing.** The Gate pins the phone's static key for that room. A paired room answers only that key and tells it `ready`; any other key is dropped, and the phone reports that the PC did not accept it. Revoking a phone closes its room and forgets its key.
- **Device token.** The QR also carries the Gate's ordinary single-use pairing code, which the phone spends through the channel on the usual access route. The relay pairing is not itself a device grant.
- **Nothing through the relay looks like the operator.** The replay uses Host `versutus-relay.invalid` and `X-Forwarded-For: versutus-relay`, which the loopback-only pairing page already refuses, and the tunnel refuses `/pair` paths before any replay. Hop-by-hop, proxy and `tailscale-*` headers from the phone are dropped.
- **Limits.** 64 KiB per frame (one Noise message), 400 frames a second per socket, 512 MiB per room per UTC day, 32 open requests per phone, rooms forgotten after 30 days unused.
- **The app.** A Gate paired this way is saved with the base URL `https://<room>.relay.versutus.invalid`. `.invalid` never resolves, so a request that skipped the relay fails at once. Both the global `fetch` and the streaming fetch route that host through the relay client and leave every other address alone, so the rest of the app is unchanged. The phone's key for each Gate lives in the secure store.
- **No dependency on the Gate.** The Gate's side is `node:crypto` only. The app uses `@noble/curves` and `@noble/ciphers`, from the same author as the `@noble/hashes` it already ships. Both are checked against the cacophony test vector for this protocol name, and against each other.

## Not yet

- WebSocket features (the hands-free voice media socket, OpenClaw's socket) do not go through the relay yet; HTTP and SSE do.
- Latency adds one hop through Cloudflare's nearest edge, about 20 to 60 ms per round trip on a typical connection. A voice-call timing test is planned before release.

## Rejected

- **A hosted relay run by us:** it would put one party's servers in every user's path and a bill on the project. Each operator deploys their own, on Cloudflare's free plan.
- **TLS to the relay only:** the relay would see every token and reply in clear.
- **Showing the code on both screens and asking the operator to tick "they match":** a tick is easy to give without looking. Typing the phone's code forces the comparison.
- **Peer-to-peer (WebRTC, hole punching):** fails behind many carrier and office networks, which is exactly where Tailscale-free access is wanted, and still needs a relay as the fallback.
