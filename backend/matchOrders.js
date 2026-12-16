// Matches what was read from a completion photo ({ order_number, customer_name }) to an order.
// Careful on purpose: an order is only picked when exactly one fits. Otherwise the photo is
// reported as "no match" or "several match" and nothing is completed.

const normNo = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const digits = s => normNo(s).replace(/\D/g, '').replace(/^0+/, ''); // "SO-0456" and "456" match
const normName = s => String(s || '').toLowerCase().replace(/&/g, ' and ')
  .replace(/\b(m\/s|ms|mr|mrs|shri|smt|sri)\b\.?/g, ' ')
  .replace(/[^a-z0-9]/g, '');

function namesFit(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x));
}

// read: { order_number, customer_name }; open: orders not yet completed/cancelled; done: completed ones
// returns { result: 'match', order } | { result: 'ambiguous', orders } | { result: 'already_completed', order } | { result: 'no_match' }
function matchOrder(read, open, done = []) {
  const no = normNo(read.order_number);
  const name = read.customer_name;

  if (no.length >= 2) {
    // 1. same order number (ignoring spaces, dashes, slashes, case); 2. else same digits ("SO-0123" vs "123")
    const byNumber = list => {
      const exact = list.filter(o => normNo(o.order_number) === no);
      return exact.length || digits(no).length < 2 ? exact : list.filter(o => digits(o.order_number) === digits(no));
    };
    const hits = byNumber(open);
    // the number points at an order but the customer read from the photo is someone else: don't guess
    if (hits.length && name && !hits.some(o => namesFit(o.customer_name, name))) return { result: 'ambiguous', orders: hits };
    if (hits.length === 1) return { result: 'match', order: hits[0] };
    if (hits.length > 1) {
      const byName = name ? hits.filter(o => namesFit(o.customer_name, name)) : [];
      if (byName.length === 1) return { result: 'match', order: byName[0] };
      return { result: 'ambiguous', orders: hits };
    }
    // the number belongs to an order that's already completed
    const doneHits = byNumber(done);
    if (doneHits.length) {
      const fit = name ? doneHits.find(o => namesFit(o.customer_name, name)) : doneHits[0];
      if (fit) return { result: 'already_completed', order: fit };
      // number and customer point at different orders: don't guess
      return { result: 'ambiguous', orders: [...doneHits, ...open.filter(o => namesFit(o.customer_name, name))] };
    }
  }

  // 3. customer name, only when exactly one open order has that customer
  if (name && normName(name).length >= 4) {
    const hits = open.filter(o => namesFit(o.customer_name, name));
    if (hits.length === 1) return { result: 'match', order: hits[0] };
    if (hits.length > 1) return { result: 'ambiguous', orders: hits };
  }
  return { result: 'no_match' };
}

module.exports = { matchOrder };
