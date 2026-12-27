// Copied sharing URLs can identify the sender. Pure local processing:
// never follow a link, contact a provider, fetch media or hide creator attribution.
import {parseSocialVideo} from "./social-video";

export const PUBLIC_LINK_WARNING="This sharing link may reveal your social profile or private access details. Use the direct public video, Reel or page address instead, without a personalized share token. Giv’er removes known link tracking, but cannot hide the original creator or personal information in external media.";
export const PUBLIC_LINK_PLACEHOLDER="[Link hidden to protect personal information. Ask for a direct public link.]";

const LINK=/(?:https?:\/\/|(?<![\p{L}\p{N}\p{M}_@./:+%=-])(?:\/\/|www\.|(?:[a-z0-9-]+\.)+[a-z]{2,63}(?=[/?#%])))[^\s<>"'“”‘’\\]+/giu;
const OPAQUE=/(?:^|[^a-z0-9._-])(?:https?:\/\/|\/\/)?(?:(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.com)\.?(?::\d+)?\/share(?:\/|\.php|[?#]|$)|(?:[a-z0-9-]+\.)*fb\.watch\.?(?::\d+)?\/|(?:[a-z0-9-]+\.)*(?:instagram\.com|instagr\.am)\.?(?::\d+)?\/(?:share|s)(?:\/|\.php|[?#]|$)|(?:[a-z0-9-]+\.)*ig\.me\.?(?::\d+)?\/|(?:vm|vt)\.tiktok\.com\.?(?::\d+)?\/|(?:[a-z0-9-]+\.)*tiktok\.com\.?(?::\d+)?\/(?:t|share)(?:\/|\.php|[?#]|$))/iu;
const GLOBAL_TRACKING=new Set(["fbclid","gclid","dclid","msclkid","mc_cid","mc_eid","yclid"]);
const FB_TRACKING=new Set(["mibextid","rdid","share_url","sfnsn","fs","ref","refsrc","referrer","refid","_rdr","__cft__","__tn__","acontext","eav","paipv","wtsid","extid","hc_ref","fref"]);
const IG_TRACKING=new Set(["igsh","igshid","igsi","stkn","avpt"]);
const TT_TRACKING=new Set(["_t","_r","tt_from","sender_device","sender_web_id","share_iid","share_app_id","is_from_webapp","social_share_type","checksum","enable_checksum","u_code"]);
const SENSITIVE_KEYS=new Set(["access_token","id_token","refresh_token","session_token","auth_token","api_key","apikey","x-amz-signature","x-amz-credential","x-goog-signature","x-goog-credential"]);
const AMBIGUOUS_SIGNED=new Set(["sig","signature","token","auth","key"]);
const PERSONAL_KEYS=new Set(["email","e-mail","email_address","phone","phone_number","first_name","last_name","full_name","street_address","ssn","sin"]);
const PAIRS:Readonly<Record<string,string>>={")":"(","]":"[","}":"{"};

function decode(value:string):string{
  let current=value;
  for(let pass=0;pass<2;pass++){try{const next=decodeURIComponent(current);if(next===current)break;current=next;}catch{break;}}
  return current;
}
function trimSuffix(token:string):[string,string]{
  let end=token.length;
  while(end>0){
    const ch=token[end-1];const open=PAIRS[ch];
    if(open){
      let balance=0;for(let i=0;i<end;i++){if(token[i]===open)balance++;if(token[i]===ch)balance--;}
      if(balance>=0)break;
    }else if(!/[.,!?;:…]/u.test(ch))break;
    end--;
  }
  return [token.slice(0,end),token.slice(end)];
}
// Share the same link boundaries with the compose-time conversion affordance.
// This returns draft-only text spans and never follows a link.
export function publicLinkSpans(text:string){
  return Array.from(text.matchAll(LINK),match=>{
    const [raw]=trimSuffix(match[0]);
    return {index:match.index!,raw};
  });
}
function belongs(host:string,root:string):boolean{return host===root||host.endsWith("."+root);}
function directURL(raw:string):URL|null{
  try{return new URL(/^https?:\/\//i.test(raw)?raw:raw.startsWith("//")?"https:"+raw:"https://"+raw);}
  catch{return null;}
}
function opaquePath(host:string,path:string):boolean{
  if(belongs(host,"fb.watch")||belongs(host,"ig.me")||host==="vm.tiktok.com"||host==="vt.tiktok.com")return true;
  if(belongs(host,"facebook.com")||belongs(host,"fb.com"))return /^\/share(?:\/|\.php|$)/i.test(path);
  if(belongs(host,"instagram.com")||belongs(host,"instagr.am"))return /^\/(?:share|s)(?:\/|\.php|$)/i.test(path);
  if(belongs(host,"tiktok.com"))return /^\/(?:t|share)(?:\/|\.php|$)/i.test(path);
  return false;
}
function trackingKey(key:string,host:string):boolean{
  const k=key.toLowerCase();
  if(/^utm_[a-z0-9_]+$/.test(k)||GLOBAL_TRACKING.has(k))return true;
  if((belongs(host,"facebook.com")||belongs(host,"fb.com"))&&FB_TRACKING.has(k))return true;
  if((belongs(host,"instagram.com")||belongs(host,"instagr.am"))&&IG_TRACKING.has(k))return true;
  if(belongs(host,"tiktok.com")&&TT_TRACKING.has(k))return true;
  if((belongs(host,"youtube.com")||belongs(host,"youtu.be")||belongs(host,"spotify.com"))&&k==="si")return true;
  return false;
}

export function protectPublicLinks(text:string):{text:string;blocked:boolean}{
  let blocked=false;
  const hide=()=>{blocked=true;return PUBLIC_LINK_PLACEHOLDER;};
  const redact=(token:string):string=>{
    const [raw,suffix]=trimSuffix(token);
    const url=directURL(raw);
    if(!url)return OPAQUE.test(decode(raw))?hide()+suffix:token;
    const host=url.hostname.toLowerCase().replace(/\.$/,"");
    if(url.username||url.password||opaquePath(host,decode(url.pathname)))return hide()+suffix;
    const entries=[...url.searchParams.entries()];
    if(entries.some(([k,v])=>v&&(SENSITIVE_KEYS.has(k.toLowerCase())||PERSONAL_KEYS.has(k.toLowerCase()))))return hide()+suffix;
    const signed=entries.some(([k,v])=>v&&AMBIGUOUS_SIGNED.has(k.toLowerCase()));
    // Never strip unknown parameters from signed or potentially private links.
    // Block the share if known trackers or a nested opaque link are also present.
    if(signed)return entries.some(([k])=>trackingKey(k,host))||OPAQUE.test(decode(raw))?hide()+suffix:token;

    // Supported direct public social links have known content IDs. Reconstruct
    // their canonical URLs locally and keep creator/post identifiers intact.
    if(!url.port&&["facebook.com","www.facebook.com","m.facebook.com","instagram.com","www.instagram.com","tiktok.com","www.tiktok.com"].includes(host)){
      const clean=new URL(url.href);clean.protocol="https:";clean.hostname=host;
      const parsed=parseSocialVideo(clean.href);
      if(parsed&&!parsed.short)return parsed.url+suffix;
    }
    // Preserve all content identifiers and unknown query parameters for generic
    // links; remove only known tracking keys, never resolve a short redirect.
    let changed=false;
    for(const key of [...url.searchParams.keys()])if(trackingKey(key,host)){url.searchParams.delete(key);changed=true;}
    if(OPAQUE.test(decode(url.href)))return hide()+suffix;
    if(changed)return url.href+suffix;
    return token;
  };
  return {text:text.replace(LINK,redact),blocked};
}

export const publicLinkText=(text:string)=>protectPublicLinks(text).text;
