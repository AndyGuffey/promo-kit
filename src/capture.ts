import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";

export interface CapturedFrame {
  file: string;
  /** Wall-clock seconds, from Chrome. */
  t: number;
}

/**
 * Chrome's screencast: a JPEG each time the page changes, with its time.
 * Returns a function that stops it and hands back the frames.
 */
export async function startCapture(
  page: Page,
  dir: string,
): Promise<() => Promise<{ frames: CapturedFrame[]; end: number }>> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames: CapturedFrame[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(dir, `${String(frames.length).padStart(6, "0")}.jpg`);
    frames.push({ file, t: metadata.timestamp! });
    writeFileSync(file, Buffer.from(data, "base64"));
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: 1920,
    maxHeight: 1080,
    everyNthFrame: 1,
  });
  return async () => {
    const end = Date.now() / 1000;
    await cdp.send("Page.stopScreencast");
    if (frames.length === 0) throw new Error("No frames were captured");
    return { frames, end };
  };
}

/** Turns timed frames into a 30 fps H.264 MP4, each frame held until the next. */
export function encode(frames: CapturedFrame[], end: number, output: string, listFile: string): void {
  const list = frames
    .map((f, i) => {
      const next = frames[i + 1]?.t ?? end;
      return `file '${f.file}'\nduration ${Math.max(next - f.t, 0.001).toFixed(4)}`;
    })
    .join("\n");
  writeFileSync(listFile, `${list}\nfile '${frames.at(-1)!.file}'\n`);
  execFileSync(
    "ffmpeg",
    [
      "-loglevel", "error", "-y",
      "-f", "concat", "-safe", "0", "-i", listFile,
      "-vf", "fps=30,format=yuv420p",
      "-c:v", "libx264", "-preset", "slow", "-crf", "17",
      "-movflags", "+faststart",
      output,
    ],
    { stdio: "inherit" },
  );
}
