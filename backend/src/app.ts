import express from 'express';
import morgan from 'morgan';
import { env } from './lib/env.js';
import { corsFromApp, localOnly } from './middleware/local-only.js';
import { errorHandler } from './lib/errors.js';
import { teamMembersRouter } from './routes/team-members.js';
import { projectsRouter } from './routes/projects.js';
import { callsRouter } from './routes/calls.js';

export const app = express();

app.use(morgan('dev'));
app.use(localOnly, corsFromApp);
app.use(express.json({ limit: '5mb' }));

app.get('/health', (req, res) => {
  res.json({ ok: true, env: env.NODE_ENV });
});

app.use('/api/team-members', teamMembersRouter);
app.use('/api/projects', projectsRouter);
app.use('/api', callsRouter);

app.use(errorHandler);
