import './app/style/tokens.css';
import './app/style/base.css';
import './app/style/chart.css';
import './app/style/landing.css';
import './app/style/desktop.css';
import './app/style/mobile.css';
import { startApp } from './app/ui/index';

const root = document.getElementById('app');
if (root) startApp(root);
