import type {Provider} from "./live-pilot-core";
import type {PilotMode} from "./live-pilot-mode";
import {createLiveKitBuildControl} from "./livekit-build-control";

// The worker has its own transport and durable mock provider. The web side
// never invokes provider mutation methods; only issues a scoped seat token.
export function tokenProvider(mode:PilotMode):Provider{
 if(mode==="mock")return{
  openRoom:async()=>{throw Error("Web admission must not create rooms.");},
  closeRoom:async()=>{throw Error("Web admission must not close rooms.");},
  removeSeat:async()=>{throw Error("Web admission must not remove seats.");},
  opaqueIdentity:(_room,_role,id)=>id,
  issueJoin:()=>({token:"mock-only",url:"mock-only"}),
 };
 const url=process.env.GIVER_LIVEKIT_URL??"";
 if(url!=="wss://giver-live-test-x5tite92.livekit.cloud")throw Error("Pilot project mismatch.");
 return createLiveKitBuildControl({url,key:process.env.GIVER_LIVEKIT_KEY??"",secret:process.env.GIVER_LIVEKIT_SECRET??"",
   identityKey:process.env.GIVER_LIVEKIT_IDENTITY_SECRET??""},
   {plan:"Build",hardCapVerified:true,autoCreateDisabled:true,dedicatedMediaProject:true,noRecordingOrAgents:true},
   async()=>{throw Error("Provider mutations are watchdog-only.");});
}
