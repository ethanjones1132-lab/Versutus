# Versutus relay

Lets your phone reach your Gate from any network without Tailscale and
without opening a port on your PC. Tailscale and same-Wi-Fi access keep
working; the relay is one more way in.

## How it works

- Your Gate and your phone both connect **out** to this relay over a
  WebSocket. Nothing on your PC listens to the internet.
- They meet in a room whose name is a hash of the Gate's public key and a
  random pairing id. Only the pairing QR code carries those.
- Everything after the first byte of each frame is Noise
  (`Noise_XK_25519_ChaChaPoly_BLAKE2s`) made on the two ends. The relay holds
  no key and cannot read or change what passes through it.
- When you pair, the phone and the PC page show the same 6-digit code. You
  type the phone's code on the PC. If anyone sat in the middle, the codes
  differ and pairing stops (three wrong codes end it).
- Each request is replayed by the Gate to itself on 127.0.0.1, so every route
  still checks the phone's own device token and scopes. The PC-only pairing
  page refuses anything that came through the relay.

It runs on Cloudflare's free Workers plan: one Durable Object per paired
phone, with the WebSocket Hibernation API so idle rooms cost nothing. Each
room is capped at 512 MiB a day and 400 frames a second (see `wrangler.toml`),
and a room unused for 30 days forgets what it stored.

A hands-free call's audio travels the same way, inside the same encryption:
the Gate opens its own voice socket and carries it frame for frame. A room
writes its byte count every 500 frames, 1 MiB or 30 seconds, not once per
frame, which would spend the Free plan's daily storage writes on one long
call. After changing the Worker, run `npx wrangler deploy` again.

## Deploy it (about five minutes, done once)

You need a free Cloudflare account and Node 22 or newer.

```sh
cd relay
npx wrangler login      # opens Cloudflare in your browser; sign in there
npx wrangler deploy
```

`wrangler deploy` prints the relay's address, something like
`https://versutus-relay.<your-subdomain>.workers.dev`. Check it answers:

```sh
curl https://versutus-relay.<your-subdomain>.workers.dev/health
```

## Turn it on in the Gate

Set the address before starting the Gate:

```sh
# Windows PowerShell
$env:VERSUTUS_RELAY_URL = "https://versutus-relay.<your-subdomain>.workers.dev"
# macOS / Linux
export VERSUTUS_RELAY_URL="https://versutus-relay.<your-subdomain>.workers.dev"
```

Start the Gate, open `http://127.0.0.1:<port>/pair` on the PC, press
**Pair a phone through the relay**, scan the code with your phone's camera,
and type the 6-digit code the phone shows.

The Gate keeps its relay key in `<gate home>/relay/identity.json` and the
paired phones in `relay/pairings.json`, both readable by you only. Revoke a
phone from the same page.

## Local testing

`npx wrangler dev` runs the relay on `http://127.0.0.1:8787`; the Gate
accepts a plain `http://127.0.0.1` or `http://localhost` relay address for
this, and only https/wss anywhere else.
