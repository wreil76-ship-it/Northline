/* Test-only file copied into an isolated Next checkout, never an app route. */
'use client';
import { useEffect, useState } from 'react';
import { GoLiveStudio, type StudioDevices } from '@/components/GoLiveStudio';
import { createLivekitStudioDriver } from '@/lib/go-live-studio-driver';
import type { StudioGateway, StudioIntent } from '@/lib/go-live-studio-contract';
import type { LiveRole } from '@/lib/go-live-policy';
const roomId = 'b0000000-0000-4000-8000-000000000001';
const participantId = 'b0000000-0000-4000-8000-000000000002';
const guestId = 'b0000000-0000-4000-8000-000000000003';
const signal = 'wss://fixture-only.livekit.cloud';
type RecordEvent = { action: string; [name: string]: unknown };
type TestControl = { events: RecordEvent[]; mode: 'normal' | 'slow-grant' | 'slow-preview' | 'denied-preview' | 'bad-url' | 'bad-role' | 'bad-track' | 'bad-claims' | 'slow-connect' | 'connect-failure' | 'leave-failure' | 'preparing' | 'slow-preparing'; release?: () => void; disconnect?: () => void; trackEnd?: () => void };
const control = () => (window as unknown as { studioFixture: TestControl }).studioFixture;
const event = (action: string, other: Record<string, unknown> = {}) => control().events.push({ action, ...other });
function pauseIf(mode: TestControl['mode']) { if (control().mode === mode) return new Promise<void>(resolve => { control().release = resolve; }); return Promise.resolve(); }
function syntheticTracks(camera: boolean, mic: boolean, incoming = false): MediaStream {
  const tracks: MediaStreamTrack[] = [];
  if (camera) {
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 18;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#18422b'; ctx.fillRect(0, 0, 32, 18);
    tracks.push(...canvas.captureStream(1).getVideoTracks());
  }
  if (mic) {
    // An empty destination node is synthetic silence; no source, no device.
    const ctx = new AudioContext(); const t = ctx.createMediaStreamDestination().stream.getAudioTracks()[0]; tracks.push(t);
    t.addEventListener('ended', () => { void ctx.close(); }, { once: true });
    const prior = t.stop.bind(t); t.stop = () => { prior(); void ctx.close().catch(() => undefined); };
  }
  for (const track of tracks) {
    const prior = track.stop.bind(track); track.stop = () => { if (track.readyState !== 'ended') event(incoming ? 'remote-stop' : 'track-stop', { kind: track.kind }); prior(); };
    if (!incoming) control().trackEnd = () => { track.stop(); track.dispatchEvent(new Event('ended')); };
  }
  return new MediaStream(tracks);
}
const devices: StudioDevices = {
  async enumerate() { event('enumerate'); return [{ id: 'fixture-camera', kind: 'videoinput', name: 'Fixture camera' }, { id: 'fixture-mic', kind: 'audioinput', name: 'Fixture microphone' }]; },
  async preview(c) { event('preview', { constraints: c }); await pauseIf('slow-preview'); if (control().mode === 'denied-preview') throw Error('Fixture denied'); return syntheticTracks(!!c.video, !!c.audio, false); },
};
function gatewayFor(role: LiveRole): StudioGateway {
 return {
  async join(intent: StudioIntent) {
   event('join', { intent }); await pauseIf('slow-grant'); await pauseIf('slow-preparing');
   if ((control().mode === 'preparing' || control().mode === 'slow-preparing') && role === 'host') return {state:'preparing',roomId,deadlineAt:new Date(Date.now()+60_000).toISOString()};
   const mode = control().mode, r = mode === 'bad-role' ? (role === 'audience' ? 'host' : 'audience') : role;
   const now = Math.floor(Date.now() / 1000), publisher = r !== 'audience';
   const video: Record<string, unknown> = { room: 'giver-live-'+roomId, roomJoin: true, canPublish: publisher, canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false, roomCreate: false, roomRecord: false, roomAdmin: false };
   if (publisher) video.canPublishSources = ['camera','microphone'];
   if (mode === 'bad-claims') video.canPublishData = true;
   const part = btoa(JSON.stringify({ sub: participantId, exp: now+45, nbf: now, video })).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
   return { roomId, participantId, grantId: crypto.randomUUID(), role: r, signalUrl: mode === 'bad-url' ? 'wss://not-approved.livekit.cloud' : signal, token: `fixture.${part}.signature`, deadlineAt: new Date(Date.now()+60_000).toISOString() };
  },
  async cancelStart(roomId) { event('cancel-start', {roomId}); },
  async leave(ids) { event('leave', { ids }); if (control().mode === 'leave-failure') throw Error('Fixture unavailable'); },
  async approveGuest(r, g) { event('approve', { roomId:r, guestId:g }); },
 };
}
// Fake the SDK's minimal public room interface. No real WebRTC, token signing,
// transport or capture. The actual production adapter drives this fixture.
class FixtureRoom {
 private handlers = new Map<string, (...args: any[])=>void>();
 private incoming = new MediaStream();
 name = 'giver-live-'+roomId;
 localParticipant = { identity: participantId, publishTrack: async (track: MediaStreamTrack, options: unknown) => { event('publish', { kind: track.kind, options }); } };
 constructor(options: unknown) { event('sdk-room', { options }); }
 on(name: string, handler: (...args: any[])=>void) { this.handlers.set(name, handler); return this; }
 removeAllListeners() { this.handlers.clear(); }
 async connect(url: string, _token: string, options: unknown) {
  event('sdk-connect', { url, options }); await pauseIf('slow-connect'); if (control().mode === 'connect-failure') throw Error('Fixture connection failed');
  control().disconnect = () => this.handlers.get('disconnected')?.();
  if (control().mode === 'bad-track') {
   const v = syntheticTracks(true, false, true); this.incoming = v;
   this.handlers.get('trackSubscribed')?.({ kind:'video', mediaStreamTrack:v.getVideoTracks()[0] }, { source:'screen_share', trackSid:'unwanted', setSubscribed:(b:boolean)=>event('subscribe', { b }) });
  } else {
   this.incoming = syntheticTracks(true, true, true);
   for (const track of this.incoming.getTracks()) this.handlers.get('trackSubscribed')?.({ kind:track.kind, mediaStreamTrack:track }, { source:track.kind === 'audio' ? 'microphone':'camera', trackSid:'fixture-'+track.kind, setSubscribed:(b:boolean)=>event('subscribe',{b}) });
  }
 }
 async disconnect() { event('sdk-disconnect'); for (const track of this.incoming.getTracks()) track.stop(); }
}
const driver = createLivekitStudioDriver(async () => {
 event('sdk-load');
 return { Room: FixtureRoom, LogLevel:{silent:5}, setLogLevel:(v:unknown)=>event('sdk-loglevel',{v}), RoomEvent:{Disconnected:'disconnected',Reconnecting:'reconnecting',SignalReconnecting:'signalReconnecting',TrackSubscribed:'trackSubscribed',TrackUnsubscribed:'trackUnsubscribed',TrackUnpublished:'trackUnpublished',ConnectionQualityChanged:'connectionQualityChanged'}, ConnectionQuality:{Lost:'lost'}, Track:{Source:{Microphone:'microphone',Camera:'camera'}} } as unknown as typeof import('livekit-client');
});
export default function FixturePage() {
 const [role, setRole] = useState<LiveRole>('host'); const [mounted, setMounted] = useState(true); const [ready, setReady] = useState(false);
 useEffect(()=>{(window as unknown as {studioFixture:TestControl}).studioFixture={events:[],mode:'normal'};setReady(true);},[]);
 if (!ready) return <p>Fixture loading</p>;
 const common={enabled:true,expectedSignalOrigin:signal,devices,driver,gateway:gateways[role]};
 return <><h1>Local studio fixture</h1><button onClick={()=>setRole('host')}>Fixture host</button><button onClick={()=>setRole('guest')}>Fixture guest</button><button onClick={()=>setRole('audience')}>Fixture audience</button><button onClick={()=>setMounted(v=>!v)}>{mounted?'Unmount fixture':'Mount fixture'}</button>
 {mounted && (role==='host'? <GoLiveStudio key={role} {...common} role="host" guestCandidates={[{accountId:guestId,label:'Fixture guest'}]}/>:<GoLiveStudio key={role} {...common} role={role} roomId={roomId}/>)} </>;
}
const gateways={host:gatewayFor('host'),guest:gatewayFor('guest'),audience:gatewayFor('audience')};
