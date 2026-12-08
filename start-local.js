import { execFileSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { Client } from 'pg';

const localContainer = 'appstore-db-local';

function docker(...args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  }).trim();
}

async function startLocal() {
  let container;
  try {
    [container] = JSON.parse(docker('inspect', localContainer));
  } catch {
    throw new Error('Could not inspect appstore-db-local. Check that Docker Desktop is running and the container exists.');
  }

  const bindings = container.HostConfig.PortBindings?.['5432/tcp'];
  if (bindings?.length !== 1 || bindings[0].HostIp !== '127.0.0.1') {
    throw new Error('The PostgreSQL container must publish its port on 127.0.0.1 only.');
  }

  if (docker('ps', '--filter', 'name=^/appstore-db$', '--format', '{{.Names}}')) {
    throw new Error('Stop appstore-db before using the local container. They share the same data volume.');
  }
  if (!container.State.Running) {
    docker('start', localContainer);
  }

  const settings = Object.fromEntries(container.Config.Env.map(entry => {
    const separator = entry.indexOf('=');
    return [entry.slice(0, separator), entry.slice(separator + 1)];
  }));
  const { POSTGRES_USER: user = 'postgres', POSTGRES_PASSWORD: password, POSTGRES_DB: database } = settings;
  if (!password || !database) {
    throw new Error('The local PostgreSQL container is missing its database configuration.');
  }

  const connection = new URL(`postgresql://127.0.0.1:${bindings[0].HostPort}`);
  connection.username = encodeURIComponent(user);
  connection.password = encodeURIComponent(password);
  connection.pathname = '/' + encodeURIComponent(database);
  const connectionString = connection.href;

  for (let attempt = 0; attempt < 15; attempt++) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 1000 });
    try {
      await client.connect();
      await client.query('SELECT 1 FROM public.apps LIMIT 1');
      process.env.DATABASE_URL = connectionString;
      break;
    } catch (error) {
      const starting = ['ECONNREFUSED', '57P03', 'ECONNRESET'].includes(error.code);
      if (!starting || attempt === 14) {
        throw new Error(`Local PostgreSQL is unavailable (${error.code || error.name}).`);
      }
      await setTimeout(1000);
    } finally {
      await client.end();
    }
  }

  await import('./appStoreEngine.js');
}

startLocal().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
