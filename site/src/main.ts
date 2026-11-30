/// <reference types="vite/client" />

import './demo.css';
import { mountPlayground } from './playground';
import { mountRecovery } from './recovery';

const playground = document.querySelector<HTMLElement>('#playground-app');
const recovery = document.querySelector<HTMLElement>('#recovery-app');

if (playground) mountPlayground(playground);
if (recovery) mountRecovery(recovery);
