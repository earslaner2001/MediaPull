import { useLayoutEffect, useRef, useState } from "react";
import AnimatedBeam from "./ui/animated-beam";
import "./pipeline.css";

type Mark = "youtube" | "x" | "tiktok" | "engine" | "premiere" | "effects";

function Icon({ mark }: { mark: Mark }) {
  const paths = {
    youtube: <><rect x="2.5" y="5" width="19" height="14" rx="4" /><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none" /></>,
    x: <><path d="m4 3 12.5 18H20L7.5 3zM19.5 3 13 10.5M10.8 13.2 4 21" /></>,
    tiktok: <path d="M14 3h3c.4 3.2 2 4.7 4 5v3a9 9 0 0 1-4-1.6v6.2a6.2 6.2 0 1 1-7-6.1v3.2a3.1 3.1 0 1 0 4 3z" />,
    engine: <><path d="m3 17 6-10 4 7 4-7h4l-6 10h-4l-2-3.5L7 17z" fill="currentColor" stroke="none" /></>,
    premiere: <><rect x="1.5" y="2" width="21" height="20" rx="3" /><path d="M6 17V7h3a3 3 0 1 1 0 6H6m8 4v-7m0 3c.5-2 2-3 4-3" /></>,
    effects: <><rect x="1.5" y="2" width="21" height="20" rx="3" /><path d="m4.5 16.5 3.7-10 3.7 10m-5.8-3.2h4.2m8.8 2.4c-2.6 2-5.3.4-5.3-2.7 0-3.9 5.3-4.1 5.3-.1h-5.3" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[mark]}</svg>;
}

export default function Pipeline() {
  const panel = useRef<HTMLDivElement>(null);
  const youtube = useRef<HTMLDivElement>(null), x = useRef<HTMLDivElement>(null), tiktok = useRef<HTMLDivElement>(null);
  const engine = useRef<HTMLDivElement>(null), premiere = useRef<HTMLDivElement>(null), effects = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const read = () => setVertical(getComputedStyle(node).getPropertyValue("--mp-flow-axis").trim() === "vertical");
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const inputs = [
    { ref: youtube, name: "YouTube", codec: "VP9 / AV1", mark: "youtube" },
    { ref: x, name: "X / Twitter", codec: "", mark: "x" },
    { ref: tiktok, name: "TikTok", codec: "ByteVC1 / HEVC", mark: "tiktok" },
  ] as const;
  const outputs = [
    { ref: premiere, name: "Adobe Premiere Pro", mark: "premiere" },
    { ref: effects, name: "After Effects", mark: "effects" },
  ] as const;
  const axis = vertical ? "vertical" : "horizontal";
  return (
    <figure className="mp-flow" aria-label="MediaPull processing pipeline">
      <div className="mp-flow__canvas" ref={panel}>
        {inputs.map(({ ref, mark }, i) => <AnimatedBeam key={mark} containerRef={panel} fromRef={ref} toRef={engine} axis={axis} toAnchor={.25 + .25 * i} delay={i * .53} />)}
        {outputs.map(({ ref, mark }, i) => <AnimatedBeam key={mark} containerRef={panel} fromRef={engine} toRef={ref} axis={axis} fromAnchor={.34 + .32 * i} delay={1.4 + i * .65} beamColor="#c5c2c3" />)}
        <div className="mp-flow__stage mp-flow__inputs">
          <div className="mp-flow__label"><span>01</span> Sources</div>
          {inputs.map(({ ref, name, codec, mark }) => <div key={mark} ref={ref} className="mp-flow__node">
            <Icon mark={mark} /><div><strong>{name}</strong>{codec && <small>{codec}</small>}</div>
          </div>)}
        </div>
        <div className="mp-flow__stage mp-flow__process">
          <div className="mp-flow__label"><span>02</span> Processing</div>
          <div className="mp-flow__engine" ref={engine}>
            <div className="mp-flow__chip"><Icon mark="engine" /></div>
            <strong>MediaPull Engine</strong>
            <small>yt-dlp 2026.11<br />+ FFmpeg + Deno</small>
          </div>
        </div>
        <div className="mp-flow__stage mp-flow__outputs">
          <div className="mp-flow__label"><span>03</span> Edit suites</div>
          {outputs.map(({ ref, name, mark }) => <div key={mark} ref={ref} className="mp-flow__node"><Icon mark={mark} /><strong>{name}</strong></div>)}
        </div>
      </div>
      <figcaption className="mp-flow__status"><span aria-hidden="true">✓</span> No More “Source Compression Not Supported”</figcaption>
    </figure>
  );
}
