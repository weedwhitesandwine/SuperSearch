/** Daytrace: find what you wrote on a given day. @format */
import {AppRegistry, Image} from 'react-native';
import App from './App';
import {name as appName} from './app.json';
import {PluginManager} from 'sn-plugin-lib';

AppRegistry.registerComponent(appName, () => App);
PluginManager.init();
PluginManager.registerButton(1, ['NOTE', 'DOC'], {
  id: 100,
  name: 'Daytrace',
  icon: Image.resolveAssetSource(require('./assets/icon.png')).uri,
  showType: 1,
});
