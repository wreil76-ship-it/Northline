import type { SqlQuery } from "./db";
import { cleanText } from "./text";
import {protectPublicLinks} from "./public-link-privacy";

export type JukeboxSubmission = { title:string; artist:string; link:string; provider:string; trackKey:string; nameKey:string; comment:string };
export type JukeboxSlot = { startsAt:string; endsAt:string };

export function canonicalMusicLink(raw:unknown): {link:string;provider:string;trackKey:string}|null {
  if (typeof raw!=="string" || raw.length>500) return null;
  let url: URL;
  try {url=new URL(raw.trim())} catch{return null}
  if(url.protocol!=="https:"||url.username||url.password||url.port)return null;
  const host=url.hostname.toLowerCase(), parts=url.pathname.split("/").filter(Boolean);
  if (["youtube.com","www.youtube.com","m.youtube.com","music.youtube.com","youtu.be"].includes(host)) {
    const id=host==="youtu.be"&&parts.length===1?parts[0]:url.pathname==="/watch"?url.searchParams.get("v"):null;
    if(id&&/^[A-Za-z0-9_-]{11}$/.test(id))return{link:"https://www.youtube.com/watch?v="+id,provider:"YouTube",trackKey:"youtube:"+id};
  }
  if (host==="open.spotify.com"&&parts.length===2&&parts[0]==="track"&&/^[A-Za-z0-9]{22}$/.test(parts[1]))
    return{link:"https://open.spotify.com/track/"+parts[1],provider:"Spotify",trackKey:"spotify:"+parts[1]};
  if (["soundcloud.com","www.soundcloud.com"].includes(host)&&parts.length===2&&parts.every(x=>/^[A-Za-z0-9_-]{1,100}$/.test(x))) {
    const path=parts.join("/");
    return{link:"https://soundcloud.com/"+path,provider:"SoundCloud",trackKey:"soundcloud:"+path.toLowerCase()};
  }
  if (/^[a-z0-9-]+\.bandcamp\.com$/.test(host)&&parts.length===2&&parts[0]==="track"&&/^[a-z0-9-]{1,100}$/i.test(parts[1]))
    return{link:"https://"+host+"/track/"+parts[1],provider:"Bandcamp",trackKey:"bandcamp:"+host+"/"+parts[1].toLowerCase()};
  if (host==="music.apple.com"&&parts.length===4&&/^[a-z]{2}$/.test(parts[0])&&["album","song"].includes(parts[1])&&/^\d{4,20}$/.test(parts[3])&&/^[a-zA-Z0-9%._-]{1,150}$/.test(parts[2])) {
    const id=parts[1]==="song"?parts[3]:url.searchParams.get("i");
    if(id&&/^\d{4,20}$/.test(id))return{link:"https://music.apple.com/"+parts.join("/")+(parts[1]==="album"?"?i="+id:""),provider:"Apple Music",trackKey:"apple:"+id};
  }
  return null;
}
function nameKey(title:string,artist:string):string {
  const norm=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  return norm(artist)+"|"+norm(title);
}
export function parseJukeboxSubmission(input:Record<string,unknown>):JukeboxSubmission|null {
  const titleResult=protectPublicLinks(cleanText(input.title,100).replace(/\s+/g," "));
  const artistResult=protectPublicLinks(cleanText(input.artist,100).replace(/\s+/g," "));
  const commentResult=protectPublicLinks(cleanText(input.comment,500));
  if(typeof input.link!=="string"||input.link.length>500)return null;
  const linkResult=protectPublicLinks(input.link);
  if([titleResult,artistResult,commentResult,linkResult].some(r=>r.blocked))return null;
  const title=titleResult.text,artist=artistResult.text,comment=commentResult.text;
  if(title.length>100||artist.length>100||comment.length>500)return null;
  const link=canonicalMusicLink(linkResult.text);
  if(!title||!artist||!link||!/[\p{L}\p{N}]/u.test(title)||!/[\p{L}\p{N}]/u.test(artist))return null;
  return{title,artist,...link,nameKey:nameKey(title,artist),comment};
}
export function jukeboxPostBody(track:JukeboxSubmission):string {
  return track.title+" by "+track.artist+(track.comment?"\n"+track.comment:"");
}

// One locked row serializes scheduling across concurrent app processes.
// Five-minute feature slots are not a claim about actual playback duration.
export async function reserveJukeboxSlot(query:SqlQuery, memberId:string, track:JukeboxSubmission):Promise<{slot?:JukeboxSlot;error?:string}> {
  await query("select id from jukebox_lock where id=1 for update");
  const [active]=await query("select 1 from jukebox_tracks where member_id=$1 and ends_at>now() limit 1",[memberId]);
  if(active)return{error:"You already have a song in the Jukebox. Let others take their turn."};
  const [duplicate]=await query("select 1 from jukebox_tracks where (track_key=$1 or name_key=$2) and ends_at>now()-interval '3 hours' limit 1",[track.trackKey,track.nameKey]);
  if(duplicate)return{error:"That song was recently queued or featured. Choose a different song for now."};
  const [last]=await query<{member_id:string;ends_at:string;available:boolean}>("select member_id,ends_at,ends_at<=now()-interval '5 minutes' as available from jukebox_tracks order by ends_at desc limit 1");
  if(last?.member_id===memberId&&!last.available)return{error:"Give another member a turn, or wait five minutes after your last slot ends."};
  const [next]=await query<{starts_at:string;ends_at:string;full:boolean}>(`select greatest(now(),coalesce(max(ends_at),now())) as starts_at,
    greatest(now(),coalesce(max(ends_at),now()))+interval '5 minutes' as ends_at,
    greatest(now(),coalesce(max(ends_at),now()))>=now()+interval '2 hours' as full from jukebox_tracks`);
  if(!next||next.full)return{error:"The queue is full for now. Come back later."};
  return{slot:{startsAt:next.starts_at,endsAt:next.ends_at}};
}
