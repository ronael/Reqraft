import { nativeImage, screen, type NativeImage } from "electron";
import { trayIconPng, type TrayState } from "./tray-icon.js";

/** In the menu bar, in points. */
const MENU_BAR_SIDE = 18;
/** In the Windows notification area, in pixels at 100 %. */
const NOTIFICATION_AREA_SIDE = 16;

/**
 * The icon in the very pixels the system draws: stretched, its thin strokes
 * turn blurry. macOS picks between the two sizes for each screen. Windows takes
 * one bitmap, made for the scale of the main screen, where the icon is.
 */
export function createTrayImage(
  state: TrayState,
  platform: NodeJS.Platform = process.platform,
): NativeImage {
  const master = nativeImage.createFromBuffer(trayIconPng(state));
  const resized = (side: number): NativeImage => master.resize({ width: side, height: side });

  if (platform === "win32") {
    return resized(Math.round(NOTIFICATION_AREA_SIDE * screen.getPrimaryDisplay().scaleFactor));
  }
  const image = resized(MENU_BAR_SIDE);
  image.addRepresentation({ scaleFactor: 2, buffer: resized(MENU_BAR_SIDE * 2).toPNG() });
  // Let macOS tint the idle silhouette; active/error colors must remain literal.
  image.setTemplateImage(platform === "darwin" && state === "repos");
  return image;
}
