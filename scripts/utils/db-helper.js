/**
 * db-helper.js - Standardized SQLite database helper
 * Use this instead of raw sqlite3.Database() for consistent configuration
 *
 * Usage:
 *   const db = require('./utils/db-helper.js');
 *   const database = db.connect('/path/to/db.db');
 *   // Use database.query(), database.get(), database.run()
 */

const sqlite3 = require('sqlite3').verbose();

const DEFAULT_TIMEOUT = 30000; // 30 seconds

/**
 * Open database with standard configuration
 */
function connect(dbPath, options = {}) {
  const timeout = options.timeout || DEFAULT_TIMEOUT;
  const wal = options.wal !== false; // WAL mode on by default

  const db = new sqlite3.Database(dbPath);
  db.configure('busyTimeout', timeout);

  if (wal) {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  return db;
}

/**
 * Promisified query helpers
 */
function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

module.exports = {
  connect,
  dbAll,
  dbGet,
  dbRun,
  DEFAULT_TIMEOUT
};
