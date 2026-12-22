const cron = require('node-cron');
const { db } = require('./db');
const { syncOrdersFromTally } = require('./tally');
const { sendReminderEmail, sendManagerOverdueEmail, sendPushToAll, sendPushToSalesman } = require('./mailer');

function getDaysLeft(deadlineStr) {
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(deadlineStr); d.setHours(0,0,0,0);
  return Math.round((d - today) / 86400000);
}

function getDaysSince(dateStr) {
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(dateStr); d.setHours(0,0,0,0);
  return Math.round((today - d) / 86400000);
}

function buildMessage(order, daysLeft) {
  if (daysLeft < 0) return `OVERDUE: Order ${order.order_number} for ${order.customer_name} was due ${Math.abs(daysLeft)} day(s) ago`;
  if (daysLeft === 0) return `URGENT: Order ${order.order_number} for ${order.customer_name} is due TODAY`;
  return `Reminder: Order ${order.order_number} for ${order.customer_name} is due in ${daysLeft} day(s)`;
}

async function checkDeadlines() {
  const configResult = await db.execute('SELECT * FROM reminder_config WHERE id = 1');
  const config = configResult.rows[0];
  if (!config) return;

  const thresholds = String(config.days_before)
    .split(',').map(d => parseInt(d.trim(), 10))
    .filter(d => !isNaN(d) && d >= 0)
    .sort((a, b) => b - a);

  const ordersResult = await db.execute("SELECT * FROM orders WHERE status = 'pending'");

  for (const order of ordersResult.rows) {
    const daysLeft = getDaysLeft(order.delivery_deadline);
    const due = thresholds.filter(t => daysLeft <= t);
    if (!due.length) continue;

    // Only the most urgent reminder reached, and only once: an order added late
    // (say 1 day before) gets one reminder, not the 7-, 4- and 2-day ones together.
    const target = Math.min(...due);
    const sent = (await db.execute({
      sql: "SELECT MIN(days_before_deadline) AS m FROM notifications WHERE order_id=? AND type IN ('in-app','email','push')",
      args: [order.id],
    })).rows[0];
    if (sent && sent.m !== null && sent.m !== undefined && Number(sent.m) <= target) continue;

    const message = buildMessage(order, daysLeft);
    // Record it first, so a failed email can't make it repeat on the next run
    await db.execute({
      sql: `INSERT INTO notifications (order_id,salesman_name,salesman_email,message,type,days_before_deadline,sent_at,is_read) VALUES (?,?,?,?,?,?,?,0)`,
      args: [order.id, order.salesman_name, order.salesman_email, message, config.inapp_enabled ? 'in-app' : 'push', target, new Date().toISOString()],
    });
    console.log(`[Scheduler] Reminder: ${order.order_number} (≤${target}d)`);

    sendPushToSalesman(
      order.salesman_name,
      `Order Tracker — ${daysLeft <= 0 ? 'OVERDUE' : `${daysLeft}d left`}`,
      message,
      order.id
    ).catch(() => {});

    if (config.email_enabled && order.salesman_email) {
      sendReminderEmail(order.salesman_email, order.salesman_name, order, daysLeft)
        .then(() => console.log(`[Scheduler] Email: ${order.order_number} → ${order.salesman_email}`))
        .catch(err => console.error(`[Scheduler] Email failed ${order.order_number}:`, err.message));
    }
  }
}

async function checkManagerOverdue() {
  const ordersResult = await db.execute("SELECT * FROM orders WHERE status = 'pending'");
  for (const order of ordersResult.rows) {
    const daysLeft = getDaysLeft(order.delivery_deadline);

    // Due today
    if (daysLeft === 0) {
      const exists = (await db.execute({
        sql: "SELECT id FROM notifications WHERE order_id=? AND type='manager-due-today'",
        args: [order.id],
      })).rows[0];
      if (!exists) {
        const message = `DUE TODAY: Order ${order.order_number} for ${order.customer_name} — Salesman: ${order.salesman_name}`;
        await db.execute({
          sql: `INSERT INTO notifications (order_id,salesman_name,salesman_email,message,type,days_before_deadline,sent_at,is_read) VALUES (?,?,?,?,'manager-due-today',0,?,0)`,
          args: [order.id, 'Manager', process.env.MANAGER_EMAIL || '', message, new Date().toISOString()],
        });
        sendManagerOverdueEmail(order, 0)
          .then(() => console.log(`[Scheduler] Manager due-today email: ${order.order_number}`))
          .catch(err => console.error(`[Scheduler] Manager due-today email failed ${order.order_number}:`, err.message));
        sendPushToSalesman(order.salesman_name, '📦 Order Due TODAY', `Order ${order.order_number} for ${order.customer_name} is due today`, order.id).catch(() => {});
      }
    }

    // Overdue
    if (daysLeft < 0) {
      const daysOverdue = Math.abs(daysLeft);
      const exists = (await db.execute({
        sql: "SELECT id FROM notifications WHERE order_id=? AND type='manager-overdue'",
        args: [order.id],
      })).rows[0];
      if (!exists) {
        const message = `OVERDUE: Order ${order.order_number} for ${order.customer_name} is ${daysOverdue} day(s) overdue`;
        await db.execute({
          sql: `INSERT INTO notifications (order_id,salesman_name,salesman_email,message,type,days_before_deadline,sent_at,is_read) VALUES (?,?,?,?,'manager-overdue',0,?,0)`,
          args: [order.id, 'Manager', process.env.MANAGER_EMAIL || '', message, new Date().toISOString()],
        });
        sendManagerOverdueEmail(order, daysOverdue)
          .then(() => console.log(`[Scheduler] Manager overdue email: ${order.order_number}`))
          .catch(err => console.error(`[Scheduler] Manager email failed ${order.order_number}:`, err.message));
      }
    }
  }
}

async function checkSalesManagerReminders() {
  // Who gets a notification for every order, and how many days before delivery:
  // Anoop and Shani on each of the 3 days before; Pranav the day before.
  const WATCHERS = { anoop: [3, 2, 1], shani: [3, 2, 1], pranav: [1] };
  const managers = (await db.execute('SELECT name, email FROM salesmen')).rows
    .filter(m => WATCHERS[String(m.name || '').trim().toLowerCase()]);
  if (managers.length === 0) return;

  const ordersResult = await db.execute("SELECT * FROM orders WHERE status = 'pending'");
  for (const order of ordersResult.rows) {
    const daysLeft = getDaysLeft(order.delivery_deadline);
    if (daysLeft < 1 || daysLeft > 3) continue;

    const type = `sales-mgr-${daysLeft}day`;
    const daysLabel = daysLeft === 1 ? 'due tomorrow' : `due in ${daysLeft} days`;
    const pushTitle = daysLeft === 1 ? 'Order Due Tomorrow' : `Order Due in ${daysLeft} Days`;

    for (const mgr of managers) {
      if (!WATCHERS[String(mgr.name).trim().toLowerCase()].includes(daysLeft)) continue;
      const exists = (await db.execute({
        sql: 'SELECT id FROM notifications WHERE order_id=? AND type=? AND LOWER(salesman_name)=LOWER(?)',
        args: [order.id, type, mgr.name],
      })).rows[0];

      if (!exists) {
        const message = `Order ${order.order_number} for ${order.customer_name} is ${daysLabel} — Salesman: ${order.salesman_name}`;
        await db.execute({
          sql: `INSERT INTO notifications (order_id,salesman_name,salesman_email,message,type,days_before_deadline,sent_at,is_read) VALUES (?,?,?,?,?,?,?,0)`,
          args: [order.id, mgr.name, mgr.email, message, type, daysLeft, new Date().toISOString()],
        });
        if (mgr.email) {
          sendReminderEmail(mgr.email, mgr.name, order, daysLeft)
            .then(() => console.log(`[Scheduler] Sales mgr ${type} email: ${order.order_number} → ${mgr.email}`))
            .catch(err => console.error(`[Scheduler] Sales mgr email failed ${order.order_number}:`, err.message));
        }
        sendPushToSalesman(mgr.name, pushTitle, message, order.id).catch(() => {});
      }
    }
  }
}

// Once an order is 7 days overdue (and still not completed), notify its salesperson,
// Anoop and Shani once. Orders that were already past that point when this started
// (deadline before OVERDUE7_FROM) are left out, so there's no burst of old ones.
const OVERDUE7_FROM = '2026-12-16';
async function checkOverdue7() {
  const ordersResult = await db.execute({
    sql: "SELECT * FROM orders WHERE status = 'pending' AND delivery_deadline >= ?",
    args: [OVERDUE7_FROM],
  });
  for (const order of ordersResult.rows) {
    const daysLeft = getDaysLeft(order.delivery_deadline);
    if (daysLeft > -7) continue;
    const late = -daysLeft;
    const recipients = [...new Set([order.salesman_name, 'Anoop', 'Shani']
      .filter(Boolean).map(n => String(n).trim()).filter(Boolean)
      .map(n => n.toLowerCase()))];
    for (const who of recipients) {
      const exists = (await db.execute({
        sql: "SELECT id FROM notifications WHERE order_id=? AND type='overdue-7' AND LOWER(salesman_name)=?",
        args: [order.id, who],
      })).rows[0];
      if (exists) continue;
      const name = who === String(order.salesman_name || '').trim().toLowerCase() ? order.salesman_name : who[0].toUpperCase() + who.slice(1);
      const message = `Order ${order.order_number} for ${order.customer_name} is ${late} days overdue — Salesman: ${order.salesman_name}`;
      await db.execute({
        sql: `INSERT INTO notifications (order_id,salesman_name,salesman_email,message,type,days_before_deadline,sent_at,is_read) VALUES (?,?,?,?,'overdue-7',?,?,0)`,
        args: [order.id, name, '', message, daysLeft, new Date().toISOString()],
      });
      console.log(`[Scheduler] 7 days overdue: ${order.order_number} → ${name}`);
      sendPushToSalesman(name, '⚠️ Order 7 Days Overdue', message, order.id).catch(() => {});
    }
  }
}

async function checkFollowUpReminders() {
  const ordersResult = await db.execute("SELECT * FROM orders WHERE status = 'pending'");

  for (const order of ordersResult.rows) {
    const daysSince = getDaysSince(order.order_date);
    if (daysSince < 7) continue;

    const exists = (await db.execute({
      sql: "SELECT id FROM notifications WHERE order_id=? AND type='follow-up'",
      args: [order.id],
    })).rows[0];

    if (!exists) {
      const message = `Follow-up: Check with ${order.customer_name} on Order ${order.order_number} — placed ${daysSince} day(s) ago`;
      await db.execute({
        sql: `INSERT INTO notifications (order_id,salesman_name,salesman_email,message,type,days_before_deadline,sent_at,is_read) VALUES (?,?,?,?,'follow-up',7,?,0)`,
        args: [order.id, order.salesman_name, order.salesman_email, message, new Date().toISOString()],
      });
      console.log(`[Scheduler] Follow-up: ${order.order_number} (${daysSince}d since order)`);
    }
  }
}

// The daily run happens once per day (India time), at 11:30 AM or the first time the
// server is awake after that. Render's free plan sleeps the server, so a GitHub job
// wakes it and calls /api/cron/daily at 11:30; the in-process timer is a backup.
function istNow() {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  return { date: ist.toISOString().slice(0, 10), minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes() };
}

async function runDaily(source) {
  const { date, minutes } = istNow();
  if (minutes < 11 * 60 + 30) return { ran: false, reason: 'before 11:30 AM' };
  // Claim today's run; only one caller wins
  const claim = await db.execute({
    sql: 'UPDATE reminder_config SET last_daily_run = ? WHERE id = 1 AND (last_daily_run IS NULL OR last_daily_run <> ?)',
    args: [date, date],
  });
  if (claim.rowsAffected === 0) return { ran: false, reason: 'already ran today' };

  console.log(`[Scheduler] Daily run for ${date} (${source})`);
  try { await syncOrdersFromTally(); } catch (e) { console.error('[Scheduler] Tally sync failed:', e.message); }
  await checkDeadlines();
  await checkManagerOverdue();
  await checkSalesManagerReminders();
  await checkOverdue7();
  await checkFollowUpReminders();
  return { ran: true, date };
}

function startScheduler() {
  cron.schedule('30 11 * * *', () => {
    runDaily('timer').catch(err => console.error('[Scheduler] Daily run failed:', err.message));
  }, { timezone: 'Asia/Kolkata' });

  // Catch up if the server was asleep at 11:30 (does nothing before 11:30 or if done today)
  setTimeout(() => {
    runDaily('startup').catch(err => console.error('[Scheduler] Daily run failed:', err.message));
  }, 2000);
}

async function runNow() {
  console.log('[Scheduler] Manual trigger — running all checks now');
  await checkDeadlines();
  await checkManagerOverdue();
  await checkSalesManagerReminders();
}

module.exports = { startScheduler, runNow, runDaily };
