import { mountLab } from '../../studio/lab.mjs';

mountLab(() => new Worker(new URL('../../studio/analyze.mjs', import.meta.url), { type: 'module' }));
