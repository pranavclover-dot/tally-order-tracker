import { useState } from 'react';
import api from '../api/client';
import { canMarkReady } from '../managers';

// Status pill for the order lists. When only some items of a split order have
// been dispatched it shows how many are still pending (e.g. "1 pending").
function Pill({ order, styles }) {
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

// Anuradha, Anoop, Aarti and Neeraj get a Packed switch. When it's on, everyone
// sees a green "Packed" in place of the status; the order stays in the list.
export default function StatusBadge({ order, styles, onChange }) {
  const me = localStorage.getItem('salesmanName') || '';
  const canToggle = canMarkReady(me) && order.status !== 'completed' && order.status !== 'cancelled';
  const [saving, setSaving] = useState(false);
  const ready = !!Number(order.ready);
  const when = order.ready_at ? new Date(order.ready_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

  const toggle = async e => {
    e.stopPropagation();
    if (saving) return;
    setSaving(true);
    try {
      const { data } = await api.patch(`/orders/${order.id}/ready`, { ready: !ready, by: me });
      onChange?.(order.id, data);
    } catch (err) {
      alert(err.response?.data?.error || 'Could not update Packed');
    } finally { setSaving(false); }
  };

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {ready ? (
        <span title={`Packed - marked by ${order.ready_by || '?'}${when ? ' · ' + when : ''}`}
          className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500 text-white whitespace-nowrap">
          ✓ Packed
        </span>
      ) : (
        <Pill order={order} styles={styles} />
      )}
      {canToggle && (
        <button onClick={toggle} disabled={saving} role="switch" aria-checked={ready}
          title={ready ? 'Tap to mark NOT packed' : 'Tap to mark packed'}
          className={`relative inline-flex items-center h-5 w-9 rounded-full transition-colors shrink-0 ${ready ? 'bg-emerald-500' : 'bg-gray-300'} ${saving ? 'opacity-50' : ''}`}>
          <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${ready ? 'translate-x-4' : 'translate-x-0.5'}`} />
          <span className="sr-only">Packed</span>
        </button>
      )}
    </div>
  );
}
