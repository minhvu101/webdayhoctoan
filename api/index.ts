import { createApiApp } from '../server.ts';

const app = createApiApp({ includeFrontend: false });

export default app;
