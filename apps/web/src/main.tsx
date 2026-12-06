import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import { App } from './App';
import { StaffApp } from './staff/StaffApp';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('missing root');
const staff = window.location.pathname.startsWith('/staff');
createRoot(root).render(<StrictMode>{staff ? <StaffApp /> : <App />}</StrictMode>);
