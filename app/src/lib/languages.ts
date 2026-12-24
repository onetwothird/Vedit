import type { Language } from "../engine/types";

/**
 * The languages a video can be in: everything Vedit's speech model (Whisper) writes down, by the code it takes, with the
 * English name and the language's own. scripts/languages.py keeps the engine's side; a test there compares the two.
 */
const NAMES: [code: string, english: string, own: string][] = [
  ["af", "Afrikaans", "Afrikaans"],
  ["sq", "Albanian", "shqip"],
  ["am", "Amharic", "አማርኛ"],
  ["ar", "Arabic", "العربية"],
  ["hy", "Armenian", "հայերեն"],
  ["as", "Assamese", "অসমীয়া"],
  ["az", "Azerbaijani", "azərbaycan"],
  ["ba", "Bashkir", "башҡорт теле"],
  ["eu", "Basque", "euskara"],
  ["be", "Belarusian", "беларуская"],
  ["bn", "Bengali", "বাংলা"],
  ["bs", "Bosnian", "bosanski"],
  ["br", "Breton", "brezhoneg"],
  ["bg", "Bulgarian", "български"],
  ["my", "Burmese", "မြန်မာ"],
  ["yue", "Cantonese", "粵語"],
  ["ca", "Catalan", "català"],
  ["zh", "Chinese (Mandarin)", "中文"],
  ["hr", "Croatian", "hrvatski"],
  ["cs", "Czech", "čeština"],
  ["da", "Danish", "dansk"],
  ["nl", "Dutch", "Nederlands"],
  ["en", "English", "English"],
  ["et", "Estonian", "eesti"],
  ["fo", "Faroese", "føroyskt"],
  ["tl", "Filipino", "Tagalog"],
  ["fi", "Finnish", "suomi"],
  ["fr", "French", "français"],
  ["gl", "Galician", "galego"],
  ["ka", "Georgian", "ქართული"],
  ["de", "German", "Deutsch"],
  ["el", "Greek", "Ελληνικά"],
  ["gu", "Gujarati", "ગુજરાતી"],
  ["ht", "Haitian Creole", "Kreyòl ayisyen"],
  ["ha", "Hausa", "Hausa"],
  ["haw", "Hawaiian", "ʻŌlelo Hawaiʻi"],
  ["he", "Hebrew", "עברית"],
  ["hi", "Hindi", "हिन्दी"],
  ["hu", "Hungarian", "magyar"],
  ["is", "Icelandic", "íslenska"],
  ["id", "Indonesian", "Indonesia"],
  ["it", "Italian", "italiano"],
  ["ja", "Japanese", "日本語"],
  ["jw", "Javanese", "Basa Jawa"],
  ["kn", "Kannada", "ಕನ್ನಡ"],
  ["kk", "Kazakh", "қазақ тілі"],
  ["km", "Khmer", "ខ្មែរ"],
  ["ko", "Korean", "한국어"],
  ["lo", "Lao", "ລາວ"],
  ["la", "Latin", "Latina"],
  ["lv", "Latvian", "latviešu"],
  ["ln", "Lingala", "lingála"],
  ["lt", "Lithuanian", "lietuvių"],
  ["lb", "Luxembourgish", "Lëtzebuergesch"],
  ["mk", "Macedonian", "македонски"],
  ["mg", "Malagasy", "Malagasy"],
  ["ms", "Malay", "Melayu"],
  ["ml", "Malayalam", "മലയാളം"],
  ["mt", "Maltese", "Malti"],
  ["mi", "Māori", "te reo Māori"],
  ["mr", "Marathi", "मराठी"],
  ["mn", "Mongolian", "монгол"],
  ["ne", "Nepali", "नेपाली"],
  ["no", "Norwegian", "norsk"],
  ["nn", "Norwegian Nynorsk", "norsk nynorsk"],
  ["oc", "Occitan", "occitan"],
  ["ps", "Pashto", "پښتو"],
  ["fa", "Persian", "فارسی"],
  ["pl", "Polish", "polski"],
  ["pt", "Portuguese", "português"],
  ["pa", "Punjabi", "ਪੰਜਾਬੀ"],
  ["ro", "Romanian", "română"],
  ["ru", "Russian", "русский"],
  ["sa", "Sanskrit", "संस्कृतम्"],
  ["sr", "Serbian", "српски"],
  ["sn", "Shona", "chiShona"],
  ["sd", "Sindhi", "سنڌي"],
  ["si", "Sinhala", "සිංහල"],
  ["sk", "Slovak", "slovenčina"],
  ["sl", "Slovenian", "slovenščina"],
  ["so", "Somali", "Soomaali"],
  ["es", "Spanish", "español"],
  ["su", "Sundanese", "Basa Sunda"],
  ["sw", "Swahili", "Kiswahili"],
  ["sv", "Swedish", "svenska"],
  ["tg", "Tajik", "тоҷикӣ"],
  ["ta", "Tamil", "தமிழ்"],
  ["tt", "Tatar", "татар теле"],
  ["te", "Telugu", "తెలుగు"],
  ["th", "Thai", "ไทย"],
  ["bo", "Tibetan", "བོད་སྐད་"],
  ["tr", "Turkish", "Türkçe"],
  ["tk", "Turkmen", "türkmen dili"],
  ["uk", "Ukrainian", "українська"],
  ["ur", "Urdu", "اردو"],
  ["uz", "Uzbek", "o‘zbek"],
  ["vi", "Vietnamese", "Tiếng Việt"],
  ["cy", "Welsh", "Cymraeg"],
  ["yi", "Yiddish", "ייִדיש"],
  ["yo", "Yoruba", "Èdè Yorùbá"],
];

export interface LanguageName {
  code: Language;
  name: string;
  /** The language's own name for itself, when it differs. */
  own: string;
}

export const AUTO = "auto";

/** In the order the picker shows them: listen and decide, then by name. */
export const LANGUAGES: LanguageName[] = [
  { code: AUTO, name: "Detect automatically", own: "" },
  ...[...NAMES, ["taglish", "Taglish", "Tagalog + English"] as [string, string, string]]
    .sort((a, b) => a[1].localeCompare(b[1], "en"))
    .map(([code, name, own]) => ({ code, name, own: own.toLocaleLowerCase() === name.toLocaleLowerCase() ? "" : own })),
];

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));

export const isLanguage = (code: unknown): code is Language => typeof code === "string" && BY_CODE.has(code);
export const languageName = (code: Language): string => BY_CODE.get(code)?.name ?? code;

const RTL = new Set(["ar", "fa", "he", "ps", "sd", "ur", "yi"]);
export const isRtl = (code: Language | undefined): boolean => !!code && RTL.has(code);

/** Without accents and capitals, so "espanol" finds "Español". */
const plain = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();

/** The languages whose name, own name or code matches what was typed; the ones that start with it come first. */
export function findLanguages(query: string): LanguageName[] {
  const q = plain(query.trim());
  if (!q) return LANGUAGES;
  const starts = (l: LanguageName) => plain(l.name).startsWith(q) || plain(l.own).startsWith(q);
  const hits = LANGUAGES.filter((l) => l.code === q || plain(l.name).includes(q) || plain(l.own).includes(q));
  return [...hits.filter(starts), ...hits.filter((l) => !starts(l))];
}

/** The language of this computer, for someone who has not picked one yet. */
export function systemLanguage(tag: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language): Language {
  const base = tag?.toLowerCase().split("-")[0] ?? "";
  const code = { fil: "tl", nb: "no", jv: "jw", iw: "he", in: "id" }[base] ?? base;
  return code !== AUTO && isLanguage(code) ? code : "en";
}
