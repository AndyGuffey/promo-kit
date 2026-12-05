export {
  runPromo,
  allowFraming,
  markFromSvg,
  titleScene,
  endCardScene,
  signoffScene,
  type PromoConfig,
  type PromoResult,
  type Scene,
  type Mark,
} from "./record.js";
export { Director, type DeviceKind, type SideCard } from "./director.js";
export { soundtrack, addSoundtrack, type Cue, type CueName } from "./audio.js";
export { startCapture, encode, type CapturedFrame } from "./capture.js";
export { exportForWeb, type WebExportOptions, type WebFiles } from "./web.js";
