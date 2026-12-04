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
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--surface-alt)] px-2 text-center pb-7">
          <div className="w-11 h-11 rounded-full bg-[var(--surface-hover)] border border-[var(--border)] flex items-center justify-center">
            <User className="w-5 h-5 text-[var(--text-secondary)]" />
          </div>
          <span className="text-[11px] font-medium text-[var(--text-muted)]">
            {isSelf ? "Camera Off" : "Video Off"}
          </span>
        </div>
      )}

      {/* Top-right status pills following theme */}
      <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
        <span
          className={`p-1 rounded-full border backdrop-blur-sm transition-colors ${
            audioEnabled
              ? "bg-[var(--cta-bg)] border-[var(--border-hover)] text-[var(--cta-text)] shadow-sm"
              : "bg-[var(--surface-alt)]/90 border-[var(--border)] text-[var(--text-muted)]"
          }`}
          title={audioEnabled ? "Mic On" : "Mic Muted"}
        >
          {audioEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
        </span>
        <span
          className={`p-1 rounded-full border backdrop-blur-sm transition-colors ${
            videoEnabled
              ? "bg-[var(--cta-bg)] border-[var(--border-hover)] text-[var(--cta-text)] shadow-sm"
              : "bg-[var(--surface-alt)]/90 border-[var(--border)] text-[var(--text-muted)]"
          }`}
          title={videoEnabled ? "Camera On" : "Camera Off"}
        >
          {videoEnabled ? <Video className="w-3 h-3" /> : <VideoOff className="w-3 h-3" />}
        </span>
      </div>

      {/* Bottom theme-matched name bar */}
      <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 backdrop-blur-md bg-[var(--surface)]/85 border-t border-[var(--border)] flex items-center justify-between gap-1.5 z-10">
        <span className="text-[11px] font-bold text-[var(--text-primary)] truncate">
          {name}
        </span>
      </div>
    </div>
  );
}
