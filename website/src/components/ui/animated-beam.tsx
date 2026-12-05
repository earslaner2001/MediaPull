import { useId, useEffect, useRef, useState, type RefObject } from "react";
import { motion, useReducedMotion } from "framer-motion";

type ElementRef = RefObject<HTMLElement | null>;

export interface AnimatedBeamProps {
  containerRef: ElementRef;
  fromRef: ElementRef;
  toRef: ElementRef;
  /** Auto chooses the dominant axis between the two centers. */
  axis?: "horizontal" | "vertical" | "auto";
  /** Anchor positions along each facing edge, as fractions from 0 to 1. */
  fromAnchor?: number;
  toAnchor?: number;
  duration?: number;
  delay?: number;
  pathColor?: string;
  beamColor?: string;
}

export function AnimatedBeam({
  containerRef, fromRef, toRef, axis = "auto", fromAnchor = 0.5, toAnchor = 0.5,
  duration = 3.2, delay = 0, pathColor = "#424248", beamColor = "#cf7774",
}: AnimatedBeamProps) {
  const reduced = useReducedMotion();
  const overlay = useRef<SVGSVGElement>(null);
  const gradient = useId().replace(/:/g, "");
  const [geometry, setGeometry] = useState({ d: "", x1: 0, x2: 0, y1: 0, y2: 0 });

  // Sibling nodes and the containing panel must all have attached their refs.
  useEffect(() => {
    const root = containerRef.current, a = fromRef.current, b = toRef.current;
    const svg = overlay.current;
    if (!root || !a || !b || !svg) return;
    let frame = 0;
    const measure = () => {
      const box = svg.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const start = a.getBoundingClientRect(), end = b.getBoundingClientRect();
      const dx = end.left + end.width / 2 - start.left - start.width / 2;
      const dy = end.top + end.height / 2 - start.top - start.height / 2;
      const horizontal = axis === "auto" ? Math.abs(dx) >= Math.abs(dy) : axis === "horizontal";
      const sx = svg.clientWidth / box.width, sy = svg.clientHeight / box.height;
      const x1 = ((horizontal ? (dx >= 0 ? start.right : start.left) : start.left + start.width * fromAnchor) - box.left) * sx;
      const x2 = ((horizontal ? (dx >= 0 ? end.left : end.right) : end.left + end.width * toAnchor) - box.left) * sx;
      const y1 = ((horizontal ? start.top + start.height * fromAnchor : dy >= 0 ? start.bottom : start.top) - box.top) * sy;
      const y2 = ((horizontal ? end.top + end.height * toAnchor : dy >= 0 ? end.top : end.bottom) - box.top) * sy;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const d = `M${x1},${y1} C${horizontal ? `${mx},${y1} ${mx},${y2}` : `${x1},${my} ${x2},${my}`} ${x2},${y2}`;
      setGeometry(old => old.d === d ? old : { d, x1, x2, y1, y2 });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    [root, a, b].forEach(el => observer.observe(el));
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [containerRef, fromRef, toRef, fromAnchor, toAnchor, axis]);

  const { d, x1, x2, y1, y2 } = geometry;
  const dx = x2 - x1, dy = y2 - y1;
  return (
    <svg ref={overlay} aria-hidden="true" focusable="false" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
      {d && <>
        <path d={d} stroke={pathColor} strokeWidth="1" fill="none" />
        {!reduced && <>
          <defs>
            <motion.linearGradient id={gradient} gradientUnits="userSpaceOnUse"
              initial={{ x1: x1 - dx * .28, y1: y1 - dy * .28, x2: x1, y2: y1 }}
              animate={{ x1: [x1 - dx * .28, x2], y1: [y1 - dy * .28, y2], x2: [x1, x2 + dx * .28], y2: [y1, y2 + dy * .28] }}
              transition={{ duration, delay, repeat: Infinity, ease: "linear", repeatDelay: .7 }}>
              <stop stopColor={beamColor} stopOpacity="0" />
              <stop offset=".83" stopColor={beamColor} />
              <stop offset="1" stopColor={beamColor} stopOpacity="0" />
            </motion.linearGradient>
          </defs>
          <path d={d} stroke={`url(#${gradient})`} strokeWidth="1.5" fill="none" />
        </>}
      </>}
    </svg>
  );
}

export default AnimatedBeam;
