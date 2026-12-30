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

/** The short tour of the program shown on its page: a silent screen recording with captions. */
export const ARLCAD_VIDEO = {
  src: "/arlcad-tour.mp4",
  poster: "/arlcad-tour-poster.jpg",
  seconds: 43,
  published: "2026-12-30",
  title: "ARLCAD in under a minute",
  description:
    "A short tour of ARLCAD, the free drawing and calculation program for surveyors and civil engineers: opening a survey file, zooming into parcels, the survey, cadastre, GPS and construction tools, layers and measurements, and the same drawing on a phone.",
} as const;

/** The tour described for search engines, so it can appear as a video result. */
export function arlcadVideoJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: ARLCAD_VIDEO.title,
    description: ARLCAD_VIDEO.description,
    thumbnailUrl: `https://arlcoin.io${ARLCAD_VIDEO.poster}`,
    contentUrl: `https://arlcoin.io${ARLCAD_VIDEO.src}`,
    uploadDate: ARLCAD_VIDEO.published,
    duration: `PT${ARLCAD_VIDEO.seconds}S`,
    inLanguage: "en",
    isFamilyFriendly: true,
    publisher: { "@type": "Organization", name: "ARL Protocol", url: "https://arlcoin.io/" },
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

/**
 * What ARLCAD sends off the device and what it keeps, as counted in its source. Shown on
 * /arlcad/privacy; the Microsoft Store listing links to that page.
 */
export const ARLCAD_PRIVACY: readonly { id: string; title: string; items: readonly string[] }[] = [
  {
    id: "by-itself",
    title: "What ARLCAD sends by itself",
    items: [
      "A live counter. Each time the program opens it makes a random number and sends it to the ARLCAD site, so we can see how many copies are open. The number is removed from the server when the program closes. On first install one mark saying which kind of app it is (for example the web app) is sent once. No name, e-mail address, project, file or position is sent, and the server neither reads nor stores your IP address.",
      "An update check. The program reads a small file from the ARLCAD site to see whether a newer release exists. Nothing is sent with that request and no cookie is set.",
      "Loading the program. The web app and the Microsoft Store app load the program from the ARLCAD site, which is hosted by Cloudflare. Like any web host, Cloudflare technically sees the IP address of the connection.",
    ],
  },
  {
    id: "when-you-use-it",
    title: "What is sent only when you use a feature",
    items: [
      "Base map. When you switch a base map on, the numbers of the map tiles for the area you look at, and your IP address, go to the map provider you chose: OpenStreetMap, OpenTopoMap, OpenAerialMap, Earth Genome or Source Cooperative. Your drawing and your points are not sent.",
      "Remote connection. Two copies of ARLCAD connect directly and encrypted. To set that connection up, your IP address goes to connection servers run by Google and Cloudflare. A drawing goes only to the other side, and only after the host approves.",
      "Feedback. The feedback button opens your own e-mail program with a message to team@arlcoin.io; you send it. The only line ARLCAD adds is the release and the kind of device.",
      "Share. The file is handed to the app you choose.",
      "Assistant button (computer only, off by default). It talks only to a bridge on the same computer.",
    ],
  },
  {
    id: "location",
    title: "Location",
    items: [
      "The position of your phone or of a connected receiver is used on your screen only. It is not sent to us.",
      "One exception, on Android only: if you turn on corrections from a correction service, ARLCAD sends the user name and password you typed and your approximate position to the correction service you entered. That is how such corrections work. The password is kept encrypted on the phone only. The Windows app from the Microsoft Store does not have this feature.",
    ],
  },
  {
    id: "on-your-device",
    title: "What stays on your device",
    items: [
      "Your drawings, your settings and your last work are kept in the program's own storage on your device.",
      "There is no account. There are no ads, no tracking, no analytics and no cookies.",
      "If you use the drawing proof, only a digest of the file and the name you write are recorded. The file stays on your device.",
    ],
  },
  {
    id: "contact",
    title: "Questions",
    items: ["Write to team@arlcoin.io."],
  },
];
