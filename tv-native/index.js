import './src/viewsOnDemand'; // before React Native's UIManager
import './src/nativeUi'; // before any native view mounts: it hands them the theme
import './src/typeface'; // before any screen makes its styles
import { AppRegistry } from 'react-native';
import { name as appName } from './app.json';
import { readAhead } from './src/startRead';

readAhead(); // before the app is taken in (an import would come first), so that both go on side by side
require('./App'); // a line of its own: Metro moves one that only fills a variable to where that is used
AppRegistry.registerComponent(appName, () => require('./App').default);
