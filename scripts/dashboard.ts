import { resolve } from 'node:path';
import { dashboardServer } from '../dashboard/server.js';

const server = dashboardServer(resolve('.nemesis/portfolio'), resolve('dashboard/dist'));
server.listen(4173, '127.0.0.1', () => console.log('NEMESIS // http://127.0.0.1:4173'));
