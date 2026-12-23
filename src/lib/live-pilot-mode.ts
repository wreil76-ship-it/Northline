// Deliberately requires a reviewed code change after real lifecycle/device
// verification; environment variables cannot activate production media alone.
export const REAL_PILOT_APPROVED_AND_VERIFIED=false;
export type PilotMode="mock"|"livekit-build";
export function pilotMode():PilotMode|null{
 if(!process.env.DATABASE_URL?.trim())return null; // independent worker must share real Postgres
 if(process.env.GIVER_LIVE_PILOT_MODE==="mock" && process.env.GIVER_LIVE_PILOT_LOOPBACK==="1" &&
   !process.env.FLY_APP_NAME && !process.env.CURSOR_APP_ID)return "mock";
 if(REAL_PILOT_APPROVED_AND_VERIFIED && process.env.GIVER_LIVE_PILOT_MODE==="livekit-build" &&
    process.env.GIVER_LIVE_BUILD_VERIFIED==="1" && process.env.GIVER_LIVE_NO_AUTO_CREATE_VERIFIED==="1" &&
    process.env.GIVER_LIVE_PRIVACY_NOTICE_VERIFIED==="1")return "livekit-build";
 return null;
}
export function loopbackRequest(request:Request){
 const host=request.headers.get("host")??"";
 return /^(127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/.test(host)
   && !request.headers.has("fly-client-ip")
   && (!request.headers.get("x-forwarded-host") || request.headers.get("x-forwarded-host")===host)
   && (request.headers.get("x-forwarded-for")??"").split(",").map(x=>x.trim()).filter(Boolean)
      .every(x=>["127.0.0.1","::1","::ffff:127.0.0.1"].includes(x));
}
