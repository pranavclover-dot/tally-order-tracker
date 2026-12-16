// Status pill for the order lists. When only some items of a split order have
// been dispatched it shows how many are still pending (e.g. "1 pending").
export default function StatusBadge({ order, styles }) {
  const total = Number(order.item_count) || 0;
  const done = Number(order.item_dispatched) || 0;
  const open = order.status === 'pending' || order.status === 'shipped';
  if (open && total > 0 && done > 0) {
    const left = total - done;
    const label = left > 0 ? `${left} pending` : 'all dispatched';
    const cls = left > 0 ? 'bg-orange-100 text-orange-700' : 'bg-yellow-100 text-yellow-700';
    return (
      <span title={`${done} of ${total} items dispatched`} className={`px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${cls}`}>
        {label}
      </span>
    );
  }
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${styles[order.status] || ''}`}>
      {order.status}
    </span>
  );
}
