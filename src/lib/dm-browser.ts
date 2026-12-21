import { isDmLanguage, type DmLanguage } from "./dm-types";

type Detector = { detect(text: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>; destroy(): void };
type Translator = { translate(text: string): Promise<string>; destroy(): void };
type BrowserTranslation = typeof globalThis & {
  LanguageDetector?: { create(): Promise<Detector> };
  Translator?: { create(options: { sourceLanguage: string; targetLanguage: string }): Promise<Translator> };
};

export function canTranslateOnDevice(): boolean {
  return Boolean((globalThis as BrowserTranslation).Translator);
}

export async function translateOnDevice(body: string, source: DmLanguage | "auto", target: DmLanguage) {
  const browser = globalThis as BrowserTranslation;
  if (!browser.Translator) throw new Error("On-device translation is unavailable in this browser.");
  let lang: DmLanguage;
  if (source === "auto") {
    if (!browser.LanguageDetector) throw new Error("Choose the original language.");
    const detector = await browser.LanguageDetector.create();
    let detection;
    try { [detection] = await detector.detect(body); }
    finally { detector.destroy(); }
    const code = detection?.detectedLanguage?.split("-")[0];
    if (!detection || detection.confidence < 0.5 || !isDmLanguage(code)) throw new Error("Choose the original language.");
    lang = code;
  } else {
    lang = source;
  }
  if (lang === target) return body;
  const translate = await browser.Translator.create({ sourceLanguage: lang, targetLanguage: target });
  try { return await translate.translate(body); }
  finally { translate.destroy(); }
}
