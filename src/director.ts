import type { Frame, Locator, Page } from "playwright";
import type { CueName } from "./audio.js";

export type DeviceKind = "phone" | "laptop" | "desktop";

export interface SideCard {
  /** An image served by the stage, e.g. "/files/email.png". */
  image?: string;
  /** Or HTML, for something drawn on the stage (use with `bare`). */
  html?: string;
  /** A heading and line beside the card: "<b>A request arrives</b>Screenshot it." */
  label?: string;
  /** No phone-style frame around the card. */
  bare?: boolean;
}

/**
 * Drives one recording: the stage (captions, cards, device) and the app in
 * its frame. Scenes get one of these.
 */
export class Director {
  /** Sound-effect cues, in wall-clock seconds; aligned to the video at the end. */
  readonly cues: { name: CueName; wall: number }[] = [];

  constructor(
    readonly page: Page,
    readonly appOrigin: string,
  ) {}

  /** The app's frame inside the stage. */
  get app(): Frame {
    const frame = this.page.frames().find((f) => f.url().startsWith(this.appOrigin));
    if (!frame) {
      throw new Error(`The app frame isn't loaded: ${this.page.frames().map((f) => f.url()).join(", ")}`);
    }
    return frame;
  }

  /** A sound effect, now. */
  cue(name: CueName): void {
    this.cues.push({ name, wall: Date.now() / 1000 });
  }

  /** Calls `window.stage[fn](...params)` in the stage. */
  stage<T = void>(fn: string, ...params: unknown[]): Promise<T> {
    return this.page.evaluate(
      ([fn, params]) => {
        const stage = (window as unknown as { stage: Record<string, (...a: unknown[]) => unknown> }).stage;
        return stage[fn as string](...(params as unknown[])) as T;
      },
      [fn, params] as const,
    );
  }

  hold(ms: number): Promise<void> {
    return this.page.waitForTimeout(ms);
  }

  // ---------------------------------------------------------------- the stage

  caption(kicker: string, title: string, sub = ""): Promise<void> {
    return this.stage("caption", kicker, title, sub);
  }

  hideCaption(): Promise<void> {
    return this.stage("hideCaption");
  }

  showDevice(show = true): Promise<void> {
    return this.stage("showDevice", show);
  }

  /** Switches the device, with a whoosh. */
  async device(kind: DeviceKind): Promise<void> {
    this.cue("whoosh");
    await this.stage("setDevice", kind);
  }

  showSide(card: SideCard): Promise<void> {
    return this.stage("showSide", card);
  }

  /** Sends the side card into the device: a shutter if it flashes, then a whoosh. */
  async sendSide({ flash = false } = {}): Promise<void> {
    if (flash) {
      this.cue("shutter");
      setTimeout(() => this.cue("whoosh"), 450);
    } else {
      this.cue("whoosh");
    }
    await this.stage("sendSide", { flash });
  }

  // ---------------------------------------------------------------- the app

  /** Taps like a thumb would: a ripple on the stage, a tick, then the click. */
  async tap(target: Locator, { after = 700 } = {}): Promise<void> {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error(`Nothing to tap: ${target}`);
    this.cue("tap");
    await this.stage("tap", box.x + box.width / 2, box.y + box.height / 2);
    await this.hold(160);
    await target.click();
    await this.hold(after);
  }

  /**
   * Scrolls the app smoothly: by `dy` pixels, to the top, or to an element,
   * leaving `margin` pixels above it (room for a sticky header).
   */
  async scroll(to: number | "top" | Locator, ms = 900, { margin = 96 } = {}): Promise<void> {
    if (typeof to === "object") {
      await to.evaluate(
        (el, margin) =>
          window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - margin, behavior: "smooth" }),
        margin,
      );
    } else {
      await this.app.evaluate(
        ([dy]) =>
          dy === "top"
            ? window.scrollTo({ top: 0, behavior: "smooth" })
            : window.scrollBy({ top: dy as number, behavior: "smooth" }),
        [to] as const,
      );
    }
    await this.hold(ms);
  }

  async type(target: Locator, text: string, delay = 110): Promise<void> {
    await this.tap(target, { after: 200 });
    await target.pressSequentially(text, { delay });
  }

  /** Waits for the app to reach a URL, then settle. */
  async waitForPath(re: RegExp): Promise<void> {
    await this.app.waitForURL(re);
    await this.app.waitForLoadState("networkidle").catch(() => {});
    await this.hold(250);
  }
}
