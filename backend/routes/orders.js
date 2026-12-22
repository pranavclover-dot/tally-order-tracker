const express = require('express');
const multer = require('multer');
const router = express.Router();
const { db } = require('../db');
const { syncOrdersFromTally } = require('../tally');
const { extractOrderFromImage, readCompletionPhoto } = require('../gemini');
const { matchOrder } = require('../matchOrders');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

// customer phone: keep digits and a leading +, or null when blank
const phone = v => { const p = String(v ?? '').trim().replace(/[^\d+]/g, ''); return p ? p.slice(0, 15) : null; };

// advance / balance: a number, or null when left blank
const money = v => (v === '' || v == null || !Number.isFinite(parseFloat(v)) ? null : parseFloat(v));

function calcDaysLeft(deadlineStr) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const deadline = new Date(deadlineStr);
  deadline.setHours(0, 0, 0, 0);
  return Math.round((deadline - today) / (1000 * 60 * 60 * 24));
}

function attachDaysLeft(orders) {
  return orders.map((o) => {
    const proofCount = o.proof_images ? JSON.parse(o.proof_images).length : 0;
    const { proof_images, ...rest } = o;
    return { ...rest, daysLeft: calcDaysLeft(o.delivery_deadline), proof_count: proofCount };
  });
}

// Returns unique salesman name→email pairs from the orders table
router.get('/salesman-emails', async (req, res) => {
  const result = await db.execute(
    `SELECT salesman_name, salesman_email FROM orders
     WHERE salesman_name != '' AND salesman_email != ''
     GROUP BY LOWER(salesman_name)`
  );
  res.json(result.rows);
});

// Other spellings of a salesperson's name seen on orders (so they still see those orders)
const NAME_ALIASES = { asha: ['aasha'], aarti: ['arti'], anoop: ['anoo'] };

router.get('/', async (req, res) => {
  const { status, salesman, urgency } = req.query;
  let sql = `SELECT o.*,
    (SELECT COUNT(*) FROM order_remarks r WHERE r.order_id = o.id) AS remark_count,
    (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id) AS item_count,
    (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status = 'dispatched') AS item_dispatched
    FROM orders o WHERE 1=1`;
  const args = [];

  if (status && status !== 'all') { sql += ' AND status = ?'; args.push(status); }
  if (salesman) {
    // Exact name match (a "contains" match let Priya see Priyanka's orders)
    const me = String(salesman).trim().toLowerCase();
    const names = [me, ...(NAME_ALIASES[me] || [])];
    sql += ` AND LOWER(TRIM(salesman_name)) IN (${names.map(() => '?').join(',')})`;
    args.push(...names);
  }
  sql += ' ORDER BY delivery_deadline ASC';

  const result = await db.execute({ sql, args });
  let orders = attachDaysLeft(result.rows.map(r => ({ ...r })));
  if (urgency === 'overdue') orders = orders.filter((o) => o.daysLeft < 0);
  else if (urgency === 'today') orders = orders.filter((o) => o.daysLeft === 0);
  else if (urgency === 'week') orders = orders.filter((o) => o.daysLeft >= 0 && o.daysLeft <= 7);

  res.json(orders);
});

router.get('/:id', async (req, res) => {
  const result = await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [req.params.id] });
  const order = result.rows[0];
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json({ ...order, daysLeft: calcDaysLeft(order.delivery_deadline) });
});

router.post('/', async (req, res) => {
  const { order_number, customer_name, salesman_name, salesman_email,
          order_date, delivery_deadline, amount, status } = req.body;

  if (!customer_name || !delivery_deadline)
    return res.status(400).json({ error: 'Customer name and delivery deadline are required' });
  if (money(req.body.advance) == null || money(req.body.balance) == null)
    return res.status(400).json({ error: 'Advance (BR) and Balance are required. Enter 0 if none.' });

  const tallyId = `MANUAL-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();

  const ins = await db.execute({
    sql: `INSERT INTO orders (tally_id, order_number, customer_name, salesman_name, salesman_email,
          order_date, delivery_deadline, amount, status, last_synced, advance, balance, customer_phone) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [
      tallyId,
      order_number || `ORD-${Date.now()}`,
      customer_name,
      salesman_name || '',
      salesman_email || '',
      order_date || new Date().toISOString().split('T')[0],
      delivery_deadline,
      parseFloat(amount) || 0,
      status || 'pending',
      now,
      money(req.body.advance),
      money(req.body.balance),
      phone(req.body.customer_phone),
    ],
  });

  const orderId = Number(ins.lastInsertRowid);

  // Save line items if provided (from photo scan)
  const lineItems = Array.isArray(req.body.line_items) ? req.body.line_items : [];
  for (const item of lineItems) {
    if (!item.product_name) continue;
    await db.execute({
      sql: 'INSERT INTO order_items (order_id, product_name, quantity, amount, delivery_deadline, status) VALUES (?,?,?,?,?,?)',
      args: [
        orderId,
        String(item.product_name).trim(),
        parseFloat(item.quantity) || 1,
        parseFloat(item.amount) || 0,
        item.delivery_deadline || null,
        'pending',
      ],
    });
  }

  const created = (await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [orderId] })).rows[0];
  res.status(201).json({ ...created, daysLeft: calcDaysLeft(created.delivery_deadline) });
});

router.post('/sync', async (req, res) => {
  try {
    const count = await syncOrdersFromTally();
    res.json({ success: true, count, message: `Synced ${count} orders from Tally` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/extract', upload.any(), async (req, res) => {
  const files = req.files?.length ? req.files : [];
  if (!files.length) return res.status(400).json({ error: 'No image uploaded' });
  try {
    const data = await extractOrderFromImage(files.map(f => ({ buffer: f.buffer, mimeType: f.mimetype })));
    res.json(data);
  } catch (err) {
    console.error('[Extract] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /orders/complete-from-photos — up to 6 photos (bill, challan, delivery photo). Each photo is
// read for order numbers / customer names; the one matching open order (anyone's) is marked
// completed with the photo kept as proof, and its salesman is notified.
const uploadPhotos = (req, res, next) => upload.array('photos', 6)(req, res, err => {
  if (!err) return next();
  res.status(400).json({ error: err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Up to 6 photos at a time' : err.message });
});
router.post('/complete-from-photos', uploadPhotos, async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
  const by = String(req.body.uploaded_by || '').slice(0, 40);

  // read the photos, three at a time
  const reads = new Array(files.length);
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < files.length) {
      const i = next++;
      try { reads[i] = { found: await readCompletionPhoto({ buffer: files[i].buffer, mimeType: files[i].mimetype }) }; }
      catch (err) { console.error('[CompletePhotos] read error:', err.message); reads[i] = { error: 'Could not read this photo' }; }
    }
  }));

  const all = (await db.execute('SELECT id, order_number, customer_name, salesman_name, status, proof_images FROM orders')).rows.map(r => ({ ...r }));
  const results = [];
  const { sendPushToSalesman } = require('../mailer');

  for (let i = 0; i < files.length; i++) {
    const photo = { index: i, found: reads[i].found || [], matches: [] };
    if (reads[i].error) { photo.error = reads[i].error; results.push(photo); continue; }
    if (!photo.found.length) { photo.error = 'No order number or customer name found in this photo'; results.push(photo); continue; }

    for (const read of photo.found) {
      const open = all.filter(o => o.status === 'pending' || o.status === 'shipped');
      const done = all.filter(o => o.status === 'completed');
      const m = matchOrder(read, open, done);
      const brief = o => ({ id: o.id, order_number: o.order_number, customer_name: o.customer_name, salesman_name: o.salesman_name });
      if (m.result === 'match') {
        const o = m.order;
        const proofs = o.proof_images ? JSON.parse(o.proof_images) : [];
        proofs.push(`data:${files[i].mimetype};base64,${files[i].buffer.toString('base64')}`);
        await db.execute({ sql: 'UPDATE orders SET status = ?, proof_images = ? WHERE id = ?', args: ['completed', JSON.stringify(proofs), o.id] });
        o.status = 'completed'; o.proof_images = JSON.stringify(proofs);
        photo.matches.push({ read, result: 'completed', order: brief(o) });
        if (o.salesman_name) {
          sendPushToSalesman(o.salesman_name, 'Order completed',
            `${o.order_number} – ${o.customer_name} was marked completed${by ? ' by ' + by : ''}.`, o.id).catch(() => {});
        }
      } else if (m.result === 'already_completed') {
        photo.matches.push({ read, result: 'already_completed', order: brief(m.order) });
      } else if (m.result === 'ambiguous') {
        photo.matches.push({ read, result: 'ambiguous', orders: m.orders.slice(0, 5).map(brief) });
      } else {
        photo.matches.push({ read, result: 'no_match' });
      }
    }
    results.push(photo);
  }
  res.json({ results, completed: results.reduce((n, p) => n + p.matches.filter(m => m.result === 'completed').length, 0) });
});

// Remarks: anyone can read and add; there is no way to edit or delete one
router.get('/:id/remarks', async (req, res) => {
  const rows = (await db.execute({ sql: 'SELECT id, text, author, created_at FROM order_remarks WHERE order_id = ? ORDER BY id', args: [req.params.id] })).rows;
  res.json(rows.map(r => ({ ...r })));
});

router.post('/:id/remarks', async (req, res) => {
  const text = String(req.body.text || '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ error: 'Write a remark first' });
  const exists = (await db.execute({ sql: 'SELECT id FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  if (!exists) return res.status(404).json({ error: 'Order not found' });
  const author = String(req.body.author || '').trim().slice(0, 40) || null;
  const created_at = new Date().toISOString();
  const ins = await db.execute({ sql: 'INSERT INTO order_remarks (order_id, text, author, created_at) VALUES (?,?,?,?)', args: [req.params.id, text, author, created_at] });
  res.status(201).json({ id: Number(ins.lastInsertRowid), text, author, created_at });
});

router.put('/:id', async (req, res) => {
  const { order_number, customer_name, salesman_name, salesman_email,
          order_date, delivery_deadline, amount, status } = req.body;

  if (!customer_name || !delivery_deadline)
    return res.status(400).json({ error: 'Customer name and delivery deadline are required' });
  if (('advance' in req.body || 'balance' in req.body) &&
      (money(req.body.advance) == null || money(req.body.balance) == null))
    return res.status(400).json({ error: 'Advance (BR) and Balance are required. Enter 0 if none.' });

  await db.execute({
    sql: `UPDATE orders SET order_number=?, customer_name=?, salesman_name=?, salesman_email=?,
          order_date=?, delivery_deadline=?, amount=?, status=? WHERE id=?`,
    args: [order_number, customer_name, salesman_name, salesman_email,
           order_date, delivery_deadline, parseFloat(amount) || 0, status, req.params.id],
  });

  if ('customer_phone' in req.body) {
    await db.execute({ sql: 'UPDATE orders SET customer_phone=? WHERE id=?', args: [phone(req.body.customer_phone), req.params.id] });
  }

  if ('advance' in req.body || 'balance' in req.body) {
    await db.execute({
      sql: 'UPDATE orders SET advance=?, balance=? WHERE id=?',
      args: [money(req.body.advance), money(req.body.balance), req.params.id],
    });
  }

  const updated = (await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  if (!updated) return res.status(404).json({ error: 'Order not found' });
  res.json({ ...updated, daysLeft: calcDaysLeft(updated.delivery_deadline) });
});

router.patch('/:id/deadline', async (req, res) => {
  const { delivery_deadline } = req.body;
  if (!delivery_deadline || !/^\d{4}-\d{2}-\d{2}$/.test(delivery_deadline))
    return res.status(400).json({ error: 'Invalid date format, expected YYYY-MM-DD' });
  await db.execute({ sql: 'UPDATE orders SET delivery_deadline = ? WHERE id = ?', args: [delivery_deadline, req.params.id] });
  const updated = (await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  if (!updated) return res.status(404).json({ error: 'Order not found' });
  res.json({ ...updated, daysLeft: calcDaysLeft(updated.delivery_deadline) });
});

// PATCH /orders/:id/ready — dispatch team marks an order ready (or not)
const READY_USERS = ['anuradha', 'anoop', 'aarti', 'neeraj'];
router.patch('/:id/ready', async (req, res) => {
  const by = String(req.body.by || '').trim();
  if (!READY_USERS.includes(by.toLowerCase())) return res.status(403).json({ error: 'Only Anuradha, Anoop, Aarti and Neeraj can mark orders packed' });
  const ready = req.body.ready ? 1 : 0;
  const r = await db.execute({
    sql: 'UPDATE orders SET ready = ?, ready_by = ?, ready_at = ? WHERE id = ?',
    args: [ready, ready ? by : null, ready ? new Date().toISOString() : null, req.params.id],
  });
  if (r.rowsAffected === 0) return res.status(404).json({ error: 'Order not found' });
  const updated = (await db.execute({ sql: 'SELECT id, ready, ready_by, ready_at FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  res.json({ ...updated });
});

// PATCH /orders/:id/dispatch-ready — Neeraj marks an order Ready (or not)
const DISPATCH_READY_USERS = ['neeraj'];
router.patch('/:id/dispatch-ready', async (req, res) => {
  const by = String(req.body.by || '').trim();
  if (!DISPATCH_READY_USERS.includes(by.toLowerCase())) return res.status(403).json({ error: 'Only Neeraj can mark orders ready' });
  const on = req.body.ready ? 1 : 0;
  const r = await db.execute({
    sql: 'UPDATE orders SET dispatch_ready = ?, dispatch_ready_by = ?, dispatch_ready_at = ? WHERE id = ?',
    args: [on, on ? by : null, on ? new Date().toISOString() : null, req.params.id],
  });
  if (r.rowsAffected === 0) return res.status(404).json({ error: 'Order not found' });
  const updated = (await db.execute({ sql: 'SELECT id, dispatch_ready, dispatch_ready_by, dispatch_ready_at FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  res.json({ ...updated });
});

router.patch('/:id/status', async (req, res) => {
  const { status } = req.body;
  const valid = ['pending', 'shipped', 'completed', 'cancelled'];
  if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });

  await db.execute({ sql: 'UPDATE orders SET status = ? WHERE id = ?', args: [status, req.params.id] });
  const updated = (await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  if (!updated) return res.status(404).json({ error: 'Order not found' });
  res.json({ ...updated, daysLeft: calcDaysLeft(updated.delivery_deadline) });
});

// PATCH /orders/:id/complete — mark completed with optional proof photos
router.patch('/:id/complete', upload.any(), async (req, res) => {
  const files = req.files || [];
  const proofImages = files.map(f => `data:${f.mimetype};base64,${f.buffer.toString('base64')}`);
  const proofJson = proofImages.length ? JSON.stringify(proofImages) : null;

  await db.execute({
    sql: 'UPDATE orders SET status=?, proof_images=COALESCE(?,proof_images) WHERE id=?',
    args: ['completed', proofJson, req.params.id],
  });
  const updated = (await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [req.params.id] })).rows[0];
  if (!updated) return res.status(404).json({ error: 'Order not found' });
  res.json({ ...updated, daysLeft: calcDaysLeft(updated.delivery_deadline) });
});

// GET /orders/:id/proof/:index — serve one proof image
router.get('/:id/proof/:index', async (req, res) => {
  const result = await db.execute({ sql: 'SELECT proof_images FROM orders WHERE id=?', args: [req.params.id] });
  const row = result.rows[0];
  if (!row?.proof_images) return res.status(404).json({ error: 'No proof uploaded' });
  const images = JSON.parse(row.proof_images);
  const img = images[parseInt(req.params.index, 10)];
  if (!img) return res.status(404).json({ error: 'Image not found' });
  const [meta, data] = img.split(',');
  const mimeType = meta.match(/:(.*?);/)?.[1] || 'image/jpeg';
  res.set('Content-Type', mimeType);
  res.send(Buffer.from(data, 'base64'));
});

router.delete('/all', async (req, res) => {
  await db.execute('DELETE FROM order_items');
  await db.execute('DELETE FROM order_remarks');
  await db.execute('DELETE FROM orders');
  res.json({ success: true });
});

router.delete('/:id', async (req, res) => {
  await db.execute({ sql: 'DELETE FROM order_remarks WHERE order_id = ?', args: [req.params.id] });
  const result = await db.execute({ sql: 'DELETE FROM orders WHERE id = ?', args: [req.params.id] });
  if (result.rowsAffected === 0) return res.status(404).json({ error: 'Order not found' });
  res.json({ success: true });
});

module.exports = router;
