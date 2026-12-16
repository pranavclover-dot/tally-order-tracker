require('dotenv').config();
const crypto = require('crypto');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const PROMPT = `You are reading a sales order document image from an Indian business (Tally ERP format).

Extract the following fields and return ONLY a valid JSON object. No explanation, no markdown.

{
  "order_number": "voucher/order/SO number (string)",
  "customer_name": "consignee / ship-to / buyer / party name (string)",
  "customer_phone": "customer's mobile / phone number, digits only (string, null if not on the document)",
  "salesman_name": "salesman name from 'Salesman:' label (string, null if not found)",
  "order_date": "document date in YYYY-MM-DD",
  "delivery_deadline": "delivery date in YYYY-MM-DD (see rules below)",
  "amount": total order amount as a plain number,
  "advance": amount written next to "BR" (advance already paid) as a plain number, null if not written,
  "balance": amount written next to "Balance" / "Bal" (payment still due) as a plain number, null if not written,
  "line_items": [
    {
      "product_name": "item name",
      "quantity": numeric quantity,
      "amount": line item amount as plain number,
      "delivery_deadline": "per-item date YYYY-MM-DD or null"
    }
  ]
}

DELIVERY DATE RULES (priority order):
1. "Terms of Delivery" field — often "DISPATCH-07-06-2026" or "DISPATCH 07/06/2026". Format DISPATCH-DD-MM-YYYY → YYYY-MM-DD.
2. Any field labelled "Delivery Date", "Ship By", "Due Date", "Dispatch Date".
3. "Due on" column in line items table — use latest date as overall deadline.
4. If no date found, set delivery_deadline = order_date + 12 days.

DATE FORMAT: Indian DD-MM-YYYY or DD/MM/YYYY (day first). e.g. "07-06-2026" → 2026-06-07.

AMOUNT: Final total (bottom right, "Total" or "INR ... Only"). Plain number: 26387 not "₹26,387".

ADVANCE AND BALANCE: Often handwritten on the order, e.g. "BR 5000" or "BR - 5,000" and "Balance 21387" or "Bal 21,387".
"BR" is the advance the customer has paid; "Balance" is the payment still left. Plain numbers only. Use null if not written.

LINE ITEMS: Extract all product rows. Empty array [] if no table exists.

Return ONLY the JSON object. No other text.`;

// Simple in-memory cache — keyed by hash of image buffers, max 50 entries
const cache = new Map();
const CACHE_MAX = 50;

function hashFiles(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(f.buffer);
  return h.digest('hex');
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    // evict oldest entry
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, value);
}

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

async function extractOrderFromImage(files) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set in environment');

  const fileList = Array.isArray(files) ? files : [files];

  // Check cache first
  const cacheKey = hashFiles(fileList);
  if (cache.has(cacheKey)) {
    console.log('[Gemini] Cache hit — returning cached result');
    return cache.get(cacheKey);
  }

  const genAI = new GoogleGenerativeAI(key);
  // Pass timeout via requestOptions (second arg to getGenerativeModel)
  const model = genAI.getGenerativeModel(
    { model: 'gemini-3.5-flash-lite' },
    { timeout: 30000 }
  );

  const imageParts = fileList.slice(0, 3).map(({ buffer, mimeType }) => ({
    inlineData: {
      data: buffer.toString('base64'),
      mimeType: mimeType || 'image/jpeg',
    },
  }));

  // Race the API call against a 30-second timeout
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Gemini request timed out after 30s')), 30000)
  );

  const result = await Promise.race([
    model.generateContent([PROMPT, ...imageParts]),
    timeoutPromise,
  ]);

  const raw = result.response.text().trim();
  console.log('[Gemini] raw response (first 300):', raw.slice(0, 300));

  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`Could not parse order data from image. Model replied: ${raw.slice(0, 200)}`);

  const data = JSON.parse(match[0]);

  // advance / balance: plain numbers; if only one is written, work out the other from the total
  const num = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : null; };
  data.advance = num(data.advance);
  data.balance = num(data.balance);
  const total = num(data.amount);
  if (total != null && data.advance != null && data.balance == null) data.balance = Math.max(0, total - data.advance);
  if (total != null && data.balance != null && data.advance == null) data.advance = Math.max(0, total - data.balance);

  if (!data.delivery_deadline && data.order_date) {
    data.delivery_deadline = addDays(data.order_date, 12);
  } else if (!data.delivery_deadline) {
    data.delivery_deadline = addDays(new Date().toISOString().split('T')[0], 12);
  }

  cacheSet(cacheKey, data);
  return data;
}

// ---- Completing orders from photos ----
const COMPLETE_PROMPT = `This photo is proof that a sales order from an Indian business has been delivered or completed.
It may be a delivery challan, tax invoice, sales order copy, signed receipt, or a photo of goods with a slip or bill.

Find every sales order shown and return ONLY a valid JSON object, no explanation, no markdown:
{
  "orders": [
    { "order_number": "the SALES ORDER number (Sales Order No / SO No / Order No / Voucher No) as written, null if not visible",
      "other_numbers": ["any other reference numbers on it: challan no, invoice no, bill no, LR no"],
      "customer_name": "party / consignee / customer / buyer name (string, null if not visible)" }
  ]
}
If there is no sales order number, put the invoice or bill number in order_number.
List each different order once. If nothing readable is shown, return {"orders": []}.`;

async function readCompletionPhoto(file) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set in environment');
  const model = new GoogleGenerativeAI(key).getGenerativeModel({ model: 'gemini-3.5-flash-lite' }, { timeout: 30000 });
  const ask = () => Promise.race([
    model.generateContent([COMPLETE_PROMPT, { inlineData: { data: file.buffer.toString('base64'), mimeType: file.mimeType || 'image/jpeg' } }]),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Reading the photo timed out')), 30000)),
  ]);
  let result;
  try { result = await ask(); }
  catch (err) { // one retry: the AI service sometimes fails once when busy
    console.error('[CompletePhotos] retrying after:', err.message);
    await new Promise(r => setTimeout(r, 1500));
    result = await ask();
  }
  const raw = result.response.text().trim();
  const match = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').match(/\{[\s\S]*\}/);
  if (!match) return [];
  const data = JSON.parse(match[0]);
  return (Array.isArray(data.orders) ? data.orders : [])
    .map(o => ({ order_number: o.order_number ? String(o.order_number).trim() : null,
                 other_numbers: (Array.isArray(o.other_numbers) ? o.other_numbers : []).map(n => String(n || '').trim()).filter(Boolean).slice(0, 5),
                 customer_name: o.customer_name ? String(o.customer_name).trim() : null }))
    .filter(o => o.order_number || o.other_numbers.length || o.customer_name);
}

module.exports = { extractOrderFromImage, readCompletionPhoto };
