import type { StudioGrant } from './go-live-studio-contract';
import { validateStudioGrant } from './go-live-studio-contract';
import type { LiveRole } from './go-live-policy';
export type StudioRemoteMedia = { id: string; kind: 'audio' | 'video'; stream: MediaStream };
export type StudioDriverSession = { close(): void };
export type StudioDriverArgs = {
  grant: StudioGrant; expectedSignalOrigin: string; expectedRole: LiveRole; expectedRoomId: string | null;
  tracks: MediaStreamTrack[]; signal: AbortSignal;
  onRemoteMedia(media: StudioRemoteMedia[]): void; onUnexpectedDisconnect(): void;
};
export type StudioDriver = { connect(args: StudioDriverArgs): Promise<StudioDriverSession> };

/** Official SDK adapter; lazy import only after explicit consent and validated grant. */
export function createLivekitStudioDriver(loadSdk: () => Promise<typeof import('livekit-client')> = () => import('livekit-client')): StudioDriver {
 return {
  async connect(args) {
    const { tracks, signal } = args;
    const fail = () => { for (const track of tracks) track.stop(); throw Error('Connection refused'); };
    const grant = validateStudioGrant(args.grant, args.expectedRole, args.expectedRoomId, args.expectedSignalOrigin);
    if (!grant || signal.aborted || (grant.role === 'audience' && tracks.length > 0) || tracks.length > 2 || tracks.some(t => !['audio', 'video'].includes(t.kind) || t.readyState !== 'live') || new Set(tracks.map(t => t.kind)).size !== tracks.length) return fail();
    let sdk: typeof import('livekit-client');
    try { sdk = await loadSdk(); } catch { return fail(); }
    if (signal.aborted) return fail();
    sdk.setLogLevel(sdk.LogLevel.silent);
    const room = new sdk.Room({
      adaptiveStream: false, dynacast: false, stopLocalTrackOnUnpublish: true,
      disconnectOnPageLeave: true, reconnectPolicy: { nextRetryDelayInMs: () => null },
      dataStream: { maxPayloadByteLength: 1, maxOpenStreamsPerParticipant: 0 },
      publishDefaults: { simulcast: false, backupCodec: false, audioPreset: { maxBitrate: 32000 }, videoEncoding: { maxBitrate: 350000, maxFramerate: 15 } },
    });
    let closed = false;
    const remote = new Map<string, StudioRemoteMedia>();
    const close = () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', close);
      // Stop capture synchronously even if disconnect hangs.
      for (const track of tracks) track.stop();
      remote.clear();
      try { args.onRemoteMedia([]); } finally { room.removeAllListeners(); void room.disconnect(true).catch(() => undefined); }
    };
    const interrupted = () => { if (!closed) { close(); args.onUnexpectedDisconnect(); } };
    room.on(sdk.RoomEvent.Disconnected, interrupted);
    room.on(sdk.RoomEvent.Reconnecting, interrupted);
    room.on(sdk.RoomEvent.SignalReconnecting, interrupted);
    room.on(sdk.RoomEvent.ConnectionQualityChanged, (quality, participant) => { if (participant === room.localParticipant && quality === sdk.ConnectionQuality.Lost) interrupted(); });
    room.on(sdk.RoomEvent.TrackSubscribed, (track, publication) => {
      if (closed) return;
      const kind = track.kind;
      if ((kind !== 'audio' && kind !== 'video') || (kind === 'audio' && publication.source !== sdk.Track.Source.Microphone) || (kind === 'video' && publication.source !== sdk.Track.Source.Camera)) { publication.setSubscribed(false); return; }
      if (!remote.has(publication.trackSid) && [...remote.values()].filter(m => m.kind === kind).length >= 2) { publication.setSubscribed(false); return; }
      remote.set(publication.trackSid, { id: publication.trackSid, kind, stream: new MediaStream([track.mediaStreamTrack]) });
      args.onRemoteMedia([...remote.values()]);
    });
    room.on(sdk.RoomEvent.TrackUnsubscribed, (_track, publication) => { if (remote.delete(publication.trackSid)) args.onRemoteMedia([...remote.values()]); });
    room.on(sdk.RoomEvent.TrackUnpublished, publication => { if (remote.delete(publication.trackSid)) args.onRemoteMedia([...remote.values()]); });
    signal.addEventListener('abort', close, { once: true });
    try {
      // No prepareConnection, publishData, device capture, screen share or rejoin.
      await room.connect(grant.signalUrl, grant.token, { autoSubscribe: true, maxRetries: 0, peerConnectionTimeout: 10000, websocketTimeout: 10000 });
      if (closed || signal.aborted) throw Error('Connection cancelled');
      if (room.name !== `giver-live-${grant.roomId}` || room.localParticipant.identity !== grant.participantId) throw Error('Unexpected connection');
      for (const track of tracks) {
        if (closed || signal.aborted || track.readyState !== 'live') throw Error('Connection cancelled');
        await room.localParticipant.publishTrack(track, track.kind === 'video'
          ? { source: sdk.Track.Source.Camera, simulcast: false, backupCodec: false, videoEncoding: { maxBitrate: 350000, maxFramerate: 15 } }
          : { source: sdk.Track.Source.Microphone, forceStereo: false, red: false, dtx: true, audioPreset: { maxBitrate: 32000 } });
      }
      if (closed || signal.aborted) throw Error('Connection cancelled');
      return { close };
    } catch {
      close(); throw Error('Live connection unavailable');
    } finally {
      if (signal.aborted || closed) void room.disconnect(true).catch(() => undefined);
    }
  },
};
}
export const livekitStudioDriver = createLivekitStudioDriver();
