"use client";

import { useEffect, useRef, useState } from "react";

/** A silent, looping clip. It downloads when it is near and plays only while it is on screen. */
export function Reel({ src, poster, label, width = 1600, height = 900 }: { src: string; poster?: string; label: string; width?: number; height?: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const held = useRef(false);

  useEffect(() => {
    const video = ref.current!;
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saver || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      held.current = true;
      setPaused(true);
    }
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !held.current) video.play().catch(() => setPaused(true));
        else video.pause();
      },
      { threshold: 0.25 },
    );
    watch.observe(video);
    return () => watch.disconnect();
  }, []);

  const toggle = () => {
    held.current = !paused;
    setPaused(!paused);
    if (paused) void ref.current!.play();
    else ref.current!.pause();
  };

  return (
    <div className="reel">
      <video ref={ref} src={src} poster={poster} width={width} height={height} muted loop playsInline preload="none" aria-label={label} />
      <button type="button" className="reel__toggle" onClick={toggle} aria-label={paused ? "Play the clip" : "Pause the clip"}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          {paused ? <path d="M4 2.4v11.2L13.4 8z" fill="currentColor" /> : <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" />}
        </svg>
      </button>
    </div>
  );
}
