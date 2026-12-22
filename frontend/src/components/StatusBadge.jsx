import { useState } from 'react';
import api from '../api/client';
import { canMarkReady, canMarkDispatchReady } from '../managers';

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

const fmt = iso => iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

function Switch({ on, onColor, saving, onClick, label }) {
  return (
    <button onClick={onClick} disabled={saving} role="switch" aria-checked={on}
      title={on ? `Tap to mark NOT ${label.toLowerCase()}` : `Tap to mark ${label.toLowerCase()}`}
      className={`relative inline-flex items-center h-5 w-9 rounded-full transition-colors shrink-0 ${on ? onColor : 'bg-gray-300'} ${saving ? 'opacity-50' : ''}`}>
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${on ? 'translate-x-4' : 'translate-x-0.5'}`} />
      <span className="sr-only">{label}</span>
    </button>
  );
}

// Anuradha, Anoop, Aarti and Neeraj get a green Packed switch; Neeraj also gets an
// orange Ready switch. When either is on, everyone sees it in place of the status;
// the order stays in the list.
export default function StatusBadge({ order, styles, onChange }) {
  const me = localStorage.getItem('salesmanName') || '';
  const open = order.status !== 'completed' && order.status !== 'cancelled';
  const canPacked = canMarkReady(me) && open;
  const canReady = canMarkDispatchReady(me) && open;
  const both = canPacked && canReady;
  const [saving, setSaving] = useState('');
  const packed = !!Number(order.ready);
  const ready = !!Number(order.dispatch_ready);

  const toggle = (kind) => async e => {
    e.stopPropagation();
    if (saving) return;
    setSaving(kind);
    try {
      const url = kind === 'packed' ? `/orders/${order.id}/ready` : `/orders/${order.id}/dispatch-ready`;
      const { data } = await api.patch(url, { ready: kind === 'packed' ? !packed : !ready, by: me });
      onChange?.(order.id, data);
    } catch (err) {
      alert(err.response?.data?.error || `Could not update ${kind === 'packed' ? 'Packed' : 'Ready'}`);
    } finally { setSaving(''); }
  };

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {packed && (
        <span title={`Packed - marked by ${order.ready_by || '?'}${order.ready_at ? ' · ' + fmt(order.ready_at) : ''}`}
          className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500 text-white whitespace-nowrap">
          ✓ Packed
        </span>
      )}
      {ready && (
        <span title={`Ready - marked by ${order.dispatch_ready_by || '?'}${order.dispatch_ready_at ? ' · ' + fmt(order.dispatch_ready_at) : ''}`}
          className="px-2 py-0.5 rounded-full text-xs font-semibold bg-orange-500 text-white whitespace-nowrap">
          ✓ Ready
        </span>
      )}
      {!packed && !ready && <Pill order={order} styles={styles} />}
      {canPacked && (
        <span className="inline-flex items-center gap-1">
          {both && <span className="text-[10px] text-gray-500">Packed</span>}
          <Switch on={packed} onColor="bg-emerald-500" saving={saving === 'packed'} onClick={toggle('packed')} label="Packed" />
        </span>
      )}
      {canReady && (
        <span className="inline-flex items-center gap-1">
          {both && <span className="text-[10px] text-gray-500">Ready</span>}
          <Switch on={ready} onColor="bg-orange-500" saving={saving === 'ready'} onClick={toggle('ready')} label="Ready" />
        </span>
      )}
    </div>
  );
}
