import {execFile} from "node:child_process";
import {mkdtemp,open,readFile,stat,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
const run=promisify(execFile);
export const MAX_LISTEN_UPLOAD=10*1024*1024;
const MAX_ENCODED=4*1024*1024;
export class ListeningAudioError extends Error{constructor(message:string,public readonly status=400){super(message)}}
async function tool(binary:"ffprobe"|"ffmpeg",args:string[],cwd:string,signal:AbortSignal,timeout:number){
 return run(binary,args,{cwd,signal,timeout,killSignal:"SIGKILL",maxBuffer:32*1024,env:{PATH:"/usr/bin:/bin",HOME:cwd,LANG:"C",NODE_ENV:"production"}});
}
async function probe(path:string,dir:string,signal:AbortSignal,formats="wav,mp3"){
 const {stdout}=await tool("ffprobe",["-v","error","-max_alloc","67108864","-protocol_whitelist","file","-format_whitelist",formats,"-show_entries","stream=index,codec_type,codec_name,sample_rate,channels:format=duration,format_name","-of","json",path],dir,signal,7000);
 return JSON.parse(stdout) as {streams?:{index:number;codec_type?:string;codec_name?:string;sample_rate?:string;channels?:number}[];format?:{duration?:string;format_name?:string}};
}
async function save(request:Request,path:string){
 const size=Number(request.headers.get("content-length"));
 if(size>MAX_LISTEN_UPLOAD)throw new ListeningAudioError("Audio uploads must be 10 MB or smaller.",413);
 if(!request.body)throw new ListeningAudioError("Choose an MP3 or WAV audio file.");
 const reader=request.body.getReader(),deadline=AbortSignal.any([request.signal,AbortSignal.timeout(25000)]);
 const abort=()=>void reader.cancel().catch(()=>undefined);
 deadline.addEventListener("abort",abort,{once:true});if(deadline.aborted)abort();
 let total=0;
 try {const file=await open(path,"wx",0o600);try{while(true){const{done,value}=await reader.read();if(deadline.aborted)throw new ListeningAudioError("Upload timed out.",408);if(done)break;total+=value.byteLength;if(total>MAX_LISTEN_UPLOAD)throw new ListeningAudioError("Audio uploads must be 10 MB or smaller.",413);await file.writeFile(value);}}finally{await file.close();}}
 finally{deadline.removeEventListener("abort",abort);await reader.cancel().catch(()=>undefined);reader.releaseLock();}
 if(!total)throw new ListeningAudioError("Choose an audio file.");
}
// Only transcode material an artist uploads; no external media downloads or audio synthesis.
export async function encodeListeningAudio(request:Request){
 const dir=await mkdtemp(join(tmpdir(),"giver-listen-")),input=join(dir,"source"),output=join(dir,"track.mp3");
 try{
  await save(request,input);const p=await probe(input,dir,request.signal);
  const stream=p.streams?.[0],duration=Number(p.format?.duration);
  if(!stream||p.streams?.length!==1||stream.codec_type!=="audio"||!Number.isInteger(stream.index)||!(/^(mp3|pcm_s16le|pcm_s24le|pcm_s32le|pcm_f32le)$/.test(stream.codec_name??"")))throw new ListeningAudioError("Use an audio-only MP3 or PCM WAV file.");
  if(!Number.isFinite(duration)||duration<3||duration>300||Number(stream.sample_rate)>96000||(stream.channels??0)<1||(stream.channels??0)>2)throw new ListeningAudioError("Choose a mono or stereo track from 3 seconds to 5 minutes.");
  await tool("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-xerror","-max_alloc","67108864","-protocol_whitelist","file","-format_whitelist","wav,mp3","-threads","1","-i",input,"-map","0:"+stream.index,"-map_metadata","-1","-map_metadata:s","-1","-map_chapters","-1","-vn","-sn","-dn","-c:a","libmp3lame","-b:a","96k","-ar","44100","-ac","2","-t","300","-fs",String(MAX_ENCODED),"-f","mp3",output],dir,request.signal,45000);
  const result=await probe(output,dir,request.signal,"mp3"),seconds=Number(result.format?.duration),file=await stat(output);
  if(!Number.isFinite(seconds)||seconds<duration-0.25||seconds>300.5||file.size>MAX_ENCODED||!file.size)throw new ListeningAudioError("The track could not be processed completely.");
  return{bytes:await readFile(output),durationMs:Math.max(3000,Math.round(seconds*1000))};
 }catch(err){if(err instanceof ListeningAudioError)throw err;if((err as NodeJS.ErrnoException)?.code==="ENOENT")throw new ListeningAudioError("Audio processing is temporarily unavailable.",503);throw new ListeningAudioError("That upload could not be processed. Try a shorter MP3 or WAV.");}
 finally{await rm(dir,{recursive:true,force:true}).catch(()=>undefined)}
}
