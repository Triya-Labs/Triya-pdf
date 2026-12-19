// The app's side of "Clear all local data" (clearAll.ts, M1-26).
import { resetAccent, resetDensity, resetTheme } from '../../app/theme';
import { storageClient } from '../../engine/storageClient';
import { deleteAppDb } from '../../storage/appDb';
import { recentStore } from '../recent/recent';
import { recoveryStore } from '../recovery/recovery';
import { resetProfile } from './profile/profileStore';
import { resetSchemes } from '../stamps/schemes/schemeStore';
import { resetTemplates } from '../tables/templateStore';
import { resetAllToolDefaults } from '../annotate/tools/toolDefaultsStore';
import { resetAllCommentStyles } from '../annotate/tools/commentStylesStore';
import { resetSignatures } from '../sign/signStore';
import { resetWhatsNew } from '../whatsNew/releases';
import { resetRecentFonts } from '../annotate/fonts/recentFonts';
import { resetSession } from '../session/session';
import { resetZoneSets } from '../compare/diff/zoneSetsStore';
import { resetPresets } from '../compare/presets/presetStore';
import { resetHideHighlights } from '../compare/closeout/closeOutStore';
import { resetCompareTips } from '../compare/tips/tipsStore';
import { resetLoupeSettings } from '../measure/loupeSettings';
import { resetMouseSettings } from '../view/mouseSettings';
import { resetAutoLayers } from '../layers/layerSettings';
import { resetCurveMethods } from '../measure/curveMethod';
import { resetExportSettings } from '../measure/export/exportSettings';
import { resetQuantities } from '../measure/quantitySettings';
import { resetCountGroups } from '../measure/countGroups';
import { resetCountNumbers } from '../measure/countNumbers';
import { resetCrsTemplates } from '../crs/templates/crsTemplateStore';
import { resetThinLines } from '../view/thinLines';
import { resetLayerViews } from '../layers/layerViewStore';
import { resetPrintOptions } from '../print/printStore';
import { resetMyStamps } from '../stamps/my/myStampsStore';
import { resetStampGallery } from '../stamps/gallery/galleryStore';
import type { ClearDeps } from './clearAll';

const hasCaches = (): boolean => typeof caches !== 'undefined';

export const appClearDeps: ClearDeps = {
  clearRecovery: async () => {
    await storageClient().call('clearAll', null).promise;
  },
  deleteDatabase: deleteAppDb,
  cacheNames: () => (hasCaches() ? caches.keys() : Promise.resolve([])),
  deleteCache: (name) => caches.delete(name),
  reset: () => {
    recoveryStore.setState({ offers: [] });
    // The database is recreated, empty, the next time something needs it.
    recentStore.setState({ entries: [], problem: null });
    resetProfile();
    resetSchemes();
    resetTemplates();
    resetAllToolDefaults();
    resetAllCommentStyles();
    resetSignatures();
    // The theme, accent and density choices (localStorage, M7-11, O7, O9): back to
    // light, blue and comfortable.
    resetTheme();
    resetAccent();
    resetDensity();
    // Which release "What's new" last announced (M10-08·O6).
    resetWhatsNew();
    // The comment fonts chosen last (M11-07).
    resetRecentFonts();
    // Start-up back to the start screen, no files kept (M11-08·O2).
    resetSession();
    // The comparison's ignore zone sets (M12-14).
    resetZoneSets();
    // The comparison presets (M12-21).
    resetPresets();
    // Hide highlights in the close-out list (M12-27).
    resetHideHighlights();
    // Compare's first-time tips show again (M12-26).
    resetCompareTips();
    // The Measure loupe and automatic snapping back to their defaults (M13-02).
    resetLoupeSettings();
    // The mouse preset, Return to Select and the CAD tip, back to their defaults (M15-08).
    resetMouseSettings();
    // How Radius and Diameter are picked, back to centre and edge (M14-05).
    resetCurveMethods();
    // The next Volume's depth and the area and volume units, back to their defaults (M14-06).
    resetQuantities();
    // The count groups and Same-size count numbers, back to their defaults (M14-07).
    resetCountGroups();
    resetCountNumbers();
    // The CRS project templates (M13-07).
    resetCrsTemplates();
    // Thin Lines back to off (M13-05).
    resetThinLines();
    // Drawing layer switches back to each file's default (M15-03).
    resetLayerViews();
    // Automatic markup layers back to on (M15-05).
    resetAutoLayers();
    // The measurements export's choices back to their defaults (M14-10).
    resetExportSettings();
    // The Print dialog's choices used last (M16-08).
    resetPrintOptions();
    // My stamps (M16-13): read again (none) when next needed.
    resetMyStamps();
    // The stamp gallery's Recent, Favourites and folded sets (M16-14).
    resetStampGallery();
  },
};
