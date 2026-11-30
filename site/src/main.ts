/// <reference types="vite/client" />

import './demo.css';

const playground = document.querySelector<HTMLElement>('#playground-app');
const recovery = document.querySelector<HTMLElement>('#recovery-app');

if (playground) void import('./playground').then(({ mountPlayground }) => mountPlayground(playground));
if (recovery) void import('./recovery').then(({ mountRecovery }) => mountRecovery(recovery));
