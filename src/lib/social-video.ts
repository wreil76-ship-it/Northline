// Only recognize direct, HTTPS public-post candidates from exact service hosts.
// No network requests, redirects, cookies or provider HTML are used during parsing.
export type SocialVideo = {provider:"Facebook"|"Instagram"|"TikTok"; url:string; frame:string; vertical:boolean; short?:boolean; post?:boolean};

const LINK = /https:\/\/[^\s<>"'“”‘’\\]+/giu;
const FACEBOOK = new Set(["facebook.com","www.facebook.com","m.facebook.com"]);
const INSTAGRAM = new Set(["instagram.com","www.instagram.com"]);
const TIKTOK = new Set(["tiktok.com","www.tiktok.com"]);
const TIKTOK_SHORT = new Set(["vm.tiktok.com","vt.tiktok.com"]);
const VIDEO_ID = /^[0-9]{1,24}$/;

export function parseSocialVideo(raw:string): SocialVideo|null {
  let source:URL;
  try{source=new URL(raw.replace(/[.,!?;:…\])}]+$/u,""));}catch{return null;}
  if(source.protocol!=="https:"||source.username||source.password||source.port)return null;
  const host=source.hostname.toLowerCase();
  const path=source.pathname;
  const share=FACEBOOK.has(host)?path.match(/^\/share\/(v|r)\/([A-Za-z0-9_-]{4,80})\/?$/):null;
  const watchShort=host==="fb.watch"?path.match(/^\/([A-Za-z0-9_-]{4,80})\/?$/):null;
  if(share||watchShort){const url=share?`https://www.facebook.com/share/${share[1]}/${share[2]}/`:`https://fb.watch/${watchShort![1]}/`;return {provider:"Facebook",url,frame:"",vertical:share?.[1]==="r",short:true};}
  if(FACEBOOK.has(host)){
    if(path==="/story.php"){
      const story=source.searchParams.getAll("story_fbid"),owner=source.searchParams.getAll("id");
      if(story.length!==1||owner.length!==1||!VIDEO_ID.test(story[0])||!VIDEO_ID.test(owner[0]))return null;
      const url="https://www.facebook.com/story.php?"+new URLSearchParams({story_fbid:story[0],id:owner[0]});
      return {provider:"Facebook",url,frame:"https://www.facebook.com/plugins/post.php?"+new URLSearchParams({href:url,width:"552",height:"500"}),vertical:true,post:true};
    }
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
  if(TIKTOK.has(host)||TIKTOK_SHORT.has(host)){
    const short=TIKTOK_SHORT.has(host)?path.match(/^\/([A-Za-z0-9_-]{4,80})\/?$/):path.match(/^\/t\/([A-Za-z0-9_-]{4,80})\/?$/);
    if(short){const url=TIKTOK_SHORT.has(host)?`https://${host}/${short[1]}/`:`https://www.tiktok.com/t/${short[1]}/`;return {provider:"TikTok",url,frame:"",vertical:true,short:true};}
    if(!TIKTOK.has(host))return null;
    const direct=path.match(/^\/@([A-Za-z0-9._]{1,24})\/video\/([0-9]{1,24})\/?$/);
    if(!direct)return null;
    const url=`https://www.tiktok.com/@${direct[1]}/video/${direct[2]}`;
    // Fixed official player, no playlist/redirect/tracking parameters and no autoplay.
    const frame=`https://www.tiktok.com/player/v1/${direct[2]}?autoplay=0&controls=1&description=1&music_info=1&rel=0`;
    return {provider:"TikTok",url,frame,vertical:true};
  }
  if(INSTAGRAM.has(host)){
    const match=path.match(/^\/(p|reel)\/([A-Za-z0-9_-]{3,40})\/?$/);
    if(!match)return null;
    const url=`https://www.instagram.com/${match[1]}/${match[2]}/`;
    return {provider:"Instagram",url,frame:url+"embed/",vertical:true};
  }
  return null;
}

// At most one card per visible post; unrecognized or private links keep their original link.
export function firstSocialVideo(text:string): SocialVideo|null{
  for(const match of text.matchAll(LINK)){
    // Ignore a URL nested in another URL, a handle, or an identifier.
    if(match.index>0&&/[\p{L}\p{N}\p{M}_@./:+%=-]/u.test(text[match.index-1]))continue;
    const embed=parseSocialVideo(match[0]);if(embed)return embed;
  }
  return null;
}
