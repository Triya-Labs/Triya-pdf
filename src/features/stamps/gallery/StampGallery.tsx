// The Stamp button's gallery (M16-14, D-98, plan §14): a filter box, Recent
// (the last eight used), Favourites, then the sets, each folded or open, and
// New Stamp… and Stamps Palette… at the foot. The filter narrows the list as
// it is typed (a few hundred short names at most: plain string work). A click
// or Enter on a stamp turns the Stamp tool on with it. Previews are drawn
// only for the tiles on screen (StampPreview). Keyboard: Down from the filter
// enters the tiles; arrows, Home and End move among them; Up from the first
// row goes back to the filter; Esc closes the gallery.
import { ChevronDown12Regular } from '@fluentui/react-icons/svg/chevron-down';
import { ChevronRight12Regular } from '@fluentui/react-icons/svg/chevron-right';
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../ui/components';
import { useMyStamps } from '../my/myStampsStore';
import { MY_SET, useCatalog, type GalleryStamp } from './catalog';
import { filterStamps } from './galleryModel';
import { setFolded, useGallery } from './galleryStore';
import { StampPreview } from './StampPreview';
import { tileMove, tilesIn } from './tiles';

/** A tile's preview box in the gallery (CSS px). */
const ART_W = 150;
const ART_H = 46;

interface Section {
  id: string;
  title: string;
  stamps: GalleryStamp[];
  /** A set can be folded; Recent, Favourites and the filter's results cannot. */
  foldable: boolean;
  /** Shown instead of tiles when it has none. */
  empty?: string;
}

export interface StampGalleryProps {
  onPick: (key: string) => void;
  onNewStamp: () => void;
  onPalette: () => void;
  /** Place on Pages… at the foot (M16-15); left out where there is no document. */
  onPages?: (() => void) | undefined;
}

export function StampGallery({ onPick, onNewStamp, onPalette, onPages }: StampGalleryProps) {
  const { t } = useTranslation();
  const ids = useId();
  const sets = useCatalog();
  const recent = useGallery((s) => s.recent);
  const favourites = useGallery((s) => s.favourites);
  const folded = useGallery((s) => s.folded);
  const current = useMyStamps((s) => s.current);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  const all = useMemo(() => sets.flatMap((s) => s.stamps), [sets]);
  const sections = useMemo((): Section[] => {
    if (query.trim())
      return [
        {
          id: 'results',
          title: t('stamps.gallery.results'),
          stamps: filterStamps(all, query),
          foldable: false,
          empty: t('stamps.gallery.noMatch'),
        },
      ];
    const byKey = new Map(all.map((s) => [s.key, s]));
    const named = (keys: readonly string[]): GalleryStamp[] =>
      keys.flatMap((k) => byKey.get(k) ?? []);
    const out: Section[] = [];
    const rec = named(recent);
    if (rec.length)
      out.push({ id: 'recent', title: t('stamps.gallery.recent'), stamps: rec, foldable: false });
    const fav = named(favourites);
    if (fav.length)
      out.push({
        id: 'favourites',
        title: t('stamps.gallery.favourites'),
        stamps: fav,
        foldable: false,
      });
    for (const s of sets)
      out.push({
        id: s.id,
        title: s.name,
        stamps: s.stamps,
        foldable: true,
        ...(s.id === MY_SET ? { empty: t('stamps.gallery.noMy') } : {}),
      });
    return out;
  }, [all, favourites, query, recent, sets, t]);

  const onTileKey = (e: KeyboardEvent<HTMLElement>, key: string): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick(key);
      return;
    }
    const root = rootRef.current;
    if (!root) return;
    const next = tileMove(root, e.currentTarget, e.key);
    if (next === undefined) return;
    e.preventDefault();
    (next ?? filterRef.current)?.focus();
  };

  return (
    <div ref={rootRef} className="stamp-gallery" data-testid="stamp-gallery">
      <input
        ref={filterRef}
        type="search"
        className="ui-field-input stamp-gallery-filter"
        aria-label={t('stamps.gallery.filter')}
        placeholder={t('stamps.gallery.filter')}
        value={query}
        maxLength={80}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' || !rootRef.current) return;
          const first = tilesIn(rootRef.current)[0];
          if (first) {
            e.preventDefault();
            first.focus();
          }
        }}
      />
      <div className="stamp-gallery-list">
        {sections.map((sec) => {
          const open = !sec.foldable || !folded.includes(sec.id);
          const headId = `${ids}-${sec.id}`;
          return (
            <section key={sec.id} className="stamp-gallery-section" data-set={sec.id}>
              <h3 className="stamp-gallery-heading" id={sec.foldable ? undefined : headId}>
                {sec.foldable ? (
                  <button
                    type="button"
                    id={headId}
                    className="stamp-gallery-fold ui-focusable"
                    aria-expanded={open}
                    onClick={() => {
                      setFolded(sec.id, open);
                    }}
                  >
                    {open ? (
                      <ChevronDown12Regular aria-hidden />
                    ) : (
                      <ChevronRight12Regular aria-hidden />
                    )}
                    <span>{sec.title}</span>
                    <span className="stamp-gallery-count" aria-hidden="true">
                      {sec.stamps.length}
                    </span>
                  </button>
                ) : (
                  sec.title
                )}
              </h3>
              {!open ? null : sec.stamps.length === 0 ? (
                <p
                  className="stamp-gallery-empty"
                  role={sec.id === 'results' ? 'status' : undefined}
                >
                  {sec.empty ?? ''}
                </p>
              ) : (
                <div role="listbox" aria-labelledby={headId} className="stamp-gallery-tiles">
                  {sec.stamps.map((s, i) => (
                    <div
                      key={s.key}
                      role="option"
                      className="stamp-tile ui-focusable"
                      data-stamp-key={s.key}
                      aria-selected={s.key === current}
                      aria-label={s.name}
                      title={s.name}
                      tabIndex={i === 0 ? 0 : -1}
                      onClick={() => {
                        onPick(s.key);
                      }}
                      onKeyDown={(e) => {
                        onTileKey(e, s.key);
                      }}
                    >
                      <StampPreview
                        design={s.design}
                        picture={s.picture}
                        width={ART_W}
                        height={ART_H}
                      />
                      <span className="stamp-tile-name" aria-hidden="true">
                        {s.name}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <div className="stamp-gallery-foot">
        <Button
          size="small"
          variant="subtle"
          label={t('stamps.my.newStamp')}
          onClick={onNewStamp}
        />
        <Button
          size="small"
          variant="subtle"
          label={t('stamps.gallery.palette')}
          onClick={onPalette}
        />
        {onPages ? (
          <Button
            size="small"
            variant="subtle"
            label={t('stamps.pages.action')}
            onClick={onPages}
          />
        ) : null}
      </div>
    </div>
  );
}
