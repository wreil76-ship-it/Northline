import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const text=stripTypeScriptTypes(await readFile("src/lib/platform-word-matcher.ts","utf8"),{mode:"strip"}).replace('"./word-filter-casefold"',JSON.stringify(pathToFileURL(resolve("src/lib/word-filter-casefold.ts")).href));
const {normalizePlatformWords,platformPhrase,hasPlatformBlockedWord}=await import("data:text/javascript;base64,"+Buffer.from(text).toString("base64"));
let count=0;
const eq=(a,b)=>{assert.equal(a,b);count++;};
for(const [raw,want] of [
 ["  RETARD ","retard"],["ｒｅｔａｒｄ","retard"],["re\u200btard","retard"],["re\u200dtard","retard"],["ret\u202eard","retard"],["ret\u00adard","retard"],["retard\ufe0f","retard"],["Bad\n\t Phrase","bad phrase"],["Straße","strasse"],["Σςσ","σσσ"],["ﬃ","ffi"],["e\u0301","é"],["İ","i\u0307"]
])eq(normalizePlatformWords(raw),want);
for(const raw of ["", "   ", ".*", "-", "\u200b", "x".repeat(81), "\u0000abc", "abc\ud800", {phrase:"invalid"}, "a".repeat(161)])eq(platformPhrase(raw),null);
for(const [raw,want] of [
 ["retard",true],["RETARD",true],["(retard)",true],["retard's",true],["#retard",true],["re\u2060tard",true],["ｒｅｔａｒｄ",true],["retardant",false],["fire-retardant",false],["retards",false],["xretard",false],["retard2",false],["pre_retard",false],["retard\u0327",false],["𐐀retard",false],["retard𐐀",false],["😀retard😀",true],["RETARD retardant",true]
])eq(hasPlatformBlockedWord(raw,["retard"]),want);
for(const [raw,phrase,want] of [
 ["A BAD\n\tPHRASE!","bad phrase",true],["bad phrases","bad phrase",false],["bad phrasebook","bad phrase",false],
 ["strasse","strasse",true],["Straße","strasse",true],["Straßen","strasse",false],
 ["foo.*bar","foo.*bar",true],["fooXXbar","foo.*bar",false],["foo.*bars","foo.*bar",false],["Σ","σ",true],["ς","σ",true],
 ["abc", "a",false],["A","a",true]
])eq(hasPlatformBlockedWord(raw,[phrase]),want);
eq(platformPhrase("foo.*bar"),"foo.*bar");
eq(platformPhrase("Straße"),"strasse");
eq(platformPhrase("good\u200b phrase"),"good phrase");
eq(hasPlatformBlockedWord("retard",[]),false);
console.log("PASS "+count+" deterministic Unicode, literal phrase and whole-word assertions.");
