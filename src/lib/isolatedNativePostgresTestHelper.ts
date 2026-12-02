// Test-only opt-in. Never discovers or connects to an existing PostgreSQL server.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';

export const nativeSqlRequested = () => process.env.SETT_NATIVE_SQL === '1';

export class IsolatedNativePostgres {
  private root: string;
  private data: string;
  private token = randomUUID();
  private bin: string;
  private client: string;
  private port: number;
  private initialized = false;
  private closed = false;
  readonly env: NodeJS.ProcessEnv;
  constructor() {
    if (!nativeSqlRequested()) throw new Error('Native SQL requires SETT_NATIVE_SQL=1');
    const serverBin = process.env.SETT_NATIVE_PG_BIN;
    const clientBin = process.env.SETT_NATIVE_PG_CLIENT_BIN;
    if (!serverBin || !clientBin || !isAbsolute(serverBin) || !isAbsolute(clientBin)) {
      throw new Error('SETT_NATIVE_PG_BIN and SETT_NATIVE_PG_CLIENT_BIN must be explicit absolute binary directories');
    }
    this.bin = realpathSync(serverBin);
    this.client = realpathSync(join(clientBin, 'psql'));
    for (const name of ['initdb', 'pg_ctl', 'postgres']) realpathSync(join(this.bin, name));
    this.root = mkdtempSync(join(realpathSync(tmpdir()), 'sett-native-sql-'));
    this.data = join(this.root, 'data');
    writeFileSync(join(this.root, 'owner'), this.token, { flag: 'wx', mode: 0o600 });
    // Exclude PGHOST/PGSERVICE/PGOPTIONS, preload hooks and inherited credentials.
    this.env = { PATH: '/usr/bin:/bin', HOME: this.root, LC_ALL: 'C', TZ: 'UTC' };
  }
  private command(name: string, args: string[]) {
    return execFileSync(join(this.bin, name), args, { env: this.env, encoding: 'utf8', timeout: 60000 });
  }
  async start() {
    try {
      const server = createServer();
      this.port = await new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          if (!address || typeof address === 'string') return reject(new Error('Missing loopback port'));
          server.close(error => error ? reject(error) : resolve(address.port));
        });
      });
      this.command('initdb', ['-D', this.data, '-U', 'postgres', '--auth-local=reject', '--auth-host=trust', '--encoding=UTF8', '--no-locale']);
      this.initialized = true;
      writeFileSync(join(this.data, 'pg_hba.conf'), 'host all all 127.0.0.1/32 trust\n');
      // A port collision fails startup. No fallback to another running database.
      this.command('pg_ctl', ['-D', this.data, '-l', join(this.root, 'postgres.log'), '-w', '-t', '30', '-o', `-h 127.0.0.1 -p ${this.port} -k ''`, 'start']);
      const proof = this.sql("select current_setting('data_directory'),current_setting('listen_addresses'),current_setting('unix_socket_directories');").stdout.trim();
      if (proof !== `${this.data}|127.0.0.1|`) throw new Error('Native PostgreSQL isolation mismatch');
      console.info('SETT_NATIVE_SQL_STARTED', JSON.stringify({ root: this.root, port: this.port, listen: '127.0.0.1', sockets: false }));
    } catch (error) {
      this.cleanup();
      throw error;
    }
  }
  connection() {
    if (this.closed || !existsSync(join(this.data, 'postmaster.pid'))) throw new Error('Owned native server is not running');
    const pid = readFileSync(join(this.data, 'postmaster.pid'), 'utf8').split('\n');
    if (pid[1] !== this.data || Number(pid[3]) !== this.port) throw new Error('Native PostgreSQL ownership mismatch');
    return { file: this.client, args: ['-X', '-At', '-h', '127.0.0.1', '-p', String(this.port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], env: this.env };
  }
  sql(input: string, _options?: { phase?: string }) {
    const { file, args, env } = this.connection();
    return { stdout: execFileSync(file, args, { env, input, encoding: 'utf8', timeout: 45000, maxBuffer: 16 * 1024 * 1024 }) };
  }
  cleanup() {
    if (this.closed) return { cleanup: true };
    if (readFileSync(join(this.root, 'owner'), 'utf8') !== this.token || realpathSync(this.root) !== this.root) throw new Error('Refusing cleanup: ownership mismatch');
    if (this.initialized && existsSync(join(this.data, 'postmaster.pid'))) {
      this.connection();
      this.command('pg_ctl', ['-D', this.data, '-m', 'immediate', '-w', '-t', '30', 'stop']);
    }
    if (existsSync(join(this.data, 'postmaster.pid'))) throw new Error('Owned postmaster still exists');
    rmSync(this.root, { recursive: true });
    this.closed = true;
    const evidence = { root: this.root, pidFileAbsent: true, rootAbsent: !existsSync(this.root), cleanup: !existsSync(this.root) };
    console.info('SETT_NATIVE_SQL_CLEANUP', JSON.stringify(evidence));
    return evidence;
  }
}
