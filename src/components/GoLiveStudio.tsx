'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import { isLiveId, normalizeLiveTopic, type LiveRole } from '@/lib/go-live-policy';
import { cleanupGrantIds, preparationIds, validatePreparation, cloudSignalOrigin, studioGateway, validateStudioGrant, type StudioGateway, type StudioGrant, type StudioIntent, type StudioPreparation } from '@/lib/go-live-studio-contract';
import { livekitStudioDriver, type StudioDriver, type StudioDriverSession, type StudioRemoteMedia } from '@/lib/go-live-studio-driver';
import styles from './GoLiveStudio.module.css';

type Device = { id: string; kind: 'audioinput' | 'videoinput'; name: string };
export type StudioDevices = {
  enumerate(): Promise<Device[]>;
  preview(constraints: MediaStreamConstraints): Promise<MediaStream>;
};
const browserDevices: StudioDevices = {
  async enumerate() {
    if (!navigator.mediaDevices?.enumerateDevices) throw Error('Unavailable');
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' || d.kind === 'videoinput').map((d, index) => ({ id: d.deviceId, kind: d.kind as Device['kind'], name: d.label || `${d.kind === 'audioinput' ? 'Microphone' : 'Camera'} ${index + 1}` }));
  },
  preview: constraints => navigator.mediaDevices.getUserMedia(constraints),
};
type CommonProps = {
  enabled: boolean;
  // This value must be supplied by vetted server config, not browser input.
  expectedSignalOrigin: string;
  gateway?: StudioGateway;
  devices?: StudioDevices;
  driver?: StudioDriver;
  onActiveRoom?: (roomId: string | null) => void;
};
export type GoLiveStudioProps = CommonProps & ({ role: 'host'; guestCandidates?: { accountId: string; label: string }[] } | { role: 'guest' | 'audience'; roomId: string });
type Phase = 'idle' | 'previewing' | 'preview' | 'connecting' | 'connected';
const stopStream = (stream: MediaStream | null) => { stream?.getTracks().forEach(track => track.stop()); };
const releaseMedia = (el: HTMLMediaElement | null) => { if (el) { el.pause(); el.srcObject = null; } };

/** For remote playback the element is never given autoplay nor programmatically
 * played. Users explicitly press its browser-native Play control, including
 * audio-only streams. Local preview can render silently after Preview click. */
function RemoteMedia({ media }: { media: StudioRemoteMedia }) {
  const ref = useRef<HTMLMediaElement | null>(null);
  const bind = useCallback((el: HTMLMediaElement | null) => { ref.current = el; }, []);
  useEffect(() => {
    const node = ref.current;
    if (node) { node.autoplay = false; node.pause(); node.srcObject = media.stream; node.pause(); }
    return () => releaseMedia(node);
  }, [media.stream]);
  return media.kind === 'video'
    ? <video ref={bind} controls playsInline preload="none" aria-label="Incoming live video" className={styles.video}/>
    : <audio ref={bind} controls preload="none" aria-label="Incoming live audio" className={styles.audio}/>;
}

/** Reusable studio draft; the production Go Live page does not mount it. The
 * server must authorize and vet all props and APIs. Test injection is a prop
 * at module call sites, never a URL, environment override or runtime query. */
export function GoLiveStudio(props: GoLiveStudioProps) {
  const { enabled, role, expectedSignalOrigin, gateway = studioGateway, devices = browserDevices, driver = livekitStudioDriver, onActiveRoom } = props;
  const expectedRoomId = props.role === 'host' ? null : props.roomId;
  const available = enabled && !!cloudSignalOrigin(expectedSignalOrigin) && (role === 'host' || isLiveId(expectedRoomId));
  const publisher = role !== 'audience';
  const [phase, setPhase] = useState<Phase>('idle');
  const [topic, setTopic] = useState('');
  const [camera, setCamera] = useState(false);
  const [microphone, setMicrophone] = useState(false);
  const [deviceList, setDeviceList] = useState<Device[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [micId, setMicId] = useState('');
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState('');
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<StudioRemoteMedia[]>([]);
  const [guestId, setGuestId] = useState('');
  const [guestBusy, setGuestBusy] = useState(false);
  const [approvedGuest, setApprovedGuest] = useState(false);
  const [preparation, setPreparation] = useState<StudioPreparation | null>(null);
  const phaseRef = useRef<Phase>('idle');
  const stream = useRef<MediaStream | null>(null);
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const grant = useRef<Pick<StudioGrant, 'roomId' | 'grantId'> | null>(null);
  const pending = useRef<StudioPreparation | null>(null);
  const cancelledPreparations = useRef(new Set<string>());
  const live = useRef<StudioDriverSession | null>(null);
  const abort = useRef<AbortController | null>(null);
  const deadline = useRef<ReturnType<typeof setTimeout> | null>(null);
  const epoch = useRef(0), alive = useRef(false);
  const roomCallback = useRef(onActiveRoom);
  roomCallback.current = onActiveRoom;
  // Exactly one leave attempt per returned reservation. Leave failure is not
  // treated as globally stopped: the durable server-side watchdog is required.
  const leaving = useRef(new Set<string>());
  const phaseTo = useCallback((p: Phase) => { phaseRef.current = p; if (alive.current) setPhase(p); }, []);
  const leave = useCallback((ids: Pick<StudioGrant, 'roomId' | 'grantId'>) => {
    const key = `${ids.roomId}:${ids.grantId}`;
    if (leaving.current.has(key)) return;
    leaving.current.add(key);
    void gateway.leave(ids).catch(() => { if (alive.current && role === 'host') setNotice('Your camera and microphone are off. Server stop could not be confirmed; the room controls must reconcile it.'); });
  }, [gateway, role]);
  const cancelStart = useCallback((id: string) => {
    if (cancelledPreparations.current.has(id)) return;
    cancelledPreparations.current.add(id);
    void gateway.cancelStart(id).catch(() => { if (alive.current) setNotice('Your devices are off. Server cancellation could not be confirmed; the room controls must reconcile it.'); });
  }, [gateway]);
  const stop = useCallback((reason = '', showNotice = true) => {
    ++epoch.current;
    if (deadline.current) clearTimeout(deadline.current);
    deadline.current = null;
    const previous = grant.current; grant.current = null;
    const preparing = pending.current; pending.current = null;
    const hadLiveState = !!previous || phaseRef.current === 'connected';
    const prior = stream.current; stream.current = null;
    stopStream(prior); releaseMedia(localVideo.current);
    const controller = abort.current; abort.current = null; controller?.abort();
    const session = live.current; live.current = null; try { session?.close(); } catch { /* local tracks are already stopped; still request server leave */ }
    if (previous) leave(previous);
    else if (preparing) cancelStart(preparing.roomId);
    phaseTo('idle');
    if (hadLiveState) roomCallback.current?.(null);
    if (alive.current) {
      setPreviewStream(null); setRemote([]); setConsent(false); setCamera(false); setMicrophone(false);
      setGuestBusy(false); setApprovedGuest(false); setGuestId(''); setPreparation(null);
      if (showNotice) setNotice(reason);
    }
  }, [leave, cancelStart, phaseTo]);
  useEffect(() => {
    alive.current = true;
    const onHidden = () => { if (document.hidden && (phaseRef.current !== 'idle' || pending.current)) stop('Live controls closed when the page was hidden.'); };
    const onPageHide = () => stop('', false);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => { alive.current = false; stop('', false); document.removeEventListener('visibilitychange', onHidden); window.removeEventListener('pagehide', onPageHide); };
  }, [stop]);
  useEffect(() => { if (!available) stop('', false); }, [available, stop]);
  useEffect(() => {
    // Changing the server-authored room/role/origin cannot retain a previous connection.
    return () => stop('', false);
  }, [role, expectedRoomId, expectedSignalOrigin, stop]);
  useEffect(() => {
    const node = localVideo.current;
    if (node && previewStream) { node.muted = true; node.srcObject = new MediaStream(previewStream.getVideoTracks()); }
    return () => releaseMedia(node);
  }, [previewStream]);

  const enumerate = async () => {
    if (!available || !publisher || phaseRef.current !== 'idle') return;
    const current = epoch.current;
    try { const list = await devices.enumerate(); if (alive.current && current === epoch.current) setDeviceList(list); }
    catch { if (alive.current && current === epoch.current) setNotice('Device list unavailable. You can still choose the browser’s default device.'); }
  };
  const preview = async () => {
    if (!available || !publisher || phaseRef.current !== 'idle' || (!camera && !microphone) || document.hidden) return;
    const current = ++epoch.current;
    phaseTo('previewing'); setNotice(''); setConsent(false);
    let captured: MediaStream | null = null;
    try {
      captured = await devices.preview({
        video: camera ? { width: { ideal: 640, max: 640 }, height: { ideal: 360, max: 360 }, frameRate: { ideal: 15, max: 15 }, ...(cameraId ? { deviceId: { exact: cameraId } } : {}) } : false,
        audio: microphone ? { channelCount: { ideal: 1, max: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(micId ? { deviceId: { exact: micId } } : {}) } : false,
      });
      if (!alive.current || current !== epoch.current || document.hidden) { stopStream(captured); if (alive.current && current === epoch.current) stop('Live controls closed when the page was hidden.'); return; }
      const tracks = captured.getTracks();
      if (captured.getVideoTracks().length !== Number(camera) || captured.getAudioTracks().length !== Number(microphone) || tracks.length !== Number(camera) + Number(microphone) || tracks.some(t => t.readyState !== 'live')) throw Error('Unexpected capture');
      stream.current = captured;
      for (const track of tracks) track.addEventListener('ended', () => { if (stream.current === captured) stop('A selected device stopped. Choose preview again to continue.'); }, { once: true });
      setPreviewStream(captured); phaseTo('preview');
    } catch {
      stopStream(captured);
      if (alive.current && current === epoch.current) stop('Camera or microphone permission was denied or the device is unavailable. Nothing was sent.');
    }
  };
  const start = async () => {
    const wantedTopic = role === 'host' ? normalizeLiveTopic(topic) : null;
    const preparing = role === 'host' ? pending.current : null;
    const joinRoom = preparing?.roomId ?? expectedRoomId;
    if (!available || !consent || document.hidden || (role === 'host' && !preparing && !wantedTopic) || (publisher ? phaseRef.current !== 'preview' || !stream.current : phaseRef.current !== 'idle')) return;
    const current = ++epoch.current;
    const currentTracks = publisher ? stream.current!.getTracks() : [];
    if (currentTracks.some(t => t.readyState !== 'live')) { stop('Selected devices stopped.'); return; }
    const controller = new AbortController(); abort.current = controller;
    phaseTo('connecting'); setNotice('');
    try {
      const intent: StudioIntent = role === 'host' && !preparing ? { action: 'start', topic: wantedTopic!, consent: true } : { action: 'join', roomId: joinRoom!, consent: true };
      // Do not abort the reservation request: a late response may have created
      // a reservation, and the identifiers are required to release it.
      const response = await gateway.join(intent);
      const ids = cleanupGrantIds(response);
      const prepId = role === 'host' ? preparationIds(response) : null;
      if (!alive.current || current !== epoch.current || document.hidden) { if (ids) leave(ids); else if (prepId) cancelStart(prepId); if (alive.current && current === epoch.current) stop('Live controls closed when the page was hidden.'); return; }
      const prepared = role === 'host' ? validatePreparation(response, joinRoom) : null;
      if (prepared) {
        if (deadline.current) clearTimeout(deadline.current);
        pending.current = prepared;
        deadline.current = setTimeout(() => { if (pending.current?.roomId === prepared.roomId) stop('Live preparation expired.'); }, Date.parse(prepared.deadlineAt) - Date.now());
        // Never leave a camera or microphone running while the independent
        // worker prepares the room. A host must explicitly preview again.
        const prior = stream.current; stream.current = null; stopStream(prior); releaseMedia(localVideo.current);
        setPreviewStream(null); setConsent(false); setRemote([]); abort.current = null; controller.abort();
        setPreparation(prepared); phaseTo('idle'); setNotice('Room preparation requested. Devices are off. Preview again, then Continue when ready. No automatic connection.');
        return;
      }
      if (prepId) cancelStart(prepId);
      if (ids) grant.current = ids;
      const verified = validateStudioGrant(response, role, joinRoom, expectedSignalOrigin);
      if (!verified) throw Error('Grant rejected');
      const milliseconds = Date.parse(verified.deadlineAt) - Date.now();
      if (milliseconds <= 0) throw Error('Expired');
      if (deadline.current) clearTimeout(deadline.current);
      pending.current = null; setPreparation(null);
      deadline.current = setTimeout(() => { if (current === epoch.current) stop('Live room time is over.'); }, milliseconds);
      const connection = await driver.connect({ grant: verified, expectedRole: role, expectedRoomId: joinRoom, expectedSignalOrigin, tracks: currentTracks, signal: controller.signal,
        onRemoteMedia: media => { if (alive.current && current === epoch.current) setRemote(media); },
        onUnexpectedDisconnect: () => { if (alive.current && current === epoch.current) stop('Live connection ended. Choose Start or Watch again if available.'); },
      });
      if (!alive.current || current !== epoch.current || document.hidden) { try { connection.close(); } catch { /* request server leave regardless */ } if (ids) leave(ids); if (alive.current && current === epoch.current) stop('Live controls closed when the page was hidden.'); return; }
      live.current = connection; phaseTo('connected'); roomCallback.current?.(verified.roomId);
    } catch { if (alive.current && current === epoch.current) stop('Could not connect to the live room. No automatic retry was started.'); }
  };
  const approve = async () => {
    const active = grant.current;
    if (!available || role !== 'host' || phaseRef.current !== 'connected' || !active || guestBusy || approvedGuest || !isLiveId(guestId) || !props.guestCandidates?.some(c => c.accountId === guestId)) return;
    const current = epoch.current; setGuestBusy(true);
    try {
      await gateway.approveGuest(active.roomId, guestId);
      if (alive.current && current === epoch.current) { setApprovedGuest(true); setNotice('Guest approval requested. Giv’er confirms eligibility before they connect.'); }
    } catch { if (alive.current && current === epoch.current) setNotice('Guest approval unavailable.'); }
    finally { if (alive.current && current === epoch.current) setGuestBusy(false); }
  };
  const busy = phase === 'previewing' || phase === 'connecting';
  const preJoin = phase === 'idle' || phase === 'preview';
  const canStart = consent && (role === 'host' ? !!preparation || !!normalizeLiveTopic(topic) : true) && (publisher ? phase === 'preview' : phase === 'idle');
  if (!available) return <section className="panel stack" aria-label="Go Live studio"><p role="status">Live hosting is not available yet.</p></section>;
  return <section className={`panel stack ${styles.studio}`} aria-label={role === 'host' ? 'Host studio' : role === 'guest' ? 'Guest studio' : 'Watch live'}>
    <h2>{role === 'host' ? 'Your live studio' : role === 'guest' ? 'Join as guest' : 'Watch live'}</h2>
    {role === 'host' && <label className={styles.field}>Room topic <input value={topic} maxLength={80} disabled={!preJoin || !!preparation} onChange={e => setTopic(e.target.value)}/></label>}
    {preparation && <><p role="status">A room is being prepared. Continue manually when ready.</p><button type="button" className="ghost" onClick={() => stop('Preparation cancelled. Devices are off.')}>Cancel preparation</button></>}
    {publisher && <>
      <p className="small muted">Camera and microphone are off until you choose a device and request a private preview. The preview stays on this device; it does not create a room.</p>
      <fieldset disabled={phase !== 'idle'} className={styles.fieldset}>
        <legend>Devices to preview</legend>
        <label><input type="checkbox" checked={camera} onChange={e => { setCamera(e.target.checked); setConsent(false); }}/> Camera</label>
        <label><input type="checkbox" checked={microphone} onChange={e => { setMicrophone(e.target.checked); setConsent(false); }}/> Microphone</label>
        <button type="button" className="ghost" onClick={() => void enumerate()}>List devices</button>
        {camera && <label className={styles.field}>Camera device <select aria-label="Camera device" value={cameraId} onChange={e => setCameraId(e.target.value)}><option value="">Browser default</option>{deviceList.filter(d => d.kind === 'videoinput' && d.id).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        {microphone && <label className={styles.field}>Microphone device <select aria-label="Microphone device" value={micId} onChange={e => setMicId(e.target.value)}><option value="">Browser default</option>{deviceList.filter(d => d.kind === 'audioinput' && d.id).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
      </fieldset>
      {phase === 'idle' && <button type="button" className="ghost" disabled={!camera && !microphone} onClick={() => void preview()}>Preview selected devices</button>}
      {previewStream && <div className={styles.preview}>
        {previewStream.getVideoTracks().length > 0 && <video ref={localVideo} autoPlay muted playsInline className={styles.video} aria-label="Private camera preview"/>}
        {phase === 'preview' && <p role="status">Private preview. Not live.</p>}
        {phase === 'connected' && <p role="status">Your selected devices are publishing live.</p>}
      </div>}
      {phase === 'preview' && <button type="button" className="ghost" onClick={() => stop(preparation ? 'Preparation cancelled. Devices are off.' : 'Preview stopped. Devices are off.')}>{preparation ? 'Stop preview and cancel preparation' : 'Stop preview'}</button>}
    </>}
    {preJoin && (!publisher || phase === 'preview') && <>
      <p className="small muted">LiveKit transports live media and receives your network/device connection information, potentially outside Canada. Live streams are not pre-reviewed. {publisher ? 'Your selected camera or microphone will be shared with the room after Start.' : 'Watching never accesses your camera or microphone. Press Play on incoming media to hear or see it.'}</p>
      <label className={styles.consent}><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/> I consent to {publisher ? 'share my selected devices live and connect to LiveKit.' : 'connect to LiveKit and watch this room.'}</label>
      <button type="button" className="primary" disabled={!canStart} onClick={() => void start()}>{role === 'host' ? (preparation ? 'Continue to live' : 'Start live') : role === 'guest' ? 'Join live as guest' : 'Watch now'}</button>
    </>}
    {busy && <><p role="status">{phase === 'previewing' ? 'Waiting for device permission…' : 'Connecting to live room…'}</p><button type="button" className="ghost" onClick={() => stop('Cancelled. Devices are off.')}>Cancel</button></>}
    {phase === 'connected' && <>
      <p role="status">Connected {publisher ? 'to live studio' : 'as a viewer'}.</p>
      {remote.length > 0 ? <div className={styles.remote}>{remote.map(m => <RemoteMedia key={m.id} media={m}/>)}</div> : <p className="small muted">Waiting for incoming live media.</p>}
      {role === 'host' && props.guestCandidates?.length ? <fieldset className={styles.fieldset} disabled={guestBusy || approvedGuest}><legend>Guest speaker (one maximum)</legend><label className={styles.field}>Select eligible guest <select aria-label="Select eligible guest" value={guestId} onChange={e => setGuestId(e.target.value)}><option value="">Choose guest</option>{props.guestCandidates.filter(c => isLiveId(c.accountId)).map(c => <option key={c.accountId} value={c.accountId}>{c.label}</option>)}</select></label><button type="button" className="ghost" disabled={!guestId} onClick={() => void approve()}>Approve guest</button></fieldset> : null}
      <button type="button" className="primary" onClick={() => stop(role === 'host' ? 'Your devices are off. Stop requested.' : 'You left the live room.')}>{role === 'host' ? 'Stop live' : 'Leave live'}</button>
    </>}
    {notice && <p role="status" className="small muted">{notice}</p>}
  </section>;
}
