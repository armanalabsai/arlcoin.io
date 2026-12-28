// ARLCAD: a drawing and calculation program for surveyors and civil engineers. It is a
// separate product with its own licence; this site only links to it. The files stay where
// they are published, so every visitor gets the current release and nothing here goes stale.

const HOME = "https://arlcad.pages.dev";

export const ARLCAD_LINKS = {
  windows: `${HOME}/ARLCAD-Kurulum.exe`,
  android: `${HOME}/ARLCAD.apk`,
  web: `${HOME}/`,
  steps: `${HOME}/indir`,
  guideTr: `${HOME}/ARLCAD-Kilavuz-TR.pdf`,
  guideEn: `${HOME}/ARLCAD-Guide-EN.pdf`,
  licence: `${HOME}/LISANS.txt`,
} as const;

export const ARLCAD_LOGO = "/arlcad-logo-512.png";

/** The download a visitor's device can use: an installer, or the version that opens in a browser. */
export type ArlcadDevice = "windows" | "android" | "web";

/** Reads the device from the browser's user agent. Android says "Linux" too, so it is asked first. */
export function deviceFor(userAgent: string): ArlcadDevice {
  if (/Android/i.test(userAgent)) return "android";
  if (/Windows/i.test(userAgent)) return "windows";
  return "web";
}
