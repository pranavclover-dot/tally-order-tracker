import { useState, useEffect } from 'react';
import { X, User, Building2, Calendar, IndianRupee, Hash, Scissors, Eye, Pencil, Check, X as XIcon, FileText, Phone, MessageSquare } from 'lucide-react';
import DeadlineBadge from './DeadlineBadge';
import SplitBillModal from './SplitBillModal';
import CompleteOrderModal from './CompleteOrderModal';
import BillModal from './BillModal';
import api from '../api/client';

const telHref = p => 'tel:' + String(p || '').replace(/[^\d+]/g, '');
const remarkTime = iso => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// Remarks: anyone can add one; once added it can't be edited or deleted.
function Remarks({ orderId, onCount }) {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get(`/orders/${orderId}/remarks`).then(r => { setList(r.data); onCount?.(r.data.length); }).catch(() => setList([]));
  }, [orderId]);
  const add = async () => {
    if (!text.trim()) return;
    setSaving(true); setError('');
    try {
      const { data } = await api.post(`/orders/${orderId}/remarks`, { text, author: localStorage.getItem('salesmanName') || '' });
      const next = [...(list || []), data];
      setList(next); onCount?.(next.length); setText('');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the remark');
    } finally { setSaving(false); }
  };
  return (
    <div className="px-5 py-4 border-b bg-amber-50/40">
      {list === null ? <p className="text-sm text-gray-400">Loading remarks…</p> : (
        list.length === 0 ? <p className="text-sm text-gray-400 mb-3">No remarks yet.</p> : (
          <ul className="space-y-2 mb-3 max-h-56 overflow-y-auto">
            {list.map(r => (
              <li key={r.id} className="bg-white border border-amber-100 rounded-lg px-3 py-2">
                <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{r.text}</p>
                <p className="text-xs text-gray-400 mt-1">{r.author || 'Someone'} · {remarkTime(r.created_at)}</p>
              </li>
            ))}
          </ul>
        )
      )}
      <textarea value={text} onChange={e => setText(e.target.value)} rows={2} maxLength={1000}
        placeholder="Add a remark…"
        className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-300" />
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
      <div className="flex items-center justify-between mt-2 gap-2">
        <p className="text-xs text-gray-400">Remarks can't be changed once added.</p>
        <button onClick={add} disabled={!text.trim() || saving}
          className="px-4 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:bg-amber-200 text-white text-sm font-semibold rounded-lg shrink-0">
          {saving ? 'Adding…' : 'Add remark'}
        </button>
      </div>
    </div>
  );
}

const formatDate = (d) => { if (!d) return 'N/A'; const [y,m,day]=d.split('-'); return `${day}/${m}/${y}`; };
const formatINR = (n) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(n);

const STATUS_STYLES = {
  pending:   'bg-blue-100 text-blue-700',
  shipped:   'bg-yellow-100 text-yellow-700',
  completed: 'bg-green-100 text-green-700',
  cancelled: 'bg-gray-100 text-gray-500',
};

const DELETE_PASSWORD = 'clover123';
const DEADLINE_PASSWORD = 'clover123';

export default function OrderCard({ order, onClose, onStatusChange }) {
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelPassword, setCancelPassword] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  const [showSplit, setShowSplit] = useState(false);
  const [showComplete, setShowComplete] = useState(false);
  const [showBill, setShowBill] = useState(false);
  const [showRemarks, setShowRemarks] = useState(false);
  const [remarkCount, setRemarkCount] = useState(order.remark_count || 0);

  const [editingDeadline, setEditingDeadline] = useState(false);
  const [newDeadline, setNewDeadline] = useState(order?.delivery_deadline || '');
  const [deadlinePassword, setDeadlinePassword] = useState('');
  const [deadlinePasswordError, setDeadlinePasswordError] = useState(false);
  const [confirmDeadline, setConfirmDeadline] = useState(false);
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [deadlineValue, setDeadlineValue] = useState(order?.delivery_deadline || '');

  if (!order) return null;

  const startDeadlineConfirm = () => {
    if (!newDeadline || newDeadline === deadlineValue) { setEditingDeadline(false); return; }
    setDeadlinePassword('');
    setDeadlinePasswordError(false);
    setConfirmDeadline(true);
  };

  const handleSaveDeadline = async () => {
    if (deadlinePassword !== DEADLINE_PASSWORD) { setDeadlinePasswordError(true); return; }
    setSavingDeadline(true);
    try {
      const res = await api.patch(`/orders/${order.id}/deadline`, { delivery_deadline: newDeadline });
      setDeadlineValue(res.data.delivery_deadline);
      onStatusChange(order.id, order.status, res.data);
    } catch (err) {
      console.error('Deadline update failed:', err);
    } finally {
      setSavingDeadline(false);
      setEditingDeadline(false);
      setConfirmDeadline(false);
      setDeadlinePassword('');
      setDeadlinePasswordError(false);
    }
  };

  const cancelDeadlineEdit = () => {
    setEditingDeadline(false);
    setConfirmDeadline(false);
    setDeadlinePassword('');
    setDeadlinePasswordError(false);
  };

  const handleCancel = async () => {
    if (cancelPassword !== DELETE_PASSWORD) {
      setPasswordError(true);
      return;
    }
    setCancelling(true);
    try {
      await api.patch(`/orders/${order.id}/status`, { status: 'cancelled' });
      onStatusChange(order.id, 'cancelled');
    } catch (err) {
      console.error('Cancel failed:', err);
    } finally {
      setCancelling(false);
      setConfirmCancel(false);
      setCancelPassword('');
      setPasswordError(false);
    }
  };

  const isActive = !['completed','cancelled'].includes(order.status);

  return (
    <>
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-lg shadow-2xl max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-start justify-between p-5 border-b">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Hash className="w-4 h-4 text-gray-400" />
              <span className="font-bold text-gray-900">{order.order_number}</span>
              <DeadlineBadge daysLeft={order.daysLeft} status={order.status} />
            </div>
            <p className="text-sm text-gray-500">{order.customer_name}</p>
            <div className="flex flex-wrap items-center gap-2 mt-2">
              {order.customer_phone && (
                <a href={telHref(order.customer_phone)}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-green-50 text-green-700 text-xs font-semibold hover:bg-green-100">
                  <Phone className="w-3.5 h-3.5" /> {order.customer_phone}
                </a>
              )}
              <button onClick={() => setShowRemarks(v => !v)}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${showRemarks ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'}`}>
                <MessageSquare className="w-3.5 h-3.5" /> Remarks{remarkCount ? ` (${remarkCount})` : ''}
              </button>
            </div>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded-full"><X className="w-5 h-5 text-gray-400"/></button>
        </div>

        {showRemarks && <Remarks orderId={order.id} onCount={setRemarkCount} />}

        {/* Details */}
        <div className="p-5 space-y-3">
          <DetailRow icon={<Building2 className="w-4 h-4"/>} label="Customer"        value={order.customer_name} />
          <DetailRow icon={<User className="w-4 h-4"/>}      label="Salesman"        value={order.salesman_name || '—'} />
          <DetailRow icon={<Phone className="w-4 h-4"/>}     label="Customer Phone"
            value={order.customer_phone ? <a href={telHref(order.customer_phone)} className="text-green-700 font-semibold underline">{order.customer_phone}</a> : '—'} />
          <DetailRow icon={<Calendar className="w-4 h-4"/>}  label="Order Date"      value={formatDate(order.order_date)} />
          {/* Delivery Deadline — inline editable with password */}
          <div className={`py-2 border-b border-gray-50 ${confirmDeadline ? '' : 'flex items-center justify-between'}`}>
            <div className="flex items-center gap-1.5 text-sm text-gray-500">
              <span className="text-gray-400"><Calendar className="w-4 h-4"/></span>
              Delivery Deadline
              {isActive && !editingDeadline && (
                <button onClick={() => { setNewDeadline(deadlineValue); setEditingDeadline(true); setConfirmDeadline(false); }}
                  className="ml-1 p-0.5 rounded hover:bg-gray-100 text-gray-400 hover:text-blue-600 transition-colors">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {editingDeadline && !confirmDeadline && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={newDeadline}
                  onChange={e => setNewDeadline(e.target.value)}
                  className="border border-blue-300 rounded px-2 py-0.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                  autoFocus
                />
                <button onClick={startDeadlineConfirm}
                  className="p-1 rounded bg-blue-600 hover:bg-blue-700 text-white">
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button onClick={cancelDeadlineEdit}
                  className="p-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-600">
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {!editingDeadline && (
              <span className={`text-sm font-medium ${order.daysLeft <= 3 && isActive ? 'text-orange-600' : 'text-gray-800'}`}>
                {formatDate(deadlineValue)}
              </span>
            )}
            {confirmDeadline && (
              <div className="mt-2 bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-2">
                <p className="text-sm text-blue-700 font-medium text-center">
                  Change deadline to {formatDate(newDeadline)}? Enter password to confirm.
                </p>
                <input
                  type="password"
                  placeholder="Enter password"
                  value={deadlinePassword}
                  onChange={e => { setDeadlinePassword(e.target.value); setDeadlinePasswordError(false); }}
                  className={`w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white ${deadlinePasswordError ? 'border-red-500' : 'border-gray-300'}`}
                  autoFocus
                  onKeyDown={e => e.key === 'Enter' && handleSaveDeadline()}
                />
                {deadlinePasswordError && <p className="text-xs text-red-600 text-center">Incorrect password</p>}
                <div className="flex gap-2">
                  <button onClick={cancelDeadlineEdit}
                    className="flex-1 py-1.5 text-sm text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50">
                    Cancel
                  </button>
                  <button onClick={handleSaveDeadline} disabled={savingDeadline || !deadlinePassword}
                    className="flex-1 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60 transition-colors">
                    {savingDeadline ? 'Saving...' : 'Confirm'}
                  </button>
                </div>
              </div>
            )}
          </div>
          <DetailRow icon={<IndianRupee className="w-4 h-4"/>} label="Amount"        value={formatINR(order.amount)} />
          {order.advance != null && (
            <DetailRow icon={<IndianRupee className="w-4 h-4"/>} label="Advance (BR)" value={formatINR(order.advance)} />
          )}
          {order.balance != null && (
            <DetailRow icon={<IndianRupee className="w-4 h-4"/>} label="Balance"
              value={<span className={order.balance > 0 ? 'text-red-600 font-semibold' : 'text-green-600 font-semibold'}>{order.balance > 0 ? formatINR(order.balance) : 'Fully paid'}</span>} />
          )}
          <div className="flex items-center justify-between py-2">
            <span className="text-sm text-gray-500">Status</span>
            <span className={`px-3 py-1 rounded-full text-xs font-semibold capitalize ${STATUS_STYLES[order.status]||'bg-gray-100 text-gray-600'}`}>{order.status}</span>
          </div>
        </div>

        {/* Proof photos — visible on completed orders */}
        {order.status === 'completed' && order.proof_count > 0 && (
          <div className="px-5 pb-4">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Proof Photos</p>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: order.proof_count }).map((_, i) => (
                <button key={i}
                  onClick={() => window.open(`${import.meta.env.VITE_API_URL}/orders/${order.id}/proof/${i}`, '_blank')}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors">
                  <Eye className="w-3.5 h-3.5" /> Photo {i + 1}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* View Bill — always visible */}
        <div className="px-5 pb-3">
          <button onClick={() => setShowBill(true)}
            className="w-full flex items-center justify-center gap-2 py-2 text-sm font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-50 border border-gray-200 rounded-lg transition-colors">
            <FileText className="w-4 h-4" /> View Bill
          </button>
        </div>

        {/* Action buttons */}
        {isActive && (
          <div className="px-5 pb-5 space-y-2">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Update Status</p>
            <div className="flex gap-2">
              <button onClick={() => setShowComplete(true)}
                className="flex-1 py-2 text-sm font-medium bg-green-50 text-green-700 border border-green-200 rounded-lg hover:bg-green-100 transition-colors">
                Mark Completed
              </button>
            </div>

            {/* Split Bill */}
            <button onClick={() => setShowSplit(true)}
              className="w-full flex items-center justify-center gap-2 py-2 text-sm font-medium text-blue-600 hover:text-blue-800 hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors">
              <Scissors className="w-4 h-4" /> Split Bill (Multiple Products)
            </button>

            {/* Cancel section */}
            {!confirmCancel ? (
              <button onClick={() => { setConfirmCancel(true); setCancelPassword(''); setPasswordError(false); }}
                className="w-full py-2 text-sm font-medium text-red-500 hover:text-red-700 hover:bg-red-50 border border-red-100 rounded-lg transition-colors">
                Cancel Order
              </button>
            ) : (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 space-y-2">
                <p className="text-sm text-red-700 font-medium text-center">Cancel this order? Enter password to confirm.</p>
                <input
                  type="password"
                  placeholder="Enter password"
                  value={cancelPassword}
                  onChange={(e) => { setCancelPassword(e.target.value); setPasswordError(false); }}
                  className={`w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-400 bg-white ${passwordError ? 'border-red-500' : 'border-gray-300'}`}
                  autoFocus
                />
                {passwordError && <p className="text-xs text-red-600 text-center">Incorrect password</p>}
                <div className="flex gap-2">
                  <button onClick={() => { setConfirmCancel(false); setCancelPassword(''); setPasswordError(false); }}
                    className="flex-1 py-1.5 text-sm text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50">
                    No, go back
                  </button>
                  <button onClick={handleCancel} disabled={cancelling || !cancelPassword}
                    className="flex-1 py-1.5 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60 transition-colors">
                    {cancelling ? 'Cancelling...' : 'Yes, Cancel'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>

    {showSplit && <SplitBillModal order={order} onClose={() => setShowSplit(false)} />}
    {showComplete && (
      <CompleteOrderModal
        order={order}
        onDone={(updated) => onStatusChange(order.id, 'completed', updated)}
        onClose={() => setShowComplete(false)}
      />
    )}
    {showBill && <BillModal order={order} onClose={() => setShowBill(false)} />}
    </>
  );
}

function DetailRow({ icon, label, value, highlight }) {
  return (
    <div className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
      <div className="flex items-center gap-1.5 text-sm text-gray-500">
        {icon && <span className="text-gray-400">{icon}</span>}{label}
      </div>
      <span className={`text-sm font-medium ${highlight ? 'text-orange-600' : 'text-gray-800'}`}>{value}</span>
    </div>
  );
}
