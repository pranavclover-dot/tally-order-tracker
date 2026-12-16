// Matches what was read from a completion photo ({ order_number, other_numbers, customer_name })
// to an order. Careful on purpose: an order is only picked when exactly one fits. Otherwise the
// photo is reported as "no match" or "several match" and nothing is completed.
//
// Order of checks, strongest first:
//   1. an exact order number match, using any number on the photo (sales order no. first)
//   2. the sales order number's digits ("SO-0456" vs "456")
//   3. the number belongs to an order that's already completed
//   4. the customer name, when exactly one open order has that customer
// Whenever a number points at an order whose customer differs from the name on the photo,
// nothing is completed.

const normNo = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const digits = s => normNo(s).replace(/\D/g, '').replace(/^0+/, '');
const normName = s => String(s || '').toLowerCase().replace(/&/g, ' and ')
  .replace(/\b(m\/s|ms|mr|mrs|shri|smt|sri)\b\.?/g, ' ')
  .replace(/[^a-z0-9]/g, '');

function namesFit(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x));
}

// returns { result: 'match', order } | { result: 'ambiguous', orders } | { result: 'already_completed', order } | { result: 'no_match' }
function matchOrder(read, open, done = []) {
  const name = read.customer_name;
  const primary = normNo(read.order_number);
  const numbers = [primary, ...(read.other_numbers || []).map(normNo)].filter((n, i, a) => n.length >= 2 && a.indexOf(n) === i);

  const decide = hits => {
    if (name && !hits.some(o => namesFit(o.customer_name, name))) return { result: 'ambiguous', orders: hits };
    if (hits.length === 1) return { result: 'match', order: hits[0] };
    const byName = name ? hits.filter(o => namesFit(o.customer_name, name)) : [];
    if (byName.length === 1) return { result: 'match', order: byName[0] };
    return { result: 'ambiguous', orders: hits };
  };

  // 1. exact number, any number on the photo
  for (const n of numbers) {
    const hits = open.filter(o => normNo(o.order_number) === n);
    if (hits.length) return decide(hits);
  }
  // 2. digits of the sales order number
  const d = digits(primary);
  if (d.length >= 2) {
    const hits = open.filter(o => digits(o.order_number) === d);
    if (hits.length) return decide(hits);
  }
  // 3. already completed
  const doneHits = done.filter(o => numbers.includes(normNo(o.order_number)) || (d.length >= 2 && digits(o.order_number) === d));
  if (doneHits.length) {
    const fit = name ? doneHits.find(o => namesFit(o.customer_name, name)) : doneHits[0];
    if (fit) return { result: 'already_completed', order: fit };
    return { result: 'ambiguous', orders: [...doneHits, ...open.filter(o => namesFit(o.customer_name, name))] };
  }
  // 4. customer name only
  if (name && normName(name).length >= 4) {
    const hits = open.filter(o => namesFit(o.customer_name, name));
    if (hits.length === 1) return { result: 'match', order: hits[0] };
    if (hits.length > 1) return { result: 'ambiguous', orders: hits };
  }
  return { result: 'no_match' };
}

module.exports = { matchOrder };
