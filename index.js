/**
 * @format
 */

// Start protocol listeners even when Android restores only the foreground service.
import './src/runtime';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
