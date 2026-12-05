const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '../..');
const SERVER_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(SERVER_DIR, 'data');

const IS_SANDBOX = process.env.SANDBOX_MODE === 'true';
const SANDBOX_SESSION_ID = process.env.SANDBOX_SESSION_ID || '';

const PORT = Number(process.env.PORT || 3100);
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, 'itsm.db');

const EXTENSIONS_SEED_DIR = path.join(ROOT_DIR, 'extensions-seed');
const EXTENSIONS_REPO_DIR = path.join(DATA_DIR, 'extensions-repo');
const ACTIVE_EXTENSIONS_DIR = process.env.EXTENSIONS_DIR
  ? path.resolve(process.env.EXTENSIONS_DIR)
  : EXTENSIONS_REPO_DIR;

const SANDBOXES_DIR = path.join(DATA_DIR, 'sandboxes');
const UPLOADS_DIR = path.join(SERVER_DIR, 'uploads');

const JWT_SECRET = process.env.JWT_SECRET || 'nova-itsm-local-dev-jwt-secret-2026';
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'nova-itsm-local-enc-key-32bytes!';

const CONSOLE_ORIGIN = process.env.CONSOLE_ORIGIN || 'http://localhost:5173';
const PORTAL_ORIGIN = process.env.PORTAL_ORIGIN || 'http://localhost:5174';

module.exports = {
  ROOT_DIR,
  SERVER_DIR,
  DATA_DIR,
  IS_SANDBOX,
  SANDBOX_SESSION_ID,
  PORT,
  DB_PATH,
  EXTENSIONS_SEED_DIR,
  EXTENSIONS_REPO_DIR,
  ACTIVE_EXTENSIONS_DIR,
  SANDBOXES_DIR,
  UPLOADS_DIR,
  JWT_SECRET,
  ENCRYPTION_KEY,
  CONSOLE_ORIGIN,
  PORTAL_ORIGIN,
};
