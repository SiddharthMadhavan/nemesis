import { createRoot } from 'react-dom/client';
import '@fontsource/league-gothic/latin-400.css';
import '@fontsource/roboto-condensed/latin-500.css';
import '@fontsource/roboto-condensed/latin-700.css';
import '@fontsource/archivo-black/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './style.css';
import './network.css';
import './crt.css';
import './map.css';
import { App } from './App.js';

createRoot(document.getElementById('root')!).render(<App/>);
