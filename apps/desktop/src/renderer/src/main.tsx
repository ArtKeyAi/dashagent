import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { windowSuite } from './lib/suite-window';
import { SuiteWindow } from './suites/suite-window';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element.');

createRoot(root).render(<StrictMode>{windowSuite ? <SuiteWindow suiteId={windowSuite} /> : <App />}</StrictMode>);
