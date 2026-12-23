import './src/viewsOnDemand'; // before React Native's UIManager
import './src/nativeUi'; // before any native view mounts: it hands them the theme
import './src/typeface'; // before any screen makes its styles
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { readAhead } from './src/startRead';

readAhead(); // (App is only taken in when it is asked for: the line below)
AppRegistry.registerComponent(appName, () => App);
