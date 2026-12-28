// Short-lived server-authenticated, encrypted keyset cursor. No database rows,
// browser identifiers, raw search queries or browsing-history records are stored.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type ScrollPosition={at:string;id:string;kind:0|1;actor:string;pin?:string|null};
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PRECISE_UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const TTL=30*60*1000;
const cache=globalThis as unknown as {giverScrollCursorKey?:Buffer};
// One process-local purpose-specific key. On restart/other worker, clients
// refresh instead of depending on a new persistent secret or server-side token store.
function key(){return cache.giverScrollCursorKey??=randomBytes(32);}
export function cursorScope(session:{sessionId:string;user:{id:string}},scope:readonly string[]):string{
  return JSON.stringify([session.user.id,session.sessionId,...scope]);
}
export function encodeScrollCursor(scope:string,position:ScrollPosition,now=Date.now()):string{
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from(scope));
  const data=Buffer.concat([cipher.update(JSON.stringify({v:1,until:now+TTL,position}),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64url");
}
export function decodeScrollCursor(scope:string,value:string,now=Date.now()):ScrollPosition|null{
  if(value.length<40||value.length>640||!/^[A-Za-z0-9_-]+$/.test(value))return null;
  try{
    const bytes=Buffer.from(value,"base64url");
    if(bytes.toString("base64url")!==value||bytes.length<=28)return null;
    const decipher=createDecipheriv("aes-256-gcm",key(),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(scope));decipher.setAuthTag(bytes.subarray(12,28));
    const decoded=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString("utf8"));
    const p=decoded?.position;
    if(decoded?.v!==1||!Number.isSafeInteger(decoded.until)||decoded.until<=now||decoded.until>now+TTL||
      !p||typeof p.at!=="string"||!PRECISE_UTC.test(p.at)||!Number.isFinite(Date.parse(p.at))||
      typeof p.id!=="string"||!UUID.test(p.id)||(p.kind!==0&&p.kind!==1)||typeof p.actor!=="string"||!UUID.test(p.actor)||
      (p.pin!==undefined&&p.pin!==null&&(typeof p.pin!=="string"||!UUID.test(p.pin))))return null;
    return {at:p.at,id:p.id,kind:p.kind,actor:p.actor,...(p.pin!==undefined?{pin:p.pin}:{})};
  }catch{return null;}
}
export const CURSOR_REFRESH_ERROR="This feed page expired or no longer matches your view. Refresh to continue.";
