const mysql = require('mysql2/promise');
const { run } = require('./store');
const { connect } = require('./sheets');

async function main() {
  const url = process.env.HDWORK2_PERFORMANCE_WORKER_MYSQL_URL;
  if (!url || !process.env.HDWORK2_PERFORMANCE_GOOGLE_KEY_FILE) throw Error('Konfigurasi worker belum lengkap.');
  const pool = mysql.createPool({ uri: url, connectionLimit: 1, dateStrings: true, timezone: 'Z' });
  try { await run(pool, connect); }
  finally { await pool.end(); }
}

main().catch(() => {
  console.error('Performance Sync gagal. Periksa riwayat sinkronisasi dan konfigurasi worker.');
  process.exitCode = 1;
});
