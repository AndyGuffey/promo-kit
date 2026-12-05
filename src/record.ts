import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { addSoundtrack } from "./audio.js";
import { encode, startCapture } from "./capture.js";
import { Director, type DeviceKind } from "./director.js";
import { exportForWeb, type WebExportOptions, type WebFiles } from "./web.js";

const STAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../stage");

export interface Scene {
  name: string;
  run(d: Director): Promise<void>;
}

/** A logo mark for the sign-off: an SVG's viewBox and its paths. */
export interface Mark {
  viewBox: string;
  paths: string[];
}

export interface PromoConfig {
  /** The app's first page, e.g. "http://localhost:3000/". */
  app: string;
  /** What the app is shown in first. */
  device: DeviceKind;
  /** Where recordings go. Keep it out of git. */
  outDir: string;
  /** Output file name, e.g. "my-app-promo" → my-app-promo.mp4. */
  name: string;
  scenes: Scene[];
  brand?: {
    /** The caption badge and highlights. Default #ffe100. */
    accent?: string;
    /** Text on the accent colour. Default near-black. */
    accentInk?: string;
    /** Path to the product's logo image for the title and end cards. */
    logo?: string;
    /** Or the product's name, set in big type, if there's no logo. */
    wordmark?: string;
  };
  /** The maker's card at the very end. */
  signoff?: {
    maker: string;
    name: string;
    url?: string;
    color?: string;
    /** Path to an SVG whose paths draw themselves in, or the mark itself. */
    mark?: string | Mark;
  };
  /** Extra files the stage can show, served at /files/<key>. */
  files?: Record<string, string>;
  /**
   * Before the stage loads: seed data, add routes, set cookies. The page is
   * free to use; the stage opens in it afterwards.
   */
  prepare?(ctx: { browser: Browser; context: BrowserContext; page: Page; appOrigin: string }): Promise<void>;
  /** Also make web files (see exportForWeb). */
  web?: Omit<WebExportOptions, "name">;
  /** Extra Chromium flags. */
  launchArgs?: string[];
  stagePort?: number;
}

/** The paths of an SVG file, for `signoff.mark`. Only <path d="…"> is read. */
export function markFromSvg(file: string): Mark {
  const svg = readFileSync(file, "utf8");
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1] ?? "0 0 100 100";
  const paths = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
  return { viewBox, paths };
}

/**
 * Lets the stage frame the app: in this browser only, the app's pages arrive
 * without X-Frame-Options or a report-only CSP. Nothing changes in the app.
 */
export async function allowFraming(context: BrowserContext, origin: string): Promise<void> {
  await context.route(
    (url) => url.origin === origin,
    async (route) => {
      if (route.request().resourceType() !== "document") return route.fallback();
      const response = await route.fetch({ maxRedirects: 0 });
      const headers = { ...response.headers() };
      delete headers["x-frame-options"];
      delete headers["content-security-policy-report-only"];
      if (headers["content-security-policy"]?.includes("frame-ancestors")) {
        headers["content-security-policy"] = headers["content-security-policy"].replace(
          /frame-ancestors[^;]*;?/,
          "",
        );
      }
      await route.fulfill({ response, headers });
    },
  );
}

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function serveStage(port: number, files: Record<string, string>): Promise<Server> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
    const file = path.startsWith("/files/")
      ? files[path.slice(7)]
      : path === "/"
        ? join(STAGE_DIR, "index.html")
        : undefined;
    if (!file || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

export interface PromoResult {
  video?: string;
  web?: WebFiles;
}

/**
 * Records the video. Flags:
 *   --scenes=3,4   just some scenes (by index), for tuning
 *   --shots        a screenshot after each scene, no video
 *   --no-web       skip the web files
 */
export async function runPromo(config: PromoConfig, argv = process.argv.slice(2)): Promise<PromoResult> {
  const only = argv.find((a) => a.startsWith("--scenes="))?.slice(9).split(",").map(Number);
  const shots = argv.includes("--shots");
  const out = resolve(config.outDir);
  mkdirSync(out, { recursive: true });
  const appOrigin = new URL(config.app).origin;

  const files: Record<string, string> = { ...config.files };
  if (config.brand?.logo) files.__logo = resolve(config.brand.logo);
  const port = config.stagePort ?? 3100;
  const server = await serveStage(port, files);

  const browser = await chromium.launch({
    // The stage (another port) frames the app; Chrome's local network checks
    // would otherwise block some of the frame's requests.
    args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests", ...(config.launchArgs ?? [])],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await allowFraming(context, appOrigin);
    const page = await context.newPage();
    await config.prepare?.({ browser, context, page, appOrigin });

    await page.goto(`http://localhost:${port}/`);
    const d = new Director(page, appOrigin);
    const signoff = config.signoff && {
      ...config.signoff,
      mark: typeof config.signoff.mark === "string" ? markFromSvg(config.signoff.mark) : config.signoff.mark,
    };
    await d.stage("configure", {
      accent: config.brand?.accent,
      accentInk: config.brand?.accentInk,
      logo: config.brand?.logo ? "/files/__logo" : undefined,
      wordmark: config.brand?.wordmark,
      signoff,
    });
    await d.stage("setDevice", config.device, { instant: true });
    await d.stage("load", config.app);
    await d.app.waitForLoadState("networkidle").catch(() => {});
    await d.hold(1500);

    const chosen = config.scenes.filter((_, i) => !only || only.includes(i));
    if (only && !only.includes(0)) await d.showDevice(true);
    const stop = shots ? null : await startCapture(page, join(out, "frames"));
    const debug = join(out, "debug");
    if (shots) mkdirSync(debug, { recursive: true });

    for (const scene of chosen) {
      const i = config.scenes.indexOf(scene);
      const t0 = Date.now();
      try {
        await scene.run(d);
      } catch (error) {
        await page.screenshot({ path: join(out, `failed-${i}.png`) });
        throw new Error(`Scene ${i} (${scene.name}) failed: ${(error as Error).message}`);
      }
      console.log(`${i} ${scene.name}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      if (shots) await page.screenshot({ path: join(debug, `${i}.png`) });
    }
    if (!stop) return {};

    const { frames, end } = await stop();
    const name = only ? `${config.name}-scenes-${only.join("-")}` : config.name;
    const silent = join(out, `${name}-silent.mp4`);
    console.log(`Encoding ${frames.length} frames…`);
    encode(frames, end, silent, join(out, "frames.txt"));
    const cuesFile = join(out, `${name}-cues.json`);
    writeFileSync(
      cuesFile,
      JSON.stringify(d.cues.map((c) => ({ name: c.name, t: c.wall - frames[0].t })), null, 1),
    );
    const video = join(out, `${name}.mp4`);
    addSoundtrack(silent, cuesFile, video);
    console.log(video);

    if (!config.web || only || argv.includes("--no-web")) return { video };
    const web = await exportForWeb(video, join(out, "web"), { ...config.web, name: config.name });
    console.log(`Web files in ${join(out, "web")}`);
    return { video, web };
  } finally {
    await browser.close();
    server.close();
  }
}

// ------------------------------------------------------------------ ready-made scenes

/** The opening: the title card, then the device slides in. */
export function titleScene({ heading, sub = "", hold = 3200 }: { heading: string; sub?: string; hold?: number }): Scene {
  return {
    name: "Title",
    async run(d) {
      await d.hold(300);
      d.cue("logo");
      await d.stage("titleCard", true, { heading, sub });
      await d.hold(hold);
      await d.stage("titleCard", false);
      await d.hold(500);
      await d.showDevice(true);
      await d.hold(500);
    },
  };
}

/** The product's end card: logo, tech chips, credits. */
export function endCardScene({
  chips,
  credits = "",
  byline = "",
  hot = 2,
  hold = 4500,
}: {
  chips: string[];
  credits?: string;
  byline?: string;
  hot?: number;
  hold?: number;
}): Scene {
  return {
    name: "End card",
    async run(d) {
      d.cue("rise");
      await d.hideCaption();
      await d.hold(1100);
      d.cue("chime");
      await d.stage("endCard", true, { chips, credits, byline, hot });
      await d.hold(hold);
    },
  };
}

/** The maker's sign-off, from `config.signoff`. */
export function signoffScene({ hold = 4000 } = {}): Scene {
  return {
    name: "Sign-off",
    async run(d) {
      d.cue("logo");
      await d.stage("signoff", true);
      await d.hold(hold);
    },
  };
}
