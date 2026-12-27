import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import Landing from './Landing.jsx';
import ScreenApp from './ScreenApp.jsx';
import PlayApp from './PlayApp.jsx';

const path = window.location.pathname;
const screenMatch = path.match(/^\/screen(?:\/([A-Za-z0-9]+))?\/?$/);
const playMatch = path.match(/^\/play(?:\/([A-Za-z0-9]+))?\/?$/);

let el;
if (screenMatch) {
  el = <ScreenApp code={screenMatch[1] ? screenMatch[1].toUpperCase() : null} />;
} else if (playMatch) {
  el = <PlayApp code={playMatch[1] ? playMatch[1].toUpperCase() : null} />;
} else {
  el = <Landing />;
}

createRoot(document.getElementById('root')).render(el);
