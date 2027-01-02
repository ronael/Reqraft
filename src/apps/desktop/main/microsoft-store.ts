/**
 * The Microsoft Store edition of the desktop app.
 *
 * The Store installs and updates its own package, so that edition must never
 * send people to the GitHub installer: they would end up with a second,
 * unpackaged copy next to the Store one.
 */

/** Product reserved in Partner Center (Requigami › Product identity). */
export const MICROSOFT_STORE_PRODUCT_ID = "9MWXSCJH1WT7";

/** Opens the product page in the Microsoft Store app rather than in a browser. */
export const MICROSOFT_STORE_PRODUCT_URL = `ms-windows-store://pdp/?productid=${MICROSOFT_STORE_PRODUCT_ID}`;

/** The part of `process` that tells the Store edition apart. */
export interface ProcessLike {
  platform: string;
  windowsStore?: boolean;
}

/** Electron sets `process.windowsStore` when the app runs from its MSIX package. */
export function isMicrosoftStorePackage(proc: ProcessLike = process): boolean {
  return proc.platform === "win32" && proc.windowsStore === true;
}
