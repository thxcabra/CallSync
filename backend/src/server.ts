import './lib/dns-patch.js';

import { env } from './lib/env.js';
import { app } from './app.js';

const port = parseInt(env.PORT, 10);
app.listen(port, env.HOST, () => {
  console.log(`🚀 CallSync backend rodando em http://localhost:${port}`);
  console.log(`   Health: http://localhost:${port}/health`);
});
