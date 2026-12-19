// A stamp's preview in the gallery and the Stamps Palette (M16-14, D-98, plan
// §14): drawn by the Render worker from the same layout code that writes the
// stamp into the file (`stampPreview`), with today's live values and each
// blank shown by its name. Drawn only once its tile is on screen, and kept for
// the session (a small PNG per stamp), so a set opens at once the second time.
import { useEffect, useRef, useState } from 'react';
import { recordError } from '../../../app/diagnostics';
import type { StampDesign } from '../../../model/stamps/design';
import type { StampPicture } from '../../../model/stamps/picture';
import { renderEngine } from '../../view/host';
import { pictureUrl } from './pictureUrl';
import { previewDesign } from './previewDesign';

interface Drawn {
  url: string;
  width: number;
  height: number;
}

/** Previews drawn this session, by the filled design (a few kB each, at most a few hundred). */
const drawn = new Map<string, Promise<Drawn | null>>();
const MAX_KEPT = 400;

function draw(key: string): Promise<Drawn | null> {
  const hit = drawn.get(key);
  if (hit) return hit;
  if (drawn.size >= MAX_KEPT) {
    const first = drawn.keys().next().value;
    if (first !== undefined) {
      void drawn.get(first)?.then((d) => {
        if (d) URL.revokeObjectURL(d.url);
      });
      drawn.delete(first);
    }
  }
  const scale = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
  const p = renderEngine()
    .rpc.call('stampPreview', { design: JSON.parse(key) as unknown, scale })
    .promise.then((r): Drawn => ({
      url: URL.createObjectURL(new Blob([r.png], { type: 'image/png' })),
      width: r.width,
      height: r.height,
    }))
    .catch((err: unknown) => {
      recordError('stamps.preview', err);
      drawn.delete(key);
      return null;
    });
  drawn.set(key, p);
  return p;
}

export interface StampPreviewProps {
  design: StampDesign;
  /** A picture stamp: its picture is shown, the design is not drawn. */
  picture?: StampPicture | undefined;
  /** The box the preview fits in (CSS px); a stamp is never drawn larger than its own size. */
  width: number;
  height: number;
}

/** The preview picture (decorative: its tile carries the stamp's name). */
export function StampPreview({ design, picture, width, height }: StampPreviewProps) {
  if (picture) return <PicturePreview picture={picture} width={width} height={height} />;
  return <DesignPreview design={design} width={width} height={height} />;
}

function PicturePreview({
  picture,
  width,
  height,
}: {
  picture: StampPicture;
  width: number;
  height: number;
}) {
  const url = pictureUrl(picture);
  const k = Math.min(1, width / picture.width, height / picture.height);
  return (
    <span className="stamp-preview" style={{ width, height }} data-drawn={url ? '' : undefined}>
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          width={Math.max(1, Math.round(picture.width * k))}
          height={Math.max(1, Math.round(picture.height * k))}
          draggable={false}
        />
      ) : null}
    </span>
  );
}

function DesignPreview({ design, width, height }: StampPreviewProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const [pic, setPic] = useState<Drawn | null>(null);
  const key = JSON.stringify(previewDesign(design));
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { rootMargin: '80px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, [seen]);
  useEffect(() => {
    if (!seen) return;
    let live = true;
    void draw(key).then((d) => {
      if (live) setPic(d);
    });
    return () => {
      live = false;
    };
  }, [seen, key]);
  const k = pic ? Math.min(1, width / pic.width, height / pic.height) : 1;
  return (
    <span
      ref={ref}
      className="stamp-preview"
      style={{ width, height }}
      data-drawn={pic ? '' : undefined}
    >
      {pic ? (
        <img
          src={pic.url}
          alt=""
          width={Math.round(pic.width * k)}
          height={Math.round(pic.height * k)}
          draggable={false}
        />
      ) : null}
    </span>
  );
}
