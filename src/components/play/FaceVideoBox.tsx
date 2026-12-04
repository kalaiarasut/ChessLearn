"use client";

import React, { useEffect, useRef } from "react";
import { Video, VideoOff, Mic, MicOff, User } from "lucide-react";

interface FaceVideoBoxProps {
  stream: MediaStream | null;
  videoEnabled: boolean;
  audioEnabled: boolean;
  name: string;
  mirrored?: boolean;
  isSelf?: boolean;
  testId?: string;
}

export function FaceVideoBox({
  stream,
  videoEnabled,
  audioEnabled,
  name,
  mirrored = false,
  isSelf = false,
  testId,
}: FaceVideoBoxProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && videoEnabled) {
      el.srcObject = stream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream, videoEnabled]);

  const hasLiveVideo = Boolean(stream && videoEnabled && stream.getVideoTracks().length > 0);

  return (
    <div
      data-testid={testId}
      className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden bg-[var(--surface)] border border-[var(--border)] shadow-lg flex items-center justify-center group"
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`w-full h-full object-cover transition-opacity duration-300 ${
          hasLiveVideo ? "opacity-100" : "opacity-0 pointer-events-none"
        } ${mirrored ? "-scale-x-100" : ""}`}
      />

      {!hasLiveVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--surface-alt)] px-2 text-center">
          <div className="w-11 h-11 rounded-full bg-[var(--surface-hover)] border border-[var(--border)] flex items-center justify-center">
            <User className="w-5 h-5 text-[var(--text-secondary)]" />
          </div>
          <span className="text-[11px] font-medium text-[var(--text-muted)]">
            {isSelf ? "Camera Off" : "Video Off"}
          </span>
        </div>
      )}

      {/* Top-right status pills */}
      <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
        <span
          className={`p-1 rounded-full border backdrop-blur-sm ${
            audioEnabled
              ? "bg-emerald-500/80 border-emerald-400/60 text-white"
              : "bg-black/55 border-white/15 text-white/80"
          }`}
          title={audioEnabled ? "Mic On" : "Mic Muted"}
        >
          {audioEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
        </span>
        <span
          className={`p-1 rounded-full border backdrop-blur-sm ${
            videoEnabled
              ? "bg-emerald-500/80 border-emerald-400/60 text-white"
              : "bg-black/55 border-white/15 text-white/80"
          }`}
          title={videoEnabled ? "Camera On" : "Camera Off"}
        >
          {videoEnabled ? <Video className="w-3 h-3" /> : <VideoOff className="w-3 h-3" />}
        </span>
      </div>

      {/* Bottom name bar */}
      <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-between gap-1.5 z-10">
        <span className="text-[11px] font-bold text-white truncate">
          {name}
        </span>
        {audioEnabled && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            LIVE
          </span>
        )}
      </div>
    </div>
  );
}
