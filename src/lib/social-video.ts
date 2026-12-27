// Only recognize direct, HTTPS public-post candidates from exact service hosts.
// No network requests, redirects, cookies or provider HTML are used during parsing.
export type SocialVideo = {provider:"Facebook"|"Instagram"; url:string; frame:string; vertical:boolean};

const LINK = /https:\/\/[^\s<>"'“”‘’\\]+/giu;
const FACEBOOK = new Set(["facebook.com","www.facebook.com","m.facebook.com"]);
const INSTAGRAM = new Set(["instagram.com","www.instagram.com"]);
const VIDEO_ID = /^[0-9]{1,24}$/;

export function parseSocialVideo(raw:string): SocialVideo|null {
  let source:URL;
  try{source=new URL(raw.replace(/[.,!?;:…\])}]+$/u,""));}catch{return null;}
  if(source.protocol!=="https:"||source.username||source.password||source.port)return null;
  const host=source.hostname.toLowerCase();
  const path=source.pathname;
  if(FACEBOOK.has(host)){
    const reel=path.match(/^\/reel\/([0-9]{1,24})\/?$/);
    const video=path.match(/^\/(?:[A-Za-z0-9._-]{1,100}\/)?videos\/([0-9]{1,24})\/?$/);
    const queryIds=source.searchParams.getAll("v");
    const id=reel?.[1]??video?.[1]??((/^\/(?:watch\/?|video\.php)$/.test(path)&&queryIds.length===1&&VIDEO_ID.test(queryIds[0]))?queryIds[0]:null);
    if(!id)return null;
    // Recreate the canonical link; never pass along share tokens, tracking query strings or fragments.
    const url=reel?`https://www.facebook.com/reel/${id}/`:`https://www.facebook.com/video.php?v=${id}`;
    const frame="https://www.facebook.com/plugins/video.php?"+new URLSearchParams({href:url,show_text:"false",autoplay:"false",allowfullscreen:"true"}).toString();
    return {provider:"Facebook",url,frame,vertical:Boolean(reel)};
  }
  if(INSTAGRAM.has(host)){
    const match=path.match(/^\/(p|reel)\/([A-Za-z0-9_-]{3,40})\/?$/);
    if(!match)return null;
    const url=`https://www.instagram.com/${match[1]}/${match[2]}/`;
    return {provider:"Instagram",url,frame:url+"embed/",vertical:true};
  }
  return null;
}

// At most one card per visible post; unsupported shortened or private links remain ordinary links.
export function firstSocialVideo(text:string): SocialVideo|null{
  for(const match of text.matchAll(LINK)){
    // Ignore a URL nested in another URL, a handle, or an identifier.
    if(match.index>0&&/[\p{L}\p{N}\p{M}_@./:+%=-]/u.test(text[match.index-1]))continue;
    const embed=parseSocialVideo(match[0]);if(embed)return embed;
  }
  return null;
}
