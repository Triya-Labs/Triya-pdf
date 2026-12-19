// The Stamps Palette window (M16-14, D-98, plan §14, Q19), built like the
// Comment Styles Palette window (M6-17): the sets on the left (Favourites, My
// stamps, the built-in sets, Review status), the chosen set's stamps as a
// grid of previews, and a toolbar: New Stamp, Copy to My Stamps, Edit,
// Rename, Delete, Favourite and Status Schemes. Built-in stamps and the
// scheme's are never changed or deleted: Copy to My Stamps opens a copy in
// the maker. Place (or Enter, or a double click) turns the Stamp tool on with
// the selected stamp. A second toolbar (M16-15, plan §15) makes a stamp from
// a file, the clipboard or an area of the page, imports and exports
// collection files, deletes an imported set and opens Place on Pages.
import { Add20Regular } from '@fluentui/react-icons/svg/add';
import { ArrowExport20Regular } from '@fluentui/react-icons/svg/arrow-export';
import { ArrowImport20Regular } from '@fluentui/react-icons/svg/arrow-import';
import { ClipboardImage20Regular } from '@fluentui/react-icons/svg/clipboard-image';
import { Copy20Regular } from '@fluentui/react-icons/svg/copy';
import { Delete20Regular } from '@fluentui/react-icons/svg/delete';
import { DeleteDismiss20Regular } from '@fluentui/react-icons/svg/delete-dismiss';
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { DocumentMultiple20Regular } from '@fluentui/react-icons/svg/document-multiple';
import { Edit20Regular } from '@fluentui/react-icons/svg/edit';
import { ImageAdd20Regular } from '@fluentui/react-icons/svg/image-add';
import { Rename20Regular } from '@fluentui/react-icons/svg/rename';
import { ScreenCut20Regular } from '@fluentui/react-icons/svg/screen-cut';
import { Star20Filled, Star20Regular } from '@fluentui/react-icons/svg/star';
import { TagMultiple20Regular } from '@fluentui/react-icons/svg/tag-multiple';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../../app/store/documentStore';
import { MAX_MY_STAMPS, MAX_STAMP_NAME } from '../../../model/stamps/myStamps';
import { Button, Dialog } from '../../../ui/components';
import {
  RenameField,
  Toolbar,
  type ToolbarAction,
} from '../../annotate/palette/CommentStylesDialog';
import { dialogHelp } from '../../help/openHelp';
import {
  loadMyStamps,
  myStampsStore,
  openMaker,
  saveMyStamp,
  savePictureStamp,
  useMyStamps,
} from '../my/myStampsStore';
import { pickMyStamp } from '../my/triyaStamp';
import { loadSchemes, openSchemes } from '../schemes/schemeStore';
import {
  fromClipboard,
  fromPageArea,
  importCollectionFile,
  openFromFile,
  pageAreaBlocked,
} from '../sources/sources';
import { openPlaceOnPages, sourceStore, useSources } from '../sources/sourceStore';
import { importedSetName, MY_SET, useCatalog, type GallerySet, type GalleryStamp } from './catalog';
import { closePalette, galleryStore, toggleFavourite, useGallery } from './galleryStore';
import { StampPreview } from './StampPreview';
import { tileMove } from './tiles';

/** The Favourites entry among the sets. */
const FAVOURITES = 'favourites';
/** A tile's preview box (CSS px). */
const ART_W = 168;
const ART_H = 64;

export function StampsPalette() {
  const open = useGallery((s) => s.paletteOpen);
  if (!open) return null;
  return <PaletteWindow />;
}

function PaletteWindow() {
  const { t } = useTranslation();
  const catalog = useCatalog();
  const favourites = useGallery((s) => s.favourites);
  const setId = useGallery((s) => s.paletteSet);
  const myCount = useMyStamps((s) => s.list.length);
  const loaded = useMyStamps((s) => s.loaded);
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [message, setMessage] = useState('');
  const tilesRef = useRef<HTMLDivElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const activeId = useDocuments((s) => s.activeId);
  const note = useSources((s) => s.note);
  const wanted = useSources((s) => s.select);
  const working = useSources((s) => s.busy);
  useEffect(() => {
    void loadMyStamps();
    void loadSchemes();
  }, []);
  // What a source, an import or an export did, said in the status line; a stamp just added
  // is shown selected (state adjusted while rendering, as React asks).
  const [seenNote, setSeenNote] = useState(0);
  if (note && note.seq !== seenNote) {
    setSeenNote(note.seq);
    setMessage(note.text);
  }
  const [seenWanted, setSeenWanted] = useState(0);
  if (wanted && wanted.seq !== seenWanted) {
    setSeenWanted(wanted.seq);
    setSelected(wanted.key);
    setRenaming(false);
  }
  useEffect(() => {
    if (!wanted) return;
    tilesRef.current
      ?.querySelector<HTMLElement>(`[data-stamp-key="${CSS.escape(wanted.key)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [wanted]);
  // Said once: gone when the window closes.
  useEffect(
    () => () => {
      sourceStore.setState({ note: null, select: null });
    },
    [],
  );

  const sets = useMemo((): GallerySet[] => {
    const byKey = new Map(catalog.flatMap((s) => s.stamps).map((s) => [s.key, s]));
    return [
      {
        id: FAVOURITES,
        name: t('stamps.gallery.favourites'),
        stamps: favourites.flatMap((k) => byKey.get(k) ?? []),
      },
      ...catalog,
    ];
  }, [catalog, favourites, t]);
  const set = sets.find((s) => s.id === setId) ?? sets[1];
  const stamps = set?.stamps ?? [];
  const stamp = stamps.find((s) => s.key === selected) ?? null;
  const mine = stamp && !stamp.fixed ? stamp : null;
  const full = myCount >= MAX_MY_STAMPS;

  const focusTile = (key: string): void => {
    requestAnimationFrame(() => {
      tilesRef.current
        ?.querySelector<HTMLElement>(`[data-stamp-key="${CSS.escape(key)}"]`)
        ?.focus();
    });
  };
  const select = (key: string | null): void => {
    setSelected(key);
    setRenaming(false);
  };
  const chooseSet = (id: string): void => {
    galleryStore.setState({ paletteSet: id });
    select(null);
  };
  const place = (s: GalleryStamp | null = stamp): void => {
    if (!s) return;
    closePalette();
    pickMyStamp(s.key);
  };
  const copy = async (): Promise<void> => {
    if (!stamp || full) return;
    // A copy is a stamp of the person's own: no longer the scheme's status stamp.
    const design = { ...stamp.design };
    delete design.status;
    const id = stamp.picture
      ? await savePictureStamp(stamp.picture, stamp.name)
      : await saveMyStamp(design, stamp.name);
    if (!id) {
      setMessage(t('stamps.palette.notKept'));
      return;
    }
    setMessage(t('stamps.palette.copied', { name: stamp.name }));
    galleryStore.setState({ paletteSet: MY_SET });
    select(id);
    focusTile(id);
  };
  const remove = (): void => {
    if (mine?.myId) myStampsStore.setState({ deleting: mine.myId });
  };
  const commitRename = async (value: string): Promise<boolean> => {
    if (!mine?.myId) return true;
    const name = value.trim();
    if (!name || name === mine.name) return true;
    const id = await saveMyStamp(mine.design, name, mine.myId);
    if (!id) setMessage(t('stamps.palette.notKept'));
    return id !== null;
  };

  const none = !stamp;
  const actions: ToolbarAction[] = [
    {
      id: 'new',
      label: t('stamps.my.newStamp'),
      icon: <Add20Regular />,
      disabled: full,
      run: () => {
        openMaker({ mode: 'new' });
      },
    },
    {
      id: 'copy',
      label: t('stamps.palette.copy'),
      icon: <Copy20Regular />,
      disabled: none || full,
      run: copy,
    },
    {
      id: 'edit',
      label: t('stamps.palette.edit'),
      icon: <Edit20Regular />,
      // A picture stamp has no design to edit.
      disabled: !mine || Boolean(mine.picture),
      run: () => {
        if (mine?.myId) openMaker({ mode: 'edit', id: mine.myId });
      },
    },
    {
      id: 'rename',
      label: t('stamps.palette.rename'),
      icon: <Rename20Regular />,
      disabled: !mine,
      run: () => {
        setRenaming(true);
      },
    },
    {
      id: 'delete',
      label: t('stamps.palette.delete'),
      icon: <Delete20Regular />,
      disabled: !mine,
      run: remove,
    },
    {
      id: 'favourite',
      label: t('stamps.palette.favourite'),
      icon: stamp && favourites.includes(stamp.key) ? <Star20Filled /> : <Star20Regular />,
      disabled: none,
      pressed: stamp ? favourites.includes(stamp.key) : false,
      run: () => {
        if (stamp) toggleFavourite(stamp.key);
      },
    },
    {
      id: 'schemes',
      label: t('stamps.palette.schemes'),
      icon: <TagMultiple20Regular />,
      run: openSchemes,
    },
  ];

  const importedName = set ? importedSetName(set.id) : null;
  const sources: ToolbarAction[] = [
    {
      id: 'fromFile',
      label: t('stamps.source.fromFile'),
      icon: <ImageAdd20Regular />,
      disabled: full,
      run: openFromFile,
    },
    {
      id: 'fromClipboard',
      label: t('stamps.source.fromClipboard'),
      icon: <ClipboardImage20Regular />,
      disabled: full || working,
      run: fromClipboard,
    },
    {
      id: 'fromArea',
      label: t('stamps.source.fromArea'),
      icon: <ScreenCut20Regular />,
      disabled: full || pageAreaBlocked(activeId) !== null,
      run: fromPageArea,
    },
    {
      id: 'import',
      label: t('stamps.collection.import'),
      icon: <ArrowImport20Regular />,
      disabled: full,
      run: () => {
        importRef.current?.click();
      },
    },
    {
      id: 'export',
      label: t('stamps.collection.exportAction'),
      icon: <ArrowExport20Regular />,
      disabled: stamps.length === 0,
      run: () => {
        if (set) sourceStore.setState({ exporting: { stamp, set: { name: set.name, stamps } } });
      },
    },
    {
      id: 'deleteSet',
      label: t('stamps.collection.deleteSet'),
      icon: <DeleteDismiss20Regular />,
      disabled: importedName === null,
      run: () => {
        if (importedName !== null) sourceStore.setState({ deletingSet: importedName });
      },
    },
    {
      id: 'pages',
      label: t('stamps.pages.action'),
      icon: <DocumentMultiple20Regular />,
      disabled: none || !activeId,
      run: () => {
        if (stamp) openPlaceOnPages({ key: stamp.key });
      },
    },
  ];

  const tileKeys = (e: KeyboardEvent<HTMLElement>, s: GalleryStamp): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      place(s);
      return;
    }
    if (e.key === 'F2' && !s.fixed) {
      e.preventDefault();
      setRenaming(true);
      return;
    }
    if (e.key === 'Delete' && !s.fixed) {
      e.preventDefault();
      remove();
      return;
    }
    const root = tilesRef.current;
    if (!root) return;
    const next = tileMove(root, e.currentTarget, e.key);
    if (!next) return;
    e.preventDefault();
    next.focus();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) closePalette();
      }}
      title={t('stamps.palette.title')}
      description={t('stamps.palette.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      className="styles-window stamps-window"
      onEscapeKeyDown={(e) => {
        // Esc in the name field cancels the rename, not the window.
        if (renaming) {
          e.preventDefault();
          setRenaming(false);
          if (selected) focusTile(selected);
        }
      }}
      footer={
        <>
          <p className="styles-window-message" role="status" data-testid="stamps-palette-message">
            {message}
          </p>
          <Button
            label={t('stamps.palette.place')}
            variant="primary"
            disabled={none}
            onClick={() => {
              place();
            }}
          />
          <Button label={t('stamps.palette.close')} onClick={closePalette} />
        </>
      }
    >
      <div className="styles-window-body" data-testid="stamps-palette">
        <SetList sets={sets} current={set?.id ?? ''} onChoose={chooseSet} />
        <div className="styles-window-main">
          <Toolbar actions={actions} label={t('stamps.palette.toolbar')} />
          <Toolbar actions={sources} label={t('stamps.source.toolbar')} />
          <input
            ref={importRef}
            type="file"
            hidden
            accept=".json,application/json"
            data-testid="stamps-import-file"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void importCollectionFile(file);
            }}
          />
          {loaded || set?.id !== MY_SET ? (
            <div
              ref={tilesRef}
              className="styles-tiles stamps-window-tiles"
              role="listbox"
              aria-label={t('stamps.palette.listOf', { set: set?.name ?? '' })}
              aria-describedby="stamps-window-keys"
              tabIndex={-1}
            >
              <div className="stamps-window-grid" role="presentation">
                {stamps.map((s, i) => {
                  const isSelected = s.key === selected;
                  return (
                    <div
                      key={s.key}
                      role="option"
                      className="stamp-tile stamp-tile--large ui-focusable"
                      data-stamp-key={s.key}
                      aria-selected={isSelected}
                      aria-label={s.name}
                      tabIndex={isSelected || (selected === null && i === 0) ? 0 : -1}
                      onClick={() => {
                        select(s.key);
                      }}
                      onFocus={() => {
                        if (!isSelected) select(s.key);
                      }}
                      onKeyDown={(e) => {
                        tileKeys(e, s);
                      }}
                      onDoubleClick={() => {
                        place(s);
                      }}
                    >
                      <StampPreview
                        design={s.design}
                        picture={s.picture}
                        width={ART_W}
                        height={ART_H}
                      />
                      {renaming && isSelected && !s.fixed ? (
                        <RenameField
                          initial={s.name}
                          label={t('stamps.palette.name')}
                          maxLength={MAX_STAMP_NAME}
                          onDone={async (value) => {
                            if (value === null || (await commitRename(value))) {
                              setRenaming(false);
                              focusTile(s.key);
                            }
                          }}
                        />
                      ) : (
                        <span className="stamp-tile-name" aria-hidden="true">
                          {s.name}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {stamps.length === 0 ? (
                <p className="styles-tiles-empty">
                  {set?.id === FAVOURITES
                    ? t('stamps.palette.noFavourites')
                    : t('stamps.gallery.noMy')}
                </p>
              ) : null}
              <p id="stamps-window-keys" className="styles-window-keys">
                {t('stamps.palette.keys')}
              </p>
            </div>
          ) : (
            <p className="styles-tiles">{t('stamps.palette.loading')}</p>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** The sets: a listbox; Up, Down, Home, End and a typed letter move and choose. */
function SetList({
  sets,
  current,
  onChoose,
}: {
  sets: GallerySet[];
  current: string;
  onChoose: (id: string) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const go = (next: GallerySet | undefined): void => {
    if (!next) return;
    onChoose(next.id);
    ref.current?.querySelector<HTMLElement>(`[data-set="${next.id}"]`)?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const at = sets.findIndex((s) => s.id === current);
    const moves: Record<string, GallerySet | undefined> = {
      ArrowDown: sets[Math.min(sets.length - 1, at + 1)],
      ArrowUp: sets[Math.max(0, at - 1)],
      Home: sets[0],
      End: sets[sets.length - 1],
    };
    if (e.key in moves) {
      e.preventDefault();
      go(moves[e.key]);
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = e.key.toLocaleLowerCase();
      const order = [...sets.slice(at + 1), ...sets.slice(0, at + 1)];
      const hit = order.find((s) => s.name.toLocaleLowerCase().startsWith(k));
      if (hit) {
        e.preventDefault();
        go(hit);
      }
    }
  };
  return (
    <div className="styles-tools">
      <div
        ref={ref}
        className="styles-tools-list"
        role="listbox"
        aria-label={t('stamps.palette.sets')}
        tabIndex={-1}
      >
        {sets.map((s) => (
          <div
            key={s.id}
            role="option"
            className="styles-tools-item stamps-window-set ui-focusable"
            data-set={s.id}
            aria-selected={s.id === current}
            aria-label={s.name}
            tabIndex={s.id === current ? 0 : -1}
            onKeyDown={onKeyDown}
            onClick={() => {
              onChoose(s.id);
            }}
          >
            <span>{s.name}</span>
            <span className="stamp-gallery-count" aria-hidden="true">
              {s.stamps.length}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
