# promo-kit

Record a polished product video of your **real** web app, with no screen
recorder and no video editor.

Playwright drives the app while a 1080p "stage" frames it in a phone or laptop,
with captions, tap ripples, a title card, an end card and a sign-off. A
soundtrack is synthesised to fit, with effects that land on every tap. One
command gives you the MP4, and the files a website needs: a compressed full
video, a short silent loop for a project card, and posters.

Every frame is the real app, so a re-shoot after a UI change is one command.

## Needs

- Node 20+
- ffmpeg on your `PATH`
- Chromium for Playwright: `npx playwright install chromium`

## Install

Keep it out of your app: put the promo in its own folder (and ideally its own
branch) with its own `package.json`.

```sh
mkdir promo && cd promo
npm init -y && npm pkg set type=module
npm install --save-dev github:AndyGuffey/promo-kit tsx
```

## Write the scenes

```ts
// promo/record.ts
import { runPromo, titleScene, endCardScene, signoffScene } from "promo-kit";

await runPromo({
  app: "http://localhost:3000/",   // your dev server
  device: "phone",                  // "phone" | "laptop" | "desktop"
  outDir: "out",
  name: "my-app",
  brand: { accent: "#ffe100", wordmark: "My App" },   // or logo: "logo.png"
  signoff: { maker: "Your Name", name: "Your Studio", url: "example.com", mark: "mark.svg" },
  web: { previewStart: 12, posterAt: 20 },
  scenes: [
    titleScene({ heading: "What it does, in one line" }),
    {
      name: "Search",
      async run(d) {
        await d.caption("Search", "Find anything fast", "A line of detail under the title.");
        await d.type(d.app.getByRole("searchbox"), "lights");
        await d.tap(d.app.getByRole("link", { name: /Result/ }));
        await d.hold(2000);
      },
    },
    endCardScene({ chips: ["Next.js", "TypeScript", "Postgres"] }),
    signoffScene(),
  ],
});
```

```sh
npx tsx record.ts                 # out/my-app.mp4, and out/web/
npx tsx record.ts --scenes=1,2    # re-shoot some scenes while tuning
npx tsx record.ts --shots         # a screenshot per scene, no video
```

### In a scene

`d` is a `Director`:

| | |
|---|---|
| `d.app` | The app's Playwright `Frame`: use any locator. |
| `d.tap(locator)` | A ripple, a tick, then the click. |
| `d.type(locator, text)` | Taps, then types at a human pace. |
| `d.scroll(px \| "top" \| locator)` | Smooth scrolling, with room for a sticky header. |
| `d.caption(kicker, title, sub)` | The caption beside the device. |
| `d.device("laptop")` | Switches device, with a whoosh. |
| `d.showSide({ image \| html, label })`, `d.sendSide({ flash })` | Something arriving from outside the app, flying in. |
| `d.cue(name)` | A sound effect now: `tap`, `shutter`, `whoosh`, `chime`, `clash`, `logo`, `rise`. |
| `d.hold(ms)` | Wait. |

### Before the stage loads

`prepare({ context, page })` runs first. Use it to seed demo data, set a cookie,
answer API calls with fixtures (`context.route`), or take control of the clock
(`context.clock.install()`) so a slow step can be fast-forwarded on camera.

## Good practice

- **Use fictional data.** The video is made to be shared. Seed made-up records
  and never record a real customer's data.
- **Answer slow or paid calls with fixtures.** AI calls cost money and vary from
  run to run; a saved response makes every re-shoot identical and free.
- **Credit what you didn't make:** photos and music in your demo data.

## How it works

- The stage is a static page served on `localhost:3100` with your app in an
  iframe. If your app refuses to be framed (`X-Frame-Options`), the recorder
  removes that header **in its own browser only**. Nothing changes in your app.
- Chrome's screencast captures a frame each time the page changes; ffmpeg turns
  them into a 30 fps H.264 video.
- The soundtrack is synthesised from scratch (no samples, nothing to license): a
  96 BPM groove in A minor with effects in the same key, placed on the cues the
  recorder logs, and normalised to −16 LUFS.

## Licence

MIT
