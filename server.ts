import express, { type Request, type Response } from 'express';
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PY_HOST = '127.0.0.1';
const PY_PORT = Number(process.env.PYTHON_API_PORT || 8001);
const IS_PROD = process.env.NODE_ENV === 'production';

let pythonProc: ChildProcess | null = null;
let shuttingDown = false;

function startPythonBackend(): void {
  if (shuttingDown) return;
  pythonProc = spawn(
    'python3',
    ['-m', 'backend.christo_engine.http_server', '--host', PY_HOST, '--port', String(PY_PORT)],
    {
      cwd: __dirname,
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  pythonProc.stdout?.on('data', (chunk) => {
    process.stdout.write(`[py] ${chunk.toString()}`);
  });
  pythonProc.stderr?.on('data', (chunk) => {
    process.stderr.write(`[py-err] ${chunk.toString()}`);
  });
  pythonProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`Python backend exited with code ${code}; restarting in 2s...`);
      setTimeout(startPythonBackend, 2000);
    }
  });
}

function waitForPython(maxWaitMs = 10000): Promise<boolean> {
  const started = Date.now();
  return new Promise((resolve) => {
    const ping = () => {
      const req = http.request(
        { hostname: PY_HOST, port: PY_PORT, path: '/api/health', method: 'GET', timeout: 1000 },
        (res) => {
          res.resume();
          resolve(res.statusCode === 200);
        }
      );
      req.on('error', () => {
        if (Date.now() - started >= maxWaitMs) {
          resolve(false);
        } else {
          setTimeout(ping, 250);
        }
      });
      req.on('timeout', () => {
        req.destroy();
        if (Date.now() - started >= maxWaitMs) {
          resolve(false);
        } else {
          setTimeout(ping, 250);
        }
      });
      req.end();
    };
    ping();
  });
}

function proxyToPython(req: Request, res: Response): void {
  const headers: http.OutgoingHttpHeaders = {
    'content-type': req.headers['content-type'] || 'application/json',
  };
  if (req.headers['content-length']) {
    headers['content-length'] = req.headers['content-length'];
  }

  const upstream = http.request(
    {
      hostname: PY_HOST,
      port: PY_PORT,
      path: req.originalUrl,
      method: req.method,
      headers,
      timeout: 30000,
    },
    (upRes) => {
      res.status(upRes.statusCode || 502);
      const ct = upRes.headers['content-type'];
      const cd = upRes.headers['content-disposition'];
      if (ct) res.setHeader('Content-Type', ct);
      if (cd) res.setHeader('Content-Disposition', cd);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      upRes.pipe(res);
    }
  );

  upstream.on('timeout', () => {
    upstream.destroy();
    if (!res.headersSent) {
      res.status(504).json({ ok: false, error: 'Python analysis backend timed out.' });
    }
  });

  upstream.on('error', () => {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: 'Python analysis backend is temporarily unavailable. Please retry in a moment.',
      });
    }
  });

  req.pipe(upstream);
}

async function boot(): Promise<void> {
  startPythonBackend();
  const ready = await waitForPython(10000);
  if (ready) {
    console.log(`Python analysis engine ready on http://${PY_HOST}:${PY_PORT}`);
  } else {
    console.warn('Python analysis engine did not respond yet; proxy will keep retrying.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Proxy all /api/* routes directly to the real Python analysis backend
  app.all('/api/*', (req: Request, res: Response) => {
    proxyToPython(req, res);
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`CHRISTO ANALYSE running on http://0.0.0.0:${PORT}`);
  });

  const cleanup = () => {
    shuttingDown = true;
    server.close();
    if (pythonProc) {
      pythonProc.kill('SIGTERM');
    }
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

boot().catch((err) => {
  console.error('Failed to boot server:', err);
  process.exit(1);
});
