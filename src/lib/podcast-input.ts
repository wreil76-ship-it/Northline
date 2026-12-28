import { execFile } from "node:child_process";
import { access, mkdtemp, open, readFile, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { constants } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
// Runtime settings may only tighten the tested ceilings. Expanding the pilot
// requires a reviewed ceiling change, new resource testing and authorization.
const bounded=(key:string,max:number,min:number)=>{const value=Number(process.env[key]);return Number.isSafeInteger(value)&&value>=min&&value<=max?value:max;};
export const PODCAST_LIMITS={inputBytes:bounded("GIVER_PODCAST_INPUT_MIB",20,1)*1024*1024,episodeBytes:bounded("GIVER_PODCAST_OUTPUT_MIB",8,1)*1024*1024,durationSeconds:bounded("GIVER_PODCAST_MAX_SECONDS",1200,60),storageBytes:100*1024*1024,globalEpisodes:12,perShow:12,shows:2,globalMonthlyBytes:1024*1024*1024,memberMonthlyBytes:100*1024*1024,minFreeBytes:256*1024*1024} as const;

const MiB=1024*1024;
export const PODCAST_RESOURCE_LIMITS={dataStartBytes:656*MiB,tempStartBytes:284*MiB,memoryStartBytes:256*MiB,memoryAbortBytes:128*MiB} as const;
export async function podcastMemoryAvailable():Promise<number|null>{
 try {
  const info=await readFile("/proc/meminfo","utf8"),match=/^MemAvailable:\s+(\d+) kB$/m.exec(info);
  if(!match)return null;
  let available=Number(match[1])*1024;
  for(const [maxPath,currentPath] of [["/sys/fs/cgroup/memory.max","/sys/fs/cgroup/memory.current"],["/sys/fs/cgroup/memory/memory.limit_in_bytes","/sys/fs/cgroup/memory/memory.usage_in_bytes"]]){
   try{const [max,current]=await Promise.all([readFile(maxPath,"utf8"),readFile(currentPath,"utf8")]);if(max.trim()==="max")continue;const limit=Number(max),used=Number(current);if(Number.isFinite(limit)&&Number.isFinite(used)&&limit>=0&&used>=0)available=Math.min(available,Math.max(0,limit-used));}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")return null;}
  }
  return Number.isSafeInteger(available)&&available>=0?available:null;
 } catch{return null;}
}
const free=async(path:string)=>{try{if(!path)return null;const s=await statfs(path);const n=Number(s.bavail)*Number(s.bsize);return Number.isSafeInteger(n)&&n>=0?n:null;}catch{return null;}};
const executable=async(name:string)=>{for(const dir of ["/usr/bin","/bin"]){try{await access(join(dir,name),constants.X_OK);return true;}catch{}}return false;};
// No filenames, paths, member records or secrets: owner-only aggregate readiness.
export async function podcastReadiness(dataDir:string){
 const [dataFreeBytes,tempFreeBytes,memoryAvailableBytes,ffmpeg,ffprobe]=await Promise.all([free(dataDir),free(tmpdir()),podcastMemoryAvailable(),executable("ffmpeg"),executable("ffprobe")]);
 const limits=PODCAST_RESOURCE_LIMITS;
 return {dataFreeBytes,tempFreeBytes,memoryAvailableBytes,ffmpeg,ffprobe,limits,ready:dataFreeBytes!==null&&dataFreeBytes>=limits.dataStartBytes&&tempFreeBytes!==null&&tempFreeBytes>=limits.tempStartBytes&&memoryAvailableBytes!==null&&memoryAvailableBytes>=limits.memoryStartBytes&&ffmpeg&&ffprobe};
}

const execute=promisify(execFile),FORMATS="mp3,wav,mov,flac,ogg";
const CODECS=new Set(["mp3","aac","flac","opus","vorbis","pcm_s16le","pcm_s24le","pcm_s32le","pcm_f32le","pcm_u8"]);
export class PodcastInputError extends Error { readonly status:number; constructor(message:string,status=400){super(message);this.status=status;} }
type Probe={streams?:{index:number;codec_type?:string;codec_name?:string;sample_rate?:string;channels?:number}[];format?:{duration?:string}};
async function util(binary:string,args:string[],cwd:string,signal:AbortSignal,timeout:number){
 return execute(binary,args,{cwd,env:{PATH:"/usr/bin:/bin",LANG:"C",HOME:cwd,NODE_ENV:"production"},timeout,signal,killSignal:"SIGKILL",maxBuffer:65536});
}
async function probe(path:string,cwd:string,signal:AbortSignal):Promise<Probe>{
 const {stdout}=await util("ffprobe",["-v","error","-max_alloc","67108864","-protocol_whitelist","file","-format_whitelist",FORMATS,"-show_entries","stream=index,codec_type,codec_name,sample_rate,channels:format=duration","-of","json",path],cwd,signal,7000);
 return JSON.parse(stdout) as Probe;
}
async function receive(request:Request,path:string,signal:AbortSignal){
 const len=request.headers.get("content-length");
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>PODCAST_LIMITS.inputBytes))throw new PodcastInputError("Choose an audio file of 20 MiB or less.",413);
 if(!request.body)throw new PodcastInputError("Choose an audio file.");
 const reader=request.body.getReader(), deadline=AbortSignal.any([signal,AbortSignal.timeout(45_000)]);
 const cancel=()=>void reader.cancel().catch(()=>undefined);deadline.addEventListener("abort",cancel,{once:true});if(deadline.aborted)cancel();
 let n=0;
 try{const file=await open(path,"wx",0o600);try{while(true){const {done,value}=await reader.read();if(deadline.aborted)throw new PodcastInputError("Upload timed out. Choose a smaller file.",408);if(done)break;n+=value.byteLength;if(n>PODCAST_LIMITS.inputBytes)throw new PodcastInputError("Choose an audio file of 20 MiB or less.",413);await file.writeFile(value);}}finally{await file.close();}}
 finally{deadline.removeEventListener("abort",cancel);await reader.cancel().catch(()=>undefined);reader.releaseLock();}
 if(!n)throw new PodcastInputError("Choose an audio file.");
}
export async function encodePodcast(request:Request){
 const dir=await mkdtemp(join(tmpdir(),"giver-podcast-")),input=join(dir,"source"),output=join(dir,"episode.mp3");
 const pressure=new AbortController(),signal=AbortSignal.any([request.signal,pressure.signal]);
 let checking=false;
 const watch=setInterval(()=>{if(checking)return;checking=true;void podcastMemoryAvailable().then(n=>{if(n===null||n<PODCAST_RESOURCE_LIMITS.memoryAbortBytes)pressure.abort();}).catch(()=>pressure.abort()).finally(()=>{checking=false;});},1000);
 try{
  await receive(request,input,signal);const raw=await probe(input,dir,signal),stream=raw.streams?.[0],duration=Number(raw.format?.duration);
  if(raw.streams?.length!==1||!stream||stream.codec_type!=="audio"||!CODECS.has(stream.codec_name??"")||!Number.isInteger(stream.index)||!Number.isFinite(duration)||duration<.1||duration>PODCAST_LIMITS.durationSeconds+.1||!Number.isFinite(Number(stream.sample_rate))||Number(stream.sample_rate)<8000||Number(stream.sample_rate)>96000||!stream.channels||stream.channels>2)throw new PodcastInputError("Choose one spoken-audio stream (MP3, M4A, WAV, FLAC or Ogg), up to 20 minutes. Video, embedded artwork and extra streams are not accepted.");
  await util("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-xerror","-max_alloc","67108864","-protocol_whitelist","file","-format_whitelist",FORMATS,"-threads","1","-i",input,"-map",`0:${stream.index}`,"-vn","-sn","-dn","-map_metadata","-1","-map_metadata:s","-1","-map_chapters","-1","-ac","1","-ar","24000","-c:a","libmp3lame","-b:a","48k","-threads","1","-id3v2_version","0","-write_id3v1","0","-t",String(PODCAST_LIMITS.durationSeconds),"-fs",String(PODCAST_LIMITS.episodeBytes),"-f","mp3",output],dir,signal,65_000);
  const checked=await probe(output,dir,signal),seconds=Number(checked.format?.duration),bytes=(await stat(output)).size;
  if(checked.streams?.length!==1||checked.streams[0].codec_name!=="mp3"||!Number.isFinite(seconds)||seconds<Math.max(.1,duration-.35)||seconds>PODCAST_LIMITS.durationSeconds+.1||!bytes||bytes>PODCAST_LIMITS.episodeBytes)throw new PodcastInputError("The episode could not be processed completely. Choose a shorter audio file.");
  return {bytes:await readFile(output),durationMs:Math.round(seconds*1000)};
 }catch(error){if(pressure.signal.aborted)throw new PodcastInputError("Audio processing paused to preserve site capacity.",503);if(error instanceof PodcastInputError)throw error;if((error as NodeJS.ErrnoException).code==="ENOENT")throw new PodcastInputError("Audio processing is temporarily unavailable.",503);throw new PodcastInputError("That audio file could not be processed. Use a shorter supported audio file.");}
 finally{clearInterval(watch);await rm(dir,{recursive:true,force:true}).catch(()=>undefined);}
}
