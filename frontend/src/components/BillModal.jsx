import { useState, useEffect } from 'react';
import { X, Printer, Loader2 } from 'lucide-react';
import api from '../api/client';

const fmt = (d) => { if (!d) return 'N/A'; const [y,m,day]=d.split('-'); return `${day}/${m}/${y}`; };
const fmtINR = (n) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n||0);

export default function BillModal({ order, onClose }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/orders/${order.id}/items`)
      .then(r => setItems(r.data))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [order.id]);

  const handlePrint = () => window.print();

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-2xl shadow-2xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>

        {/* Toolbar */}
        <div className="flex items-center justify-between px-5 py-3 border-b print:hidden">
          <span className="font-semibold text-gray-700">Bill / Invoice</span>
          <div className="flex items-center gap-2">
            <button onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors">
              <Printer className="w-4 h-4" /> Print
            </button>
            <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-full">
              <X className="w-5 h-5 text-gray-400" />
            </button>
          </div>
        </div>

        {/* Bill content */}
        <div className="overflow-y-auto p-6 flex-1" id="bill-content">
          {/* Header */}
          <div className="text-center mb-6">
            <h1 className="text-2xl font-bold tracking-wide text-gray-900">CLOVER</h1>
            <p className="text-xs text-gray-500 mt-0.5">Order Bill / Invoice</p>
          </div>

          {/* Order meta */}
          <div className="flex justify-between text-sm mb-6">
            <div className="space-y-1">
              <div><span className="text-gray-500">Order No:</span> <span className="font-semibold">{order.order_number}</span></div>
              <div><span className="text-gray-500">Customer:</span> <span className="font-semibold">{order.customer_name}</span></div>
              <div><span className="text-gray-500">Salesman:</span> <span className="font-semibold">{order.salesman_name || '—'}</span></div>
            </div>
            <div className="space-y-1 text-right">
              <div><span className="text-gray-500">Order Date:</span> <span className="font-semibold">{fmt(order.order_date)}</span></div>
              <div><span className="text-gray-500">Delivery By:</span> <span className="font-semibold">{fmt(order.delivery_deadline)}</span></div>
              <div><span className="text-gray-500">Status:</span> <span className="font-semibold capitalize">{order.status}</span></div>
            </div>
          </div>

          <hr className="border-gray-200 mb-4" />

          {/* Items table */}
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
          ) : items.length > 0 ? (
            <table className="w-full text-sm mb-4">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="text-left px-3 py-2 font-semibold text-gray-600">#</th>
                  <th className="text-left px-3 py-2 font-semibold text-gray-600">Product</th>
                  <th className="text-center px-3 py-2 font-semibold text-gray-600">Qty</th>
                  <th className="text-right px-3 py-2 font-semibold text-gray-600">Amount</th>
                  <th className="text-left px-3 py-2 font-semibold text-gray-600">Delivery</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => (
                  <tr key={item.id} className="border-b border-gray-100">
                    <td className="px-3 py-2 text-gray-400">{i + 1}</td>
                    <td className="px-3 py-2 text-gray-800">{item.product_name}</td>
                    <td className="px-3 py-2 text-center text-gray-700">{item.quantity}</td>
                    <td className="px-3 py-2 text-right font-medium text-gray-800">{fmtINR(item.amount)}</td>
                    <td className="px-3 py-2 text-gray-500">{fmt(item.delivery_deadline)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-gray-400 text-center py-4 mb-4">No items breakdown — single order</p>
          )}

          {/* Total */}
          <div className="flex justify-end">
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-6 py-3 text-right">
              <div className="text-xs text-gray-500 uppercase tracking-wide mb-1">Total Amount</div>
              <div className="text-2xl font-bold text-gray-900">{fmtINR(order.amount)}</div>
              {order.advance != null && <div className="text-sm text-gray-600 mt-1">Advance (BR): {fmtINR(order.advance)}</div>}
              {order.balance != null && <div className={`text-sm font-semibold ${order.balance > 0 ? 'text-red-600' : 'text-green-600'}`}>Balance: {order.balance > 0 ? fmtINR(order.balance) : 'Fully paid'}</div>}
            </div>
          </div>

          {/* Footer */}
          <div className="mt-8 pt-4 border-t border-dashed border-gray-200 text-center text-xs text-gray-400">
            This is a computer-generated document. No signature required.
          </div>
        </div>
      </div>

      <style>{`
        @media print {
          body > *:not(#bill-print-root) { display: none !important; }
          .print\\:hidden { display: none !important; }
        }
      `}</style>
    </div>
  );
}
