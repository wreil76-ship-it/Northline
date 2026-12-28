import Link from 'next/link';
import {unauthorized,forbidden} from 'next/navigation';
import {getSessionFromCookies} from '@/lib/auth';
import {GoLiveHub} from '@/components/GoLiveHub';
import {productionLiveAvailable,productionLiveServiceConfig,validLiveSignal} from '@/lib/go-live-service';
import {LIVE_PILOT,LIVE_ACTIVATION_SUPPORTED,eligibleLiveAccount} from '@/lib/go-live-policy';
export const dynamic='force-dynamic';
export default async function GoLivePreview(){
 const session=await getSessionFromCookies();
 if(!session)unauthorized();
 const u=session.user;
 if(!eligibleLiveAccount({id:u.id,adult:u.age_band==='adult',public:u.visibility==='public',suspended:u.suspended}))forbidden();
 const config=productionLiveServiceConfig(),signal=config?validLiveSignal(config):null;
 if(productionLiveAvailable()&&signal)return <GoLiveHub expectedSignalOrigin={signal}/>;
 return <section className="panel stack" aria-labelledby="go-live-title">
  <div className="topbar spread"><h1 id="go-live-title">🎙️ Go Live</h1><Link href="/">Home</Link></div>
  <p role="status"><strong>Live hosting is not available yet.</strong></p>
  <p>This is a proposed small, adult-only pilot. Approved creators would use their own camera and microphone in their browser and invite one approved guest. Other signed-in adults could choose to watch and participate in moderated text discussion. No microphone or camera is enabled on this page.</p>
  <ul><li>One live room at a time, up to {LIVE_PILOT.roomMinutes} minutes.</li><li>Up to {LIVE_PILOT.listeners} viewers and {LIVE_PILOT.guests} guest.</li><li>No automatic recordings, playback or third-party media retrieval.</li><li>Live audio and video would be transported by LiveKit; its systems would process connection IP/device and media data, potentially outside Canada.</li></ul>
  <p>Live content cannot be pre-reviewed. Report unsafe behaviour using Giv’er’s safety tools; real-time intervention is not guaranteed.</p>
  <button className="primary" disabled={!LIVE_ACTIVATION_SUPPORTED}>Go Live (not available)</button>
  <Link href="/charter">Privacy and Safety Charter</Link>
 </section>;
}
