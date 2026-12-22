import './src/nativeUi'; // before any native view mounts: it hands them the theme
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
