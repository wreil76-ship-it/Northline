// The policy checks only submitted post bodies; it does not rewrite content.
// Owner rules are literal, not regex or fuzzy patterns.
import { CASEFOLD_EXCEPTIONS } from "./word-filter-casefold";

export const MAX_PLATFORM_WORDS = 100;
export const MAX_PLATFORM_PHRASE = 80;
export const MAX_PLATFORM_PHRASE_INPUT = 160;
const WORD = /^[\p{L}\p{N}\p{M}\p{Pc}]$/u;
const EDGE = /^[\p{L}\p{N}]$/u;

export function normalizePlatformWords(value: string): string {
  const visible = value.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  let folded = "";
  for (const char of visible) folded += CASEFOLD_EXCEPTIONS[char] ?? char.toLowerCase();
  return folded.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").replace(/\s+/gu," ").trim();
}

export function platformPhrase(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_PLATFORM_PHRASE_INPUT) return null;
  const phrase=normalizePlatformWords(value);
  const chars=Array.from(phrase);
  // Explicit word/phrase edges avoid meaningless punctuation-only rules.
  // No control/surrogate/private-use codepoints, including unpaired surrogates.
  if (chars.length<1 || chars.length>MAX_PLATFORM_PHRASE || !EDGE.test(chars[0]) || !(/^[\p{L}\p{N}\p{M}]$/u.test(chars.at(-1)!)) ||
      /[\p{C}\p{Zl}\p{Zp}]/u.test(phrase)) return null;
  return phrase;
}
function at(text:string,index:number):string {
  if(index<0||index>=text.length)return "";
  const cp=text.codePointAt(index);
  return cp===undefined?"":String.fromCodePoint(cp);
}
function previous(text:string,index:number):string{
  if(index<=0)return "";
  let pos=index-1;
  const code=text.charCodeAt(pos);
  if(code>=0xdc00&&code<=0xdfff&&pos>0){
    const high=text.charCodeAt(pos-1);
    if(high>=0xd800&&high<=0xdbff)pos--;
  }
  return at(text,pos);
}

export function hasPlatformBlockedWord(body:string, phrases:readonly string[]):boolean{
  const text=normalizePlatformWords(body);
  for(const phrase of phrases){
    if(!phrase)continue;
    let start=0;
    while(start<text.length){
      const found=text.indexOf(phrase,start);
      if(found===-1)break;
      if(!WORD.test(previous(text,found))&&!WORD.test(at(text,found+phrase.length)))return true;
      start=found+1;
    }
  }
  return false;
}
