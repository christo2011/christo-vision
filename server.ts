import express, { type Request, type Response } from 'express';
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { handleFallbackApi } from './server/fallbackEngine.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PY_HOST = '127.0.0.1';
const PY_PORT = Number(process.env.PYTHON_API_PORT || 8001);
const IS_PROD = process.env.NODE_ENV === 'production';

let pythonProc: ChildProcess | null = null;
let pythonAvailable = false;
let pythonDisabled = false;
let shuttingDown = false;

function startPythonBackend(): void {
  if (shuttingDown || pythonDisabled) return;

  // Verify python script exists before attempting to spawn
  const scriptDir = path.join(__dirname, 'backend', 'christo_engine', 'http_server.py');
  if (!fs.existsSync(scriptDir)) {
    pythonDisabled = true;
    pythonAvailable = false;
    console.log('Python backend module not found; using built-in Node.js analysis engine.');
    return;
  }

  let proc: ChildProcess;
  try {
    proc = spawn(
      'python3',
      ['-m', 'backend.christo_engine.http_server', '--host', PY_HOST, '--port', String(PY_PORT)],
      {
        cwd: __dirname,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  } catch (err) {
    pythonDisabled = true;
    pythonAvailable = false;
    console.warn(`python3 unavailable (${err instanceof Error ? err.message : String(err)}); using built-in Node.js analysis engine.`);
    return;
  }

  pythonProc = proc;

  // CRITICAL: Handle spawn errors (e.g., ENOENT in Node-only Cloud Run containers) so process never exits(1)
  proc.on('error', (err: NodeJS.ErrnoException) => {
    pythonProc = null;
    pythonAvailable = false;
    if (err.code === 'ENOENT') {
      pythonDisabled = true;
      console.log('python3 is not installed in this container; serving all /api/* routes via built-in Node.js analysis engine.');
    } else {
      console.warn(`Python backend spawn error (${err.message}); falling back to built-in Node.js analysis engine.`);
    }
  });

  proc.stdout?.on('data', (chunk) => {
    process.stdout.write(`[py] ${chunk.toString()}`);
  });
  proc.stderr?.on('data', (chunk) => {
    process.stderr.write(`[py-err] ${chunk.toString()}`);
  });
  proc.on('exit', (code) => {
    pythonAvailable = false;
    pythonProc = null;
    if (!shuttingDown && !pythonDisabled) {
      console.error(`Python backend exited with code ${code}; restarting in 3s (Node.js fallback active meanwhile)...`);
      setTimeout(startPythonBackend, 3000);
    }
  });
}

function waitForPython(maxWaitMs = 4000): Promise<boolean> {
  if (pythonDisabled) return Promise.resolve(false);
  const started = Date.now();
  return new Promise((resolve) => {
    const ping = () => {
      if (pythonDisabled) return resolve(false);
      const req = http.request(
        { hostname: PY_HOST, port: PY_PORT, path: '/api/health', method: 'GET', timeout: 800 },
        (res) => {
          res.resume();
          const ok = res.statusCode === 200;
          if (ok) pythonAvailable = true;
          resolve(ok);
        }
      );
      req.on('error', () => {
        if (pythonDisabled || Date.now() - started >= maxWaitMs) resolve(false);
        else setTimeout(ping, 250);
      });
      req.on('timeout', () => {
        req.destroy();
        if (pythonDisabled || Date.now() - started >= maxWaitMs) resolve(false);
        else setTimeout(ping, 250);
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
      timeout: 25000,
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
    pythonAvailable = false;
    if (!res.headersSent) {
      void handleFallbackApi(req, res);
    }
  });

  req.pipe(upstream);
}

async function boot(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Use Python backend when running & healthy; otherwise serve identically via Node.js fallback engine
  app.all('/api/*', (req: Request, res: Response) => {
    if (pythonAvailable && !pythonDisabled) {
      proxyToPython(req, res);
    } else {
      void handleFallbackApi(req, res);
    }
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

  // Bind port immediately so Cloud Run readiness probe succeeds fast
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`CHRISTO ANALYSE listening on http://0.0.0.0:${PORT}`);
    // Start optional Python engine asynchronously without blocking server readiness
    startPythonBackend();
    void waitForPython(4000).then((ready) => {
      if (ready) {
        console.log(`Python analysis engine active on http://${PY_HOST}:${PY_PORT}`);
      } else {
        console.log('Serving /api/* routes via built-in Node.js analysis engine.');
      }
    });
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
