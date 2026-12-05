/**
 * SuperSearch: search your Supernote like a search engine, including by day. The screen itself is
 * src/SearchScreen.tsx (SuperHubOne carries the same screen as its SuperSearch page).
 */
import React from 'react';
import {NativeModules} from 'react-native';
import {PluginCommAPI, PluginFileAPI, PluginManager} from 'sn-plugin-lib';

import {SearchScreen} from './src/SearchScreen';
import {currentFile, isNote, unwrap} from './src/engine';

const N = NativeModules.SuperSearchNative;
const VERSION = '1.0.1';
const close = () => PluginManager.closePluginView().catch(() => {});

/** Open a notebook or document at a page (1-based; 0 = where it was left). The file already open
 *  underneath keeps its own page when opened again, so for that one jump to the page instead. */
async function openFile(path: string, page: number) {
  try {
    if ((await currentFile()) === path) {
      if (page > 0) await PluginCommAPI.jumpToPage(page - 1);
    } else if (unwrap(await PluginFileAPI.openFile(path, page > 0 ? page - 1 : -1)) !== true && !isNote(path)) await N.openDocument(path);
  } catch {}
  close();
}

export default function App(): React.JSX.Element {
  return (
    <SearchScreen
      onClose={close}
      openFile={openFile}
      openDocument={path => N.openDocument(path).catch(() => {}).finally(close)}
      openFolder={path => N.openFolder(path).catch(() => {}).finally(close)}
      saveOpenNote
      version={VERSION}
      credit="MIT licence · github.com/weedwhitesandwine/SuperSearch"
    />
  );
}
