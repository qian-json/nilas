import { NAME } from './brand';

document.title = NAME;
const app = document.getElementById('app');
if (app) app.textContent = NAME;
