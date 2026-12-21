"use client";

import {
  useCallback,
  useId,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

/*
 * The toast's and the question's glass bend the page a little at their
 * edges, in Chrome and Edge only. An SVG filter does it: it moves the pixels
 * behind the glass by the amounts in a small picture, the map. Every other
 * browser keeps the plain blur in globals.css, and so does glass of another
 * size, e.g. on a phone, because the map only fits one size.
 */

/** The size of the glass, its corners, and how far in from the edge it bends */
export interface LensShape {
  width: number;
  height: number;
  radius: number;
  rim: number;
}

/** Red and green say how far to move each pixel sideways and up or down */
function makeLens(
  w: number,
  h: number,
  radius: number,
  rim: number,
): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(w, h);
  // How far a point is inside the rounded edge
  const depth = (x: number, y: number) => {
    const qx = Math.abs(x - w / 2) - (w / 2 - radius);
    const qy = Math.abs(y - h / 2) - (h / 2 - radius);
    return (
      radius -
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) -
      Math.min(Math.max(qx, qy), 0)
    );
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const i = (y * w + x) * 4;
      const t = Math.max(0, 1 - Math.max(0, depth(px, py)) / rim);
      const gx = depth(px + 1, py) - depth(px - 1, py);
      const gy = depth(px, py + 1) - depth(px, py - 1);
      const length = Math.hypot(gx, gy) || 1;
      const pull = t * t * 127;
      image.data[i] = 128 + (gx / length) * pull;
      image.data[i + 1] = 128 + (gy / length) * pull;
      image.data[i + 2] = 128;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/** Chrome, Edge and other browsers built on Chromium */
function isChromium(): boolean {
  const { userAgentData } = navigator as Navigator & {
    userAgentData?: { brands: { brand: string }[] };
  };
  return (
    userAgentData?.brands.some(({ brand }) => brand === "Chromium") ?? false
  );
}

// Each map is drawn once per visit
const maps = new Map<string, string | null>();
function lensMap(shape: LensShape): string | null {
  const key = [shape.width, shape.height, shape.radius, shape.rim].join(" ");
  let map = maps.get(key);
  if (map === undefined) {
    map = isChromium()
      ? makeLens(shape.width, shape.height, shape.radius, shape.rim)
      : null;
    maps.set(key, map);
  }
  return map;
}

const subscribe = () => () => {};

/**
 * `filters` go on the page and stay there, so the map is ready before the
 * glass appears. `glass` goes on the element with the backdrop-filter:
 * [data-lens] in globals.css then uses --lens, or --soft-lens, which also
 * blurs the page first.
 */
export function useGlassLens(shape: LensShape) {
  const id = useId();
  const { width, height } = shape;
  // Null on the server and in browsers without the effect
  const map = useSyncExternalStore(
    subscribe,
    () => lensMap(shape),
    () => null,
  );
  const [fits, setFits] = useState(false);
  const watchSize = useCallback(
    (glass: HTMLElement | null) => {
      if (!glass) return;
      const observer = new ResizeObserver(() =>
        setFits(glass.offsetWidth === width && glass.offsetHeight === height),
      );
      observer.observe(glass);
      return () => observer.disconnect();
    },
    [width, height],
  );

  const region = { x: 0, y: 0, width, height };
  const filter = (name: string, soft: boolean) => (
    <filter
      id={name}
      filterUnits="userSpaceOnUse"
      colorInterpolationFilters="sRGB"
      {...region}
    >
      <feImage href={map ?? undefined} {...region} result="map" />
      {soft && (
        <feGaussianBlur in="SourceGraphic" stdDeviation={3} result="page" />
      )}
      <feDisplacementMap
        in={soft ? "page" : "SourceGraphic"}
        in2="map"
        scale={44}
        xChannelSelector="R"
        yChannelSelector="G"
      />
    </filter>
  );

  return {
    filters: map && (
      <svg aria-hidden="true" width={0} height={0} className="absolute">
        {filter(id, false)}
        {filter(`${id}soft`, true)}
      </svg>
    ),
    glass: {
      ref: watchSize,
      "data-lens": map && fits ? "" : undefined,
      style: {
        "--lens": `url(#${id})`,
        "--soft-lens": `url(#${id}soft)`,
      } as CSSProperties,
    },
  };
}
