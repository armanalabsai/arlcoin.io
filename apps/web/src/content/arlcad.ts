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

/** What a visitor asks before installing. */
export const ARLCAD_QUESTIONS = [
  {
    question: "Is ARLCAD free?",
    answer:
      "Yes. ARLCAD is free to download and use, for surveyors, civil engineers, students and offices alike. It needs no account, no membership and no licence key.",
  },
  {
    question: "Which devices does ARLCAD run on?",
    answer:
      "ARLCAD installs on Windows computers and on Android phones and tablets. On Mac, Linux, iPhone and iPad it opens in the browser, with nothing to install.",
  },
  {
    question: "How do I install ARLCAD on Windows without a security warning?",
    answer:
      "Open ARLCAD in Chrome or Edge and choose Install in the address bar. The browser installs it as an app with its own window and its own icon on the desktop and in the Start menu, with no installer file and no warning, and it keeps working without an internet connection.",
  },
  {
    question: "Does ARLCAD work without an internet connection?",
    answer:
      "Yes. Once it is installed, or once it has been opened in the browser, ARLCAD works offline, which suits field work where there is no signal.",
  },
  {
    question: "Where are my drawings kept?",
    answer:
      "On your own device. ARLCAD does not upload your drawings, and there is no account for them to be stored under.",
  },
  {
    question: "Which languages does ARLCAD speak?",
    answer: "English and Turkish. The language is chosen inside the program.",
  },
] as const;

/** The program described for search engines: what it is, where it runs and that it is free. */
export function arlcadSoftwareJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "ARLCAD",
    description:
      "Free drawing and calculation program for surveyors and civil engineers. Opens DWG, DXF, NCZ, NCN, GSI and LandXML files, needs no account and works offline.",
    url: "https://arlcoin.io/arlcad/",
    image: `https://arlcoin.io${ARLCAD_LOGO}`,
    applicationCategory: "DesignApplication",
    applicationSubCategory: "CAD and land surveying",
    operatingSystem: "Windows, Android, Web browser",
    downloadUrl: ARLCAD_LINKS.windows,
    installUrl: ARLCAD_LINKS.web,
    inLanguage: ["en", "tr"],
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    publisher: { "@type": "Organization", name: "ARL Protocol", url: "https://arlcoin.io/" },
  } as const;
}

/** The questions above as structured data, so a search engine can show the answers. */
export function arlcadFaqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [...ARLCAD_QUESTIONS, ...ARLCAD_FORMATS].map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  } as const;
}

/** Where a drawing's digest is recorded and read (packages/mcp/src/drawings.ts). */
export const DRAWINGS_API = "/api/v1/drawings";

/** The longest name a record carries, as the service enforces it. */
export const DRAWING_LABEL_MAX = 80;

/** The SHA-256 digest of a file's bytes, as 0x and 64 hex digits. The bytes stay where they are. */
export async function drawingDigest(bytes: ArrayBuffer): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `0x${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The time of a record in words, in UTC so that every reader sees the same. */
export function recordedOn(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}
