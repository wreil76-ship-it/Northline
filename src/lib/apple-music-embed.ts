// Only reconstruct Apple's official web player from an already canonical
// single-track Jukebox link. No network, provider HTML, affiliate/trackers,
// arbitrary iframe URLs, playlists, albums without a selected track or radio.
export function appleMusicEmbedURL(raw:string):string|null {
  if(typeof raw!=="string"||raw.length>500)return null;
  try{
    const url=new URL(raw);
    if(url.origin!=="https://music.apple.com"||url.username||url.password||url.port||url.hash)return null;
    const match=url.pathname.match(/^\/([a-z]{2})\/(song|album)\/((?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2}){1,150})\/([0-9]{4,20})$/);
    if(!match)return null;
    const slug=decodeURIComponent(match[3]);
    if(!slug||slug==="."||slug===".."||/[\/\\?#%\u0000-\u001f\u007f]/u.test(slug))return null;
    const entries=[...url.searchParams.entries()];
    if(match[2]==="song"&&entries.length!==0)return null;
    if(match[2]==="album"&&(entries.length!==1||entries[0][0]!=="i"||!/^\d{4,20}$/.test(entries[0][1])))return null;
    return "https://embed.music.apple.com"+url.pathname+(match[2]==="album"?"?i="+entries[0][1]:"");
  }catch{return null;}
}
