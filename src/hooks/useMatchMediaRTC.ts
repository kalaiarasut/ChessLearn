"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { toast } from "sonner";

export interface PeerMediaState {
  video: boolean;
  audio: boolean;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

interface UseMatchMediaRTCArgs {
  matchId: string | null;
  userId: string | null;
  opponentId: string | null;
  active: boolean;
}

/**
 * Manages optional P2P WebRTC face video and microphone audio over a dedicated
 * Supabase Realtime signaling channel (`rtc:<matchId>`). Both local tracks
 * start disabled (`false`) and can be toggled independently at any time.
 */
export function useMatchMediaRTC({
  matchId,
  userId,
  opponentId,
  active,
}: UseMatchMediaRTCArgs) {
  const [isVideoOn, setIsVideoOn] = useState(false);
  const [isAudioOn, setIsAudioOn] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [opponentMedia, setOpponentMedia] = useState<PeerMediaState>({
    video: false,
    audio: false,
  });
  const [rtcConnectionState, setRtcConnectionState] = useState<string>("idle");

  const supabase = createSupabaseBrowserClient();

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioTrackRef = useRef<MediaStreamTrack | null>(null);
  const videoSenderRef = useRef<RTCRtpSender | null>(null);
  const audioSenderRef = useRef<RTCRtpSender | null>(null);
  const remoteMediaStreamRef = useRef<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const isSettingRemoteAnswerPendingRef = useRef(false);

  const isVideoOnRef = useRef(isVideoOn);
  const isAudioOnRef = useRef(isAudioOn);
  isVideoOnRef.current = isVideoOn;
  isAudioOnRef.current = isAudioOn;

  const userIdRef = useRef(userId);
  const opponentIdRef = useRef(opponentId);
  userIdRef.current = userId;
  opponentIdRef.current = opponentId;

  const syncLocalMediaStreamState = useCallback(() => {
    const tracks: MediaStreamTrack[] = [];
    if (videoTrackRef.current && videoTrackRef.current.readyState === "live") {
      tracks.push(videoTrackRef.current);
    }
    if (audioTrackRef.current && audioTrackRef.current.readyState === "live") {
      tracks.push(audioTrackRef.current);
    }
    setLocalStream(tracks.length > 0 ? new MediaStream(tracks) : null);
    return tracks;
  }, []);

  const broadcastMediaState = useCallback((video: boolean, audio: boolean) => {
    const ch = channelRef.current;
    if (!ch || ch.state !== "joined" || !userIdRef.current) return;
    ch
      .send({
        type: "broadcast",
        event: "rtc_state",
        payload: {
          senderId: userIdRef.current,
          video,
          audio,
        },
      })
      .catch(() => {});
  }, []);

  const cleanupPeerAndTracks = useCallback(() => {
    if (videoTrackRef.current) {
      videoTrackRef.current.stop();
      videoTrackRef.current = null;
    }
    if (audioTrackRef.current) {
      audioTrackRef.current.stop();
      audioTrackRef.current = null;
    }
    videoSenderRef.current = null;
    audioSenderRef.current = null;
    pendingCandidatesRef.current = [];
    makingOfferRef.current = false;
    ignoreOfferRef.current = false;
    isSettingRemoteAnswerPendingRef.current = false;

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.onnegotiationneeded = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteMediaStreamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setIsVideoOn(false);
    setIsAudioOn(false);
    setOpponentMedia({ video: false, audio: false });
    setRtcConnectionState("idle");
  }, []);

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;

    if (!remoteMediaStreamRef.current) {
      remoteMediaStreamRef.current = new MediaStream();
    }

    pc.onicecandidate = (event) => {
      const ch = channelRef.current;
      if (event.candidate && ch && ch.state === "joined" && userIdRef.current) {
        ch
          .send({
            type: "broadcast",
            event: "rtc_signal",
            payload: {
              senderId: userIdRef.current,
              candidate: event.candidate.toJSON(),
            },
          })
          .catch(() => {});
      }
    };

    pc.onnegotiationneeded = async () => {
      const ch = channelRef.current;
      if (!ch || ch.state !== "joined" || !userIdRef.current) return;
      try {
        makingOfferRef.current = true;
        await pc.setLocalDescription();
        await ch.send({
          type: "broadcast",
          event: "rtc_signal",
          payload: {
            senderId: userIdRef.current,
            description: pc.localDescription,
          },
        });
      } catch (err) {
        console.warn("WebRTC negotiation failed:", err);
      } finally {
        makingOfferRef.current = false;
      }
    };

    pc.ontrack = (event) => {
      const targetStream = remoteMediaStreamRef.current ?? new MediaStream();
      remoteMediaStreamRef.current = targetStream;

      const existingIds = new Set(targetStream.getTracks().map((t) => t.id));
      const incomingTracks =
        event.streams && event.streams[0]
          ? event.streams[0].getTracks()
          : [event.track];

      for (const track of incomingTracks) {
        if (!existingIds.has(track.id)) {
          targetStream.addTrack(track);
        }
      }
      // Clone wrapper MediaStream so React video/audio srcObject effects detect new tracks
      setRemoteStream(new MediaStream(targetStream.getTracks()));
    };

    pc.onconnectionstatechange = () => {
      setRtcConnectionState(pc.connectionState);
      if (pc.connectionState === "failed") {
        pc.restartIce();
      }
    };

    // Attach any already-active local tracks to the newly created peer connection
    const activeStream = new MediaStream(syncLocalMediaStreamState());
    if (videoTrackRef.current && videoTrackRef.current.readyState === "live" && !videoSenderRef.current) {
      videoSenderRef.current = pc.addTrack(videoTrackRef.current, activeStream);
    }
    if (audioTrackRef.current && audioTrackRef.current.readyState === "live" && !audioSenderRef.current) {
      audioSenderRef.current = pc.addTrack(audioTrackRef.current, activeStream);
    }

    return pc;
  }, [syncLocalMediaStreamState]);

  useEffect(() => {
    if (!matchId || !userId || !active) {
      cleanupPeerAndTracks();
      return;
    }

    const channel = supabase.channel(`rtc:${matchId}`, {
      config: {
        broadcast: { self: false },
      },
    });
    channelRef.current = channel;

    channel
      .on("broadcast", { event: "rtc_hello" }, async ({ payload }: any) => {
        if (!payload?.senderId || payload.senderId === userIdRef.current) return;
        // Share current local media state with newly arrived peer
        if (isVideoOnRef.current || isAudioOnRef.current) {
          broadcastMediaState(isVideoOnRef.current, isAudioOnRef.current);
          const pc = ensurePeerConnection();
          if (pc.signalingState === "stable" && (videoSenderRef.current || audioSenderRef.current)) {
            try {
              makingOfferRef.current = true;
              const offer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(offer);
              await channel.send({
                type: "broadcast",
                event: "rtc_signal",
                payload: {
                  senderId: userIdRef.current,
                  description: pc.localDescription,
                },
              });
            } catch {
              // ignore transient offer error
            } finally {
              makingOfferRef.current = false;
            }
          }
        }
      })
      .on("broadcast", { event: "rtc_state" }, ({ payload }: any) => {
        if (!payload?.senderId || payload.senderId === userIdRef.current) return;
        setOpponentMedia({
          video: Boolean(payload.video),
          audio: Boolean(payload.audio),
        });
      })
      .on("broadcast", { event: "rtc_signal" }, async ({ payload }: any) => {
        if (!payload?.senderId || payload.senderId === userIdRef.current) return;

        const pc = ensurePeerConnection();
        const myId = userIdRef.current ?? "";
        const peerId = opponentIdRef.current ?? payload.senderId ?? "";
        const isPolite = myId > peerId;

        try {
          if (payload.description) {
            const description = payload.description as RTCSessionDescriptionInit;
            const readyForOffer =
              !makingOfferRef.current &&
              (pc.signalingState === "stable" || isSettingRemoteAnswerPendingRef.current);
            const offerCollision = description.type === "offer" && !readyForOffer;

            ignoreOfferRef.current = !isPolite && offerCollision;
            if (ignoreOfferRef.current) {
              return;
            }

            isSettingRemoteAnswerPendingRef.current = description.type === "answer";
            await pc.setRemoteDescription(description);
            isSettingRemoteAnswerPendingRef.current = false;

            if (pendingCandidatesRef.current.length > 0) {
              const queued = [...pendingCandidatesRef.current];
              pendingCandidatesRef.current = [];
              for (const c of queued) {
                await pc.addIceCandidate(c).catch(() => {});
              }
            }

            if (description.type === "offer") {
              await pc.setLocalDescription();
              await channel.send({
                type: "broadcast",
                event: "rtc_signal",
                payload: {
                  senderId: userIdRef.current,
                  description: pc.localDescription,
                },
              });
            }
          } else if (payload.candidate) {
            if (!pc.remoteDescription) {
              pendingCandidatesRef.current.push(payload.candidate);
              return;
            }
            try {
              await pc.addIceCandidate(payload.candidate);
            } catch (err) {
              if (!ignoreOfferRef.current) {
                console.warn("ICE candidate error:", err);
              }
            }
          }
        } catch (err) {
          console.warn("WebRTC signaling error:", err);
        }
      })
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED" && userIdRef.current) {
          channel
            .send({
              type: "broadcast",
              event: "rtc_hello",
              payload: { senderId: userIdRef.current },
            })
            .catch(() => {});
        }
      });

    return () => {
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
      supabase.removeChannel(channel);
      cleanupPeerAndTracks();
    };
  }, [matchId, userId, active, supabase, ensurePeerConnection, broadcastMediaState, cleanupPeerAndTracks]);

  const toggleVideo = useCallback(async () => {
    if (!active) return;

    if (isVideoOnRef.current) {
      if (videoTrackRef.current) {
        videoTrackRef.current.stop();
        videoTrackRef.current = null;
      }
      if (videoSenderRef.current) {
        await videoSenderRef.current.replaceTrack(null).catch(() => {});
      }
      syncLocalMediaStreamState();
      setIsVideoOn(false);
      broadcastMediaState(false, isAudioOnRef.current);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Camera is not supported in this browser");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: "user",
        },
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      if (!track) {
        toast.error("No camera device found");
        return;
      }
      videoTrackRef.current = track;
      track.onended = () => {
        videoTrackRef.current = null;
        syncLocalMediaStreamState();
        setIsVideoOn(false);
        broadcastMediaState(false, isAudioOnRef.current);
      };

      const tracks = syncLocalMediaStreamState();
      const outgoingStream = new MediaStream(tracks);
      const pc = ensurePeerConnection();
      if (videoSenderRef.current) {
        await videoSenderRef.current.replaceTrack(track);
      } else {
        videoSenderRef.current = pc.addTrack(track, outgoingStream);
      }

      setIsVideoOn(true);
      broadcastMediaState(true, isAudioOnRef.current);
    } catch {
      toast.error("Camera access denied or unavailable");
    }
  }, [active, broadcastMediaState, ensurePeerConnection, syncLocalMediaStreamState]);

  const toggleAudio = useCallback(async () => {
    if (!active) return;

    if (isAudioOnRef.current) {
      if (audioTrackRef.current) {
        audioTrackRef.current.stop();
        audioTrackRef.current = null;
      }
      if (audioSenderRef.current) {
        await audioSenderRef.current.replaceTrack(null).catch(() => {});
      }
      syncLocalMediaStreamState();
      setIsAudioOn(false);
      broadcastMediaState(isVideoOnRef.current, false);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Microphone is not supported in this browser");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      const track = stream.getAudioTracks()[0];
      if (!track) {
        toast.error("No microphone device found");
        return;
      }
      audioTrackRef.current = track;
      track.onended = () => {
        audioTrackRef.current = null;
        syncLocalMediaStreamState();
        setIsAudioOn(false);
        broadcastMediaState(isVideoOnRef.current, false);
      };

      const tracks = syncLocalMediaStreamState();
      const outgoingStream = new MediaStream(tracks);
      const pc = ensurePeerConnection();
      if (audioSenderRef.current) {
        await audioSenderRef.current.replaceTrack(track);
      } else {
        audioSenderRef.current = pc.addTrack(track, outgoingStream);
      }

      setIsAudioOn(true);
      broadcastMediaState(isVideoOnRef.current, true);
    } catch {
      toast.error("Microphone access denied or unavailable");
    }
  }, [active, broadcastMediaState, ensurePeerConnection, syncLocalMediaStreamState]);

  return {
    isVideoOn,
    isAudioOn,
    localStream,
    remoteStream,
    opponentMedia,
    rtcConnectionState,
    toggleVideo,
    toggleAudio,
  };
}
