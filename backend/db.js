const { createClient } = require('@libsql/client');

const db = createClient({
  url: process.env.TURSO_URL || 'file:orders.db',
  authToken: process.env.TURSO_TOKEN,
});

async function initDB() {
  await db.execute(`CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tally_id TEXT UNIQUE,
    order_number TEXT,
    customer_name TEXT,
    salesman_name TEXT,
    salesman_email TEXT,
    order_date TEXT,
    delivery_deadline TEXT,
    amount REAL,
    status TEXT DEFAULT 'pending',
    last_synced TEXT
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER,
    salesman_name TEXT,
    salesman_email TEXT,
    message TEXT,
    type TEXT,
    days_before_deadline INTEGER,
    sent_at TEXT,
    is_read INTEGER DEFAULT 0
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS salesmen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    email TEXT,
    phone TEXT
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS reminder_config (
    id INTEGER PRIMARY KEY,
    days_before TEXT DEFAULT '7,3,1',
    email_enabled INTEGER DEFAULT 1,
    inapp_enabled INTEGER DEFAULT 1
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    quantity REAL DEFAULT 1,
    amount REAL DEFAULT 0,
    delivery_deadline TEXT,
    status TEXT DEFAULT 'pending',
    proof_image TEXT,
    dispatched_at TEXT
  )`);
  // Older databases created order_items before these columns existed
  for (const col of ['status TEXT DEFAULT \'pending\'', 'proof_image TEXT', 'dispatched_at TEXT']) {
    try { await db.execute(`ALTER TABLE order_items ADD COLUMN ${col}`); } catch (_) {}
  }

  // Add proof_images column to orders if missing (migration)
  try {
    await db.execute('ALTER TABLE orders ADD COLUMN proof_images TEXT');
  } catch (_) {}

  // Advance paid ("BR" on the order) and balance still due (migration)
  try { await db.execute('ALTER TABLE orders ADD COLUMN advance REAL'); } catch (_) {}
  try { await db.execute('ALTER TABLE orders ADD COLUMN balance REAL'); } catch (_) {}

  // "Ready" flag set by the dispatch team (Anuradha, Anoop, Aarti)
  // Date (India time) of the last daily reminder run, so it runs once a day
  try { await db.execute('ALTER TABLE reminder_config ADD COLUMN last_daily_run TEXT'); } catch (_) {}

  // (the "ready" columns hold Packed; "dispatch_ready" is Neeraj's Ready switch)
  for (const col of ['ready INTEGER DEFAULT 0', 'ready_by TEXT', 'ready_at TEXT',
                     'dispatch_ready INTEGER DEFAULT 0', 'dispatch_ready_by TEXT', 'dispatch_ready_at TEXT']) {
    try { await db.execute(`ALTER TABLE orders ADD COLUMN ${col}`); } catch (_) {}
  }

  // Customer phone number (tap to call on the order card)
  try { await db.execute('ALTER TABLE orders ADD COLUMN customer_phone TEXT'); } catch (_) {}

  // Remarks on an order: add-only (no edit, no delete)
  await db.execute(`CREATE TABLE IF NOT EXISTS order_remarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    author TEXT,
    created_at TEXT NOT NULL
  )`);

  // Push subscriptions table
  await db.execute(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscription TEXT UNIQUE NOT NULL,
    salesman_name TEXT,
    created_at TEXT
  )`);
  // Migration: add salesman_name if missing
  try { await db.execute('ALTER TABLE push_subscriptions ADD COLUMN salesman_name TEXT'); } catch (_) {}

  // Seed default salesmen (name-only, no email required)
  const defaultSalesmen = ['Akansha', 'Asha', 'Pranav', 'Ashish', 'Harshit', 'Shatrughan', 'Sonam', 'Aarti'];
  for (const name of defaultSalesmen) {
    try {
      await db.execute({ sql: 'INSERT OR IGNORE INTO salesmen (name) VALUES (?)', args: [name] });
    } catch (_) {}
  }

  // Backfill salesman emails on every startup — fills any order missing an email
  try {
    const salesmenRows = (await db.execute({ sql: "SELECT name, email FROM salesmen WHERE email IS NOT NULL AND email != ''", args: [] })).rows;
    for (const s of salesmenRows) {
      await db.execute({
        sql: `UPDATE orders SET salesman_email = ? WHERE LOWER(salesman_name) = LOWER(?) AND (salesman_email IS NULL OR salesman_email = '')`,
        args: [s.email, s.name],
      });
    }
  } catch (_) {}

  const result = await db.execute('SELECT id FROM reminder_config WHERE id = 1');
  if (result.rows.length === 0) {
    await db.execute({
      sql: 'INSERT INTO reminder_config (id, days_before, email_enabled, inapp_enabled) VALUES (1, ?, 1, 1)',
      args: ['7,5,3'],
    });
  } else {
    // migrate old default to new default
    // Salespeople are reminded 7, 5 and 3 days before the delivery date
    await db.execute("UPDATE reminder_config SET days_before='7,5,3' WHERE id=1 AND days_before IN ('7,3,1','7,4,2')");
  }
}

module.exports = { db, initDB };
