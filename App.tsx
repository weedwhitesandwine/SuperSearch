/**
 * SuperSearch: search your Supernote like a search engine, including by day. The screen itself is
 * src/SearchScreen.tsx (SuperHubOne carries the same screen as its SuperSearch page).
 */
import React from 'react';
import {NativeModules} from 'react-native';
import {PluginFileAPI, PluginManager} from 'sn-plugin-lib';

import {SearchScreen} from './src/SearchScreen';
import {jumpIfOpen} from './src/engine';

const N = NativeModules.SuperSearchNative;
const VERSION = '1.0.0';
const close = () => PluginManager.closePluginView().catch(() => {});

async function openFile(path: string, page: number) {
  if (await jumpIfOpen(path, page)) return close();
  let ok = false;
  try {
    const r: any = await PluginFileAPI.openFile(path, page > 0 ? page - 1 : -1);
    ok = r === true || (r && typeof r === 'object' ? r.success !== false : false);
  } catch {}
  if (!ok && !/\.note$/i.test(path)) await N.openDocument(path).catch(() => {});
  close();
}

async function openFolder(path: string) {
  await N.openFolder(path).catch(() => {});
  close();
}

export default function App(): React.JSX.Element {
  return <SearchScreen onClose={close} openFile={openFile} openFolder={openFolder} version={VERSION} credit="MIT licence · github.com/weedwhitesandwine/SuperSearch" />;
}
