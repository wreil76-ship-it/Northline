// A genuine GIF container starts with exactly GIF87a or GIF89a.
// This is classification only; the bounded animated decoder performs validation.
export function isGifHeader(bytes:Uint8Array):boolean {
  return bytes.length>=6&&bytes[0]===71&&bytes[1]===73&&bytes[2]===70&&bytes[3]===56&&(bytes[4]===55||bytes[4]===57)&&bytes[5]===97;
}
