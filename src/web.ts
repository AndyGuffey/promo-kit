import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface WebExportOptions {
  /** Where the short silent loop for a card starts, in seconds. */
  previewStart: number;
  /** How long it runs. Default 11.5 s. */
  previewLength?: number;
  /** The frame for the full video's poster, in seconds. */
  posterAt: number;
  /** File name prefix, e.g. "my-app" → my-app-demo.mp4. */
  name: string;
}

export interface WebFiles {
  full: string;
  preview: string;
  poster: string;
  previewPoster: string;
}

/**
 * Makes the files a website needs from a finished video: the full video
 * compressed for the web, a short silent loop for a card, and WebP posters
 * (PNG if sharp isn't installed).
 */
export async function exportForWeb(video: string, dir: string, options: WebExportOptions): Promise<WebFiles> {
  const { previewStart, previewLength = 11.5, posterAt, name } = options;
  mkdirSync(dir, { recursive: true });
  const ff = (...args: string[]) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: "inherit" });

  const full = join(dir, `${name}-demo.mp4`);
  ff("-i", video, "-c:v", "libx264", "-preset", "slow", "-crf", "22", "-profile:v", "high",
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", full);

  const preview = join(dir, `${name}-preview.mp4`);
  const fadeOut = (previewLength - 0.3).toFixed(2);
  ff("-ss", String(previewStart), "-t", String(previewLength), "-i", video, "-an",
    "-vf", `scale=1280:-2:flags=lanczos,fade=t=in:st=0:d=0.3,fade=t=out:st=${fadeOut}:d=0.3`,
    "-c:v", "libx264", "-preset", "slow", "-crf", "25", "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", preview);

  const posterPng = join(dir, `${name}-poster.png`);
  const previewPng = join(dir, `${name}-preview-poster.png`);
  ff("-ss", String(posterAt), "-i", video, "-frames:v", "1", posterPng);
  ff("-ss", String(previewStart), "-i", video, "-frames:v", "1", "-vf", "scale=1280:-2:flags=lanczos", previewPng);

  const sharp = await import("sharp").then((m) => m.default).catch(() => null);
  if (!sharp) return { full, preview, poster: posterPng, previewPoster: previewPng };
  const poster = posterPng.replace(/\.png$/, ".webp");
  const previewPoster = previewPng.replace(/\.png$/, ".webp");
  await sharp(posterPng).webp({ quality: 82 }).toFile(poster);
  await sharp(previewPng).webp({ quality: 80 }).toFile(previewPoster);
  rmSync(posterPng);
  rmSync(previewPng);
  return { full, preview, poster, previewPoster };
}
