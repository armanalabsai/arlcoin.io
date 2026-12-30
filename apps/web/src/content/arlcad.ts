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

/** Where a user writes about a problem or a request. */
export const ARLCAD_FEEDBACK = "team@arlcoin.io";

/** One entry for each file type ARLCAD opens: what the file is and how to open it here. */
export const ARLCAD_FORMATS = [
  {
    ext: "DWG",
    question: "How do I open a DWG file for free?",
    answer:
      "DWG is the most common file type for technical drawings. ARLCAD opens DWG files on Windows, on Android and in a browser, free and without an account, and the file stays on your own device.",
  },
  {
    ext: "DXF",
    question: "How do I open a DXF file?",
    answer:
      "DXF is the exchange format that drawing programs use to pass a drawing to each other. ARLCAD opens DXF files with their layers, lines and text, on a computer, a phone or a tablet.",
  },
  {
    ext: "NCZ",
    question: "How do I open an NCZ file without a licence?",
    answer:
      "NCZ is a drawing file type widely used in surveying and mapping offices. ARLCAD opens NCZ files free, with no licence key and no account, so a drawing you were sent can be viewed on any device.",
  },
  {
    ext: "NCN",
    question: "How do I open an NCN point file?",
    answer:
      "NCN is a point file: the numbered points of a survey with their coordinates and heights. ARLCAD opens NCN files and shows the points in the drawing, ready for calculation.",
  },
  {
    ext: "GSI",
    question: "How do I open a GSI file from a total station?",
    answer:
      "GSI is the measurement file that total stations and levels write in the field. ARLCAD opens GSI files, so the measurements of a day can be read and drawn without another program in between.",
  },
  {
    ext: "LandXML",
    question: "Is there a free LandXML viewer?",
    answer:
      "LandXML is the open format for survey points, surfaces and alignments. ARLCAD opens LandXML files free, on Windows, on Android and in a browser, and works without an internet connection.",
  },
] as const;

/** The questions above as structured data, so a search engine can show the answers. */
export function arlcadFaqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: ARLCAD_FORMATS.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  } as const;
}
